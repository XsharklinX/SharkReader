import { writeEpub } from './epubWriter.js';

/**
 * Convierte a EPUB un libro abierto con foliate-js (MOBI, AZW3/KF8 o FB2).
 *
 * foliate-js da los tres formatos con la misma forma: secciones que se cargan
 * como documentos HTML (con las imágenes y hojas de estilo como URL `blob:` o
 * `data:`), un índice, metadatos y portada. Aquí se recorre esa forma una vez y
 * se escribe un EPUB normal: cada sección es un capítulo, cada recurso un
 * archivo, y los enlaces internos (`filepos:`, `kindle:pos:`, `#id`) se
 * traducen a «capítulo#ancla».
 */

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** Tipo de un recurso por sus primeros bytes: el `type` del blob no siempre viene. */
export const sniffMediaType = (bytes, fallback = '') => {
    const b = bytes;
    const ascii = (from, len) => String.fromCharCode(...b.slice(from, from + len));
    if (b[0] === 0x89 && ascii(1, 3) === 'PNG') return ['image/png', 'png'];
    if (b[0] === 0xff && b[1] === 0xd8) return ['image/jpeg', 'jpg'];
    if (ascii(0, 3) === 'GIF') return ['image/gif', 'gif'];
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return ['image/webp', 'webp'];
    if (b[0] === 0x42 && b[1] === 0x4d) return ['image/bmp', 'bmp'];
    if (ascii(0, 4) === 'wOFF') return ['font/woff', 'woff'];
    if (ascii(0, 4) === 'wOF2') return ['font/woff2', 'woff2'];
    if (ascii(0, 4) === 'OTTO') return ['font/otf', 'otf'];
    if (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) return ['font/ttf', 'ttf'];
    const head = ascii(0, Math.min(200, b.length)).trimStart();
    if (/^(<\?xml[^>]*>\s*)?<svg/i.test(head)) return ['image/svg+xml', 'svg'];
    if (fallback.includes('css')) return ['text/css', 'css'];
    if (fallback.startsWith('image/')) return [fallback, fallback.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg')];
    return [fallback || 'application/octet-stream', 'bin'];
};

const isEmbeddedUrl = (url) => /^(blob|data):/i.test(String(url || '').trim());

const cssUrls = /url\(\s*(['"]?)((?:blob|data):[^'")]+)\1\s*\)/gi;

/** Reemplaza en un texto las coincidencias de un regex por el resultado de una función asíncrona. */
const replaceAsync = async (text, regex, fn) => {
    const matches = [...text.matchAll(regex)];
    if (!matches.length) return text;
    const replacements = await Promise.all(matches.map((m) => fn(...m)));
    let out = '';
    let last = 0;
    matches.forEach((m, i) => {
        out += text.slice(last, m.index) + replacements[i];
        last = m.index + m[0].length;
    });
    return out + text.slice(last);
};

const unzlib = async (data) => new Uint8Array(await new Response(
    new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))
).arrayBuffer());

export const foliateUnzlib = unzlib;

const textOf = (value) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(', ');
    if (typeof value === 'object') return value.name || Object.values(value)[0] || '';
    return String(value);
};

/**
 * @param {Object} book libro de foliate-js
 * @param {{ fallbackTitle?: string }} [opciones]
 * @returns {Promise<{ blob: Blob, title: string, author: string, cover: Blob|null }>}
 */
export const foliateBookToEpub = async (book, { fallbackTitle = 'Libro' } = {}) => {
    const meta = book.metadata || {};
    const title = textOf(meta.title) || fallbackTitle;
    const author = textOf(meta.author);
    const language = (Array.isArray(meta.language) ? meta.language[0] : meta.language) || 'es';

    const resources = [];
    const byUrl = new Map();

    // Un recurso (imagen, hoja de estilo, letra) se guarda una sola vez.
    const resourceFor = async (url) => {
        const key = String(url).trim();
        if (byUrl.has(key)) return byUrl.get(key);
        const promise = (async () => {
            try {
                const response = await fetch(key);
                const blob = await response.blob();
                const bytes = new Uint8Array(await blob.arrayBuffer());
                const [mediaType, ext] = sniffMediaType(bytes, blob.type || '');
                const href = `res/r${resources.length + 1}-${byUrl.size}.${ext}`;
                let data = bytes;
                if (mediaType === 'text/css') {
                    const css = new TextDecoder().decode(bytes);
                    // Dentro de la hoja de estilo, las rutas son relativas a ella (res/).
                    data = await replaceAsync(css, cssUrls, async (_m, _q, inner) => {
                        const target = await resourceFor(inner);
                        return target ? `url("${target.replace(/^res\//, '')}")` : 'none';
                    });
                }
                resources.push({ href, data, mediaType });
                return href;
            } catch {
                return null;
            }
        })();
        byUrl.set(key, promise);
        return promise;
    };

    // 1) Cargar todas las secciones como documentos.
    const sections = book.sections || [];
    const docs = [];
    for (let i = 0; i < sections.length; i += 1) {
        const section = sections[i];
        let doc = null;
        try {
            const url = await section.load();
            const raw = await (await fetch(url)).text();
            const parser = new DOMParser();
            doc = parser.parseFromString(raw, 'application/xhtml+xml');
            if (doc.querySelector('parsererror') || doc.documentElement?.namespaceURI !== XHTML_NS) {
                doc = parser.parseFromString(raw, 'text/html');
            }
        } catch {
            doc = null;
        }
        docs.push(doc);
    }

    // 2) Recursos: imágenes, SVG, hojas de estilo, estilos en línea.
    for (const doc of docs) {
        if (!doc) continue;
        for (const el of doc.querySelectorAll('[src], [poster]')) {
            for (const attr of ['src', 'poster']) {
                const value = el.getAttribute(attr);
                if (!isEmbeddedUrl(value)) continue;
                const href = await resourceFor(value);
                if (href) el.setAttribute(attr, href);
                else el.removeAttribute(attr);
            }
        }
        for (const el of doc.querySelectorAll('image, link[href]')) {
            const value = el.getAttribute('href') || el.getAttributeNS(XLINK_NS, 'href');
            if (!isEmbeddedUrl(value)) continue;
            const href = await resourceFor(value);
            if (el.hasAttribute('href')) el.setAttribute('href', href || '');
            if (el.hasAttributeNS(XLINK_NS, 'href')) el.setAttributeNS(XLINK_NS, 'xlink:href', href || '');
            if (el.tagName.toLowerCase() === 'link' && !el.getAttribute('rel')) el.setAttribute('rel', 'stylesheet');
        }
        for (const style of doc.querySelectorAll('style')) {
            style.textContent = await replaceAsync(style.textContent || '', cssUrls, async (_m, _q, inner) => {
                const href = await resourceFor(inner);
                return href ? `url("${href}")` : 'none';
            });
        }
        for (const el of doc.querySelectorAll('[style]')) {
            const value = el.getAttribute('style');
            if (!/url\(/i.test(value)) continue;
            el.setAttribute('style', await replaceAsync(value, cssUrls, async (_m, _q, inner) => {
                const href = await resourceFor(inner);
                return href ? `url("${href}")` : 'none';
            }));
        }
    }

    // 3) Enlaces internos y el índice: `filepos:`, `kindle:pos:` y `#id` a «sN.xhtml#ancla».
    let anchorCount = 0;
    const resolveTarget = async (href) => {
        try {
            const target = await book.resolveHref?.(href);
            if (!target || !Number.isInteger(target.index) || !docs[target.index]) return null;
            let fragment = '';
            const anchor = typeof target.anchor === 'function' ? target.anchor(docs[target.index]) : null;
            if (anchor && anchor.nodeType === 1) {
                if (!anchor.id) {
                    anchorCount += 1;
                    anchor.id = `sr-a${anchorCount}`;
                }
                fragment = `#${anchor.id}`;
            }
            return `s${target.index + 1}.xhtml${fragment}`;
        } catch {
            return null;
        }
    };

    for (const doc of docs) {
        if (!doc) continue;
        for (const a of doc.querySelectorAll('a[href]')) {
            const href = a.getAttribute('href');
            if (!href || /^(https?|mailto|ftp):/i.test(href)) continue;
            const resolved = await resolveTarget(href);
            if (resolved) a.setAttribute('href', resolved);
            else a.removeAttribute('href');
        }
        // `filepos` que foliate dejó como atributo: ya no sirve.
        for (const el of doc.querySelectorAll('[filepos]')) el.removeAttribute('filepos');
    }

    const mapToc = async (items, depth = 0) => {
        const out = [];
        for (const item of items || []) {
            const href = item?.href ? await resolveTarget(item.href) : null;
            const children = depth < 4 ? await mapToc(item?.subitems, depth + 1) : [];
            if (href) out.push({ label: String(item.label || '').trim() || '—', href, children });
            else if (children.length) out.push(...children);
        }
        return out;
    };
    const toc = await mapToc(book.toc);
    // Sin índice propio (muchos MOBI antiguos): el primer título de cada capítulo.
    if (!toc.length) {
        docs.forEach((doc, i) => {
            if (!doc || sections[i]?.linear === 'no') return;
            const heading = doc.querySelector('h1, h2, h3');
            const label = heading?.textContent?.replace(/\s+/g, ' ').trim();
            if (label) toc.push({ label: label.slice(0, 120), href: `s${i + 1}.xhtml`, children: [] });
        });
    }

    // 4) Capítulos como XHTML.
    const serializer = new XMLSerializer();
    const chapters = [];
    docs.forEach((doc, i) => {
        let xhtml;
        if (!doc?.documentElement) {
            xhtml = `<?xml version="1.0" encoding="UTF-8"?><html xmlns="${XHTML_NS}"><head><title></title></head><body></body></html>`;
        } else {
            if (doc.documentElement.namespaceURI !== XHTML_NS || !doc.documentElement.getAttribute('xmlns')) {
                doc.documentElement.setAttribute('xmlns', XHTML_NS);
            }
            // Los <meta http-equiv> y <script> de un MOBI no pintan nada en un EPUB.
            doc.querySelectorAll('script, meta[http-equiv]').forEach((el) => el.remove());
            xhtml = `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(doc.documentElement)}`;
        }
        chapters.push({ href: `s${i + 1}.xhtml`, xhtml, linear: sections[i]?.linear !== 'no' });
    });

    let coverBlob = null;
    try {
        coverBlob = (await book.getCover?.()) || null;
    } catch {
        coverBlob = null;
    }
    let cover = null;
    if (coverBlob) {
        const bytes = new Uint8Array(await coverBlob.arrayBuffer());
        const [mediaType, ext] = sniffMediaType(bytes, coverBlob.type || 'image/jpeg');
        if (mediaType.startsWith('image/')) cover = { href: `cover.${ext}`, data: bytes, mediaType };
    }

    const blob = await writeEpub({
        title,
        author,
        language,
        description: typeof meta.description === 'string' ? meta.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '',
        chapters,
        resources,
        toc,
        cover,
    });
    try { book.destroy?.(); } catch { /* nada que liberar */ }
    return { blob, title, author, cover: coverBlob };
};
