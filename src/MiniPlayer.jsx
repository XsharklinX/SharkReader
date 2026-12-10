// E2 — Mini reproductor: la lectura en voz alta sigue sonando fuera del lector.
import React from 'react';
import { ttsBridge, useTtsBridge } from './ttsBridge';

const Btn = ({ label, onClick, children, primary = false }) => (
    <button onClick={onClick} aria-label={label} title={label}
        className={`flex items-center justify-center rounded-full transition ${primary ? 'h-10 w-10 hover:opacity-90' : 'h-9 w-9 opacity-75 hover:opacity-100 hover:bg-[color-mix(in_srgb,var(--text-color)_8%,transparent)]'}`}
        style={primary ? { backgroundColor: 'var(--highlight)', color: '#fff' } : { color: 'var(--text-color)' }}>
        {children}
    </button>
);

const svg = (d, filled = true) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

export default function MiniPlayer({ onOpenReader }) {
    const tts = useTtsBridge();
    if (tts.status === 'idle') return null;
    const playing = tts.status === 'playing';
    return (
        <div role="region" aria-label="Lectura en voz alta"
            className="fixed bottom-0 left-0 right-0 z-[300] flex h-16 items-center gap-4 border-t px-4 shadow-[0_-10px_30px_rgba(0,0,0,0.25)] fade-in"
            style={{ backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', color: 'var(--text-color)' }}>
            <button onClick={onOpenReader} className="flex min-w-0 items-center gap-3 rounded-xl px-1.5 py-1 text-left transition hover:bg-[color-mix(in_srgb,var(--text-color)_6%,transparent)]" title="Volver al libro">
                <span className="h-11 w-8 flex-shrink-0 overflow-hidden rounded bg-cover bg-center shadow"
                    style={{ backgroundImage: tts.coverUrl ? `url(${tts.coverUrl})` : 'none', backgroundColor: '#334155' }} />
                <span className="min-w-0">
                    <span className="block truncate text-[13px] font-bold">{[tts.bookName, tts.chapter].filter(Boolean).join(' · ')}</span>
                    <span className="block truncate text-[11px] opacity-55">
                        {playing ? 'Leyendo en voz alta' : 'En pausa'}{tts.voiceLabel ? ` · ${tts.voiceLabel}` : ''} · {Number(tts.rate || 1).toFixed(1).replace('.', ',')}×
                    </span>
                </span>
            </button>
            <div className="ml-auto flex items-center gap-1.5">
                <Btn label="Frase anterior" onClick={() => ttsBridge.control('prev')}>{svg('M6 5v14M19 5L9 12l10 7V5z')}</Btn>
                <Btn label={playing ? 'Pausar' : 'Seguir'} primary onClick={() => ttsBridge.control('toggle')}>
                    {playing ? svg('M7 5h4v14H7zM13 5h4v14h-4z') : svg('M8 5l11 7-11 7V5z')}
                </Btn>
                <Btn label="Frase siguiente" onClick={() => ttsBridge.control('next')}>{svg('M18 5v14M5 5l10 7-10 7V5z')}</Btn>
                <Btn label="Parar la lectura" onClick={() => ttsBridge.control('stop')}>{svg('M6 6h12v12H6z')}</Btn>
            </div>
            <button onClick={onOpenReader} className="rb-btn hidden sm:inline-flex" style={{ border: '1px solid var(--border-color)' }}>
                Volver al libro
            </button>
        </div>
    );
}
