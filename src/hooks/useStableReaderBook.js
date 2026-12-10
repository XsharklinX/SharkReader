import { useMemo, useRef } from 'react';

const isSameReaderBookSnapshot = (previous, next) => {
    if (!previous || !next) return previous === next;
    return previous.id === next.id
        && previous.name === next.name
        && previous.author === next.author
        && previous.type === next.type
        && previous.file === next.file
        && previous.pdfScale === next.pdfScale
        && previous.coverUrl === next.coverUrl
        && previous.tags === next.tags
        && previous.series === next.series
        && previous.seriesIndex === next.seriesIndex
        && previous.readingMinutes === next.readingMinutes
        && previous.bookmarks === next.bookmarks
        && previous.metadataUpdatedAt === next.metadataUpdatedAt;
};

// `frozen`: mientras el lector está a la vista, el libro no cambia con cada
// página (lastLocation y progress no cuentan). Fuera del lector se sigue al
// libro, para que al volver arranque en la posición guardada y no en la de
// cuando se abrió.
export const pickReaderSnapshot = (previous, book, frozen = true) => {
    if (!book) return null;
    if (frozen && isSameReaderBookSnapshot(previous, book)) return previous;
    return book;
};

export function useStableReaderBook(book, frozen = true) {
    const snapshotRef = useRef(null);

    return useMemo(() => {
        snapshotRef.current = pickReaderSnapshot(snapshotRef.current, book, frozen);
        return snapshotRef.current;
    }, [book, frozen]);
}
