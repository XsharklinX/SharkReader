import { useState, useRef, useEffect, useCallback, startTransition } from 'react';
import { saveBookToDB, saveBooksToDB } from '../db';
import { extractEpubMeta } from '../epubMeta';
import { resizeCoverDataUrl } from '../coverResize';
import {
    getBookDedupKey,
    getBookTitleDedupKey,
    updateBookInList,
    toStoredBookRecord,
} from '../bookModel';
import { buildNewBookRecord } from '../bookImportHelpers';
import { IMPORT_PATTERN, convertForImport } from '../formats/importConvert';
import { getLibraryFolder, isInsideFolder } from '../linkedLibrary';
import { getPlatformAPI } from '../platformBridge';

// B5: con una carpeta de biblioteca (que no sea de Calibre), lo que se importa
// se copia allí y el libro queda enlazado al archivo, no guardado en la app.
// Si la copia falla, el libro se guarda en la app como siempre.
async function linkToLibraryFolder(books, originals) {
    const folder = getLibraryFolder();
    const api = typeof window !== 'undefined' ? getPlatformAPI() : null;
    if (!folder?.path || folder.isCalibre || !api?.libraryAdd) return { books, failed: 0 };
    let failed = 0;
    const out = [];
    for (const book of books) {
        const original = originals.get(book.file) || book.file;
        try {
            let dest = null;
            if (original.sourcePath && isInsideFolder(folder.path, original.sourcePath)) {
                dest = original.sourcePath;
            } else {
                const res = await api.libraryAdd(folder.path, original.name, await original.arrayBuffer());
                if (!res?.ok) throw new Error(res?.msg || res?.code || 'no se pudo copiar');
                dest = res.path;
            }
            try { book.file.sourcePath = dest; } catch { /* nada */ }
            out.push({ ...book, storage: 'disk', missing: false, sourcePath: dest });
        } catch (err) {
            console.warn('[SharkReader] No se pudo copiar a la carpeta de la biblioteca:', original.name, err);
            failed += 1;
            out.push(book);
        }
    }
    return { books: out, failed };
}

// Motivo corto y humano para cada código de error que puede devolver
// main.js al leer un archivo — antes todo caía en el mismo "No se pudo leer
// el archivo" genérico sin decir por qué, obligando a adivinar o revisar el
// diagnóstico exportado.
const IMPORT_ERROR_LABELS = {
    NOT_FOUND: 'Archivo no encontrado',
    EMPTY: 'Archivo vacío',
    EACCES: 'Sin permisos para leerlo',
    EPERM: 'Sin permisos para leerlo',
    EISDIR: 'Es una carpeta, no un archivo',
    UNREADABLE: 'No se pudo leer',
    CONVERSION: 'No se pudo convertir',
};

export const describeImportErrorCode = (code) => IMPORT_ERROR_LABELS[code] || 'No se pudo importar';

