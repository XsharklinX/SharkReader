import { describe, it, expect, beforeEach } from 'vitest';
import {
    carryIgnoredPaths,
    forgetFolderLists,
    parseCalibreOpf,
    buildLinkedBook,
    isInsideFolder,
    pathKey,
    linkedTypeFor,
    syncLinkedLibrary,
    ignoreLinkedPaths,
    readLinkedBookFile,
    forgetRecentLinkedFiles,
} from './linkedLibrary';
import { getBookTitleDedupKey, toStoredBookRecord, hydrateStoredBook } from './bookModel';

const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
};

const CALIBRE_OPF = `<?xml version='1.0' encoding='utf-8'?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uuid_id" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier opf:scheme="calibre" id="calibre_id">3</dc:identifier>
    <dc:title>Marianela &amp; otros</dc:title>
    <dc:creator opf:file-as="Pérez Galdós, Benito" opf:role="aut">Benito Pérez Galdós</dc:creator>
    <dc:creator opf:role="trl">Alguien Traduce</dc:creator>
    <dc:creator opf:role="aut">Otra Autora</dc:creator>
    <dc:description>&lt;div&gt;&lt;p&gt;Primera parte&amp;nbsp;del libro.&lt;/p&gt;&lt;p&gt;Segunda &amp;amp; última.&lt;/p&gt;&lt;/div&gt;</dc:description>
    <dc:publisher>Editorial Ejemplo</dc:publisher>
    <dc:language>spa</dc:language>
    <dc:subject>Novela</dc:subject>
    <dc:subject>Clásicos</dc:subject>
    <meta name="calibre:series" content="Novelas de la primera época"/>
    <meta name="calibre:series_index" content="2.0"/>
  </metadata>
</package>`;

beforeEach(() => {
    store.clear();
    forgetRecentLinkedFiles();
});

describe('parseCalibreOpf', () => {
    it('lee título, autores (sin traductores), serie, etiquetas y descripción en texto', () => {
        const meta = parseCalibreOpf(CALIBRE_OPF);
        expect(meta.title).toBe('Marianela & otros');
        expect(meta.author).toBe('Benito Pérez Galdós & Otra Autora');
        expect(meta.series).toBe('Novelas de la primera época');
        expect(meta.seriesIndex).toBe(2);
        expect(meta.tags).toBe('Novela, Clásicos');
        expect(meta.publisher).toBe('Editorial Ejemplo');
        expect(meta.language).toBe('spa');
        expect(meta.description).toBe('Primera parte del libro.\nSegunda & última.');
    });

    it('entiende la serie de un OPF 3', () => {
        const meta = parseCalibreOpf(`<metadata><dc:title>Uno</dc:title>
            <meta property="belongs-to-collection" id="c01">La saga</meta>
            <meta refines="#c01" property="group-position">3</meta></metadata>`);
        expect(meta.series).toBe('La saga');
        expect(meta.seriesIndex).toBe(3);
    });

    it('no rompe con un OPF vacío o roto', () => {
        expect(parseCalibreOpf('')).toMatchObject({ title: '', author: '', series: '', seriesIndex: 0 });
        expect(parseCalibreOpf('<dc:title>sin cerrar')).toMatchObject({ title: '' });
    });
});

describe('rutas', () => {
    it('isInsideFolder no distingue mayúsculas ni barras, y no confunde carpetas hermanas', () => {
        expect(isInsideFolder('C:\\Libros', 'c:/libros/sub/a.epub')).toBe(true);
        expect(isInsideFolder('C:\\Libros\\', 'C:\\Libros\\a.epub')).toBe(true);
        expect(isInsideFolder('C:\\Libros', 'C:\\Libros2\\a.epub')).toBe(false);
        expect(isInsideFolder('', 'C:\\a.epub')).toBe(false);
        expect(pathKey('C:/A/B/')).toBe('c:\\a\\b');
    });

    it('linkedTypeFor', () => {
        expect(linkedTypeFor('.pdf')).toBe('pdf');
        expect(linkedTypeFor('cbr')).toBe('comic');
        expect(linkedTypeFor('.mobi')).toBe('epub');
    });
});

