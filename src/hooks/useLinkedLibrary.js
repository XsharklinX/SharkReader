// B5 · La biblioteca en una carpeta del disco: estado, «Volver a mirar»,
// leer el archivo de un libro enlazado al abrirlo y soltarlo al cerrarlo.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getBookTitleDedupKey, toStoredBookRecord, updateBookInList } from '../bookModel';
import { dropStoredBookFile, saveBookToDB, deleteBookFromDB } from '../db';
import { resizeCoverDataUrl } from '../coverResize';
import { extractEpubMeta } from '../epubMeta';
import {
    carryIgnoredPaths,
    ignoreLinkedPaths,
    getLibraryFolder,
    setLibraryFolder,
    forgetFolderLists,
    forgetRecentLinkedFiles,
    pathKey,
    isInsideFolder,
    isLinkedBook,
    needsDiskFile,
    readLinkedBookFile,
    syncLinkedLibrary,
    extOfPath,
    describeLinkedError,
} from '../linkedLibrary';
import { getPlatformAPI } from '../platformBridge';

// Formatos sin metadatos que se puedan leer sin abrir el libro: se convierten
// una vez, al encontrarlos, para sacar título, autor y portada.
const ENRICH_EXTS = new Set(['mobi', 'azw3', 'azw', 'prc', 'fb2', 'docx']);
const ENRICH_MAX_BYTES = 60 * 1024 * 1024;

const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
});

async function enrichFromFile(entry, book) {
    const ext = extOfPath(entry.path);
    if (entry.size > ENRICH_MAX_BYTES) return null;
    if (ext === 'cbz' || ext === 'cbr') {
        const file = await readLinkedBookFile(book);
        const { comicFirstPage } = await import('../formats/comics.js');
        const first = await comicFirstPage(file);
        if (!first) return null;
        const cover = await resizeCoverDataUrl(await blobToDataUrl(first));
        return { coverBase64: cover, coverUrl: cover };
    }
    if (!ENRICH_EXTS.has(ext)) return null;
    const file = await readLinkedBookFile(book);
    const meta = await extractEpubMeta(file);
    if (!meta) return null;
    const out = {};
    const title = (meta.title || '').trim();
    const author = (meta.creator || '').trim();
    if (title) { out.name = title; out.originalTitle = title; }
    if (author) { out.author = author; out.originalAuthor = author; }
    if (meta.description) out.description = meta.description;
    if (meta.publisher) out.publisher = meta.publisher;
    if (meta.subject) out.tags = meta.subject;
    if (meta.coverBase64) {
        const cover = await resizeCoverDataUrl(meta.coverBase64);
        out.coverBase64 = cover;
        out.coverUrl = cover;
    }
    return out;
}

