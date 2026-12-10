// B2 — Buscar dentro de los libros desde Ctrl+K.
// Primera búsqueda en un libro: se abre con epub.js y se guarda el texto de
// cada sección en minúsculas (en memoria, durante la sesión). Después, cada
// búsqueda filtra por texto y solo carga las secciones con coincidencias para
// sacar su CFI exacto (findInSection, sin distinguir tildes ni mayúsculas).

import { friendlyTocLabel } from './tocLabels';
import { isLinkedBook, pathKey, readLinkedBookFile } from './linkedLibrary';

const BOOK_CACHE_MAX = 6;          // libros epub.js abiertos a la vez
const bookCache = new Map();       // bookId → { book, labels: Map(href → label), sections: [{ index, href, text }] }
const pending = new Map();         // bookId → Promise de preparación

export const normalizeForSearch = (value) => String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function touch(bookId, entry) {
    bookCache.delete(bookId);
    bookCache.set(bookId, entry);
    while (bookCache.size > BOOK_CACHE_MAX) {
        const [oldId, old] = bookCache.entries().next().value;
        bookCache.delete(oldId);
        try { old.book.destroy(); } catch (_) {}
    }
}

// B5: un libro de la carpeta del disco se reconoce por su ruta (su archivo
// entra y sale de memoria al abrirlo y cerrarlo).
const fileRefOf = (bookRecord) => (isLinkedBook(bookRecord) ? `disk:${pathKey(bookRecord.sourcePath)}` : bookRecord.file);
const isSearchable = (b) => !!b && !b.loading && b.type === 'epub' && (b.file || (isLinkedBook(b) && !b.missing && b.sourcePath));

async function prepareBook(bookRecord) {
    const cached = bookCache.get(bookRecord.id);
    if (cached && cached.fileRef === fileRefOf(bookRecord)) { touch(bookRecord.id, cached); return cached; }
    if (pending.has(bookRecord.id)) return pending.get(bookRecord.id);
    const job = (async () => {
        const { default: ePub } = await import('epubjs');
        const source = bookRecord.file || await readLinkedBookFile(bookRecord);
        const data = source instanceof Blob ? await source.arrayBuffer() : source;
        const book = ePub();
        await book.open(data);
        await book.loaded.spine;
        const labels = new Map();
        try {
            const nav = await book.loaded.navigation;
            const walk = (items) => (items || []).forEach(item => {
                const href = String(item.href || '').split('#')[0];
                if (href && !labels.has(href)) labels.set(href, friendlyTocLabel(item.label));
                walk(item.subitems);
            });
            walk(nav?.toc);
        } catch (_) {}
        const sections = [];
        for (const section of book.spine.spineItems || []) {
            try {
                const loaded = await section.load(book.load.bind(book));
                const doc = loaded?.ownerDocument || loaded;
                const text = doc?.body?.textContent || doc?.documentElement?.textContent || '';
                sections.push({ index: section.index, href: section.href, text: normalizeForSearch(text) });
            } catch (_) {}
            try { section.unload(); } catch (_) {}
        }
        const entry = { book, labels, sections, fileRef: fileRefOf(bookRecord) };
        touch(bookRecord.id, entry);
        return entry;
    })();
    pending.set(bookRecord.id, job);
    try { return await job; } finally { pending.delete(bookRecord.id); }
}

// Como section.find() de epub.js, pero sin distinguir tildes ni mayúsculas.
function findInSection(section, needle, max) {
    const doc = section.document;
    const root = doc?.body || doc?.documentElement;
    const out = [];
    if (!root || max <= 0) return out;
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    let node = walker.nextNode();
    while (node && out.length < max) {
        const raw = node.textContent || '';
        const norm = normalizeForSearch(raw);
        if (norm.length === raw.length) {
            let i = norm.indexOf(needle);
            while (i !== -1 && out.length < max) {
                try {
                    const range = doc.createRange();
                    range.setStart(node, i);
                    range.setEnd(node, i + needle.length);
                    const cfi = section.cfiFromRange(range);
                    let start = Math.max(0, i - 70);
                    let end = Math.min(raw.length, i + needle.length + 90);
                    // Que el fragmento no empiece ni acabe a media palabra.
                    if (start > 0) { const sp = raw.indexOf(' ', start); if (sp !== -1 && sp < i) start = sp + 1; }
                    if (end < raw.length) { const sp = raw.lastIndexOf(' ', end); if (sp > i + needle.length) end = sp; }
                    const excerpt = `${start > 0 ? '…' : ''}${raw.slice(start, end).replace(/\s+/g, ' ').trim()}${end < raw.length ? '…' : ''}`;
                    out.push({ cfi, excerpt });
                } catch (_) {}
                i = norm.indexOf(needle, i + needle.length);
            }
        }
        node = walker.nextNode();
    }
    return out;
}

