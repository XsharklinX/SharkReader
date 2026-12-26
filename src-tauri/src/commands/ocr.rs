use base64::Engine;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const OCR_PS_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$path = $env:SR_OCR_IMAGE
$lang = $env:SR_OCR_LANG
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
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
"#;

fn clean_id(val: &str) -> String {
    let cleaned: String = val
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .take(80)
        .collect();
    if cleaned.is_empty() { "libro".to_string() } else { cleaned }
}

fn encode_utf16le_base64(script: &str) -> String {
    let bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|u| u.to_le_bytes())
        .collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn cache_path(app: &AppHandle, book_id: &str, page: u64) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    Some(dir.join("ocr-cache").join(clean_id(book_id)).join(format!("{page}.json")))
}

#[tauri::command]
pub async fn pdf_ocr_page(app: AppHandle, payload: serde_json::Value) -> Result<serde_json::Value, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, payload);
        return Ok(serde_json::json!({ "error": "unsupported" }));
    }

    #[cfg(target_os = "windows")]
    {
        let book_id = payload.get("bookId").and_then(|v| v.as_str()).unwrap_or("libro");
        let page = payload.get("page").and_then(|v| v.as_u64()).unwrap_or(0);
        let lang = payload.get("lang").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let escala = payload.get("escala").and_then(|v| v.as_f64()).unwrap_or(2.0);

        if let Some(cp) = cache_path(&app, book_id, page) {
            if let Ok(text) = tokio::fs::read_to_string(&cp).await {
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) {
                    if parsed.get("lineas").and_then(|v| v.as_array()).is_some() {
                        return Ok(parsed);
                    }
                }
            }
        }

        let raw_png = payload.get("png").and_then(|v| v.as_str()).unwrap_or("");
        let clean_png = raw_png.strip_prefix("data:image/png;base64,").unwrap_or(raw_png);
        if clean_png.is_empty() {
            return Ok(serde_json::json!({ "needImage": true }));
        }

        let png_bytes = base64::engine::general_purpose::STANDARD
            .decode(clean_png)
            .map_err(|e| format!("PNG base64 inválido: {e}"))?;

        let tmp_path = std::env::temp_dir().join(format!(
            "sharkreader-ocr-{}-{}.png",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        tokio::fs::write(&tmp_path, &png_bytes)
            .await
            .map_err(|e| format!("No se pudo escribir PNG temporal: {e}"))?;

        let encoded = encode_utf16le_base64(OCR_PS_SCRIPT);
        let mut cmd = tokio::process::Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            &encoded,
        ])
        .env("SR_OCR_IMAGE", tmp_path.to_string_lossy().to_string())
        .env("SR_OCR_LANG", &lang);

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = cmd.output().await;
        let _ = tokio::fs::remove_file(&tmp_path).await;

        let Ok(out) = output else {
            return Ok(serde_json::json!({ "error": "failed" }));
        };
        if !out.status.success() {
            return Ok(serde_json::json!({ "error": "failed" }));
        }

        let stdout = String::from_utf8_lossy(&out.stdout);
        let Ok(mut data) = serde_json::from_str::<serde_json::Value>(stdout.trim()) else {
            return Ok(serde_json::json!({ "error": "bad-output" }));
        };
        if data.get("error").is_some() {
            return Ok(data);
        }

        // Normalize single-object `lineas` from PowerShell ConvertTo-Json into an array
        let lineas = match data.get("lineas") {
            Some(serde_json::Value::Array(arr)) => arr.clone(),
            Some(v) if !v.is_null() => vec![v.clone()],
            _ => vec![],
        };
        data["lineas"] = serde_json::Value::Array(lineas);
        data["escala"] = serde_json::json!(escala);

        if let Some(cp) = cache_path(&app, book_id, page) {
            if let Some(parent) = Path::new(&cp).parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            if let Ok(serialized) = serde_json::to_string(&data) {
                let _ = tokio::fs::write(&cp, serialized).await;
            }
        }
        Ok(data)
    }
}
