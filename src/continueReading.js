// B1 — «Seguir leyendo»: qué enseñar arriba de la biblioteca.

const started = (b) => (Number(b?.progress) || 0) > 0;

/**
 * Hasta dos tarjetas: los libros empezados más recientes; si solo hay uno,
 * al lado el siguiente de su serie (o de la última serie terminada) o lo
 * último que se añadió sin empezar. Sin ningún libro empezado: nada.
 */
export function pickContinueReading(books = []) {
    const list = Array.isArray(books) ? books.filter(Boolean) : [];
    const reading = list
        .filter(b => !b.isFinished && started(b) && (Number(b.progress) || 0) < 100)
        .sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0));
    if (reading.length === 0) return [];
    const items = reading.slice(0, 2).map(book => ({ book, kind: 'reading' }));
    if (items.length >= 2) return items;

    const taken = new Set(items.map(i => i.book.id));
    const nextOf = (ref) => ref?.series
        ? list.find(b => !taken.has(b.id) && b.series === ref.series && !b.isFinished && !started(b)
            && (Number(b.seriesIndex) || 0) === (Number(ref.seriesIndex) || 0) + 1)
        : null;
    let next = nextOf(items[0].book);
    if (!next) {
        const lastFinished = list
            .filter(b => b.isFinished && b.series)
            .sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0))[0];
        next = nextOf(lastFinished);
    }
    if (next) {
        items.push({ book: next, kind: 'next-in-series' });
        return items;
    }
    const recent = list
        .filter(b => !taken.has(b.id) && !b.isFinished && !started(b))
        .sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0))[0];
    if (recent) items.push({ book: recent, kind: 'recent' });
    return items;
}
