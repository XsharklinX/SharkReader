import React, { useState } from 'react';
import { Icons } from './icons';
import { hrefMatches } from './tocResolve';

function TocRow({ item, isActive, onPick, tocInfo, currentSection, readFlow, chapterPage, chapterTotal }) {
    const info = tocInfo.get(item.href);
    const curIdx = currentSection - 1;
    const status = !info || info.idx < 0 || curIdx < 0 ? 'unknown'
        : info.idx < curIdx ? 'read'
        : info.idx === curIdx ? 'current' : 'unread';
    const annBits = [];
    if (info?.ann?.hl) annBits.push(`${info.ann.hl} ${info.ann.hl === 1 ? 'subrayado' : 'subrayados'}`);
    if (info?.ann?.notes) annBits.push(`${info.ann.notes} ${info.ann.notes === 1 ? 'nota' : 'notas'}`);
    const pagePct = isActive && readFlow === 'paginated' && chapterTotal > 1
        ? Math.round((chapterPage / chapterTotal) * 100) : null;
    return (
        <button onClick={onPick}
            className="w-full text-left rounded-lg px-2 py-1.5 transition hover:bg-[var(--highlight)]/15"
            style={isActive ? { backgroundColor: 'color-mix(in srgb, var(--highlight) 16%, transparent)' } : undefined}
            aria-current={isActive ? 'true' : undefined}>
            <span className="flex items-center gap-2 min-w-0">
                <span className="w-3 flex-shrink-0 text-[11px] font-black leading-none text-center"
                    style={{ color: status === 'current' || isActive ? 'var(--highlight)' : '#22c55e' }}
                    aria-label={status === 'read' ? 'Leído' : status === 'current' ? 'Aquí vas' : undefined}>
                    {status === 'read' ? '✓' : (status === 'current' || isActive) ? '●' : ''}
                </span>
                <span className={`flex-1 min-w-0 truncate text-xs ${isActive ? 'font-black' : status === 'unread' ? 'font-medium opacity-60' : 'font-semibold'}`}>
                    {item.label}
                </span>
                {annBits.length > 0 && (
                    <span className="flex-shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold"
                        style={{ backgroundColor: 'color-mix(in srgb, var(--text-color) 9%, transparent)' }}>
                        {annBits.join(' · ')}
                    </span>
                )}
                {info?.minutes > 0 && (
                    <span className="flex-shrink-0 text-[10px] font-bold opacity-45 tabular-nums">{info.minutes} min</span>
                )}
            </span>
            {pagePct !== null && (
                <span className="mt-1 ml-5 block h-1 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border-color)' }}>
                    <span className="block h-full rounded-full" style={{ width: `${pagePct}%`, backgroundColor: 'var(--highlight)' }} />
                </span>
            )}
        </button>
    );
}

function TocItem({ item, depth = 0, tocActiveHref, onJumpToToc, rowProps }) {
    const [open, setOpen] = useState(depth === 0);
    const hasSubs = item.subitems && item.subitems.length > 0;
    const isActive = Boolean(item.href && tocActiveHref && hrefMatches(item.href, tocActiveHref));
    return (
        <div>
            <div className="flex items-center" style={{ paddingLeft: `${depth * 12}px` }}>
                {hasSubs && (
                    <button onClick={e => { e.stopPropagation(); setOpen(p => !p); }}
                        className="p-1 opacity-40 hover:opacity-100 transition flex-shrink-0">
                        <span className={`inline-block transition-transform duration-200 ${open ? 'rotate-90' : 'rotate-0'}`}>›</span>
                    </button>
                )}
                <div className={`flex-1 min-w-0 ${!hasSubs ? 'ml-5' : ''}`}>
                    <TocRow item={item} isActive={isActive} onPick={() => onJumpToToc(item.href)} {...rowProps} />
                </div>
            </div>
            {hasSubs && open && item.subitems.map((sub, j) => (
                <TocItem key={j} item={sub} depth={depth + 1} tocActiveHref={tocActiveHref} onJumpToToc={onJumpToToc} rowProps={rowProps} />
            ))}
        </div>
    );
}