describe('buildLinkedBook', () => {
    it('usa el metadata.opf y la portada de Calibre', () => {
        const book = buildLinkedBook({ path: 'C:\\Cal\\Galdos\\Marianela (3)\\Marianela - Galdos.mobi', ext: '.mobi', size: 10 },
            { opf: CALIBRE_OPF, cover: 'data:image/jpeg;base64,AAA' }, { now: 1000 });
        expect(book).toMatchObject({
            storage: 'disk', file: null, type: 'epub', name: 'Marianela & otros', series: 'Novelas de la primera época',
            seriesIndex: 2, coverUrl: 'data:image/jpeg;base64,AAA', sourcePath: 'C:\\Cal\\Galdos\\Marianela (3)\\Marianela - Galdos.mobi',
        });
    });

    it('sin datos, el nombre del archivo', () => {
        const book = buildLinkedBook({ path: 'D:\\Libros\\sub\\El cómic.cbz', ext: '.cbz' }, {}, { unknownAuthorLabel: 'Anónimo' });
        expect(book).toMatchObject({ name: 'El cómic', author: 'Anónimo', type: 'comic', coverUrl: null });
    });

    it('el registro guardado conserva que es un libro del disco y no lleva archivo', () => {
        const book = { ...buildLinkedBook({ path: 'D:\\L\\a.epub', ext: '.epub' }, {}), missing: true };
        const stored = toStoredBookRecord(book, {}, { includeFile: false });
        expect(stored).toMatchObject({ storage: 'disk', missing: true, sourcePath: 'D:\\L\\a.epub' });
        expect('file' in stored).toBe(false);
        expect(hydrateStoredBook(stored)).toMatchObject({ storage: 'disk', missing: true, file: null });
        // Un libro normal no se marca como del disco.
        expect(toStoredBookRecord({ id: 'x', missing: true }, {}, { includeFile: false })).toMatchObject({ storage: null, missing: false });
    });
});

const fakeApi = (entries, details = {}) => ({
    libraryScan: async (root) => ({ ok: true, root, isCalibre: false, books: entries }),
    libraryDetails: async (_root, batch) => batch.map(e => ({ path: e.path, opf: null, cover: null, meta: details[e.path] || null })),
});

