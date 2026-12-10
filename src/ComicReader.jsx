import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { Icons } from './icons';
import { comicPageNames, imageMime } from './formats/comics';

/**
 * Lector de cómics (CBZ; los CBR se pasan a CBZ al importarlos).
 *
 * Página completa ajustada a la pantalla o al ancho, doble página (la portada
 * va sola, como en papel) y lectura de derecha a izquierda para manga. La
 * posición se guarda como número de página, igual que en los PDF.
 */

/** Grupos de páginas que se ven juntas. En doble página la portada va sola. */
export const buildSpreads = (count, double) => {
    if (!double) return Array.from({ length: count }, (_, i) => [i]);
    const spreads = count ? [[0]] : [];
    for (let i = 1; i < count; i += 2) spreads.push(i + 1 < count ? [i, i + 1] : [i]);
    return spreads;
};

export default function ComicReader({ bookData, targetPage, onClose, updateLocationAndProgress, onStatsUpdate, onPersistReaderPreferences, tabs, activeTabId, allBooks, onSwitchTab, onCloseTab, onGoToLibrary }) {
    const prefs0 = (bookData.readerPreferences && typeof bookData.readerPreferences === 'object') ? bookData.readerPreferences : {};
    const [names, setNames] = useState([]);
    const [error, setError] = useState('');
    const [index, setIndex] = useState(() => Math.max(0, (parseInt(targetPage || bookData.lastLocation, 10) || 1) - 1));
    const [double, setDouble] = useState(!!prefs0.comicDouble);
    const [rtl, setRtl] = useState(!!prefs0.comicRtl);
    const [fit, setFit] = useState(prefs0.comicFit === 'width' ? 'width' : 'height');
    const [urls, setUrls] = useState({});
    const [barIdle, setBarIdle] = useState(false);
    const zipRef = useRef(null);
    const urlCacheRef = useRef(new Map());
    const scrollRef = useRef(null);
    const idleTimer = useRef(null);

    // Abrir el ZIP una vez.
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const zip = await JSZip.loadAsync(bookData.file);
                if (!alive) return;
                zipRef.current = zip;
                const list = comicPageNames(zip);
                if (!list.length) { setError('Este cómic no tiene páginas que se puedan ver.'); return; }
                setNames(list);
                setIndex((i) => Math.min(i, list.length - 1));
            } catch (err) {
                if (alive) setError('No se pudo abrir el cómic: el archivo está dañado.');
            }
        })();
        const cache = urlCacheRef.current;
        return () => {
            alive = false;
            for (const url of cache.values()) URL.revokeObjectURL(url);
            cache.clear();
        };
    }, [bookData.file]);

    const spreads = useMemo(() => buildSpreads(names.length, double), [names.length, double]);
    const spreadIndex = Math.max(0, spreads.findIndex((s) => s.includes(index)));
    const current = spreads[spreadIndex] || [];

    const loadPage = useCallback(async (i) => {
        const name = names[i];
        const zip = zipRef.current;
        if (!name || !zip || urlCacheRef.current.has(name)) return;
        urlCacheRef.current.set(name, '');
        try {
            const bytes = await zip.file(name).async('uint8array');
            const url = URL.createObjectURL(new Blob([bytes], { type: imageMime(name) }));
            urlCacheRef.current.set(name, url);
            setUrls((prev) => ({ ...prev, [name]: url }));
        } catch {
            urlCacheRef.current.delete(name);
        }
    }, [names]);

    // Las páginas visibles y las dos siguientes (para pasar sin esperas).
    useEffect(() => {
        if (!names.length) return;
        const wanted = new Set([...current, ...(spreads[spreadIndex + 1] || []), ...(spreads[spreadIndex + 2] || []), ...(spreads[spreadIndex - 1] || [])]);
        wanted.forEach((i) => loadPage(i));
        // Solo se guardan en memoria las páginas cercanas: un tomo de 500 páginas
        // leído de corrido no debe quedarse entero en la ventana.
        const keep = new Set();
        for (let s = Math.max(0, spreadIndex - 3); s <= Math.min(spreads.length - 1, spreadIndex + 4); s += 1) {
            (spreads[s] || []).forEach((i) => keep.add(names[i]));
        }
        const dropped = [];
        urlCacheRef.current.forEach((url, name) => {
            if (keep.has(name) || !url) return;
            URL.revokeObjectURL(url);
            urlCacheRef.current.delete(name);
            dropped.push(name);
        });
        if (dropped.length) {
            setUrls((prev) => {
                const next = { ...prev };
                dropped.forEach((name) => { delete next[name]; });
                return next;
            });
        }
    }, [names, spreadIndex, spreads, current, loadPage]);

    // Progreso.
    const lastSaved = useRef(null);
    useEffect(() => {
        if (!names.length) return;
        const page = (current[current.length - 1] ?? index) + 1;
        if (lastSaved.current === page) return;
        lastSaved.current = page;
        updateLocationAndProgress?.(bookData.id, String(current[0] + 1), Math.round((page / names.length) * 100));
        onStatsUpdate?.(1);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [spreadIndex, names.length]);

    // Preferencias del libro.
    const savedPrefs = useRef(JSON.stringify({ comicDouble: double, comicRtl: rtl, comicFit: fit }));
    useEffect(() => {
        const json = JSON.stringify({ comicDouble: double, comicRtl: rtl, comicFit: fit });
        if (json === savedPrefs.current || !onPersistReaderPreferences) return undefined;
        const timer = setTimeout(() => {
            savedPrefs.current = json;
            onPersistReaderPreferences(bookData.id, { ...(bookData.readerPreferences || {}), comicDouble: double, comicRtl: rtl, comicFit: fit });
        }, 300);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [double, rtl, fit]);

    const goSpread = useCallback((n) => {
        const target = spreads[Math.min(Math.max(0, n), spreads.length - 1)];
        if (target) setIndex(target[0]);
    }, [spreads]);
    const next = useCallback(() => goSpread(spreadIndex + 1), [goSpread, spreadIndex]);
    const prev = useCallback(() => goSpread(spreadIndex - 1), [goSpread, spreadIndex]);
    // En manga, la flecha izquierda avanza.
    const goLeft = rtl ? next : prev;
    const goRight = rtl ? prev : next;

    useEffect(() => {
        const onKey = (e) => {
            const tag = document.activeElement?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (e.key === 'ArrowLeft') { e.preventDefault(); goLeft(); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); goRight(); }
            else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) { e.preventDefault(); next(); }
            else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); prev(); }
            else if (e.key === 'Home') goSpread(0);
            else if (e.key === 'End') goSpread(spreads.length - 1);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [goLeft, goRight, next, prev, goSpread, spreads.length]);

    const wheelLock = useRef(0);
    const onWheel = (e) => {
        if (fit === 'width') {
            // Ajustado al ancho se desplaza; al llegar al final, pasa de página.
            const el = scrollRef.current;
            if (!el) return;
            const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
            const atStart = el.scrollTop <= 0;
            if (!((e.deltaY > 0 && atEnd) || (e.deltaY < 0 && atStart))) return;
        }
        const now = Date.now();
        if (now - wheelLock.current < 350) return;
        wheelLock.current = now;
        if (e.deltaY > 0) next(); else prev();
    };

    const wakeBar = useCallback(() => {
        setBarIdle(false);
        clearTimeout(idleTimer.current);
        idleTimer.current = setTimeout(() => setBarIdle(true), 3000);
    }, []);
    useEffect(() => { wakeBar(); return () => clearTimeout(idleTimer.current); }, [wakeBar]);

    const ordered = rtl ? [...current].reverse() : current;
    const total = names.length;
    const shownLabel = current.length > 1 ? `${current[0] + 1}–${current[1] + 1}` : `${(current[0] ?? 0) + 1}`;
    const imgStyle = fit === 'height'
        ? { maxHeight: 'calc(100vh - 64px)', maxWidth: current.length > 1 ? '50%' : '100%', objectFit: 'contain' }
        : { width: current.length > 1 ? '50%' : '100%', maxWidth: current.length > 1 ? 'none' : 1100, height: 'auto' };

    return (
        <div className="flex flex-col h-full w-full" style={{ background: '#0b0f17', color: '#e5e7eb' }} onMouseMove={wakeBar} data-testid="comic-reader">
            <div className={`reader-bar ${barIdle ? 'is-idle' : ''}`} style={{ position: 'relative' }}>
                {tabs && tabs.length > 0 && (
                    <div role="tablist" aria-label="Libros abiertos" className="reader-tabs flex items-stretch flex-shrink-0 overflow-x-auto overflow-y-hidden select-none" style={{ height: '30px' }}>
                        {tabs.map((tab) => {
                            const book = allBooks && allBooks.find((b) => b.id === tab.bookId);
                            const active = tab.id === activeTabId;
                            return (
                                <div key={tab.id} role="tab" aria-selected={active} tabIndex={0} title={book?.name || 'Libro'}
                                    className={`flex items-center gap-1.5 px-3 flex-shrink-0 max-w-[200px] min-w-[80px] cursor-pointer group relative transition-all ${active ? '' : 'opacity-55 hover:opacity-90'}`}
                                    style={{ borderRight: '1px solid var(--border-color)', backgroundColor: active ? 'var(--bg-color)' : 'transparent' }}
                                    onClick={() => onSwitchTab?.(tab.id)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSwitchTab?.(tab.id); } }}>
                                    {active && <div className="absolute top-0 left-0 right-0 h-0.5 rounded-b" style={{ backgroundColor: 'var(--highlight)' }} />}
                                    <span className="text-[11px] font-semibold truncate flex-1 leading-none">{book?.name || 'Cargando...'}</span>
                                    <button onClick={(e) => onCloseTab?.(tab.id, e)} aria-label={`Cerrar pestaña: ${book?.name || 'Libro'}`}
                                        className="opacity-0 group-hover:opacity-60 hover:!opacity-100 focus-visible:opacity-100 rounded w-4 h-4 flex items-center justify-center flex-shrink-0 transition text-xs leading-none">×</button>
                                </div>
                            );
                        })}
                        <button onClick={onGoToLibrary} title="Abrir otro libro de la biblioteca" aria-label="Abrir otro libro"
                            className="px-3 h-full opacity-45 hover:opacity-100 transition flex-shrink-0 flex items-center justify-center text-lg font-light leading-none">+</button>
                    </div>
                )}
                <div className="flex items-center gap-2 px-3 h-12">
                    <button className="rb-btn" onClick={tabs ? onGoToLibrary : onClose} title="Volver a la biblioteca"><Icons.Back /><span>Biblioteca</span></button>
                    <div className="flex-1 min-w-0 text-center text-sm font-bold truncate">{bookData.name}</div>
                    <button className="rb-btn" aria-pressed={double} onClick={() => setDouble((d) => !d)} title="Dos páginas a la vez, como un cómic abierto">
                        <span aria-hidden="true">⊟⊟</span><span>Doble página</span>
                    </button>
                    <button className="rb-btn" aria-pressed={rtl} onClick={() => setRtl((r) => !r)} title="Leer de derecha a izquierda (manga)">
                        <span aria-hidden="true">⇠</span><span>Manga</span>
                    </button>
                    <button className="rb-btn" onClick={() => setFit((f) => (f === 'height' ? 'width' : 'height'))} title={fit === 'height' ? 'Ajustar al ancho (para leer de cerca)' : 'Ver la página entera'}>
                        <span aria-hidden="true">{fit === 'height' ? '↔' : '↕'}</span><span>{fit === 'height' ? 'Al ancho' : 'Página entera'}</span>
                    </button>
                </div>
            </div>

            {error ? (
                <div className="flex-1 flex items-center justify-center p-8 text-center text-sm opacity-80">{error}</div>
            ) : !total ? (
                <div className="flex-1 flex items-center justify-center"><div className="loader" /></div>
            ) : (
                <div ref={scrollRef} className="flex-1 overflow-auto relative" onWheel={onWheel}>
                    <div className={`flex justify-center ${fit === 'height' ? 'items-center min-h-full' : 'items-start'} gap-0 py-2`}>
                        {ordered.map((i) => (
                            urls[names[i]]
                                ? <img key={names[i]} src={urls[names[i]]} alt={`Página ${i + 1}`} draggable={false} style={{ ...imgStyle, display: 'block', userSelect: 'none' }} />
                                : <div key={names[i]} className="loader" />
                        ))}
                    </div>
                    <button type="button" aria-label={rtl ? 'Página siguiente' : 'Página anterior'} onClick={goLeft}
                        className="reader-nav-zone" style={{ left: 0 }}><div className="reader-nav-btn"><Icons.ChevronLeft /></div></button>
                    <button type="button" aria-label={rtl ? 'Página anterior' : 'Página siguiente'} onClick={goRight}
                        className="reader-nav-zone" style={{ right: 0 }}><div className="reader-nav-btn"><Icons.ChevronRight /></div></button>
                </div>
            )}

            {total > 0 && (
                <div className={`reader-bar ${barIdle ? 'is-idle' : ''} flex items-center gap-3 px-4 h-11`} style={{ position: 'relative' }}>
                    <span className="text-xs font-bold tabular-nums opacity-80" role="status">Pág. {shownLabel} / {total}</span>
                    <input type="range" min={0} max={Math.max(0, spreads.length - 1)} value={spreadIndex}
                        onChange={(e) => goSpread(Number(e.target.value))}
                        aria-label="Ir a la página" className="flex-1 accent-[var(--highlight)]"
                        style={{ direction: rtl ? 'rtl' : 'ltr' }} />
                    <span className="text-xs font-bold tabular-nums opacity-60">{Math.round((((current[current.length - 1] ?? 0) + 1) / total) * 100)} %</span>
                </div>
            )}
        </div>
    );
}
