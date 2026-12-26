// B2 — Datos de la tarjeta «Terminaste este libro»: tiempo, días, subrayados, una
// cita tuya y qué leer después (el siguiente de la serie o el último de «Por leer»).
import { normalizeAnnotationKind, normalizeAnnotationText } from './annotationExport';

export const BOOK_END_EVENT = 'sr-book-end';

/** Texto de un subrayado (EPUB lo guarda como «[Subrayado] "…"», PDF como JSON). */
export function highlightQuote(bookmark = {}) {
    if (normalizeAnnotationKind(bookmark) !== 'highlight') return '';
    return normalizeAnnotationText(bookmark);
}

const DAY = 86400000;

export function finishSummary(book, books = [], now = Date.now()) {
    if (!book) return null;
    const highlights = (book.bookmarks || []).filter(b => normalizeAnnotationKind(b) === 'highlight');
    const quotes = highlights.map(highlightQuote).filter(q => q.length >= 12);
    const started = Number(book.dateStarted) || 0;
    const days = started && now >= started ? Math.max(1, Math.ceil((now - started) / DAY)) : null;
    return {
        minutes: Math.max(0, Math.round(book.readingMinutes || 0)),
        days,
        highlights: highlights.length,
        quote: quotes.length ? quotes[quotes.length - 1] : '',
        next: nextBookAfter(book, books),
    };
}

export function nextBookAfter(book, books = []) {
    const others = (books || []).filter(b => b && b.id !== book.id && !b.isFinished);
    if (book.series && book.seriesIndex) {
        const inSeries = others
            .filter(b => b.series === book.series && (b.seriesIndex || 0) > book.seriesIndex)
            .sort((a, b) => a.seriesIndex - b.seriesIndex)[0];
        if (inSeries) return { book: inSeries, reason: 'series' };
    }
    const unstarted = others
        .filter(b => !b.lastReadDate)
        .sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0))[0];
    return unstarted ? { book: unstarted, reason: 'unstarted' } : null;
}

/** «9 h 40 min», «35 min». */
export function formatMinutes(min = 0) {
    const m = Math.max(0, Math.round(min));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
}

export default { highlightQuote, finishSummary, nextBookAfter, formatMinutes, BOOK_END_EVENT };