describe('syncLinkedLibrary', () => {
    const run = async (opts) => {
        const added = [];
        const result = await syncLinkedLibrary({
            titleKeyOf: getBookTitleDedupKey,
            onAdded: (books) => { added.push(...books); },
            ...opts,
        });
        return { result, added };
    };

    it('añade los nuevos, marca los que faltan y los que vuelven', async () => {
        const books = [
            { id: 'gone', storage: 'disk', sourcePath: 'D:\\L\\viejo.epub', name: 'Viejo', type: 'epub' },
            { id: 'back', storage: 'disk', missing: true, sourcePath: 'D:\\L\\vuelve.epub', name: 'Vuelve', type: 'epub' },
            { id: 'other', storage: 'disk', sourcePath: 'E:\\Otra\\fuera.epub', name: 'Fuera', type: 'epub' },
        ];
        const api = fakeApi([
            { path: 'D:\\L\\vuelve.epub', ext: '.epub' },
            { path: 'D:\\L\\nuevo.epub', ext: '.epub' },
        ], { 'D:\\L\\nuevo.epub': { title: 'Libro nuevo', creator: 'Ana' } });
        const { result, added } = await run({ root: 'D:\\L', books, api });
        expect(result).toMatchObject({ ok: true, found: 2, added: 1, missingIds: ['gone'], backIds: ['back'] });
        expect(added[0]).toMatchObject({ name: 'Libro nuevo', author: 'Ana', storage: 'disk' });
    });

    it('no vuelve a añadir los que quitaste ni los que ya tenías guardados en la app', async () => {
        ignoreLinkedPaths(['d:/l/quitado.epub']);
        const books = [{ id: 'app', name: 'Dracula', originalTitle: 'Dracula', originalAuthor: 'Bram Stoker', author: 'Bram Stoker', type: 'epub' }];
        const entries = [
            { path: 'D:\\L\\quitado.epub', ext: '.epub' },
            { path: 'D:\\L\\dracula.epub', ext: '.epub' },
        ];
        const api = fakeApi(entries, { 'D:\\L\\dracula.epub': { title: 'Dracula', creator: 'Bram Stoker' } });
        let calls = 0;
        api.libraryDetails = ((inner) => async (...args) => { calls += 1; return inner(...args); })(api.libraryDetails);

        const first = await run({ root: 'D:\\L', books, api });
        expect(first.result).toMatchObject({ added: 0, duplicates: 1 });
        // El duplicado queda apuntado: la siguiente vez ni se lee.
        const second = await run({ root: 'D:\\L', books, api });
        expect(second.result).toMatchObject({ added: 0, duplicates: 0 });
        expect(calls).toBe(1);
        // «Volver a mirar» sí lo vuelve a mirar.
        const manual = await run({ root: 'D:\\L', books, api, isManual: true });
        expect(manual.result.duplicates).toBe(1);
    });

    it('un archivo movido o renombrado se reenlaza: el libro conserva su avance', async () => {
        const books = [
            { id: 'movido', storage: 'disk', sourcePath: 'D:\\L\\dracula.epub', name: 'Dracula', originalTitle: 'Dracula', originalAuthor: 'Bram Stoker', author: 'Bram Stoker', type: 'epub', progress: 40 },
            { id: 'renombrado', storage: 'disk', missing: true, sourcePath: 'D:\\L\\viejo-nombre.epub', name: 'Emma', originalTitle: 'Emma', originalAuthor: 'Jane Austen', author: 'Jane Austen', type: 'epub' },
        ];
        const api = fakeApi([
            { path: 'D:\\L\\Terror\\dracula.epub', ext: '.epub' },
            { path: 'D:\\L\\Austen - Emma.epub', ext: '.epub' },
        ], { 'D:\\L\\Austen - Emma.epub': { title: 'Emma', creator: 'Jane Austen' } });
        const { result, added } = await run({ root: 'D:\\L', books, api });
        expect(added).toEqual([]);
        expect(result.duplicates).toBe(0);
        expect(result.missingIds).toEqual([]);
        expect(result.relinks).toEqual([
            { id: 'movido', path: 'D:\\L\\Terror\\dracula.epub', size: null },
            { id: 'renombrado', path: 'D:\\L\\Austen - Emma.epub', size: null },
        ]);
    });

    it('al cambiar de carpeta, la misma biblioteca copiada a otro sitio se reenlaza', async () => {
        const books = [
            { id: 'a', storage: 'disk', sourcePath: 'D:\\Viejo\\sub\\uno.epub', name: 'Uno', type: 'epub' },
            { id: 'b', storage: 'disk', sourcePath: 'D:\\Viejo\\dos.epub', name: 'Dos', type: 'epub' },
        ];
        const api = fakeApi([
            { path: 'E:\\Nuevo\\sub\\uno.epub', ext: '.epub' },
            { path: 'E:\\Nuevo\\tres.epub', ext: '.epub' },
        ]);
        const { result, added } = await run({ root: 'E:\\Nuevo', books, api, adoptRoot: 'D:\\Viejo' });
        expect(result.relinks).toEqual([{ id: 'a', path: 'E:\\Nuevo\\sub\\uno.epub', size: null }]);
        expect(added.map(b => b.name)).toEqual(['tres']);
    });

    it('con dos libros que faltan y el mismo nombre de archivo no adivina', async () => {
        const books = [
            { id: 'x', storage: 'disk', sourcePath: 'D:\\L\\a\\libro.epub', name: 'X', type: 'epub' },
            { id: 'y', storage: 'disk', sourcePath: 'D:\\L\\b\\libro.epub', name: 'Y', type: 'epub' },
        ];
        const api = fakeApi([{ path: 'D:\\L\\c\\libro.epub', ext: '.epub' }]);
        const { result } = await run({ root: 'D:\\L', books, api });
        expect(result.relinks).toEqual([]);
        expect(result.missingIds.sort()).toEqual(['x', 'y']);
    });

    it('un archivo con el mismo nombre pero otro tamaño no hereda las notas del que falta', async () => {
        const books = [
            { id: 'c1', storage: 'disk', missing: true, fileSize: 100, sourcePath: 'D:\\L\\Curso A\\Capitulo 1.pdf', name: 'Capitulo 1', type: 'pdf', progress: 30 },
        ];
        const otro = await run({ root: 'D:\\L', books, api: fakeApi([{ path: 'D:\\L\\Curso B\\Capitulo 1.pdf', ext: '.pdf', size: 250 }]) });
        expect(otro.result.relinks).toEqual([]);
        const mismo = await run({ root: 'D:\\L', books, api: fakeApi([{ path: 'D:\\L\\Movido\\Capitulo 1.pdf', ext: '.pdf', size: 100 }]) });
        expect(mismo.result.relinks).toEqual([{ id: 'c1', path: 'D:\\L\\Movido\\Capitulo 1.pdf', size: 100 }]);
    });

    it('apunta el tamaño de los archivos que siguen en su sitio', async () => {
        const books = [{ id: 'k', storage: 'disk', sourcePath: 'D:\\L\\k.epub', name: 'K', type: 'epub' }];
        const { result } = await run({ root: 'D:\\L', books, api: fakeApi([{ path: 'D:\\L\\k.epub', ext: '.epub', size: 42 }]) });
        expect(result.resized).toEqual([{ id: 'k', size: 42 }]);
    });

    it('avisa si la carpeta no se puede leer', async () => {
        const api = { libraryScan: async () => ({ ok: false, code: 'ENOENT' }) };
        const { result } = await run({ root: 'Z:\\no', books: [], api });
        expect(result).toMatchObject({ ok: false, code: 'ENOENT', added: 0 });
    });
});