function labelFor(entry, href) {
    if (entry.labels.has(href)) return entry.labels.get(href);
    // Sección sin entrada propia: la del capítulo anterior que sí la tenga.
    let last = '';
    for (const s of entry.sections) {
        if (entry.labels.has(s.href)) last = entry.labels.get(s.href);
        if (s.href === href) break;
    }
    return last;
}

/**
 * Busca `query` dentro de los EPUB de `books` y va llamando a onResults con la
 * lista acumulada. isCancelled() permite cortar una búsqueda vieja.
 * Resultado: { bookId, bookName, cfi, excerpt, chapter }.
 */
export async function searchInsideBooks(books, query, { onResults, onProgress, isCancelled = () => false, perBook = 3, total = 24 } = {}) {
    const q = String(query || '').trim();
    const needle = normalizeForSearch(q);
    if (needle.length < 3) return [];
    const candidates = (books || []).filter(isSearchable);
    const results = [];
    let done = 0;
    for (const record of candidates) {
        if (isCancelled() || results.length >= total) break;
        try {
            const entry = await prepareBook(record);
            if (isCancelled()) break;
            let found = 0;
            for (const s of entry.sections) {
                if (found >= perBook || results.length >= total) break;
                if (!s.text.includes(needle)) continue;
                const section = entry.book.spine.get(s.index);
                if (!section) continue;
                try {
                    await section.load(entry.book.load.bind(entry.book));
                    const hits = findInSection(section, needle, perBook - found);
                    for (const hit of hits) {
                        if (found >= perBook || results.length >= total) break;
                        results.push({
                            bookId: record.id,
                            bookName: record.name,
                            cfi: hit.cfi,
                            excerpt: hit.excerpt,
                            chapter: labelFor(entry, s.href),
                        });
                        found += 1;
                    }
                } catch (_) {}
                try { section.unload(); } catch (_) {}
            }
        } catch (err) {
            console.warn('[SharkReader] búsqueda en libro', record?.name, err);
        }
        done += 1;
        if (isCancelled()) break;
        onProgress?.(done, candidates.length);
        onResults?.([...results]);
    }
    return results;
}

/**
 * S1 — Nombre del capítulo de cada sección (índice del spine → nombre) para
 * agrupar los subrayados en el Cuaderno. Reutiliza la caché de la búsqueda.
 */
export async function getSectionLabels(bookRecord) {
    const out = new Map();
    if (!isSearchable(bookRecord)) return out;
    const entry = await prepareBook(bookRecord);
    for (const s of entry.sections) out.set(s.index, labelFor(entry, s.href));
    return out;
}

/** Subrayados y notas de todos los libros que contienen `query`. */
export function searchAnnotations(books, query, limit = 12) {
    const needle = normalizeForSearch(String(query || '').trim());
    const highlights = [];
    const notes = [];
    if (needle.length < 2) return { highlights, notes };
    for (const book of books || []) {
        for (const bm of book?.bookmarks || []) {
            const raw = String(bm.note || '');
            const isHighlight = raw.includes('[Subrayado]');
            const isNote = bm.kind === 'note';
            if (!isHighlight && !isNote) continue;
            const text = isHighlight
                ? raw.replace('[Subrayado] ', '').replace(/^"|"$/g, '').replace(/\.\.\.("?)$/, '…$1').replace(/"$/, '')
                : raw;
            if (!normalizeForSearch(text).includes(needle)) continue;
            const item = { bookId: book.id, bookName: book.name, cfi: bm.cfi, text, color: bm.color || 'yellow' };
            if (isHighlight && highlights.length < limit) highlights.push(item);
            else if (isNote && notes.length < limit) notes.push(item);
        }
    }
    return { highlights, notes };
}

/** Parte un texto en trozos para resaltar `query` (sin tildes ni mayúsculas). */
export function splitForHighlight(text, query) {
    const source = String(text || '');
    const needle = normalizeForSearch(String(query || '').trim());
    if (!needle) return [{ text: source, match: false }];
    const norm = normalizeForSearch(source);
    // NFD puede cambiar la longitud; solo se resalta si coinciden las longitudes.
    if (norm.length !== source.length) return [{ text: source, match: false }];
    const parts = [];
    let from = 0;
    let idx = norm.indexOf(needle, from);
    while (idx !== -1) {
        if (idx > from) parts.push({ text: source.slice(from, idx), match: false });
        parts.push({ text: source.slice(idx, idx + needle.length), match: true });
        from = idx + needle.length;
        idx = norm.indexOf(needle, from);
    }
    if (from < source.length) parts.push({ text: source.slice(from), match: false });
    return parts;
}