export function useLinkedLibrary({
    books,
    booksRef,
    setBooks,
    isDbLoaded,
    isStateHydrated,
    showNoticeToast,
    t,
    openBookIds,
    readerBooks,
    onReaderFileFailed,
}) {
    const [folder, setFolderState] = useState(() => getLibraryFolder());
    const [syncing, setSyncing] = useState(null); // null | { manual: boolean }
    const [migrating, setMigrating] = useState(null); // null | { done, total }
    const syncingRef = useRef(false);
    const startupDoneRef = useRef(false);
    const loadingIdsRef = useRef(new Set());
    const failedIdsRef = useRef(new Set());
    const hasBridge = typeof window !== 'undefined' && !!getPlatformAPI()?.libraryScan;

    const saveFolder = useCallback((value) => {
        setLibraryFolder(value);
        setFolderState(value);
    }, []);

    const applyMissing = useCallback((missingIds, backIds) => {
        if (!missingIds.length && !backIds.length) return;
        const missing = new Set(missingIds);
        const back = new Set(backIds);
        // Lo que ya no está en el disco no se sirve de la copia en memoria.
        forgetRecentLinkedFiles(booksRef.current.filter(b => missing.has(b.id)).map(b => b.sourcePath));
        setBooks(prev => prev.map(book => {
            if (missing.has(book.id)) return { ...book, missing: true, file: null };
            if (back.has(book.id)) return { ...book, missing: false };
            return book;
        }));
    }, [booksRef, setBooks]);

    // Archivos que se han movido o renombrado (o la misma biblioteca en otra carpeta):
    // el libro sigue siendo el mismo, con su avance y sus notas; solo cambia la ruta.
    const applyRelinks = useCallback(async (relinks) => {
        if (!relinks?.length) return;
        const byId = new Map(relinks.map(r => [r.id, r]));
        const moved = booksRef.current.filter(b => byId.has(b.id));
        forgetRecentLinkedFiles(moved.map(b => b.sourcePath));
        const patch = (book) => {
            const r = byId.get(book.id);
            return { ...book, sourcePath: r.path, missing: false, file: null, fileSize: r.size || book.fileSize || null };
        };
        setBooks(prev => prev.map(book => (byId.has(book.id) ? patch(book) : book)));
        // Se guarda ya: si la app se cierra justo después de cambiar de carpeta,
        // el libro no se queda apuntando a la ruta vieja.
        await Promise.all(moved.map(book => saveBookToDB(toStoredBookRecord(patch(book), {}, { includeFile: false }))));
    }, [booksRef, setBooks]);

    const runSync = useCallback(async ({ manual = false, root: rootOverride, adoptRoot = null } = {}) => {
        const current = rootOverride ? { path: rootOverride } : getLibraryFolder();
        if (!current?.path || !hasBridge || syncingRef.current) return null;
        syncingRef.current = true;
        setSyncing({ manual });
        try {
            const result = await syncLinkedLibrary({
                root: current.path,
                books: booksRef.current,
                api: getPlatformAPI(),
                titleKeyOf: getBookTitleDedupKey,
                unknownAuthorLabel: t?.unknownAuthor || 'Autor desconocido',
                isManual: manual,
                adoptRoot,
                enrich: enrichFromFile,
                onAdded: async (added) => {
                    setBooks(prev => [...prev, ...added]);
                    // Se guardan ya (sin esperar al guardado diferido) para que un cierre a
                    // mitad de la exploración no las deje sin registro.
                    await Promise.all(added.map(book => saveBookToDB(toStoredBookRecord(book, {}, { includeFile: false }))));
                },
            });
            if (!result.ok) {
                if (manual || rootOverride) {
                    showNoticeToast(result.code === 'ENOENT'
                        ? 'No se encuentra la carpeta de tu biblioteca. ¿La has movido o está en un disco que no está conectado?'
                        : 'No se pudo leer la carpeta de tu biblioteca.', 'warning');
                }
                return result;
            }
            await applyRelinks(result.relinks);
            if (result.resized?.length) {
                const sizes = new Map(result.resized.map(r => [r.id, r.size]));
                setBooks(prev => prev.map(book => (sizes.has(book.id) ? { ...book, fileSize: sizes.get(book.id) } : book)));
            }
            applyMissing(result.missingIds, result.backIds);
            const latest = getLibraryFolder();
            if (latest && pathKey(latest.path) === pathKey(current.path)) {
                saveFolder({ ...latest, isCalibre: result.isCalibre, lastScan: Date.now(), found: result.found });
            }
            if (manual || result.added || result.missingIds.length) {
                const parts = [];
                if (result.added) parts.push(`${result.added} ${result.added === 1 ? 'libro nuevo' : 'libros nuevos'}`);
                if (result.relinks.length && !adoptRoot) parts.push(`${result.relinks.length} ${result.relinks.length === 1 ? 'encontrado' : 'encontrados'} en otro sitio`);
                if (result.missingIds.length) parts.push(`${result.missingIds.length} ya no ${result.missingIds.length === 1 ? 'está' : 'están'} en la carpeta`);
                if (manual && result.duplicates) parts.push(`${result.duplicates} ya ${result.duplicates === 1 ? 'estaba' : 'estaban'} guardados en la app`);
                showNoticeToast(parts.length ? `Tu carpeta: ${parts.join(', ')}.` : 'Tu carpeta está al día.', 'info');
            }
            return result;
        } catch (err) {
            console.warn('[SharkReader] No se pudo mirar la carpeta de la biblioteca:', err);
            if (manual) showNoticeToast('No se pudo leer la carpeta de tu biblioteca.', 'warning');
            return null;
        } finally {
            syncingRef.current = false;
            setSyncing(null);
        }
    }, [applyMissing, applyRelinks, booksRef, hasBridge, saveFolder, setBooks, showNoticeToast, t]);

    // Al arrancar, una vez cargada la biblioteca.
    useEffect(() => {
        if (!isDbLoaded || !isStateHydrated || startupDoneRef.current) return;
        startupDoneRef.current = true;
        if (getLibraryFolder()) runSync({ manual: false });
    }, [isDbLoaded, isStateHydrated, runSync]);

    // Abrir: leer del disco el archivo de los libros enlazados que están a la vista.
    useEffect(() => {
        (readerBooks || []).forEach((book) => {
            if (!needsDiskFile(book) || loadingIdsRef.current.has(book.id) || failedIdsRef.current.has(book.id)) return;
            loadingIdsRef.current.add(book.id);
            readLinkedBookFile(book)
                .then((file) => {
                    setBooks(prev => updateBookInList(prev, book.id, b => (b.file ? b : { ...b, file, missing: false })));
                })
                .catch((err) => {
                    failedIdsRef.current.add(book.id);
                    const missing = err?.code === 'ENOENT' || err?.code === 'NOT_FOUND';
                    if (missing) setBooks(prev => updateBookInList(prev, book.id, { missing: true }));
                    showNoticeToast(`«${book.name || 'Libro'}»: ${err?.message || describeLinkedError(err?.code)}.`, 'warning');
                    onReaderFileFailed?.(book.id);
                    // Se puede volver a intentar al cabo de un momento (un disco que se conecta).
                    setTimeout(() => failedIdsRef.current.delete(book.id), 3000);
                })
                .finally(() => loadingIdsRef.current.delete(book.id));
        });
    }, [readerBooks, onReaderFileFailed, setBooks, showNoticeToast]);

    // Cerrar: el archivo de un libro enlazado no se queda en memoria si ya no está abierto.
    useEffect(() => {
        const open = new Set(openBookIds || []);
        const toDrop = books.filter(book => isLinkedBook(book) && book.file && !open.has(book.id));
        if (!toDrop.length) return;
        const ids = new Set(toDrop.map(b => b.id));
        setBooks(prev => prev.map(book => (ids.has(book.id) && !open.has(book.id) ? { ...book, file: null } : book)));
    }, [books, openBookIds, setBooks]);

    // Quita de la biblioteca libros enlazados (al cambiar o dejar la carpeta). No se
    // apuntan como «quitados por ti»: eso solo lo hace borrar un libro a mano.
    const unlinkBooks = useCallback(async (gone) => {
        if (!gone.length) return 0;
        const ids = new Set(gone.map(b => b.id));
        setBooks(prev => prev.filter(book => !ids.has(book.id)));
        await Promise.all(gone.map(book => deleteBookFromDB(book.id)));
        return gone.length;
    }, [setBooks]);

    const linkedCount = books.filter(isLinkedBook).length;

    const linkFolder = useCallback(async (root) => {
        if (!root || !hasBridge) return;
        const previous = getLibraryFolder();
        const sameFolder = !!previous && pathKey(previous.path) === pathKey(root);
        const outside = booksRef.current.filter(book => isLinkedBook(book) && !isInsideFolder(root, book.sourcePath));
        if (outside.length && !window.confirm(`Tus ${outside.length} ${outside.length === 1 ? 'libro de la carpeta anterior se busca' : 'libros de la carpeta anterior se buscan'} en la nueva: los que estén allí conservan su avance y sus notas. Los que no estén saldrán de tu biblioteca con su avance y sus notas (los archivos siguen en el disco). ¿Seguir?`)) return;
        const scan = await getPlatformAPI().libraryScan(root);
        if (!scan?.ok) {
            showNoticeToast('No se pudo leer esa carpeta.', 'warning');
            return;
        }
        if (!sameFolder) {
            const carried = previous ? carryIgnoredPaths(previous.path, root) : [];
            forgetFolderLists();
            ignoreLinkedPaths(carried);
        }
        forgetRecentLinkedFiles();
        saveFolder({ path: root, isCalibre: !!scan.isCalibre, lastScan: null, found: scan.books.length });
        const result = await runSync({ manual: true, root, adoptRoot: previous && !sameFolder ? previous.path : null });
        if (!result?.ok) return;
        const relinked = new Set(result.relinks.map(r => r.id));
        const gone = outside.filter(book => !relinked.has(book.id));
        await unlinkBooks(gone);
        if (outside.length) {
            showNoticeToast(gone.length
                ? `${relinked.size} de tus libros estaban también en la carpeta nueva; ${gone.length} no y han salido de tu biblioteca.`
                : `Tus ${relinked.size} libros estaban también en la carpeta nueva: conservan su avance y sus notas.`, gone.length ? 'warning' : 'info');
        }
    }, [booksRef, hasBridge, runSync, saveFolder, showNoticeToast, unlinkBooks]);

    const chooseFolder = useCallback(async () => {
        if (!hasBridge) return;
        const picked = await getPlatformAPI().libraryPickFolder();
        if (picked) await linkFolder(picked);
    }, [hasBridge, linkFolder]);

    const stopUsingFolder = useCallback(async () => {
        const n = booksRef.current.filter(isLinkedBook).length;
        if (n && !window.confirm(`Los ${n} libros de la carpeta saldrán de tu biblioteca, con su avance y sus notas. Los archivos siguen en el disco. ¿Dejar de usarla?`)) return;
        await unlinkBooks(booksRef.current.filter(isLinkedBook));
        forgetFolderLists();
        forgetRecentLinkedFiles();
        saveFolder(null);
        showNoticeToast('La app ya no usa la carpeta.', 'info');
    }, [booksRef, saveFolder, showNoticeToast, unlinkBooks]);

    // «Pasar los libros que ya tienes»: cada libro guardado en la app se copia a
    // la carpeta y, solo cuando la copia está escrita y comprobada y el registro
    // guardado, se borra la copia de la app.
    const migrateStoredBooks = useCallback(async () => {
        const current = getLibraryFolder();
        if (!current?.path || current.isCalibre || !hasBridge || migrating) return;
        const pending = booksRef.current.filter(book => !isLinkedBook(book) && book.file && !book.loading);
        if (!pending.length) {
            showNoticeToast('No hay libros guardados en la app que pasar.', 'info');
            return;
        }
        if (!window.confirm(`Se copiarán ${pending.length} libros a «${current.path}» y dejarán de ocupar sitio dentro de la app. Tu avance y tus notas no cambian. ¿Seguir?`)) return;
        let moved = 0;
        const failed = [];
        setMigrating({ done: 0, total: pending.length });
        for (const book of pending) {
            try {
                const name = book.file.name || `${book.name || 'libro'}.${book.type === 'pdf' ? 'pdf' : book.type === 'comic' ? 'cbz' : 'epub'}`;
                const res = await getPlatformAPI().libraryAdd(current.path, name, await book.file.arrayBuffer());
                if (!res?.ok) throw new Error(res?.msg || 'no se pudo copiar');
                const updated = { ...book, storage: 'disk', sourcePath: res.path, missing: false };
                const saved = await saveBookToDB(toStoredBookRecord(updated, {}, { includeFile: false }));
                if (!saved) throw new Error('no se pudo guardar el registro');
                try { book.file.sourcePath = res.path; } catch { /* nada */ }
                setBooks(prev => updateBookInList(prev, book.id, { storage: 'disk', sourcePath: res.path, missing: false }));
                await dropStoredBookFile(book.id);
                moved += 1;
            } catch (err) {
                failed.push(`«${book.name || 'Libro'}»: ${err?.message || 'error'}`);
            }
            setMigrating({ done: moved + failed.length, total: pending.length });
        }
        setMigrating(null);
        showNoticeToast(failed.length
            ? `${moved} libros pasados a la carpeta; ${failed.length} no (${failed[0]}).`
            : `${moved} libros pasados a la carpeta.`, failed.length ? 'warning' : 'info');
    }, [booksRef, hasBridge, migrating, setBooks, showNoticeToast]);

    const findCalibre = useCallback(async () => {
        if (!getPlatformAPI()?.libraryFindCalibre) return null;
        try { return await getPlatformAPI().libraryFindCalibre(); } catch { return null; }
    }, []);

    const showInFolder = useCallback((book) => {
        if (book?.sourcePath) getPlatformAPI()?.libraryShowFile?.(book.sourcePath);
    }, []);

    return {
        hasBridge,
        folder,
        syncing,
        migrating,
        linkedCount,
        storedCount: books.filter(book => !isLinkedBook(book) && book.file).length,
        missingCount: books.filter(book => isLinkedBook(book) && book.missing).length,
        rescan: () => runSync({ manual: true }),
        chooseFolder,
        linkFolder,
        stopUsingFolder,
        migrateStoredBooks,
        findCalibre,
        showInFolder,
    };
}
