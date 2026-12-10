import JSZip from 'jszip';

/**
 * Empaqueta un EPUB 3 en memoria.
 *
 * Los formatos que no son EPUB ni PDF (TXT, Markdown, Word, FB2, MOBI, AZW3)
 * se convierten a EPUB al importarlos en lugar de tener un lector cada uno: así
 * heredan todo lo que ya hace el lector EPUB (paginación, temas, letra,
 * subrayados, voz, búsqueda, progreso).
 */

export const xmlEscape = (text) => String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Un documento XHTML completo a partir del cuerpo. */
export const xhtmlPage = ({ title = '', body = '', lang = 'es', head = '' }) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xmlEscape(lang)}" lang="${xmlEscape(lang)}">
<head><meta charset="utf-8"/><title>${xmlEscape(title)}</title>${head}</head>
<body>${body}</body>
</html>`;

const tocList = (items, depth = 0) => {
    if (!items?.length || depth > 4) return '';
    return `<ol>${items.map((item) => `<li><a href="${xmlEscape(item.href)}">${xmlEscape(item.label || '—')}</a>${tocList(item.children, depth + 1)}</li>`).join('')}</ol>`;
};

const ncxPoints = (items, counter, depth = 0) => {
    if (!items?.length || depth > 4) return '';
    return items.map((item) => {
        counter.n += 1;
        const n = counter.n;
        return `<navPoint id="np${n}" playOrder="${n}"><navLabel><text>${xmlEscape(item.label || '—')}</text></navLabel><content src="${xmlEscape(item.href)}"/>${ncxPoints(item.children, counter, depth + 1)}</navPoint>`;
    }).join('');
};

/**
 * @param {Object} libro
 * @param {string} libro.title
 * @param {string} [libro.author]
 * @param {string} [libro.language]
 * @param {string} [libro.description]
 * @param {Array<{href: string, xhtml: string, linear?: boolean}>} libro.chapters rutas relativas a OEBPS/
 * @param {Array<{href: string, data: Blob|Uint8Array|ArrayBuffer|string, mediaType: string}>} [libro.resources]
 * @param {Array<{label: string, href: string, children?: Array}>} [libro.toc]
 * @param {{href: string, data: Blob|Uint8Array|ArrayBuffer, mediaType: string}} [libro.cover]
 * @returns {Promise<Blob>}
 */
export const writeEpub = async ({ title, author = '', language = 'es', description = '', chapters, resources = [], toc = [], cover = null }) => {
    const zip = new JSZip();
    // El mimetype va primero y sin comprimir: así lo exige EPUB.
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.folder('META-INF').file('container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
    const oebps = zip.folder('OEBPS');

    const manifest = [];
    const spine = [];
    chapters.forEach((chapter, i) => {
        oebps.file(chapter.href, chapter.xhtml);
        manifest.push(`<item id="c${i + 1}" href="${xmlEscape(chapter.href)}" media-type="application/xhtml+xml"/>`);
        spine.push(`<itemref idref="c${i + 1}"${chapter.linear === false ? ' linear="no"' : ''}/>`);
    });
    resources.forEach((res, i) => {
        oebps.file(res.href, res.data);
        manifest.push(`<item id="r${i + 1}" href="${xmlEscape(res.href)}" media-type="${xmlEscape(res.mediaType)}"/>`);
    });
    let coverMeta = '';
    if (cover?.data) {
        oebps.file(cover.href, cover.data);
        manifest.push(`<item id="cover-image" href="${xmlEscape(cover.href)}" media-type="${xmlEscape(cover.mediaType)}" properties="cover-image"/>`);
        coverMeta = '<meta name="cover" content="cover-image"/>';
    }

    const navItems = toc.length ? toc : chapters.filter((c) => c.linear !== false).map((c, i) => ({ label: c.label || `Parte ${i + 1}`, href: c.href }));
    oebps.file('nav.xhtml', xhtmlPage({ title: 'Índice', lang: language, body: `<nav epub:type="toc" id="toc"><h1>Índice</h1>${tocList(navItems)}</nav>` }));
    oebps.file('toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="sharkreader"/></head>
<docTitle><text>${xmlEscape(title)}</text></docTitle>
<navMap>${ncxPoints(navItems, { n: 0 })}</navMap>
</ncx>`);

    oebps.file('content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">sharkreader-${Date.now()}-${Math.random().toString(36).slice(2, 8)}</dc:identifier>
    <dc:title>${xmlEscape(title)}</dc:title>
    ${author ? `<dc:creator>${xmlEscape(author)}</dc:creator>` : ''}
    <dc:language>${xmlEscape(language || 'es')}</dc:language>
    ${description ? `<dc:description>${xmlEscape(description)}</dc:description>` : ''}
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
    ${coverMeta}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${manifest.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spine.join('\n    ')}
  </spine>
</package>`);

    return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
};
