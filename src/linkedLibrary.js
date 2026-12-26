// B5 · Tu biblioteca se queda en tu disco (y Calibre, directo).
//
// Un libro enlazado (`storage: 'disk'`) guarda en la app su registro (título,
// avance, notas…) y la ruta del archivo, pero no el archivo: se lee del disco
// al abrirlo. La carpeta se vuelve a mirar al arrancar y con «Volver a mirar».
import { buildBookColor } from './bookModel';
import { convertForImport } from './formats/importConvert';
import { getPlatformAPI } from './platformBridge';

const FOLDER_KEY = 'sr_library_folder';
const IGNORED_KEY = 'sr_library_ignored';
const DUPES_KEY = 'sr_library_dupes';
const DETAILS_BATCH = 20;
// Formatos que se convierten a EPUB al abrirlos (los mismos que al importar).
const CONVERTED = new Set(['mobi', 'azw3', 'azw', 'prc', 'fb2', 'txt', 'md', 'markdown', 'docx']);

const readJson = (key, fallback) => {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
};
const writeJson = (key, value) => {
    try {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* sin localStorage: no se recuerda */ }
};

/** @returns {{ path: string, isCalibre: boolean, lastScan: number|null } | null} */
export const getLibraryFolder = () => {
    const value = readJson(FOLDER_KEY, null);
    return value && typeof value.path === 'string' && value.path ? value : null;
};
export const setLibraryFolder = (value) => writeJson(FOLDER_KEY, value);

/** Ruta comparable: en Windows no importan mayúsculas ni el tipo de barra. */
export const pathKey = (p) => String(p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
export const isInsideFolder = (root, filePath) => {
    const r = pathKey(root);
    const f = pathKey(filePath);
    return !!r && (f === r || f.startsWith(`${r}\\`));
};
export const baseNameOfPath = (p) => String(p || '').split(/[\\/]/).pop() || 'libro';
export const extOfPath = (p) => {
    const m = /\.([a-z0-9]+)$/i.exec(String(p || ''));
    return m ? m[1].toLowerCase() : '';
};

// Libros de la carpeta que no se vuelven a añadir: los que quitaste de la
// biblioteca (ignored) y los que ya tenías guardados en la app (dupes).
const readPathList = (key) => new Set((readJson(key, []) || []).filter(x => typeof x === 'string'));
export const getIgnoredPaths = () => readPathList(IGNORED_KEY);
export const ignoreLinkedPaths = (paths) => {
    const set = getIgnoredPaths();
    (paths || []).forEach(p => { if (p) set.add(pathKey(p)); });
    writeJson(IGNORED_KEY, [...set]);
};
const getDupePaths = () => readPathList(DUPES_KEY);
const addDupePaths = (paths) => {
    if (!paths.length) return;
    const set = getDupePaths();
    paths.forEach(p => set.add(pathKey(p)));
    writeJson(DUPES_KEY, [...set]);
};
/** Al cambiar de carpeta o dejar de usarla, las listas ya no valen. */
/**
 * Al cambiar a otra carpeta: los libros que quitaste a mano en la anterior
 * siguen quitados en la nueva si están en el mismo sitio dentro de ella.
 */
export const carryIgnoredPaths = (fromRoot, toRoot) => {
    const from = pathKey(fromRoot);
    const to = String(toRoot || '').replace(/[\\/]+$/, '');
    if (!from || !to) return [];
    return [...getIgnoredPaths()]
        .filter(key => isInsideFolder(from, key) && key !== from)
        .map(key => `${to}${key.slice(from.length)}`);
};
export const forgetFolderLists = ({ keepIgnored = false } = {}) => {
    if (!keepIgnored) writeJson(IGNORED_KEY, null);
    writeJson(DUPES_KEY, null);
};

export const isLinkedBook = (book) => book?.storage === 'disk';
export const needsDiskFile = (book) => isLinkedBook(book) && !book.file;
export const linkedTypeFor = (ext) => {
    const e = String(ext || '').replace(/^\./, '').toLowerCase();
    if (e === 'pdf') return 'pdf';
    if (e === 'cbz' || e === 'cbr') return 'comic';
    return 'epub';
};

// ── metadata.opf de Calibre ────────────────────────────────────────────────
const decodeEntities = (text) => String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } })
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const htmlToPlain = (html) => decodeEntities(String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();

const dcAll = (xml, tag) => {
    const re = new RegExp(`<dc:${tag}\\b[^>]*>([\\s\\S]*?)</dc:${tag}>`, 'gi');
    const out = [];
    let m;
    while ((m = re.exec(xml))) {
        const value = decodeEntities(m[1]).trim();
        if (value) out.push(value);
    }
    return out;
};
const attrOf = (tagText, name) => {
    const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tagText);
    return m ? decodeEntities(m[2] ?? m[3] ?? '') : null;
};
const metaContent = (xml, name) => {
    const re = /<meta\b[^>]*>/gi;
    let m;
    while ((m = re.exec(xml))) {
        if (attrOf(m[0], 'name') === name) return attrOf(m[0], 'content');
    }
    return null;
};

