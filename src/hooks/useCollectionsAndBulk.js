import { useCallback } from 'react';
import { deleteBookFromDB } from '../db';
import { isLinkedBook, ignoreLinkedPaths } from '../linkedLibrary';

const splitBookTags = (value) => String(value || '')
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean);

export function useCollectionsAndBulk({
    books,
    booksRef,
    setBooks,
    manualCollections,
    setManualCollections,
    currentFilter,
    setCurrentFilter,
    selectedBookIds,
    setSelectedBookIds,
    setIsSelecting,
    setDeletedBookTombstones,
    setRenamingCollectionId,
    setRenamingCollectionValue,
}) {
    const createManualCollection = useCallback((initialName = '') => {
        const name = (initialName || prompt('Nombre de la colección:') || '').trim();
        if (!name) return null;
        const existing = manualCollections.find(collection => collection.name.toLowerCase() === name.toLowerCase());
        if (existing) return existing.id;
        const nextCollection = {
            id: `collection-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name,
            bookIds: [],
        };
        setManualCollections(prev => [...prev, nextCollection].sort((a, b) => a.name.localeCompare(b.name)));
        return nextCollection.id;
    }, [manualCollections, setManualCollections]);

    const createSmartCollection = useCallback((name, rule) => {
        const cleanName = (name || '').trim();
        if (!cleanName || !rule?.type || rule.value === '' || rule.value == null) return null;
        const existing = manualCollections.find(collection => collection.name.toLowerCase() === cleanName.toLowerCase());
        if (existing) return existing.id;
        const nextCollection = {
            id: `collection-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: cleanName,
            emoji: '⚡',
            rule,
        };
        setManualCollections(prev => [...prev, nextCollection].sort((a, b) => a.name.localeCompare(b.name)));
        return nextCollection.id;
    }, [manualCollections, setManualCollections]);

    const removeManualCollection = useCallback((collectionId) => {
        const target = manualCollections.find(collection => collection.id === collectionId);
        if (!target) return;
        if (!window.confirm(`Eliminar la colección "${target.name}"?`)) return;
        setManualCollections(prev => prev.filter(collection => collection.id !== collectionId));
        if (currentFilter === `collection:${collectionId}`) setCurrentFilter('all');
    }, [currentFilter, manualCollections, setCurrentFilter, setManualCollections]);

    const toggleBookInCollection = useCallback((bookId, collectionId) => {
        setManualCollections(prev => prev.map(collection => {
            if (collection.id !== collectionId) return collection;
            const hasBook = (collection.bookIds || []).includes(bookId);
            return {
                ...collection,
                bookIds: hasBook
                    ? collection.bookIds.filter(id => id !== bookId)
                    : [...(collection.bookIds || []), bookId],
            };
        }));
    }, [setManualCollections]);

    const renameManualCollection = useCallback((id, name) => {
        if (!name.trim()) return;
        setManualCollections(prev => prev.map(c => c.id === id ? { ...c, name: name.trim() } : c));
        setRenamingCollectionId(null);
        setRenamingCollectionValue('');
    }, [setManualCollections, setRenamingCollectionId, setRenamingCollectionValue]);

    const moveManualCollection = useCallback((id, direction) => {
        setManualCollections(prev => {
            const idx = prev.findIndex(c => c.id === id);
            if (idx === -1) return prev;
            const next = [...prev];
            const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
            if (targetIdx < 0 || targetIdx >= next.length) return prev;
            [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
            return next;
        });
    }, [setManualCollections]);

    const reorderManualCollection = useCallback((draggedId, targetId) => {
        if (draggedId === targetId) return;
        setManualCollections(prev => {
            const fromIdx = prev.findIndex(c => c.id === draggedId);
            const toIdx = prev.findIndex(c => c.id === targetId);
            if (fromIdx === -1 || toIdx === -1) return prev;
            const next = [...prev];
            const [moved] = next.splice(fromIdx, 1);
            next.splice(toIdx, 0, moved);
            return next;
        });
    }, [setManualCollections]);

    const setCollectionEmoji = useCallback((id, emoji) => {
        setManualCollections(prev => prev.map(c => c.id === id ? { ...c, emoji: emoji || '🗂️' } : c));
    }, [setManualCollections]);

    const clearSelection = useCallback(() => {
        setSelectedBookIds(new Set());
        setIsSelecting(false);
    }, [setIsSelecting, setSelectedBookIds]);

    const toggleSelectBook = useCallback((bookId) => {
        setSelectedBookIds(prev => {
            const next = new Set(prev);
            if (next.has(bookId)) next.delete(bookId); else next.add(bookId);
            return next;
        });
    }, [setSelectedBookIds]);

    const bulkAssignCategory = useCallback((category) => {
        const now = Date.now();
        setBooks(prev => prev.map(b => selectedBookIds.has(b.id) ? { ...b, category, updatedAt: now, metadataUpdatedAt: now } : b));
    }, [selectedBookIds, setBooks]);

    const bulkAssignTag = useCallback((tag) => {
        if (!tag) return;
        const now = Date.now();
        setBooks(prev => prev.map(b => {
            if (!selectedBookIds.has(b.id)) return b;
            const tagList = splitBookTags(b.tags);
            if (tagList.map(t => t.toLowerCase()).includes(tag.toLowerCase())) return b;
            return { ...b, tags: [...tagList, tag].join(', '), updatedAt: now, metadataUpdatedAt: now };
        }));
    }, [selectedBookIds, setBooks]);

    const bulkAssignAuthor = useCallback((author) => {
        const clean = (author || '').trim();
        if (!clean) return;
        const now = Date.now();
        setBooks(prev => prev.map(b => selectedBookIds.has(b.id) ? { ...b, author: clean, updatedAt: now, metadataUpdatedAt: now } : b));
    }, [selectedBookIds, setBooks]);

    const bulkAssignSeries = useCallback((series) => {
        const clean = (series || '').trim();
        if (!clean) return;
        const now = Date.now();
        setBooks(prev => {
            let nextIndex = prev.reduce((max, b) => (b.series === clean && b.seriesIndex ? Math.max(max, b.seriesIndex) : max), 0);
            return prev.map(b => {
                if (!selectedBookIds.has(b.id)) return b;
                if (b.series === clean && b.seriesIndex) return b;
                nextIndex += 1;
                return { ...b, series: clean, seriesIndex: nextIndex, updatedAt: now, metadataUpdatedAt: now };
            });
        });
    }, [selectedBookIds, setBooks]);

    const bulkMarkFinished = useCallback((isFinished) => {
        const now = Date.now();
        setBooks(prev => prev.map(b => !selectedBookIds.has(b.id) ? b : {
            ...b,
            isFinished,
            dateFinished: isFinished ? now : null,
            progressUpdatedAt: now,
            updatedAt: now,
        }));
        clearSelection();
    }, [selectedBookIds, clearSelection, setBooks]);

    const bulkToggleFav = useCallback(() => {
        const now = Date.now();
        const allFav = [...selectedBookIds].every(id => books.find(b => b.id === id)?.isFav);
        setBooks(prev => prev.map(b => !selectedBookIds.has(b.id) ? b : {
            ...b,
            isFav: !allFav,
            metadataUpdatedAt: now,
            updatedAt: now,
        }));
    }, [selectedBookIds, books, setBooks]);

    const bulkAddToCollection = useCallback((collectionId) => {
        setManualCollections(prev => prev.map(col => {
            if (col.id !== collectionId) return col;
            const existing = new Set(col.bookIds || []);
            [...selectedBookIds].forEach(id => existing.add(id));
            return { ...col, bookIds: [...existing] };
        }));
    }, [selectedBookIds, setManualCollections]);

    const bulkDeleteBooks = useCallback(() => {
        if (!selectedBookIds.size) return;
        if (!window.confirm(`¿Eliminar ${selectedBookIds.size} libro(s) seleccionado(s)? Esta acción no se puede deshacer.`)) return;
        const idsToDelete = new Set(selectedBookIds);
        ignoreLinkedPaths(booksRef.current.filter(b => idsToDelete.has(b.id) && isLinkedBook(b)).map(b => b.sourcePath));
        const deletedAt = Date.now();
        setDeletedBookTombstones(prev => {
            const next = { ...prev };
            idsToDelete.forEach(id => { next[id] = deletedAt; });
            return next;
        });
        setBooks(prev => prev.filter(b => !idsToDelete.has(b.id)));
        Promise.all([...idsToDelete].map(deleteBookFromDB)).catch(error => {
            console.error('[SharkReader] No se pudieron eliminar todos los libros seleccionados:', error);
        });
        clearSelection();
    }, [booksRef, selectedBookIds, clearSelection, setBooks, setDeletedBookTombstones]);

    const deleteBooksByIds = useCallback((ids) => {
        if (!ids?.length) return;
        if (!window.confirm(`¿Eliminar ${ids.length} libro(s)? Esta acción no se puede deshacer.`)) return;
        const idsToDelete = new Set(ids);
        ignoreLinkedPaths(booksRef.current.filter(b => idsToDelete.has(b.id) && isLinkedBook(b)).map(b => b.sourcePath));
        const deletedAt = Date.now();
        setDeletedBookTombstones(prev => {
            const next = { ...prev };
            idsToDelete.forEach(id => { next[id] = deletedAt; });
            return next;
        });
        setBooks(prev => prev.filter(b => !idsToDelete.has(b.id)));
        Promise.all([...idsToDelete].map(deleteBookFromDB)).catch(error => {
            console.error('[SharkReader] No se pudieron eliminar todos los libros detectados:', error);
        });
    }, [booksRef, setBooks, setDeletedBookTombstones]);

    return {
        createManualCollection,
        createSmartCollection,
        removeManualCollection,
        toggleBookInCollection,
        renameManualCollection,
        moveManualCollection,
        reorderManualCollection,
        setCollectionEmoji,
        clearSelection,
        toggleSelectBook,
        bulkAssignCategory,
        bulkAssignTag,
        bulkAssignAuthor,
        bulkAssignSeries,
        bulkMarkFinished,
        bulkToggleFav,
        bulkAddToCollection,
        bulkDeleteBooks,
        deleteBooksByIds,
    };
}
