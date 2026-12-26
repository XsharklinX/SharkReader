import { useState, useCallback } from 'react';
import JSZip from 'jszip';
import { saveBooksToDB, saveAppData, saveSetting, loadFilesFromDB, deleteBookFromDB } from '../db';
import { migrateWorkshopData } from '../workshopModules';
import { applyImportedBookData, stripBookFilesForExport, toStoredBookRecord } from '../bookModel';
import { buildPortableBackup, isBookDeletedByTombstone, mergeAchievements } from '../backupMerge';
import { validateBackupData } from '../backupValidation';
import { sha256Hex } from '../checksum';
import { computeBackupDiff } from '../backupDiff';
import { clearDiagnosticEntries, getDiagnosticEntries } from '../diagnostics';
import { localDateKey } from '../localDate';

function downloadJsonBackup(data, fileNamePrefix) {
    const fileName = `${fileNamePrefix}_${localDateKey()}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    return fileName;
}

export function useBackupManager({
    books,
    booksRef,
    setBooks,
    deletedBookTombstones,
    setDeletedBookTombstones,
    customCategories,
    setCustomCategories,
    manualCollections,
    setManualCollections,
    stats,
    setStats,
    userProfile,
    setUserProfile,
    addons,
    setAddons,
    addonConfig,
    setAddonConfig,
    externalSources,
    setExternalSources,
    achievements,
    setAchievements,
    settingsUpdatedAt,
    setSettingsUpdatedAt,
    tabsLength,
    view,
    processFiles,
    recordBackupEvent,
    showNoticeToast,
}) {
    const [pendingImport, setPendingImport] = useState(null);
    const [importBusy, setImportBusy] = useState(false);

    const downloadBlob = useCallback((blob, filename) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 500);
    }, []);

    const exportAllData = useCallback(() => {
        if (!userProfile) {
            showNoticeToast('Crea tu perfil antes de exportar.', 'warning');
            return;
        }
        const data = buildPortableBackup({
            books: books.filter(b => !b.loading).map(stripBookFilesForExport),
            deletedBooks: deletedBookTombstones,
            categories: customCategories,
            collections: manualCollections,
            stats,
            user: userProfile || {},
            workshop: migrateWorkshopData({ addons, addonConfig, externalSources }),
            achievements,
            settingsUpdatedAt,
        });
        const fileName = downloadJsonBackup(data, 'SharkReader_Backup');
        recordBackupEvent({ type: 'export-json', fileName, bookCount: (data.books || []).length });
    }, [
        userProfile, books, deletedBookTombstones, customCategories, manualCollections,
        stats, addons, addonConfig, externalSources, achievements, settingsUpdatedAt,
        recordBackupEvent, showNoticeToast,
    ]);

    const exportLibraryOnly = useCallback(() => {
        const data = buildPortableBackup({
            books: booksRef.current.filter(b => !b.loading).map(stripBookFilesForExport),
            deletedBooks: deletedBookTombstones,
        });
        const fileName = downloadJsonBackup(data, 'SharkReader_Biblioteca');
        recordBackupEvent({ type: 'export-library', fileName, bookCount: (data.books || []).length });
    }, [booksRef, deletedBookTombstones, recordBackupEvent]);

    const exportSettingsOnly = useCallback(() => {
        const data = buildPortableBackup({
            books: undefined,
            categories: customCategories,
            collections: manualCollections,
            workshop: migrateWorkshopData({ addons, addonConfig, externalSources }),
            settingsUpdatedAt,
        });
        const fileName = downloadJsonBackup(data, 'SharkReader_Ajustes');
        recordBackupEvent({ type: 'export-settings', fileName });
    }, [addonConfig, addons, customCategories, externalSources, manualCollections, recordBackupEvent, settingsUpdatedAt]);

    const exportDiagnostics = useCallback(() => {
        const payload = {
            app: 'SharkReader',
            exportedAt: new Date().toISOString(),
            // eslint-disable-next-line no-undef
            version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
            userAgent: navigator.userAgent,
            diagnostics: getDiagnosticEntries(),
            snapshot: {
                books: booksRef.current?.length || 0,
                tabs: tabsLength,
                view,
                addons,
                workshop: migrateWorkshopData({ addons, addonConfig, externalSources }),
            },
        };
        downloadBlob(
            new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
            `SharkReader_Diagnostico_${localDateKey()}.json`
        );
    }, [addonConfig, addons, booksRef, downloadBlob, externalSources, tabsLength, view]);

    const clearDiagnostics = useCallback(() => {
        clearDiagnosticEntries();
        showNoticeToast('Diagnóstico limpiado.', 'info');
    }, [showNoticeToast]);

    const exportZipBackup = useCallback(async (includeFiles = false) => {
        const backup = buildPortableBackup({
            books: booksRef.current.filter(b => !b.loading).map(stripBookFilesForExport),
            deletedBooks: deletedBookTombstones,
            categories: customCategories,
            collections: manualCollections,
            stats,
            user: userProfile || {},
            workshop: migrateWorkshopData({ addons, addonConfig, externalSources }),
            achievements,
            settingsUpdatedAt,
        });

        const zip = new JSZip();
        const manifestJson = JSON.stringify(backup, null, 2);
        zip.file('sharkreader-backup.json', manifestJson);
        zip.file('books-metadata.json', JSON.stringify(backup.books || [], null, 2));
        zip.file('progress-and-stats.json', JSON.stringify({
            stats,
            books: (backup.books || []).map(book => ({
                id: book.id,
                title: book.customTitle || book.originalTitle || book.name,
                progress: book.progress || 0,
                lastLocation: book.lastLocation || null,
                readingMinutes: book.readingMinutes || 0,
                progressUpdatedAt: book.progressUpdatedAt || book.updatedAt || null,
            })),
        }, null, 2));
        zip.file('settings-workshop.json', JSON.stringify({
            categories: customCategories,
            collections: manualCollections,
            workshop: backup.workshop,
            externalSources,
        }, null, 2));
        zip.file('achievements.json', JSON.stringify(backup.achievements || {}, null, 2));
        zip.file('diagnostics.json', JSON.stringify(getDiagnosticEntries(), null, 2));
        zip.file('checksums.json', JSON.stringify({
            algorithm: 'sha256',
            'sharkreader-backup.json': await sha256Hex(manifestJson),
        }, null, 2));

        let includedFileCount = 0;
        if (includeFiles) {
            try {
                const fileRecords = await loadFilesFromDB();
                const booksById2 = new Map(booksRef.current.map(b => [b.id, b]));
                fileRecords.forEach(record => {
                    const book = booksById2.get(record?.id);
                    if (!record?.file || !book) return;
                    const rawName = record.file.name || `${book.name || 'libro'}.${book.type || 'epub'}`;
                    const safeName = rawName.replace(/[<>:"/\\|?*]/g, '_').slice(0, 120);
                    zip.file(`books/${book.id}__${safeName}`, record.file);
                    includedFileCount += 1;
                });
            } catch (err) {
                console.warn('[SharkReader] No se pudieron incluir los archivos en el backup:', err);
            }
        }
        zip.file('README.txt', [
            'SharkReader backup ZIP',
            `Exportado: ${new Date().toISOString()}`,
            '',
            'Este ZIP contiene datos de biblioteca, metadata, progreso, configuración y diagnóstico.',
            includeFiles
                ? `Incluye ${includedFileCount} archivo(s) EPUB/PDF en la carpeta books/ para restauración completa.`
                : 'No incluye archivos EPUB/PDF completos para evitar duplicar contenido protegido.',
            '',
            'Para restaurar: Ajustes -> Datos -> Importar backup y selecciona este ZIP.',
        ].join('\n'));

        const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
        const fileName = `SharkReader_Backup${includeFiles ? '_Completo' : ''}_${localDateKey()}.zip`;
        downloadBlob(blob, fileName);
        recordBackupEvent({ type: 'export-zip', fileName, bookCount: (backup.books || []).length, includeFiles });
    }, [
        addonConfig, addons, achievements, booksRef, customCategories, deletedBookTombstones,
        downloadBlob, externalSources, manualCollections, recordBackupEvent, settingsUpdatedAt,
        stats, userProfile,
    ]);

    const applyBackupObject = useCallback(async (rawBackup, validationResult = null) => {
        const { backup: d, warnings } = validationResult || validateBackupData(rawBackup);
        const writes = [];
        const effectiveDeletedBooks = await new Promise(resolve => {
            setDeletedBookTombstones(prev => {
                if (!d.deletedBooks) {
                    resolve(prev);
                    return prev;
                }
                const next = { ...prev };
                Object.entries(d.deletedBooks).forEach(([bookId, timestamp]) => {
                    next[bookId] = Math.max(Number(next[bookId] || 0), Number(timestamp || 0));
                });
                resolve(next);
                return next;
            });
        });
        if (d.deletedBooks) {
            writes.push(saveAppData('deletedBookTombstones', effectiveDeletedBooks));
        }

        if (Array.isArray(d.books) || d.meta || d.deletedBooks) {
            const nextBooks = await new Promise(resolve => {
                setBooks(prev => {
                    let mergedBooks = prev;
                    if (Array.isArray(d.books)) {
                        const byId = new Map(d.books.filter(book => book?.id).map(book => [book.id, book]));
                        const bySourcePath = new Map(d.books.filter(book => book?.sourcePath).map(book => [book.sourcePath, book]));
                        const byLegacyKey = new Map(d.books.map(book => [`${book.originalTitle || ''}|${book.originalAuthor || ''}`, book]));
                        mergedBooks = prev.map(book => {
                            const imported = byId.get(book.id)
                                || (book.sourcePath ? bySourcePath.get(book.sourcePath) : null)
                                || byLegacyKey.get(`${book.originalTitle || ''}|${book.originalAuthor || ''}`);
                            return applyImportedBookData(book, imported);
                        });
                    } else if (d.meta) {
                        mergedBooks = prev.map(book => applyImportedBookData(book, d.meta[`${book.originalTitle || ''}|${book.originalAuthor || ''}`]));
                    }
                    mergedBooks = mergedBooks.filter(book => !isBookDeletedByTombstone(book, effectiveDeletedBooks));
                    resolve(mergedBooks);
                    return mergedBooks;
                });
            });
            const liveIds = new Set(nextBooks.map(book => book.id));
            const deletedIds = booksRef.current
                .filter(book => !liveIds.has(book.id))
                .map(book => book.id);
            if (deletedIds.length) {
                writes.push(Promise.all(deletedIds.map(deleteBookFromDB)).then(() => true));
            }
            writes.push(saveBooksToDB(nextBooks.filter(book => !book.loading).map(book =>
                toStoredBookRecord(book, {}, { includeFile: false })
            )));
        }

        const nextCategories = Array.isArray(d.categories)
            ? d.categories.filter(cat => String(cat).toLowerCase() !== 'favoritos')
            : customCategories;
        setCustomCategories(nextCategories);
        writes.push(saveSetting('categories', nextCategories));

        if (Array.isArray(d.collections)) {
            setManualCollections(d.collections);
            writes.push(saveSetting('collections', d.collections));
        }
        if (d.stats) {
            setStats(d.stats);
            writes.push(saveAppData('stats', d.stats));
        }
        if (d.user) {
            setUserProfile(d.user);
            writes.push(saveAppData('userProfile', d.user));
        }
        if (d.workshop) {
            const migratedWorkshop = migrateWorkshopData(d.workshop);
            setAddons(migratedWorkshop.addons);
            setAddonConfig(migratedWorkshop.addonConfig);
            setExternalSources(migratedWorkshop.externalSources);
            writes.push(saveAppData('workshop', migratedWorkshop));
            const nextSettingsTs = Math.max(Number(d.settingsUpdatedAt || 0), Date.now());
            setSettingsUpdatedAt(nextSettingsTs);
            writes.push(saveAppData('settingsUpdatedAt', nextSettingsTs));
        }
        if (d.achievements) {
            const mergedAchievements = mergeAchievements(achievements, d.achievements);
            setAchievements(mergedAchievements);
            writes.push(saveAppData('achievements', mergedAchievements));
        }

        const results = await Promise.all(writes);
        if (results.some(result => result === false)) {
            throw new Error('No se pudieron persistir todos los datos restaurados.');
        }
        if (warnings.length) {
            showNoticeToast(warnings.join(' '), 'warning');
        }
        return { warnings };
    }, [
        achievements, booksRef, customCategories, setAchievements, setAddonConfig, setAddons,
        setBooks, setCustomCategories, setDeletedBookTombstones, setExternalSources,
        setManualCollections, setSettingsUpdatedAt, setStats, setUserProfile, showNoticeToast,
    ]);

    const prepareZipImport = useCallback(async (f) => {
        const zip = await JSZip.loadAsync(f);
        const manifest = zip.file('sharkreader-backup.json');
        if (!manifest) throw new Error('El ZIP no contiene sharkreader-backup.json');
        if (Number(manifest?._data?.uncompressedSize || 0) > 25 * 1024 * 1024) {
            throw new Error('El manifiesto del backup es demasiado grande.');
        }
        const manifestText = await manifest.async('string');
        const rawBackup = JSON.parse(manifestText);
        const validationResult = validateBackupData(rawBackup);

        let checksumStatus = 'unavailable';
        const checksumsFile = zip.file('checksums.json');
        if (checksumsFile) {
            try {
                const checksums = JSON.parse(await checksumsFile.async('string'));
                const expected = checksums?.['sharkreader-backup.json'];
                if (expected) {
                    const actual = await sha256Hex(manifestText);
                    checksumStatus = actual === expected ? 'ok' : 'mismatch';
                }
            } catch (_) {
                checksumStatus = 'unavailable';
            }
        }

        const bookEntries = Object.values(zip.files).filter(entry =>
            !entry.dir
            && entry.name.startsWith('books/')
            && /\.(epub|pdf)$/i.test(entry.name)
        );

        setPendingImport({
            kind: 'zip',
            zip,
            validationResult,
            diff: computeBackupDiff(booksRef.current, validationResult.backup),
            checksumStatus,
            bookEntries,
            bookEntryCount: bookEntries.length,
            warnings: validationResult.warnings,
            fileName: f.name,
        });
    }, [booksRef]);

    const prepareJsonImport = useCallback(async (f) => {
        const text = await f.text();
        const rawBackup = JSON.parse(text);
        const validationResult = validateBackupData(rawBackup);
        setPendingImport({
            kind: 'json',
            zip: null,
            validationResult,
            diff: computeBackupDiff(booksRef.current, validationResult.backup),
            checksumStatus: 'unavailable',
            bookEntries: [],
            bookEntryCount: 0,
            warnings: validationResult.warnings,
            fileName: f.name,
        });
    }, [booksRef]);

    const importData = useCallback((e) => {
        const f = e.target.files[0];
        if (!f) return;
        const prepare = /\.zip$/i.test(f.name) ? prepareZipImport(f) : prepareJsonImport(f);
        prepare.catch(error => {
            console.warn('[SharkReader] Backup rechazado:', error);
            showNoticeToast(error?.message || 'El archivo no es un backup válido de SharkReader.', 'error');
        });
        e.target.value = '';
    }, [prepareJsonImport, prepareZipImport, showNoticeToast]);

    const cancelPendingImport = useCallback(() => setPendingImport(null), []);

    const confirmPendingImport = useCallback(async () => {
        if (!pendingImport || importBusy) return;
        setImportBusy(true);
        try {
            const { bookEntries, validationResult, diff } = pendingImport;
            if (bookEntries.length) {
                showNoticeToast(`Restaurando ${bookEntries.length} libro(s) del backup…`, 'info');
                const restoreBatchSize = 8;
                for (let index = 0; index < bookEntries.length; index += restoreBatchSize) {
                    const batchEntries = bookEntries.slice(index, index + restoreBatchSize);
                    const files = [];
                    for (const entry of batchEntries) {
                        const blob = await entry.async('blob');
                        const rawName = entry.name.slice('books/'.length).replace(/^[^_]+__/, '') || 'libro.epub';
                        const type = /\.pdf$/i.test(rawName) ? 'application/pdf' : 'application/epub+zip';
                        files.push(new File([blob], rawName, { type }));
                    }
                    await processFiles(files, { awaitMetadata: true });
                }
            }
            const countBefore = booksRef.current.length;
            await applyBackupObject(validationResult.backup, validationResult);
            if (diff.deletedBooks === 0 && booksRef.current.length < countBefore) {
                showNoticeToast('El backup se restauró, pero la biblioteca tiene menos libros que antes — revisa que no falte nada.', 'warning');
            } else {
                showNoticeToast('Backup restaurado.', 'success');
            }
            recordBackupEvent({ type: 'import', fileName: pendingImport.fileName, bookCount: diff.totalIncomingBooks });
            setPendingImport(null);
        } catch (error) {
            console.warn('[SharkReader] Error restaurando backup:', error);
            showNoticeToast(error?.message || 'No se pudo restaurar el backup.', 'error');
        } finally {
            setImportBusy(false);
        }
    }, [applyBackupObject, booksRef, importBusy, pendingImport, processFiles, recordBackupEvent, showNoticeToast]);

    return {
        exportAllData,
        exportLibraryOnly,
        exportSettingsOnly,
        exportDiagnostics,
        clearDiagnostics,
        exportZipBackup,
        pendingImport,
        importBusy,
        importData,
        cancelPendingImport,
        confirmPendingImport,
    };
}