/**
 * Lo que Calibre sabe de un libro, desde su metadata.opf.
 * @returns {{ title: string, author: string, description: string, publisher: string, language: string, tags: string, series: string, seriesIndex: number }}
 */
export function parseCalibreOpf(xml) {
    const text = String(xml || '');
    const creators = [];
    const creatorRe = /<dc:creator\b([^>]*)>([\s\S]*?)<\/dc:creator>/gi;
    let m;
    while ((m = creatorRe.exec(text))) {
        const role = attrOf(m[1], 'opf:role') || attrOf(m[1], 'role');
        const name = decodeEntities(m[2]).trim();
        if (name && (!role || role === 'aut')) creators.push(name);
    }
    let series = metaContent(text, 'calibre:series') || '';
    let seriesIndex = Number.parseFloat(metaContent(text, 'calibre:series_index') || '');
    if (!series) {
        // OPF 3: <meta property="belongs-to-collection" id="c1">Serie</meta> + group-position
        const coll = /<meta\b([^>]*\bproperty\s*=\s*["']belongs-to-collection["'][^>]*)>([\s\S]*?)<\/meta>/i.exec(text);
        if (coll) {
            series = decodeEntities(coll[2]).trim();
            const id = attrOf(coll[1], 'id');
            if (id) {
                const posRe = new RegExp(`<meta\\b[^>]*\\brefines\\s*=\\s*["']#${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*\\bproperty\\s*=\\s*["']group-position["'][^>]*>([^<]*)</meta>`, 'i');
                const pos = posRe.exec(text);
                if (pos) seriesIndex = Number.parseFloat(pos[1]);
            }
        }
    }
    const descriptionRaw = /<dc:description\b[^>]*>([\s\S]*?)<\/dc:description>/i.exec(text)?.[1] || '';
    return {
        title: dcAll(text, 'title')[0] || '',
        author: creators.join(' & '),
        description: htmlToPlain(decodeEntities(descriptionRaw)),
        publisher: dcAll(text, 'publisher')[0] || '',
        language: dcAll(text, 'language')[0] || '',
        tags: dcAll(text, 'subject').join(', '),
        series: series.trim(),
        seriesIndex: Number.isFinite(seriesIndex) ? seriesIndex : 0,
    };
}

/**
 * El libro de la biblioteca para un archivo de la carpeta.
 * @param {{ path: string, ext: string, size: number }} entry lo que dio la exploración
 * @param {{ opf?: string|null, cover?: string|null, meta?: object|null }} details
 */
export function buildLinkedBook(entry, details = {}, { unknownAuthorLabel = 'Autor desconocido', now = Date.now(), id } = {}) {
    const fileName = baseNameOfPath(entry.path);
    const baseName = fileName.replace(/\.[^/.]+$/, '') || 'Libro';
    const opf = details.opf ? parseCalibreOpf(details.opf) : null;
    const meta = details.meta || null;
    const title = (opf?.title || meta?.title || '').trim() || baseName;
    const author = (opf?.author || meta?.creator || '').trim() || unknownAuthorLabel;
    const cover = details.cover || meta?.coverBase64 || null;
    const bookId = id || `disk-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return {
        id: bookId,
        file: null,
        storage: 'disk',
        missing: false,
        fileSize: Number(entry.size) > 0 ? Number(entry.size) : null,
        type: linkedTypeFor(entry.ext || extOfPath(entry.path)),
        sourcePath: entry.path,
        name: title,
        author,
        originalTitle: title,
        originalAuthor: author,
        description: opf?.description || meta?.description || '',
        publisher: opf?.publisher || meta?.publisher || '',
        tags: opf?.tags || meta?.subject || '',
        series: opf?.series || '',
        seriesIndex: opf?.seriesIndex || 0,
        coverBase64: cover,
        coverUrl: cover,
        customCover: null,
        color: buildBookColor(bookId),
        isFav: false,
        rating: 0,
        pdfScale: 1.2,
        readerPreferences: null,
        progress: 0,
        lastLocation: null,
        dateAdded: now,
        lastReadDate: 0,
        bookmarks: [],
        category: null,
        notes: '',
        isFinished: false,
        dateStarted: null,
        dateFinished: null,
        readingMinutes: 0,
        loading: false,
        anniversaryMilestonesSeen: [],
        updatedAt: now,
        progressUpdatedAt: now,
        metadataUpdatedAt: now,
        annotationsUpdatedAt: now,
    };
}

// ── Leer el archivo al abrir ───────────────────────────────────────────────
const MIME = { epub: 'application/epub+zip', pdf: 'application/pdf', cbz: 'application/vnd.comicbook+zip', cbr: 'application/vnd.comicbook-rar' };
// Los dos últimos archivos leídos: volver a un libro recién cerrado no relee ni reconvierte.
const recentFiles = new Map();
const RECENT_MAX = 2;

export class LinkedFileError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

export const describeLinkedError = (code) => {
    if (code === 'ENOENT' || code === 'NOT_FOUND') return 'El archivo ya no está en la carpeta';
    if (code === 'EACCES' || code === 'EPERM') return 'Sin permiso para leer el archivo';
    if (code === 'NO_BRIDGE') return 'Los libros de la carpeta solo se abren en la app de escritorio';
    if (code === 'CONVERSION') return 'No se pudo convertir el archivo';
    return 'No se pudo leer el archivo';
};

/**
 * El archivo de un libro enlazado, listo para el lector (convertido si hace falta).
 * @returns {Promise<File>}
 */
export async function readLinkedBookFile(book, { api = globalThis.window?.electronAPI } = {}) {
    const sourcePath = book?.sourcePath;
    if (!sourcePath) throw new LinkedFileError('NOT_FOUND', describeLinkedError('NOT_FOUND'));
    const key = pathKey(sourcePath);
    if (recentFiles.has(key)) {
        const hit = recentFiles.get(key);
        recentFiles.delete(key);
        recentFiles.set(key, hit);
        return hit;
    }
    if (!api?.libraryRead) throw new LinkedFileError('NO_BRIDGE', describeLinkedError('NO_BRIDGE'));
    const res = await api.libraryRead(sourcePath);
    if (!res?.ok || !res.data) throw new LinkedFileError(res?.code || 'UNREADABLE', describeLinkedError(res?.code));
    const ext = extOfPath(sourcePath);
    let file = new File([res.data], baseNameOfPath(sourcePath), { type: MIME[ext] || 'application/octet-stream' });
    if (CONVERTED.has(ext) || ext === 'cbr') {
        try {
            file = (await convertForImport(file)).file;
        } catch (err) {
            throw new LinkedFileError('CONVERSION', `${describeLinkedError('CONVERSION')}: ${err?.message || ''}`.trim());
        }
    }
    try { file.sourcePath = sourcePath; } catch { /* File congelado: no pasa nada */ }
    recentFiles.set(key, file);
    while (recentFiles.size > RECENT_MAX) recentFiles.delete(recentFiles.keys().next().value);
    return file;
}
export const forgetRecentLinkedFiles = (paths = null) => {
    if (!paths) recentFiles.clear();
    else paths.forEach(p => recentFiles.delete(pathKey(p)));
};

// ── Mirar la carpeta ───────────────────────────────────────────────────────
/**
 * Compara la carpeta con la biblioteca: libros nuevos (con sus datos) y los que
 * ya no están. No toca la biblioteca: devuelve lo que hay que cambiar, por
 * tandas, a `onAdded`.
 *
 * @param {object} opts
 * @param {string} opts.root
 * @param {Array} opts.books la biblioteca actual
 * @param {object} opts.api getPlatformAPI()
 * @param {(books: Array) => Promise<void>|void} opts.onAdded
 * @param {(entry: object, book: object) => Promise<object|null>} [opts.enrich] datos extra (formatos que hay que leer)
 * @param {(key: object) => string} opts.titleKeyOf clave de duplicados por título
 * @param {boolean} [opts.isManual] «Volver a mirar»: se vuelven a mirar los que ya estaban en la app
 * @param {string|null} [opts.adoptRoot] carpeta anterior: sus libros se reenlazan con los de `root` si están también allí
 * @returns {Promise<{ ok: boolean, code?: string, isCalibre?: boolean, found: number, added: number, duplicates: number, missingIds: string[], backIds: string[], relinks: Array<{ id: string, path: string, size: number|null }>, resized: Array<{ id: string, size: number }> }>}
 */
export async function syncLinkedLibrary({ root, books, api, onAdded, enrich, titleKeyOf, unknownAuthorLabel, isManual = false, adoptRoot = null, shouldContinue = () => true }) {
    const empty = { found: 0, added: 0, duplicates: 0, missingIds: [], backIds: [], relinks: [], resized: [] };
    if (!api?.libraryScan) return { ok: false, code: 'NO_BRIDGE', ...empty };
    const scan = await api.libraryScan(root);
    if (!scan?.ok) return { ok: false, code: scan?.code || 'UNREADABLE', ...empty };

    const onDisk = new Map(scan.books.map(entry => [pathKey(entry.path), entry]));
    const linked = (books || []).filter(isLinkedBook);
    const knownPaths = new Set((books || []).map(b => b?.sourcePath).filter(Boolean).map(pathKey));
    const ignored = getIgnoredPaths();
    if (isManual) writeJson(DUPES_KEY, null);
    const dupes = getDupePaths();
    const titleKeys = new Set((books || []).map(b => titleKeyOf(b)));

    const missingIds = [];
    const backIds = [];
    // Libros enlazados cuyo archivo no está donde se guardó: candidatos a
    // reenlazarse con un archivo «nuevo» (movido, renombrado o, al cambiar de
    // carpeta con adoptRoot, la misma biblioteca copiada a otro sitio).
    const absent = [];
    const resized = [];
    linked.forEach((book) => {
        const inside = isInsideFolder(root, book.sourcePath);
        if (inside) {
            const there = onDisk.has(pathKey(book.sourcePath));
            const size = there ? Number(onDisk.get(pathKey(book.sourcePath)).size) : 0;
            if (size > 0 && book.fileSize !== size) resized.push({ id: book.id, size });
            if (!there && !book.missing) missingIds.push(book.id);
            if (there && book.missing) backIds.push(book.id);
            if (!there) absent.push(book);
        } else if (adoptRoot && isInsideFolder(adoptRoot, book.sourcePath)) {
            absent.push(book);
        }
    });
    const relKeyOf = (base, p) => pathKey(p).slice(pathKey(base).length);
    const nameKeyOf = (p) => baseNameOfPath(p).toLowerCase();
    const absentByRel = new Map();
    const absentByName = new Map();
    const absentByTitle = new Map();
    const addTo = (map, key, book) => { if (!map.has(key)) map.set(key, []); map.get(key).push(book); };
    absent.forEach((book) => {
        const base = isInsideFolder(root, book.sourcePath) ? null : adoptRoot;
        if (base) absentByRel.set(relKeyOf(base, book.sourcePath), book);
        addTo(absentByName, nameKeyOf(book.sourcePath), book);
        addTo(absentByTitle, titleKeyOf(book), book);
    });
    const taken = new Set();
    const relinks = [];
    // Fuera del cambio de carpeta, un archivo con el mismo nombre o título solo
    // hereda avance y notas si además pesa lo mismo (si se sabe): «Capítulo 1.pdf»
    // de otro curso no es el que se borró.
    const adopted = new Set(absent.filter(b => !isInsideFolder(root, b.sourcePath)).map(b => b.id));
    const sameFile = (book, entry) => adopted.has(book.id) || !book.fileSize || !(Number(entry.size) > 0) || book.fileSize === Number(entry.size);
    const takeUnique = (list, entry) => {
        const free = (list || []).filter(b => !taken.has(b.id));
        return free.length === 1 && sameFile(free[0], entry) ? free[0] : null;
    };
    const relink = (book, entry) => {
        taken.add(book.id);
        relinks.push({ id: book.id, path: entry.path, size: Number(entry.size) > 0 ? Number(entry.size) : null });
    };

    const fresh = [];
    scan.books.forEach((entry) => {
        const key = pathKey(entry.path);
        if (knownPaths.has(key) || ignored.has(key)) return;
        const byRel = absentByRel.get(relKeyOf(root, entry.path));
        const match = (byRel && !taken.has(byRel.id) ? byRel : null) || takeUnique(absentByName.get(nameKeyOf(entry.path)), entry);
        if (match) { relink(match, entry); return; }
        if (!dupes.has(key)) fresh.push(entry);
    });

    let added = 0;
    let duplicates = 0;
    const newDupes = [];
    for (let i = 0; i < fresh.length; i += DETAILS_BATCH) {
        if (!shouldContinue()) break;
        const batch = fresh.slice(i, i + DETAILS_BATCH);
        let details = [];
        try {
            details = await api.libraryDetails(root, batch);
        } catch {
            details = [];
        }
        const byPath = new Map((details || []).map(d => [pathKey(d?.path), d]));
        const ready = [];
        for (const entry of batch) {
            const detail = byPath.get(pathKey(entry.path)) || {};
            let book = buildLinkedBook(entry, detail, { unknownAuthorLabel });
            if (enrich && !detail.opf && !detail.meta) {
                try {
                    const extra = await enrich(entry, book);
                    if (extra) book = { ...book, ...extra };
                } catch { /* se queda con el nombre del archivo */ }
            }
            const titleKey = titleKeyOf(book);
            const sameTitle = takeUnique(absentByTitle.get(titleKey), entry);
            if (sameTitle) {
                relink(sameTitle, entry);
                continue;
            }
            if (titleKeys.has(titleKey)) {
                duplicates += 1;
                newDupes.push(entry.path);
                continue;
            }
            titleKeys.add(titleKey);
            ready.push(book);
        }
        if (ready.length) {
            await onAdded(ready);
            added += ready.length;
        }
    }
    addDupePaths(newDupes);

    return {
        ok: true,
        isCalibre: !!scan.isCalibre,
        found: scan.books.length,
        added,
        duplicates,
        missingIds: missingIds.filter(id => !taken.has(id)),
        backIds,
        relinks,
        resized,
    };
}
