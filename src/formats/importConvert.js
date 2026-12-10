/**
 * Qué se puede importar y cómo entra cada formato en la biblioteca.
 *
 * EPUB y PDF entran tal cual. TXT, Markdown, Word, FB2, MOBI y AZW3 se
 * convierten a EPUB (y desde ahí son un EPUB más). Los cómics entran como CBZ
 * (el CBR se pasa a CBZ) y se leen con el lector de cómics.
 */

export const IMPORT_EXTENSIONS = ['epub', 'pdf', 'txt', 'md', 'markdown', 'docx', 'fb2', 'mobi', 'azw3', 'azw', 'prc', 'cbz', 'cbr'];
export const IMPORT_ACCEPT = IMPORT_EXTENSIONS.map((ext) => `.${ext}`).join(',');
export const IMPORT_PATTERN = new RegExp(`\\.(${IMPORT_EXTENSIONS.join('|')})$`, 'i');

export const extensionOf = (name = '') => {
    const match = /\.([a-z0-9]+)$/i.exec(String(name));
    return match ? match[1].toLowerCase() : '';
};
export const baseNameOf = (name = '') => String(name).replace(/\.[a-z0-9]+$/i, '') || 'Libro';

/** Lo que el usuario lee si no se puede convertir. */
export class ImportConversionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ImportConversionError';
    }
}

const asFile = (blob, name, type) => new File([blob], name, { type, lastModified: Date.now() });

/**
 * @param {File} file
 * @returns {Promise<{ file: File, type: 'epub'|'pdf'|'comic', converted: boolean }>}
 */
export const convertForImport = async (file) => {
    const ext = extensionOf(file.name);
    const base = baseNameOf(file.name);
    if (ext === 'epub') return { file, type: 'epub', converted: false };
    if (ext === 'pdf') return { file, type: 'pdf', converted: false };

    try {
        if (ext === 'cbz') return { file, type: 'comic', converted: false };
        if (ext === 'cbr') {
            const { cbrToCbz } = await import('./comics.js');
            return { file: asFile(await cbrToCbz(file), `${base}.cbz`, 'application/vnd.comicbook+zip'), type: 'comic', converted: true };
        }
        if (ext === 'txt' || ext === 'md' || ext === 'markdown') {
            const { decodeText, textToEpub } = await import('./textFormats.js');
            const text = decodeText(await file.arrayBuffer());
            if (!text.trim()) throw new ImportConversionError('Está vacío.');
            const blob = await textToEpub(text, { title: base, markdown: ext !== 'txt' });
            return { file: asFile(blob, `${base}.epub`, 'application/epub+zip'), type: 'epub', converted: true };
        }
        if (ext === 'docx') {
            const { docxToHtml, titleFromHtml, htmlToEpub } = await import('./textFormats.js');
            const { html } = await docxToHtml(file);
            if (!html.trim()) throw new ImportConversionError('No tiene texto.');
            const blob = await htmlToEpub(html, { title: titleFromHtml(html) || base });
            return { file: asFile(blob, `${base}.epub`, 'application/epub+zip'), type: 'epub', converted: true };
        }
        if (ext === 'fb2') {
            const [{ makeFB2 }, { foliateBookToEpub }] = await Promise.all([
                import('foliate-js/fb2.js'),
                import('./foliateToEpub.js'),
            ]);
            const book = await makeFB2(file);
            const { blob } = await foliateBookToEpub(book, { fallbackTitle: base });
            return { file: asFile(blob, `${base}.epub`, 'application/epub+zip'), type: 'epub', converted: true };
        }
        if (ext === 'mobi' || ext === 'azw3' || ext === 'azw' || ext === 'prc') {
            const [{ MOBI, isMOBI }, { foliateBookToEpub, foliateUnzlib }] = await Promise.all([
                import('foliate-js/mobi.js'),
                import('./foliateToEpub.js'),
            ]);
            if (!(await isMOBI(file))) throw new ImportConversionError('No es un libro de Kindle válido.');
            const mobi = new MOBI({ unzlib: foliateUnzlib });
            const book = await mobi.open(file);
            // Los libros comprados en Amazon llevan DRM: el texto sale cifrado.
            if (mobi.headers?.palmdoc?.encryption) {
                throw new ImportConversionError('Tiene DRM (protección anticopia de la tienda) y no se puede abrir.');
            }
            const { blob } = await foliateBookToEpub(book, { fallbackTitle: base });
            return { file: asFile(blob, `${base}.epub`, 'application/epub+zip'), type: 'epub', converted: true };
        }
    } catch (err) {
        if (err instanceof ImportConversionError) throw err;
        console.error('[SharkReader] No se pudo convertir', file.name, err);
        throw new ImportConversionError('El archivo está dañado o no se pudo leer.');
    }
    throw new ImportConversionError('Ese formato no se puede abrir.');
};