export function useBookImport({
    setBooks,
    bookDedupKeysRef,
    bookTitleDedupKeysRef,
    fileInputRef,
    folderInputRef,
    showNoticeToast,
    view,
    t,
    externalCatalogState,
    setExternalCatalogState,
    bookPayloadsToFiles,
    recordImportEvent,
    booksRef,
    openFromSystemRef,
}) {
    const [isDragging, setIsDragging] = useState(false);
    const [folderImport, setFolderImport] = useState(null);
    const [failedImportRetryQueue, setFailedImportRetryQueue] = useState([]);

    const folderImportQueueRef = useRef([]);
    const folderImportProcessingRef = useRef(false);
    const activeFolderImportIdRef = useRef(null);
    const cancelFolderImportRef = useRef(false);
    const overlayDismissTimerRef = useRef(null);

    const resolveImportEntryToFile = useCallback(async (entry) => {
        if (!entry) return null;
        if (entry.dataBase64 || entry.data) {
            return bookPayloadsToFiles([entry])[0] || null;
        }
        if (!entry.path || !getPlatformAPI()?.readBookFile) return null;
        const payload = await getPlatformAPI().readBookFile(entry.path);
        if (payload?.__importError) {
            const err = new Error(describeImportErrorCode(payload.code));
            err.code = payload.code;
            throw err;
        }
        return payload ? (bookPayloadsToFiles([payload])[0] || null) : null;
    }, [bookPayloadsToFiles]);

    const yieldToUi = useCallback(() => new Promise(resolve => setTimeout(resolve, 0)), []);

    const beginFolderImportSession = useCallback((session, folderName = 'Carpeta') => {
        if (!session?.sessionId) return false;
        if (activeFolderImportIdRef.current && activeFolderImportIdRef.current !== session.sessionId) {
            getPlatformAPI()?.cancelFolderImport?.(session.sessionId).catch(() => {});
            return false;
        }
        activeFolderImportIdRef.current = session.sessionId;
        cancelFolderImportRef.current = false;
        folderImportQueueRef.current = [];
        folderImportProcessingRef.current = false;
        setFolderImport({
            sessionId: session.sessionId,
            folderName: session.folderName || folderName,
            phase: 'scanning',
            discovered: 0,
            total: 0,
            imported: 0,
            metadataProcessed: 0,
            addedCount: 0,
            skippedDuplicates: 0,
            failedFiles: [],
            currentName: '',
            scanFinished: false,
            isCancelling: false,
        });
        return true;
    }, []);

    const processFiles = useCallback(async (files, options = {}) => {
        const importable = files.filter(f => IMPORT_PATTERN.test(f.name));
        if (!importable.length) { showNoticeToast('Ese formato no se puede abrir. Se admiten EPUB, PDF, MOBI, AZW3, FB2, TXT, Word y cómics CBZ/CBR.', 'warning'); return; }
        // B3: MOBI, AZW3, FB2, TXT, Markdown y Word se convierten a EPUB; CBR a CBZ.
        const valid = [];
        const originals = new Map();
        const conversionFailures = [];
        for (const original of importable) {
            if (options.shouldContinue && !options.shouldContinue()) break;
            try {
                const { file: converted, converted: changed } = await convertForImport(original);
                if (changed && original.sourcePath) converted.sourcePath = original.sourcePath;
                valid.push(converted);
                originals.set(converted, original);
            } catch (err) {
                conversionFailures.push(`«${original.name}»: ${err?.message || 'no se pudo leer'}`);
                options.onFileSkipped?.(original, 'CONVERSION');
            }
        }
        if (conversionFailures.length) {
            showNoticeToast(conversionFailures.length === 1
                ? `No se pudo abrir ${conversionFailures[0]}`
                : `${conversionFailures.length} archivos no se pudieron abrir. ${conversionFailures[0]}`, 'warning');
        }
        if (!valid.length) return { added: 0, skipped: conversionFailures.length };
        if (options.shouldContinue && !options.shouldContinue()) {
            return { added: 0, skipped: 0, cancelled: true };
        }

        const existingKeys = new Set(bookDedupKeysRef.current);
        const existingTitleKeys = new Set(bookTitleDedupKeysRef.current);
        const seenKeys = new Set();
        const seenTitleKeys = new Set();
        const duplicateNames = [];
        const uniqueValid = [];

        for (const file of valid) {
            const dedupKey = getBookDedupKey(file);
            const titleDedupKey = getBookTitleDedupKey(file);
            if (
                existingKeys.has(dedupKey) ||
                existingTitleKeys.has(titleDedupKey) ||
                seenKeys.has(dedupKey) ||
                seenTitleKeys.has(titleDedupKey)
            ) {
                duplicateNames.push(file.name);
                continue;
            }
            seenKeys.add(dedupKey);
            seenTitleKeys.add(titleDedupKey);
            uniqueValid.push(file);
        }

        if (!uniqueValid.length) {
            if (duplicateNames.length && !options.silentDuplicates) {
                showNoticeToast(`${duplicateNames.length} libro(s) duplicado(s) omitidos.`, 'warning');
            }
            valid.forEach(file => options.onFileSkipped?.(file, 'duplicate'));
            return { added: 0, skipped: duplicateNames.length, duplicates: duplicateNames };
        }

        const raceTimeout = (promise, ms, fallback = null) =>
            Promise.race([
                Promise.resolve(promise).catch((err) => {
                    console.error('[SharkReader] Error extrayendo metadata EPUB:', err);
                    return fallback;
                }),
                new Promise(r => setTimeout(() => r(fallback), ms))
            ]);

        const unknownAuthor = t.unknownAuthor || 'Autor desconocido';
        const linked = await linkToLibraryFolder(
            uniqueValid.map(file => buildNewBookRecord(file, { unknownAuthorLabel: unknownAuthor })),
            originals,
        );
        const newBooks = linked.books;
        if (linked.failed) {
            showNoticeToast(`${linked.failed} ${linked.failed === 1 ? 'libro no se pudo copiar' : 'libros no se pudieron copiar'} a tu carpeta; se ${linked.failed === 1 ? 'guardó' : 'guardaron'} en la app.`, 'warning');
        }

        newBooks.forEach(book => {
            bookDedupKeysRef.current.add(getBookDedupKey(book));
            bookTitleDedupKeysRef.current.add(getBookTitleDedupKey(book));
        });

        setBooks(prev => [...prev, ...newBooks]);

        if (duplicateNames.length && !options.silentDuplicates) {
            console.warn('[SharkReader] Se omitieron libros duplicados:', duplicateNames);
            showNoticeToast(`${duplicateNames.length} libro(s) duplicado(s) omitidos.`, 'warning');
        }

        const metadataTask = (async () => {
            for (const book of newBooks) {
                if (options.shouldContinue && !options.shouldContinue()) break;

                await saveBookToDB(toStoredBookRecord(book));
                if (options.shouldContinue && !options.shouldContinue()) break;
                let metadataNotified = false;
                const notifyMetadataProcessed = (result = null) => {
                    if (metadataNotified) return;
                    metadataNotified = true;
                    options.onMetadataProcessed?.(book, result);
                };

                if (book.type === 'comic') {
                    // Portada del cómic: su primera página.
                    try {
                        const { comicFirstPage } = await import('../formats/comics.js');
                        const first = await comicFirstPage(book.file);
                        if (first) {
                            const dataUrl = await new Promise((resolve, reject) => {
                                const reader = new FileReader();
                                reader.onload = () => resolve(reader.result);
                                reader.onerror = reject;
                                reader.readAsDataURL(first);
                            });
                            const cover = await resizeCoverDataUrl(dataUrl);
                            const updated = { coverBase64: cover, coverUrl: cover, metadataUpdatedAt: Date.now(), updatedAt: Date.now() };
                            startTransition(() => { setBooks(prev => updateBookInList(prev, book.id, updated)); });
                            await saveBookToDB(toStoredBookRecord({ ...book, ...updated }, {}, { includeFile: false }));
                            notifyMetadataProcessed(updated);
                        }
                    } catch (err) {
                        console.warn('[SharkReader] Sin portada para el cómic:', book.name, err);
                    }
                    notifyMetadataProcessed(null);
                    await yieldToUi();
                    continue;
                }
                if (book.type !== 'epub') {
                    notifyMetadataProcessed(null);
                    await yieldToUi();
                    continue;
                }

                try {
                    let meta = book.file.nativeMeta || null;
                    if (!meta) {
                        meta = await raceTimeout(extractEpubMeta(book.file), 15000, null);
                    }
                    if (!meta) {
                        notifyMetadataProcessed(null);
                        await yieldToUi();
                        continue;
                    }
                    if (options.shouldContinue && !options.shouldContinue()) break;

                    const title = (meta.title || '').trim() || book.originalTitle;
                    const creator = (meta.creator || '').trim() || book.originalAuthor;
                    // La portada llega a resolución original (a veces 1-2MB) tanto desde
                    // extractEpubMeta como desde nativeMeta (importación de carpeta) — se
                    // reduce a tamaño de miniatura aquí, único punto por el que pasan ambas
                    // rutas, para no cargar cientos de MB en memoria con bibliotecas grandes.
                    const resizedCover = meta.coverBase64 ? await resizeCoverDataUrl(meta.coverBase64) : null;
                    const updated = {
                        name: title,
                        author: creator,
                        originalTitle: title,
                        originalAuthor: creator,
                        coverBase64: resizedCover,
                        coverUrl: resizedCover,
                        description: meta.description || '',
                        publisher: meta.publisher || '',
                        tags: meta.subject || '',
                        metadataUpdatedAt: Date.now(),
                        updatedAt: Date.now(),
                    };

                    startTransition(() => {
                        setBooks(prev => updateBookInList(prev, book.id, updated));
                    });
                    await saveBookToDB(toStoredBookRecord({ ...book, ...updated }, {}, { includeFile: false }));
                    if (options.shouldContinue && !options.shouldContinue()) break;
                    notifyMetadataProcessed(updated);
                } catch (err) {
                    console.error('[SharkReader] Error finalizando metadata del libro:', book.name, err);
                    notifyMetadataProcessed(null);
                }

                await yieldToUi();
            }
        })();

        if (options.awaitMetadata) {
            await metadataTask;
        } else {
            metadataTask.catch(err => console.error('[SharkReader] Error procesando metadata en segundo plano:', err));
        }
        return { added: newBooks.length, skipped: duplicateNames.length, duplicates: duplicateNames, books: newBooks };
    }, [bookDedupKeysRef, bookTitleDedupKeysRef, setBooks, showNoticeToast, t, yieldToUi]);

    const finishFolderImportOverlay = useCallback((updater) => {
        setFolderImport(prev => {
            if (!prev) return prev;
            const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
            if (!next) return next;
            if (next.phase === 'done' || next.phase === 'cancelled' || next.phase === 'error' || next.phase === 'empty') {
                activeFolderImportIdRef.current = null;
                if (next.phase === 'done') {
                    recordImportEvent?.({
                        folderName: next.folderName || 'Importación',
                        addedCount: next.addedCount || 0,
                        failedCount: (next.failedFiles || []).length,
                        skippedDuplicates: next.skippedDuplicates || 0,
                    });
                }
                if (next.phase === 'done' && (next.failedFiles || []).length > 0) {
                    setFailedImportRetryQueue(next.failedFiles || []);
                    return next;
                }
                // 'error' no se autodescarta: el detalle puede ser el único diagnóstico
                // disponible y 1-2s no alcanza para leerlo — el usuario lo cierra cuando
                // quiera con el botón "Cerrar" (igual que el resto de fases terminales).
                if (next.phase !== 'error') {
                    clearTimeout(overlayDismissTimerRef.current);
                    overlayDismissTimerRef.current = setTimeout(() => {
                        setFolderImport(current => current?.sessionId === next.sessionId ? null : current);
                        overlayDismissTimerRef.current = null;
                    }, next.phase === 'done' ? 1400 : 1800);
                }
            }
            return next;
        });
    }, []);

    const clearImportRuntime = useCallback(() => {
        const sessionId = activeFolderImportIdRef.current;
        cancelFolderImportRef.current = true;
        folderImportQueueRef.current = [];
        folderImportProcessingRef.current = false;
        activeFolderImportIdRef.current = null;
        clearTimeout(overlayDismissTimerRef.current);
        overlayDismissTimerRef.current = null;
        if (sessionId && getPlatformAPI()?.cancelFolderImport) {
            getPlatformAPI().cancelFolderImport(sessionId).catch(() => {});
        }
    }, []);

    const resetImportState = useCallback(() => {
        clearImportRuntime();
        setFolderImport(null);
        setFailedImportRetryQueue([]);
    }, [clearImportRuntime]);

    const pumpFolderImportQueue = useCallback(async () => {
        if (folderImportProcessingRef.current) return;
        folderImportProcessingRef.current = true;

        try {
            while (folderImportQueueRef.current.length) {
                if (cancelFolderImportRef.current) {
                    folderImportQueueRef.current = [];
                    break;
                }

                const nextBatch = folderImportQueueRef.current.shift();
                if (!nextBatch) continue;

                const entries = nextBatch.batch || [];
                const CHUNK_SIZE = 4;
                for (let idx = 0; idx < entries.length; idx += CHUNK_SIZE) {
                    if (cancelFolderImportRef.current) {
                        folderImportQueueRef.current = [];
                        break;
                    }

                    const slice = entries.slice(idx, idx + CHUNK_SIZE);
                    const resolved = await Promise.all(
                        slice.map(async (entry) => {
                            try {
                                const file = await resolveImportEntryToFile(entry);
                                return { entry, file, errorMsg: null };
                            } catch (err) {
                                console.error('[SharkReader] No se pudo leer el archivo de la cola de importacion:', entry?.path || entry?.name, err);
                                return { entry, file: null, errorMsg: err?.message || null };
                            }
                        })
                    );

                    const failedSlice = resolved.filter(r => !r.file);
                    if (failedSlice.length) {
                        finishFolderImportOverlay(prev => {
                            if (!prev || prev.sessionId !== nextBatch.sessionId) return prev;
                            const metadataProcessed = Math.min(prev.total || 0, (prev.metadataProcessed || 0) + failedSlice.length);
                            const newFailures = failedSlice.map(({ entry, errorMsg }) => ({
                                name: entry?.name || entry?.path || 'Archivo desconocido',
                                path: entry?.path || null,
                                reason: errorMsg || 'No se pudo leer el archivo',
                            }));
                            const readyForDone = prev.scanFinished && metadataProcessed >= (prev.total || 0) && folderImportQueueRef.current.length === 0;
                            return {
                                ...prev,
                                metadataProcessed,
                                failedFiles: [...(prev.failedFiles || []), ...newFailures],
                                phase: readyForDone ? 'done' : (prev.scanFinished ? 'metadata' : prev.phase),
                            };
                        });
                    }

                    const validFiles = resolved.filter(r => r.file).map(r => r.file);
                    if (!validFiles.length) {
                        await yieldToUi();
                        continue;
                    }

                    await processFiles(validFiles, {
                        awaitMetadata: true,
                        shouldContinue: () => (
                            !cancelFolderImportRef.current &&
                            activeFolderImportIdRef.current === nextBatch.sessionId
                        ),
                        onFileSkipped: (_, reason) => {
                            // Un archivo que no se pudo convertir también cuenta como
                            // procesado: si no, la barra de la carpeta no llegaría al final.
                            if (reason !== 'duplicate' && reason !== 'CONVERSION') return;
                            finishFolderImportOverlay(prev => {
                                if (!prev || prev.sessionId !== nextBatch.sessionId) return prev;
                                const metadataProcessed = Math.min(prev.total || 0, (prev.metadataProcessed || 0) + 1);
                                const skippedDuplicates = (prev.skippedDuplicates || 0) + (reason === 'duplicate' ? 1 : 0);
                                const readyForDone = prev.scanFinished && metadataProcessed >= (prev.total || 0) && folderImportQueueRef.current.length === 0;
                                return {
                                    ...prev,
                                    metadataProcessed,
                                    skippedDuplicates,
                                    phase: readyForDone ? 'done' : (prev.scanFinished ? 'metadata' : prev.phase),
                                };
                            });
                        },
                        onMetadataProcessed: () => {
                            finishFolderImportOverlay(prev => {
                                if (!prev || prev.sessionId !== nextBatch.sessionId) return prev;
                                const metadataProcessed = Math.min(prev.total || 0, (prev.metadataProcessed || 0) + 1);
                                const addedCount = Math.min(prev.total || 0, (prev.addedCount || 0) + 1);
                                const readyForDone = prev.scanFinished && metadataProcessed >= (prev.total || 0) && folderImportQueueRef.current.length === 0;
                                return {
                                    ...prev,
                                    metadataProcessed,
                                    addedCount,
                                    phase: readyForDone ? 'done' : (prev.scanFinished ? 'metadata' : prev.phase),
                                };
                            });
                        }
                    });

                    await yieldToUi();
                }
            }
        } finally {
            folderImportProcessingRef.current = false;
            if (cancelFolderImportRef.current) {
                finishFolderImportOverlay(prev => {
                    if (!prev) return prev;
                    return { ...prev, phase: 'cancelled', scanFinished: true };
                });
            }
        }
    }, [finishFolderImportOverlay, processFiles, resolveImportEntryToFile, yieldToUi]);

    const cancelActiveFolderImport = useCallback(async () => {
        const sessionId = activeFolderImportIdRef.current;
        if (!sessionId) return;

        cancelFolderImportRef.current = true;
        folderImportQueueRef.current = [];
        activeFolderImportIdRef.current = null;
        setFolderImport(prev => prev && prev.sessionId === sessionId ? { ...prev, isCancelling: true } : prev);
        finishFolderImportOverlay(prev => prev && prev.sessionId === sessionId ? {
            ...prev,
            phase: 'cancelled',
            scanFinished: true,
            isCancelling: false,
        } : prev);

        if (getPlatformAPI()?.cancelFolderImport) {
            try {
                await getPlatformAPI().cancelFolderImport(sessionId);
            } catch (error) {
                console.warn('[SharkReader] No se pudo cancelar la importacion en main process:', error);
            }
        }
    }, [finishFolderImportOverlay]);

    const retryFailedFolderImports = useCallback(async () => {
        const retryable = failedImportRetryQueue.filter(item => item?.path);
        if (!retryable.length) {
            setFolderImport(null);
            setFailedImportRetryQueue([]);
            return;
        }

        const retrySessionId = `retry-import-${Date.now()}`;
        activeFolderImportIdRef.current = retrySessionId;
        cancelFolderImportRef.current = false;
        setFolderImport({
            sessionId: retrySessionId,
            folderName: 'Reintento',
            phase: 'metadata',
            discovered: retryable.length,
            total: retryable.length,
            imported: 0,
            metadataProcessed: 0,
            addedCount: 0,
            skippedDuplicates: 0,
            failedFiles: [],
            currentName: '',
            scanFinished: true,
            isCancelling: false,
        });

        let processed = 0;
        const failures = [];
        for (const entry of retryable) {
            if (cancelFolderImportRef.current) break;
            try {
                const file = await resolveImportEntryToFile(entry);
                if (!file) throw new Error('No se pudo leer el archivo');
                await processFiles([file], {
                    awaitMetadata: true,
                    shouldContinue: () => (
                        !cancelFolderImportRef.current &&
                        activeFolderImportIdRef.current === retrySessionId
                    ),
                    onFileSkipped: (_, reason) => {
                        if (reason !== 'duplicate') return;
                        setFolderImport(prev => prev?.sessionId === retrySessionId ? {
                            ...prev,
                            skippedDuplicates: (prev.skippedDuplicates || 0) + 1,
                        } : prev);
                    },
                    onMetadataProcessed: () => {},
                });
            } catch (error) {
                failures.push({ ...entry, reason: error.message || 'No se pudo importar' });
            } finally {
                processed += 1;
                setFolderImport(prev => prev?.sessionId === retrySessionId ? {
                    ...prev,
                    imported: processed,
                    metadataProcessed: processed,
                    addedCount: Math.max(0, processed - failures.length - (prev.skippedDuplicates || 0)),
                    failedFiles: failures,
                } : prev);
                await yieldToUi();
            }
        }

        setFailedImportRetryQueue(failures);
        finishFolderImportOverlay(prev => prev?.sessionId === retrySessionId ? {
            ...prev,
            phase: cancelFolderImportRef.current ? 'cancelled' : 'done',
            failedFiles: failures,
            scanFinished: true,
        } : prev);
    }, [failedImportRetryQueue, finishFolderImportOverlay, processFiles, resolveImportEntryToFile, yieldToUi]);

    // Folder import progress IPC handlers
    useEffect(() => {
        if (!getPlatformAPI()?.onFolderImportProgress) return;

        const handleProgress = (payload) => {
            if (!payload?.sessionId) return;
            if (activeFolderImportIdRef.current && activeFolderImportIdRef.current !== payload.sessionId) return;

            finishFolderImportOverlay(prev => {
                if (!prev || prev.sessionId !== payload.sessionId) return prev;
                const total = payload.total ?? prev.total ?? 0;
                const imported = payload.imported ?? prev.imported ?? 0;
                let phase = payload.phase || prev.phase;

                if (prev.scanFinished && phase === 'importing' && imported >= total && total > 0) {
                    phase = 'metadata';
                }

                return {
                    ...prev,
                    phase,
                    discovered: payload.discovered ?? prev.discovered ?? 0,
                    total,
                    imported,
                    currentName: payload.currentName || prev.currentName || '',
                };
            });
        };

        const handleBatch = (payload) => {
            if (!payload?.sessionId || !Array.isArray(payload.batch)) return;
            if (activeFolderImportIdRef.current !== payload.sessionId) return;

            folderImportQueueRef.current.push(payload);
            pumpFolderImportQueue().catch((err) => {
                finishFolderImportOverlay(prev => prev && prev.sessionId === payload.sessionId ? {
                    ...prev,
                    phase: 'error',
                    error: err.message,
                } : prev);
            });
        };

        const handleDone = (payload) => {
            if (!payload?.sessionId) return;
            if (activeFolderImportIdRef.current !== payload.sessionId) return;

            finishFolderImportOverlay(prev => {
                if (!prev || prev.sessionId !== payload.sessionId) return prev;

                const total = payload.total ?? prev.total ?? 0;
                const imported = payload.imported ?? prev.imported ?? 0;
                const metadataProcessed = Math.min(prev.metadataProcessed || 0, total);

                if (payload.error) {
                    return {
                        ...prev,
                        phase: 'error',
                        total,
                        imported,
                        scanFinished: true,
                        error: payload.error,
                        failedFiles: [
                            ...(prev.failedFiles || []),
                            { name: prev.folderName || 'Importación', path: null, reason: payload.error },
                        ],
                    };
                }

                if (payload.cancelled) {
                    return { ...prev, phase: 'cancelled', total, imported, scanFinished: true };
                }

                if (total === 0) {
                    return { ...prev, phase: 'empty', total: 0, imported: 0, scanFinished: true };
                }

                const done = metadataProcessed >= total && folderImportQueueRef.current.length === 0 && !folderImportProcessingRef.current;
                return { ...prev, phase: done ? 'done' : 'metadata', total, imported, scanFinished: true };
            });
        };

        const progressSubscription = getPlatformAPI().onFolderImportProgress(handleProgress);
        const batchSubscription = getPlatformAPI().onFolderImportBatch(handleBatch);
        const doneSubscription = getPlatformAPI().onFolderImportDone(handleDone);

        return () => {
            getPlatformAPI().offFolderImportProgress(progressSubscription);
            getPlatformAPI().offFolderImportBatch(batchSubscription);
            getPlatformAPI().offFolderImportDone(doneSubscription);
        };
    }, [finishFolderImportOverlay, pumpFolderImportQueue]);

    // Open file from Electron file association (Windows "open with")
    useEffect(() => {
        if (!getPlatformAPI()) return;
        // B1 — abierto con doble clic desde el Explorador: si el libro no estaba, se
        // añade; en los dos casos se abre en una pestaña.
        const openFiles = async (files) => {
            const result = await processFiles(files, { silentDuplicates: true });
            const added = result?.books?.[0];
            if (added) {
                showNoticeToast(`«${added.name || files[0].name}» se añadió a tu biblioteca.`, 'success');
                openFromSystemRef?.current?.(added.id);
                return;
            }
            const key = getBookDedupKey(files[0]);
            const titleKey = getBookTitleDedupKey(files[0]);
            const existing = (booksRef?.current || []).find(b => getBookDedupKey(b) === key || getBookTitleDedupKey(b) === titleKey);
            if (existing) openFromSystemRef?.current?.(existing.id);
        };
        const handler = async (filePath) => {
            if (!filePath) return;
            try {
                if (getPlatformAPI()?.readBookFile) {
                    const payload = await getPlatformAPI().readBookFile(filePath);
                    if (payload?.__importError) {
                        showNoticeToast('No se pudo abrir ese archivo: puede que se haya movido o que esté dañado.', 'warning');
                        return;
                    }
                    const files = bookPayloadsToFiles(payload ? [payload] : []);
                    if (files.length) {
                        await openFiles(files);
                        return;
                    }
                }
                const url = filePath.startsWith('file://') ? filePath : `file:///${filePath.replace(/\\/g, '/')}`;
                const resp = await fetch(url);
                if (!resp.ok) throw new Error(`fetch failed: ${resp.status}`);
                const blob = await resp.blob();
                const file = new File([blob], filePath.split(/[\\/]/).pop(), { type: blob.type || 'application/epub+zip' });
                await openFiles([file]);
            } catch (e) {
                console.error('[SharkReader] Error abriendo archivo desde IPC:', e);
            }
        };
        const subscription = getPlatformAPI().onOpenFile(handler);
        getPlatformAPI().rendererReady?.().catch(() => {});
        return () => getPlatformAPI().offOpenFile(subscription);
    }, [processFiles, bookPayloadsToFiles, showNoticeToast, booksRef, openFromSystemRef]);

    const handleDragOver = useCallback((e) => {
        e.preventDefault();
        if (view === 'library') setIsDragging(true);
    }, [view]);

    const handleDragLeave = useCallback((e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setIsDragging(false);
    }, []);

    const handleDrop = useCallback((e) => {
        e.preventDefault();
        setIsDragging(false);
        if (view !== 'library') return;
        processFiles(Array.from(e.dataTransfer.files));
    }, [processFiles, view]);

    const openFilePicker = useCallback(async () => {
        if (getPlatformAPI()?.pickBookFiles) {
            const payloads = await getPlatformAPI().pickBookFiles();
            const files = bookPayloadsToFiles(payloads);
            if (files.length) await processFiles(files);
            return;
        }
        if (!fileInputRef.current) return;
        fileInputRef.current.value = '';
        fileInputRef.current.click();
    }, [bookPayloadsToFiles, fileInputRef, processFiles]);

    const openFolderPicker = useCallback(async () => {
        if (getPlatformAPI()?.startFolderImport) {
            const session = await getPlatformAPI().startFolderImport();
            if (session?.sessionId && !beginFolderImportSession(session)) {
                showNoticeToast('Ya hay una importación en curso.', 'warning');
            }
            return;
        }
        if (getPlatformAPI()?.pickBookFolder) {
            const payloads = await getPlatformAPI().pickBookFolder();
            const files = bookPayloadsToFiles(payloads);
            if (files.length) await processFiles(files);
            return;
        }
        if (!folderInputRef.current) return;
        folderInputRef.current.value = '';
        folderInputRef.current.click();
    }, [beginFolderImportSession, bookPayloadsToFiles, folderInputRef, processFiles, showNoticeToast]);

    const handleFilesUpload = useCallback(async (e) => {
        const selectedFiles = Array.from(e.target.files || []);
        try {
            await processFiles(selectedFiles);
        } catch (err) {
            console.error('[SharkReader] Error importando archivos:', err);
            showNoticeToast(t.importFailed || 'No se pudieron importar los archivos seleccionados.', 'error');
        } finally {
            e.target.value = '';
            if (fileInputRef.current) fileInputRef.current.value = '';
            if (folderInputRef.current) folderInputRef.current.value = '';
        }
    }, [fileInputRef, folderInputRef, processFiles, showNoticeToast, t.importFailed]);

    const importExternalCatalogEntry = useCallback(async (entry) => {
        if (!entry?.downloadUrl || !getPlatformAPI()?.downloadExternalBook) return;
        const confirmed = window.confirm(`Importar "${entry.title}" desde esta fuente externa?\n\nSharkReader no valida derechos de autor. Importa solo contenido propio, publico o autorizado.`);
        if (!confirmed) return;
        setExternalCatalogState(prev => ({ ...prev, importingId: entry.id, error: '' }));
        const result = await getPlatformAPI().downloadExternalBook(entry.downloadUrl, entry.title, {
            allowPrivateNetwork: !!externalCatalogState.catalog?.allowPrivateNetwork,
        });
        if (!result?.ok || !result.payload) {
            setExternalCatalogState(prev => ({ ...prev, importingId: null, error: result?.msg || 'No se pudo descargar el libro.' }));
            return;
        }
        const files = bookPayloadsToFiles([result.payload]);
        if (files.length) await processFiles(files);
        setExternalCatalogState(prev => ({ ...prev, importingId: null }));
    }, [bookPayloadsToFiles, externalCatalogState.catalog, processFiles, setExternalCatalogState]);

    useEffect(() => () => {
        clearImportRuntime();
    }, [clearImportRuntime]);

    return {
        isDragging,
        setIsDragging,
        folderImport,
        setFolderImport,
        failedImportRetryQueue,
        setFailedImportRetryQueue,
        beginFolderImportSession,
        handleDragOver,
        handleDragLeave,
        handleDrop,
        openFilePicker,
        openFolderPicker,
        handleFilesUpload,
        processFiles,
        importExternalCatalogEntry,
        cancelActiveFolderImport,
        retryFailedFolderImports,
        resetImportState,
    };
}
