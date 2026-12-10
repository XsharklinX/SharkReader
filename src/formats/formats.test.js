import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { writeEpub, xhtmlPage, xmlEscape } from './epubWriter.js';
import { decodeText, textToEpub, CHAPTER_LINE, plainTextToHtml, cleanHtml, titleFromHtml, splitIntoChapters, markdownToHtml } from './textFormats.js';
import { IMPORT_PATTERN, extensionOf, baseNameOf, convertForImport, ImportConversionError } from './importConvert.js';
import { comicPageNames, naturalSort, cbrToCbz } from './comics.js';
import { sniffMediaType } from './foliateToEpub.js';
import { buildSpreads } from '../ComicReader.jsx';

const unzip = async (blob) => JSZip.loadAsync(await blob.arrayBuffer());

describe('epubWriter', () => {
    it('escribe un EPUB con mimetype primero, OPF, índice y portada', async () => {
        const blob = await writeEpub({
            title: 'Tom & Jerry', author: 'Autora', language: 'es',
            chapters: [{ href: 's1.xhtml', xhtml: xhtmlPage({ title: 'x', body: '<p>Hola</p>' }) }],
            toc: [{ label: 'Uno', href: 's1.xhtml', children: [{ label: 'Uno.a', href: 's1.xhtml#a' }] }],
            cover: { href: 'cover.png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mediaType: 'image/png' },
        });
        const zip = await unzip(blob);
        expect(Object.keys(zip.files)[0]).toBe('mimetype');
        const opf = await zip.file('OEBPS/content.opf').async('string');
        expect(opf).toContain('<dc:title>Tom &amp; Jerry</dc:title>');
        expect(opf).toContain('properties="cover-image"');
        expect(opf).toContain('<itemref idref="c1"/>');
        const nav = await zip.file('OEBPS/nav.xhtml').async('string');
        expect(nav).toContain('Uno.a');
        expect(xmlEscape('<"a">')).toBe('&lt;&quot;a&quot;&gt;');
    });
});

describe('TXT y Word', () => {
    it('lee UTF-8, UTF-8 con BOM y Windows-1252', () => {
        expect(decodeText(new TextEncoder().encode('\uFEFFañejo'))).toBe('añejo');
        expect(decodeText(new Uint8Array([0x43, 0x41, 0x50, 0xcd, 0x54]))).toBe('CAPÍT');
    });

    it('las líneas de capítulo son títulos y las líneas partidas se juntan', () => {
        expect(CHAPTER_LINE.test('CAPÍTULO III')).toBe(true);
        expect(CHAPTER_LINE.test('Chapter 4. The storm')).toBe(true);
        expect(CHAPTER_LINE.test('Partida de ajedrez')).toBe(false);
        expect(plainTextToHtml('Capítulo I\n\nEra\nuna vez.')).toBe('<h2>Capítulo I</h2>\n<p>Era una vez.</p>');
    });

    it('un TXT se convierte en un EPUB con un capítulo por título', async () => {
        const blob = await textToEpub('CAPÍTULO I\n\nUno.\n\nCAPÍTULO II\n\nDos.', { title: 'Prueba' });
        const zip = await unzip(blob);
        const nav = await zip.file('OEBPS/nav.xhtml').async('string');
        expect(nav).toContain('CAPÍTULO I');
        expect(nav).toContain('CAPÍTULO II');
        expect(zip.file('OEBPS/ch2.xhtml')).toBeTruthy();
    });

    it('limpia el HTML de Word y saca el título', () => {
        const html = cleanHtml('<h1>Mi informe</h1><p></p><p>Texto<a id="x"></a></p>');
        expect(html).toBe('<h1>Mi informe</h1>\n<p>Texto</p>');
        expect(titleFromHtml(html)).toBe('Mi informe');
    });
});

describe('importConvert', () => {
    it('reconoce las extensiones', () => {
        for (const n of ['a.epub', 'b.PDF', 'c.mobi', 'd.azw3', 'e.fb2', 'f.cbz', 'g.cbr', 'h.docx', 'i.txt', 'j.md']) expect(IMPORT_PATTERN.test(n)).toBe(true);
        expect(IMPORT_PATTERN.test('k.exe')).toBe(false);
        expect(extensionOf('Libro.Final.AZW3')).toBe('azw3');
        expect(baseNameOf('Libro.Final.azw3')).toBe('Libro.Final');
    });

    it('EPUB y PDF pasan tal cual; un TXT sale como EPUB; un TXT vacío avisa', async () => {
        const epub = new File(['x'], 'a.epub');
        expect((await convertForImport(epub)).file).toBe(epub);
        const out = await convertForImport(new File(['Hola mundo'], 'nota.txt'));
        expect(out).toMatchObject({ type: 'epub', converted: true });
        expect(out.file.name).toBe('nota.epub');
        await expect(convertForImport(new File(['  '], 'vacio.txt'))).rejects.toBeInstanceOf(ImportConversionError);
    });

    it('un CBR que en realidad es un ZIP pasa a CBZ sin descomprimir nada', async () => {
        const zip = new JSZip();
        zip.file('p1.png', new Uint8Array([1, 2, 3]));
        const blob = await zip.generateAsync({ type: 'blob' });
        const out = await cbrToCbz(blob);
        const back = await JSZip.loadAsync(await out.arrayBuffer());
        expect(Object.keys(back.files)).toEqual(['p1.png']);
    });
});

describe('cómics', () => {
    it('ordena las páginas con orden natural y deja fuera lo que no son páginas', async () => {
        const zip = new JSZip();
        for (const n of ['p10.jpg', 'p2.jpg', 'p1.jpg', '__MACOSX/._p1.jpg', 'info.txt', 'carpeta/']) zip.file(n, n.endsWith('/') ? null : 'x', n.endsWith('/') ? { dir: true } : {});
        expect(comicPageNames(zip)).toEqual(['p1.jpg', 'p2.jpg', 'p10.jpg']);
        expect(['a10', 'a9'].sort(naturalSort)).toEqual(['a9', 'a10']);
    });

    it('en doble página la portada va sola', () => {
        expect(buildSpreads(6, true)).toEqual([[0], [1, 2], [3, 4], [5]]);
        expect(buildSpreads(5, true)).toEqual([[0], [1, 2], [3, 4]]);
        expect(buildSpreads(3, false)).toEqual([[0], [1], [2]]);
        expect(buildSpreads(0, true)).toEqual([]);
    });
});

describe('sniffMediaType', () => {
    it('reconoce imágenes y letras por sus primeros bytes', () => {
        expect(sniffMediaType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))[0]).toBe('image/png');
        expect(sniffMediaType(new Uint8Array([0xff, 0xd8, 0xff]))[1]).toBe('jpg');
        expect(sniffMediaType(new TextEncoder().encode('wOF2....'))[0]).toBe('font/woff2');
        expect(sniffMediaType(new TextEncoder().encode('<?xml version="1.0"?><svg/>'))[0]).toBe('image/svg+xml');
        expect(sniffMediaType(new TextEncoder().encode('body{}'), 'text/css')[0]).toBe('text/css');
    });
});

describe('texto que no rompe el XHTML', () => {
    it('quita caracteres de control (salto de página de los TXT antiguos)', () => {
        expect(plainTextToHtml('Uno\f dos\u0000.')).toBe('<p>Uno dos.</p>');
    });
    it('no corta un capítulo dentro de una lista o de un bloque de código', () => {
        const items = Array.from({ length: 30 }, (_, i) => `- elemento ${i} ${'x'.repeat(40)}`).join('\n');
        const chapters = splitIntoChapters(markdownToHtml(`${items}\n\nFin.`), 200);
        for (const ch of chapters) {
            expect((ch.match(/<ul>/g) || []).length).toBe((ch.match(/<\/ul>/g) || []).length);
        }
        const code = splitIntoChapters(markdownToHtml(['```', ...Array.from({ length: 30 }, () => 'y'.repeat(50)), '```', 'Después.'].join('\n')), 200);
        for (const ch of code) {
            expect((ch.match(/<pre>/g) || []).length).toBe((ch.match(/<\/pre>/g) || []).length);
        }
    });
});