export function EpubTocPanel({
    hasTabs,
    currentPercent,
    toc,
    flatToc,
    tocSearch,
    setTocSearch,
    tocListRef,
    tocActiveHref,
    tocInfo,
    currentSection,
    readFlow,
    chapterPage,
    chapterTotal,
    onJumpToToc,
    onClose,
}) {
    const rowProps = { tocInfo, currentSection, readFlow, chapterPage, chapterTotal };
    return (
        <div
            className="absolute right-0 bottom-7 w-[340px] z-50 flex flex-col shadow-2xl border-l fade-in"
            style={{ top: hasTabs ? '76px' : '52px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)' }}
            onClick={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
        >
            <div className="flex items-center justify-between gap-2 p-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.22em] opacity-45">Índice</p>
                    <p className="text-sm font-black">
                        {currentPercent > 0 ? `Vas por el ${currentPercent} %` : `${flatToc.length} secciones`}
                    </p>
                </div>
                <button onClick={onClose} aria-label="Cerrar índice" className="p-2 opacity-50 hover:opacity-100 transition">
                    <Icons.Close />
                </button>
            </div>
            {flatToc.length > 0 && (
                <div className="px-3 pt-2.5 pb-1">
                    <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/5 rounded-lg px-2 py-1.5">
                        <Icons.Search className="w-3 h-3 opacity-40 flex-shrink-0" />
                        <input
                            type="text"
                            value={tocSearch}
                            onChange={e => setTocSearch(e.target.value)}
                            placeholder="Buscar capítulo..."
                            className="bg-transparent outline-none text-xs flex-1 min-w-0"
                            style={{ color: 'var(--text-color)' }}
                        />
                        {tocSearch && <button onClick={() => setTocSearch('')} aria-label="Limpiar búsqueda de índice" className="opacity-40 hover:opacity-100 text-xs leading-none">×</button>}
                    </div>
                </div>
            )}
            <div ref={tocListRef} className="flex-1 overflow-y-auto p-3 space-y-0.5">
                {toc.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-black/10 dark:border-white/10 p-4 text-sm opacity-60">
                        No hay índice disponible en este libro.
                    </div>
                ) : tocSearch.trim() ? (() => {
                    const q = tocSearch.trim().toLowerCase();
                    const results = flatToc.filter(item => item.label?.toLowerCase().includes(q));
                    if (!results.length) return <div className="rounded-2xl border border-dashed border-black/10 dark:border-white/10 p-4 text-sm opacity-50">Sin resultados.</div>;
                    return results.map((item, i) => {
                        const isActive = Boolean(item.href && tocActiveHref && hrefMatches(item.href, tocActiveHref));
                        return (
                            <div key={`${item.href}-${i}`} style={{ paddingLeft: `${item.depth * 14}px` }}>
                                <TocRow item={item} isActive={isActive} onPick={() => { onJumpToToc(item.href); setTocSearch(''); }} {...rowProps} />
                            </div>
                        );
                    });
                })() : toc.map((item, i) => (
                    <TocItem key={i} item={item} depth={0} tocActiveHref={tocActiveHref} onJumpToToc={onJumpToToc} rowProps={rowProps} />
                ))}
            </div>
        </div>
    );
}

export function EpubSmartTocSidebar({
    hasTabs,
    toc,
    tocCollapsed,
    setTocCollapsed,
    tocSearch,
    setTocSearch,
    currentChapterTitle,
    onDisplayHref,
}) {
    if (tocCollapsed) {
        return (
            <button
                onClick={() => setTocCollapsed(false)}
                className="absolute left-0 z-40 flex flex-col items-center justify-center gap-1 shadow-xl border-r py-4 px-1.5 hover:opacity-100 transition"
                style={{ top: hasTabs ? '88px' : '64px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', opacity: 0.8 }}
                title="Mostrar índice">
                <span className="text-xs">›</span>
                <span className="text-[9px] font-black uppercase tracking-widest opacity-40" style={{ writingMode: 'vertical-rl' }}>Índice</span>
            </button>
        );
    }
    return (
        <div className="absolute left-0 z-40 flex flex-col shadow-xl border-r"
            style={{ top: hasTabs ? '88px' : '64px', bottom: '28px', width: '210px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', opacity: 0.96 }}
            onWheel={e => e.stopPropagation()}>
            <div className="px-2 py-2 border-b flex-shrink-0 space-y-1.5" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest opacity-50">Índice</span>
                    <button onClick={() => setTocCollapsed(true)} className="p-0.5 opacity-40 hover:opacity-100 transition text-base leading-none" title="Colapsar">‹</button>
                </div>
                <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/5 rounded-lg px-2 py-1">
                    <Icons.Search className="w-3 h-3 opacity-40 flex-shrink-0" />
                    <input
                        type="text"
                        value={tocSearch}
                        onChange={e => setTocSearch(e.target.value)}
                        placeholder="Buscar capítulo..."
                        className="flex-1 bg-transparent outline-none text-[11px] font-medium"
                        style={{ color: 'var(--text-color)' }}
                    />
                    {tocSearch && <button onClick={() => setTocSearch('')} aria-label="Limpiar búsqueda de índice" className="opacity-40 hover:opacity-100 text-xs leading-none">×</button>}
                </div>
            </div>
            <div className="flex-1 overflow-y-auto py-1 px-1">
                {(() => {
                    const q = tocSearch.trim().toLowerCase();
                    if (!q) {
                        return toc.map((item, i) => {
                            const isActive = currentChapterTitle && item.label === currentChapterTitle;
                            return (
                                <button key={i} onClick={() => onDisplayHref(item.href)}
                                    className={`w-full text-left text-[11px] px-2 py-1.5 rounded-lg transition font-medium mb-0.5 truncate ${isActive ? 'text-white font-black' : 'opacity-60 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5'}`}
                                    style={isActive ? { backgroundColor: 'var(--highlight)' } : {}}>
                                    {item.label}
                                </button>
                            );
                        });
                    }
                    const results = [];
                    const walk = (items) => items.forEach(item => {
                        if (item.label?.toLowerCase().includes(q)) results.push(item);
                        if (item.subitems?.length) walk(item.subitems);
                    });
                    walk(toc);
                    if (results.length === 0) return <p className="text-[10px] opacity-40 px-2 py-3 text-center">Sin resultados</p>;
                    return results.map((item, i) => (
                        <button key={i} onClick={() => { onDisplayHref(item.href); setTocSearch(''); }}
                            className="w-full text-left text-[11px] px-2 py-1.5 rounded-lg transition font-medium mb-0.5 truncate opacity-80 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5">
                            {item.label}
                        </button>
                    ));
                })()}
            </div>
        </div>
    );
}