describe('readLinkedBookFile', () => {
    it('lee el archivo, le pone nombre y guarda los dos últimos', async () => {
        let reads = 0;
        const api = { libraryRead: async () => { reads += 1; return { ok: true, data: new Uint8Array([37, 80, 68, 70]) }; } };
        const file = await readLinkedBookFile({ sourcePath: 'D:\\L\\doc.pdf' }, { api });
        expect(file.name).toBe('doc.pdf');
        expect(file.type).toBe('application/pdf');
        expect(file.size).toBe(4);
        await readLinkedBookFile({ sourcePath: 'd:/l/doc.pdf' }, { api });
        expect(reads).toBe(1);
    });

    it('un archivo que falta da un error con su motivo', async () => {
        const api = { libraryRead: async () => ({ ok: false, code: 'ENOENT' }) };
        await expect(readLinkedBookFile({ sourcePath: 'D:\\L\\no.epub' }, { api })).rejects.toMatchObject({ code: 'ENOENT' });
    });
});

describe('carryIgnoredPaths', () => {
    it('lleva los libros quitados a mano a la misma ruta dentro de la carpeta nueva', () => {
        forgetFolderLists();
        ignoreLinkedPaths(['C:\\Libros\\sub\\quijote.txt', 'C:\\Libros2\\otro.epub', 'D:\\fuera.epub']);
        expect(carryIgnoredPaths('C:\\Libros', 'E:\\Copia\\')).toEqual(['E:\\Copia\\sub\\quijote.txt']);
        forgetFolderLists();
    });
});
