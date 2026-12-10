/**
 * La biblioteca en una carpeta del disco (B5).
 *
 * Los libros no se copian dentro de la app: se apunta a ellos por su ruta y se
 * leen al abrirlos. Si la carpeta es una biblioteca de Calibre (tiene
 * metadata.db), cada libro se describe con el metadata.opf y el cover.jpg de su
 * carpeta, que es lo que Calibre mantiene al día.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');

const LINKABLE = new Set(['.epub', '.pdf', '.mobi', '.azw3', '.azw', '.prc', '.fb2', '.txt', '.md', '.markdown', '.docx', '.cbz', '.cbr']);
// En una carpeta de Calibre con varios formatos del mismo libro, el que se abre.
const CALIBRE_PREFERENCE = ['.epub', '.azw3', '.mobi', '.azw', '.fb2', '.pdf', '.docx', '.cbz', '.cbr', '.txt', '.md'];
const SKIP_DIRS = new Set(['node_modules', '$recycle.bin', 'system volume information', '.git', '.caltrash', '.calnotes']);
const MAX_FILES = 30000;
const MAX_DEPTH = 10;

const isCalibreLibrary = (root) => {
    try { return fs.statSync(path.join(root, 'metadata.db')).isFile(); } catch { return false; }
};

/** Rutas de una carpeta, para saber si un archivo está dentro (sin distinguir mayúsculas en Windows). */
const normalize = (p) => path.resolve(String(p || '')).replace(/[\\/]+$/, '').toLowerCase();
const isInside = (root, filePath) => {
    const r = normalize(root);
    const f = normalize(filePath);
    return f === r || f.startsWith(`${r}${path.sep}`) || f.startsWith(`${r}/`);
};

async function walk(root, onFile) {
    let count = 0;
    const visit = async (dir, depth) => {
        if (depth > MAX_DEPTH || count >= MAX_FILES) return;
        let entries;
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
            if (count >= MAX_FILES) return;
            if (entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!SKIP_DIRS.has(entry.name.toLowerCase())) await visit(full, depth + 1);
            } else if (entry.isFile() && LINKABLE.has(path.extname(entry.name).toLowerCase())) {
                count += 1;
                await onFile(full, dir);
            }
        }
    };
    await visit(root, 0);
}

/**
 * Lo que hay en la carpeta, sin leer los libros (rápido).
 * @returns {Promise<{ root: string, isCalibre: boolean, books: Array<{ path: string, ext: string, size: number, mtimeMs: number }> }>}
 */
async function scanLibrary(root) {
    const stat = await fs.promises.stat(root);
    if (!stat.isDirectory()) throw new Error('No es una carpeta');
    const calibre = isCalibreLibrary(root);
    const books = [];
    if (calibre) {
        // Un libro por carpeta: el mejor formato de los que haya.
        const byDir = new Map();
        await walk(root, async (full, dir) => {
            if (!byDir.has(dir)) byDir.set(dir, []);
            byDir.get(dir).push(full);
        });
        for (const [dir, files] of byDir) {
            const hasOpf = fs.existsSync(path.join(dir, 'metadata.opf'));
            const sorted = files.slice().sort((a, b) => {
                const ia = CALIBRE_PREFERENCE.indexOf(path.extname(a).toLowerCase());
                const ib = CALIBRE_PREFERENCE.indexOf(path.extname(b).toLowerCase());
                return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
            });
            const chosen = hasOpf ? [sorted[0]] : files;
            for (const file of chosen) {
                const s = await fs.promises.stat(file).catch(() => null);
                if (s) books.push({ path: file, ext: path.extname(file).toLowerCase(), size: s.size, mtimeMs: s.mtimeMs, calibreDir: hasOpf ? dir : null });
            }
        }
    } else {
        await walk(root, async (full) => {
            const s = await fs.promises.stat(full).catch(() => null);
            if (s) books.push({ path: full, ext: path.extname(full).toLowerCase(), size: s.size, mtimeMs: s.mtimeMs, calibreDir: null });
        });
    }
    return { root, isCalibre: calibre, books };
}

const readAsDataUrl = async (file, mime) => {
    try {
        const buf = await fs.promises.readFile(file);
        if (buf.length > 8 * 1024 * 1024) return null;
        return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
        return null;
    }
};

/**
 * Datos para mostrar un libro en la biblioteca: el metadata.opf de Calibre (en
 * texto, lo interpreta el lector) y su portada, o los metadatos del EPUB.
 */
async function bookDetails(entries, { extractEpubMeta }) {
    const out = [];
    for (const entry of (entries || []).slice(0, 40)) {
        const filePath = entry?.path;
        const item = { path: filePath, opf: null, cover: null, meta: null };
        try {
            if (entry.calibreDir) {
                item.opf = await fs.promises.readFile(path.join(entry.calibreDir, 'metadata.opf'), 'utf8').catch(() => null);
                item.cover = await readAsDataUrl(path.join(entry.calibreDir, 'cover.jpg'), 'image/jpeg');
            } else if (path.extname(filePath).toLowerCase() === '.epub') {
                const s = await fs.promises.stat(filePath);
                if (s.size < 300 * 1024 * 1024) {
                    const meta = await extractEpubMeta(await fs.promises.readFile(filePath), filePath);
                    if (meta) item.meta = meta;
                }
            }
        } catch { /* se queda con el nombre del archivo */ }
        out.push(item);
    }
    return out;
}

async function readLinkedFile(filePath) {
    if (!LINKABLE.has(path.extname(String(filePath || '')).toLowerCase())) {
        const err = new Error('Tipo de archivo no permitido');
        err.code = 'EPERM';
        throw err;
    }
    return fs.promises.readFile(filePath);
}

const safeFileName = (name) => String(name || 'libro')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 150) || 'libro';

/** Copia un libro a la carpeta sin pisar ninguno que ya esté. */
async function addToLibrary(root, name, bytes) {
    if (isCalibreLibrary(root)) {
        const err = new Error('En una biblioteca de Calibre los libros se añaden desde Calibre');
        err.code = 'CALIBRE';
        throw err;
    }
    const ext = path.extname(name).toLowerCase();
    if (!LINKABLE.has(ext)) throw new Error('Tipo de archivo no permitido');
    const base = safeFileName(path.basename(name, path.extname(name)));
    let dest = path.join(root, `${base}${ext}`);
    for (let i = 2; fs.existsSync(dest) && i < 1000; i += 1) dest = path.join(root, `${base} (${i})${ext}`);
    await fs.promises.writeFile(dest, Buffer.from(bytes), { flag: 'wx' });
    const written = await fs.promises.stat(dest);
    if (written.size !== bytes.byteLength) {
        await fs.promises.unlink(dest).catch(() => {});
        throw new Error('La copia no salió completa');
    }
    return dest;
}

/** Dónde tiene Calibre su biblioteca en este equipo, si la tiene. */
function findCalibreLibrary() {
    const candidates = [];
    try {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        const raw = fs.readFileSync(path.join(appData, 'calibre', 'global.py.json'), 'utf8');
        const conf = JSON.parse(raw);
        if (conf?.library_path) candidates.push(conf.library_path);
    } catch { /* Calibre no está o no guardó la ruta */ }
    candidates.push(path.join(os.homedir(), 'Calibre Library'), path.join(os.homedir(), 'Documents', 'Calibre Library'));
    return candidates.find((p) => isCalibreLibrary(p)) || null;
}

module.exports = { scanLibrary, bookDetails, readLinkedFile, addToLibrary, findCalibreLibrary, isInside, LINKABLE };
