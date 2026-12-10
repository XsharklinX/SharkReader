/**
 * Reconocimiento de texto (OCR) de páginas escaneadas con el OCR de Windows.
 *
 * Windows 10 y 11 traen un motor de OCR (Windows.Media.Ocr) que usa los idiomas
 * instalados en el sistema. No hace falta descargar nada ni mandar la página a
 * ningún servidor: se llama desde PowerShell, que puede usar las API de WinRT.
 *
 * Lo reconocido se guarda en disco (userData/ocr-cache/<libro>/<página>.json):
 * reconocer una página cuesta casi un segundo y no hay razón para repetirlo
 * cada vez que se abre el libro.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

// El script lee la imagen y el idioma de variables de entorno para no tener
// que escapar rutas dentro de la línea de órdenes.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$path = $env:SR_OCR_IMAGE
$lang = $env:SR_OCR_LANG
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Wait-Op($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $null = $t.Wait(-1); $t.Result }
$engine = $null
if ($lang) {
    try {
        $l = New-Object Windows.Globalization.Language($lang)
        if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($l)) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l) }
    } catch {}
}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { Write-Output '{"error":"no-engine"}'; exit 0 }
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
$stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = @()
foreach ($line in $result.Lines) {
    $x0 = [double]::MaxValue; $y0 = [double]::MaxValue; $x1 = 0; $y1 = 0
    foreach ($w in $line.Words) {
        $r = $w.BoundingRect
        if ($r.X -lt $x0) { $x0 = $r.X }
        if ($r.Y -lt $y0) { $y0 = $r.Y }
        if ($r.X + $r.Width -gt $x1) { $x1 = $r.X + $r.Width }
        if ($r.Y + $r.Height -gt $y1) { $y1 = $r.Y + $r.Height }
    }
    if ($line.Words.Count -gt 0) {
        $lines += [pscustomobject]@{ texto = $line.Text; x = $x0; y = $y0; ancho = $x1 - $x0; alto = $y1 - $y0 }
    }
}
$stream.Dispose()
[pscustomobject]@{ lang = $engine.RecognizerLanguage.LanguageTag; lineas = @($lines) } | ConvertTo-Json -Depth 4 -Compress
`;

const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

const limpiarId = (valor) => String(valor || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'libro';

function createWindowsOcr({ cacheRoot }) {
    let cola = Promise.resolve();

    const rutaCache = (bookId, page) => path.join(cacheRoot, limpiarId(bookId), `${Number(page) || 0}.json`);

    const leerCache = (bookId, page) => {
        try {
            const datos = JSON.parse(fs.readFileSync(rutaCache(bookId, page), 'utf8'));
            return Array.isArray(datos?.lineas) ? datos : null;
        } catch {
            return null;
        }
    };

    const ejecutar = (imagePath, lang) => new Promise((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED], {
            env: { ...process.env, SR_OCR_IMAGE: imagePath, SR_OCR_LANG: lang || '' },
            windowsHide: true,
            timeout: 60000,
            maxBuffer: 8 * 1024 * 1024,
            encoding: 'utf8',
        }, (error, stdout) => {
            if (error) { resolve({ error: 'failed' }); return; }
            try {
                const datos = JSON.parse(String(stdout).trim());
                if (datos?.error) { resolve({ error: datos.error }); return; }
                const lineas = Array.isArray(datos?.lineas) ? datos.lineas : (datos?.lineas ? [datos.lineas] : []);
                resolve({ lang: datos?.lang || '', lineas });
            } catch {
                resolve({ error: 'bad-output' });
            }
        });
    });

    /**
     * @param {{bookId: string, page: number, png?: string, lang?: string}} payload
     *   Sin `png` solo mira la caché (devuelve `{ needImage: true }` si no está).
     */
    const reconocer = async (payload) => {
        if (process.platform !== 'win32') return { error: 'unsupported' };
        const bookId = payload?.bookId;
        const page = Number(payload?.page) || 0;
        const guardado = leerCache(bookId, page);
        if (guardado) return guardado;
        const png = String(payload?.png || '').replace(/^data:image\/png;base64,/, '');
        if (!png) return { needImage: true };

        const tarea = cola.then(async () => {
            const repetido = leerCache(bookId, page);
            if (repetido) return repetido;
            const temporal = path.join(os.tmpdir(), `sharkreader-ocr-${process.pid}-${Date.now()}.png`);
            try {
                fs.writeFileSync(temporal, Buffer.from(png, 'base64'));
                const leido = await ejecutar(temporal, String(payload?.lang || ''));
                // La escala a la que se pintó la página: sin ella no se pueden
                // pasar las cajas del OCR a medidas del folio.
                const resultado = leido.error ? leido : { ...leido, escala: Number(payload?.escala) || 2 };
                if (!resultado.error) {
                    try {
                        fs.mkdirSync(path.dirname(rutaCache(bookId, page)), { recursive: true });
                        fs.writeFileSync(rutaCache(bookId, page), JSON.stringify(resultado));
                    } catch { /* sin caché no pasa nada */ }
                }
                return resultado;
            } finally {
                try { fs.unlinkSync(temporal); } catch { /* ya no está */ }
            }
        });
        cola = tarea.catch(() => undefined);
        return tarea;
    };

    return { reconocer };
}

module.exports = { createWindowsOcr };
