import { writeEpub, xhtmlPage } from './epubWriter.js';

/**
 * TXT, Markdown y Word a EPUB (traído de SharkReader-Mobile/src/library/formats.js
 * y docx.js). Se convierten al importar para que se lean con el lector EPUB.
 */

// Los caracteres de control (salto de página \f, \0…) no se permiten en XML y
// harían que epub.js no pudiera abrir el capítulo: se quitan.
const escapeHtml = (text) => text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * Markdown mínimo a HTML.
 *
 * A propósito no se usa una librería: para un fichero que se va a leer como
 * libro basta con encabezados, énfasis, citas y listas. Añadir un parser
 * completo costaría más peso de bundle que valor.
 */
export const markdownToHtml = (text) => {
    const lines = text.split(/\r?\n/);
    const output = [];
    let inList = false;
    let inCode = false;

    const closeList = () => {
        if (inList) { output.push('</ul>'); inList = false; }
    };

    for (const line of lines) {
        if (line.trim().startsWith('```')) {
            closeList();
            output.push(inCode ? '</pre>' : '<pre>');
            inCode = !inCode;
            continue;
        }
        if (inCode) { output.push(escapeHtml(line)); continue; }

        const heading = line.match(/^(#{1,6})\s+(.*)$/);
        if (heading) {
            closeList();
            const level = heading[1].length;
            output.push(`<h${level}>${inline(heading[2])}</h${level}>`);
            continue;
        }

        const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
        if (bullet) {
            if (!inList) { output.push('<ul>'); inList = true; }
            output.push(`<li>${inline(bullet[1])}</li>`);
            continue;
        }

        closeList();

        if (line.trim().startsWith('>')) {
            output.push(`<blockquote><p>${inline(line.replace(/^\s*>\s?/, ''))}</p></blockquote>`);
            continue;
        }
        if (!line.trim()) continue;

        output.push(`<p>${inline(line)}</p>`);
    }

    closeList();
    if (inCode) output.push('</pre>');
    return output.join('\n');
};

const inline = (text) => escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

/**
 * Texto plano a HTML: cada bloque separado por línea en blanco es un párrafo.
 *
 * Muchos TXT vienen con saltos de línea duros a 70–80 columnas. Unir esas
 * líneas dentro de cada párrafo es lo que permite que el texto se re-ajuste al
 * ancho de la pantalla en lugar de salir cortado a mitad de frase.
 */
export const CHAPTER_LINE = /^(cap[ií]tulo|chapter|parte|part|libro|book|pr[oó]logo|prologue|ep[ií]logo|epilogue)\b/i;

export const plainTextToHtml = (text) => text
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.replace(/\r?\n/g, ' ').trim())
    .filter(Boolean)
    // «CAPÍTULO III», «Chapter 3. The Storm», «Parte primera»: título de capítulo.
    .map((block) => (block.length < 80 && CHAPTER_LINE.test(block)
        ? `<h2>${escapeHtml(block)}</h2>`
        : `<p>${escapeHtml(block)}</p>`))
    .join('\n');

/** Corta el HTML en capítulos para que epub.js no monte un único documento gigante. */
export const splitIntoChapters = (html, maxChars = 40_000) => {
    const blocks = html.split('\n');
    const chapters = [];
    let current = [];
    let size = 0;
    let depth = 0; // dentro de una lista o de un bloque de código no se corta

    for (const block of blocks) {
        // Un encabezado de nivel 1 o 2 empieza capítulo nuevo si ya hay contenido.
        const isHeading = /^<h[12]>/.test(block);
        if (depth === 0 && ((isHeading && size > 0) || size > maxChars)) {
            chapters.push(current.join('\n'));
            current = [];
            size = 0;
        }
        current.push(block);
        size += block.length;
        depth += (block.match(/<(ul|ol|pre)\b/g) || []).length - (block.match(/<\/(ul|ol|pre)>/g) || []).length;
        if (depth < 0) depth = 0;
    }

    if (current.length) chapters.push(current.join('\n'));
    return chapters.length ? chapters : ['<p></p>'];
};

const stripTags = (html) => String(html).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

/**
 * Texto de un TXT. La mayoría viene en UTF-8, pero los TXT antiguos de Windows
 * están en Windows-1252 y leídos como UTF-8 salen con «Ã±» en vez de «ñ».
 */
export const decodeText = (buffer) => {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
};

/** HTML ya troceable (un bloque por línea) a EPUB, con el índice sacado de los títulos. */
export const htmlToEpub = async (html, { title, author = '', language = 'es' }) => {
    const parts = splitIntoChapters(html);
    const chapters = parts.map((body, i) => {
        const heading = body.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i);
        const label = heading ? stripTags(heading[1]).slice(0, 120) : '';
        return { href: `ch${i + 1}.xhtml`, label: label || (parts.length === 1 ? title : `Parte ${i + 1}`), xhtml: xhtmlPage({ title, body, lang: language }) };
    });
    return writeEpub({ title, author, language, chapters });
};

export const textToEpub = (text, { title, author = '', markdown = false, language = 'es' }) =>
    htmlToEpub(markdown ? markdownToHtml(text) : plainTextToHtml(text), { title, author, language });

const STYLE_MAP = [
    "p[style-name='Título 1'] => h1:fresh",
    "p[style-name='Título 2'] => h2:fresh",
    "p[style-name='Título 3'] => h3:fresh",
    "p[style-name='Titulo 1'] => h1:fresh",
    "p[style-name='Titulo 2'] => h2:fresh",
    "p[style-name='Titulo 3'] => h3:fresh",
    "p[style-name='Heading 1'] => h1:fresh",
    "p[style-name='Heading 2'] => h2:fresh",
    "p[style-name='Heading 3'] => h3:fresh",
    "p[style-name='Cita'] => blockquote:fresh",
    "p[style-name='Quote'] => blockquote:fresh",
];

export const docxToHtml = async (blob) => {
    // Carga diferida: mammoth pesa unos 200 KB y solo hace falta si el usuario
    // importa un DOCX, que no es el caso normal. Cargarlo siempre encarecería
    // el arranque de todos por una minoría.
    const mammoth = await import('mammoth/mammoth.browser.js');
    const convert = mammoth.default?.convertToHtml || mammoth.convertToHtml;

    const arrayBuffer = await blob.arrayBuffer();
    const result = await convert(
        { arrayBuffer },
        {
            styleMap: STYLE_MAP,
            // Devolver cadena vacía descarta la imagen sin abortar la
            // conversión. Ver arriba por qué no se conservan.
            convertImage: () => Promise.resolve({}),
        }
    );

    return {
        html: cleanHtml(result.value || ''),
        warnings: (result.messages || []).map((message) => message.message),
    };
};

export const cleanHtml = (html) => String(html || '')
    .replace(/<p>\s*(?:&nbsp;|\s)*<\/p>/gi, '')
    .replace(/<p><\/p>/gi, '')
    // Los anclajes vacíos de los marcadores de Word no se ven pero cuentan como
    // contenido al trocear en capítulos.
    .replace(/<a\b[^>]*>\s*<\/a>/gi, '')
    // Cada bloque en su línea: `splitIntoChapters` corta por saltos de línea.
    .replace(/></g, '>\n<')
    .trim();

export const titleFromHtml = (html) => {
    const heading = String(html || '').match(/<h1[^>]*>([\s\S]{0,200}?)<\/h1>/i);
    if (!heading) return '';
    return heading[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
};
