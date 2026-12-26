// B2 — Tarjeta al llegar al final de un libro: lo que te llevó, una cita tuya,
// tu valoración y qué leer después.
import React from 'react';
import { useModalA11y } from './hooks/useModalA11y';
import { formatMinutes } from './bookFinish';

const Cover = ({ book, size = 72 }) => (
    book?.coverUrl
        ? <img src={book.coverUrl} alt="" className="rounded-md object-cover flex-shrink-0 shadow-lg" style={{ width: size, height: size * 1.5 }} />
        : <div className="rounded-md flex-shrink-0 flex items-center justify-center text-[10px] font-black text-center px-1" style={{ width: size, height: size * 1.5, backgroundColor: 'var(--border-color)' }}>{book?.name}</div>
);

export default function BookFinishedCard({ book, summary, onRate, onOpenNext, onNotYet, onClose }) {
    const containerRef = useModalA11y(!!book, onClose);
    if (!book || !summary) return null;
    const { minutes, days, highlights, quote, next } = summary;
    const facts = [
        minutes > 0 ? formatMinutes(minutes) : null,
        days ? `en ${days} ${days === 1 ? 'día' : 'días'}` : null,
        highlights ? `${highlights} ${highlights === 1 ? 'subrayado' : 'subrayados'}` : null,
    ].filter(Boolean);
    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 fade-in" style={{ backgroundColor: 'rgba(2,6,23,0.6)' }}
            onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="book-finished-title" tabIndex={-1}
                className="w-full max-w-md rounded-3xl border p-6 shadow-2xl"
                style={{ backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', color: 'var(--text-color)' }}>
                <div className="flex gap-4">
                    <Cover book={book} />
                    <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-50">Libro terminado</p>
                        <h2 id="book-finished-title" className="text-lg font-black leading-tight mt-1">Terminaste «{book.name}»</h2>
                        {facts.length > 0 && <p className="text-xs opacity-60 mt-1">{facts.join(' · ')}</p>}
                        <div className="flex gap-1 mt-3" role="radiogroup" aria-label="Tu valoración">
                            {[1, 2, 3, 4, 5].map(n => (
                                <button key={n} type="button" role="radio" aria-checked={(book.rating || 0) === n}
                                    aria-label={`${n} ${n === 1 ? 'estrella' : 'estrellas'}`}
                                    onClick={() => onRate(n === book.rating ? 0 : n)}
                                    className="text-2xl leading-none transition hover:scale-110"
                                    style={{ color: n <= (book.rating || 0) ? '#facc15' : 'var(--border-color)' }}>★</button>
                            ))}
                        </div>
                    </div>
                </div>

                {quote && (
                    <blockquote className="mt-5 border-l-2 pl-3 text-sm italic leading-relaxed opacity-90" style={{ borderColor: 'var(--highlight)', fontFamily: 'Literata, Georgia, serif' }}>
                        «{quote}»
                        <span className="block not-italic text-[10px] font-bold opacity-50 mt-1" style={{ fontFamily: 'inherit' }}>Tu último subrayado</span>
                    </blockquote>
                )}

                {next?.book && (
                    <div className="mt-5">
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-50 mb-2">
                            {next.reason === 'series' ? `Siguiente de «${next.book.series}»` : 'Siguiente, de «Por leer»'}
                        </p>
                        <div className="flex items-center gap-3 rounded-2xl border p-2.5" style={{ borderColor: 'var(--border-color)' }}>
                            <Cover book={next.book} size={30} />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-bold truncate">{next.book.name}</p>
                                {next.book.author && <p className="text-[11px] opacity-50 truncate">{next.book.author}</p>}
                            </div>
                            <button type="button" data-autofocus onClick={() => onOpenNext(next.book.id)}
                                className="rounded-xl px-3 py-2 text-xs font-black text-white transition hover:opacity-90"
                                style={{ backgroundColor: 'var(--highlight)' }}>Empezar</button>
                        </div>
                    </div>
                )}

                <div className="mt-5 flex items-center justify-between gap-3">
                    <button type="button" onClick={onNotYet} className="text-[11px] font-bold opacity-50 hover:opacity-90 transition">
                        Aún no lo he terminado
                    </button>
                    <button type="button" onClick={onClose} {...(next?.book ? {} : { 'data-autofocus': true })}
                        className="rounded-xl px-4 py-2 text-xs font-black transition bg-black/5 dark:bg-white/10 hover:opacity-80">
                        Cerrar
                    </button>
                </div>
            </div>
        </div>
    );
}
