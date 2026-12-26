import React from 'react';
import { Icons } from './icons';
import NeuralVoiceControls from './NeuralVoiceControls';
import ReaderSearchExcerpt from './ReaderSearchExcerpt';

export function PdfTtsPanel({
    ttsStatus,
    savedTtsPage,
    currentPage,
    ttsRate,
    setTtsRate,
    ttsEngine,
    setTtsEngine,
    ttsVoiceURI,
    setTtsVoiceURI,
    ttsVoices,
    lang,
    voicePrefs,
    onStart,
    onResumeFromSaved,
    onPause,
    onResume,
    onStop,
    onRestartFromCurrent,
    onVoicePrefsChanged,
}) {
    return (
        <div className="topbar-popup active" style={{ minWidth: '240px' }} onWheel={e => e.stopPropagation()}>
            <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-3">Leer en voz alta</p>
            {ttsStatus === 'idle' && savedTtsPage && savedTtsPage !== currentPage && (
                <button onClick={onResumeFromSaved}
                    className="w-full mb-2 py-2 rounded-xl font-bold text-sm transition border"
                    style={{ borderColor: 'var(--highlight)', color: 'var(--highlight)' }}>
                    ⏵ Continuar en pág. {savedTtsPage}
                </button>
            )}
            <div className="flex gap-1.5 mb-3">
                {ttsStatus === 'idle' && (
                    <button onClick={onStart}
                        className="flex-1 py-2 rounded-xl font-bold text-sm text-white transition"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        ▶ Leer esta página
                    </button>
                )}
                {ttsStatus === 'playing' && (
                    <button onClick={onPause}
                        className="flex-1 py-2 rounded-xl font-bold text-sm bg-black/10 dark:bg-white/10 transition hover:opacity-80">
                        ⏸ Pausar
                    </button>
                )}
                {ttsStatus === 'paused' && (
                    <button onClick={onResume}
                        className="flex-1 py-2 rounded-xl font-bold text-sm text-white transition"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        ▶ Continuar
                    </button>
                )}
                {ttsStatus !== 'idle' && (
                    <button onClick={onStop} aria-label="Detener lectura en voz alta"
                        className="px-3 py-2 rounded-xl font-bold text-sm bg-red-500/15 text-red-500 transition hover:bg-red-500/25">
                        ■
                    </button>
                )}
            </div>
            <p className="text-[9px] font-black uppercase opacity-40 tracking-widest mb-1">Velocidad</p>
            <div className="flex items-center gap-2 mb-3">
                <span className="text-xs opacity-50">🐢</span>
                <input type="range" min="0.5" max="2" step="0.1" value={ttsRate}
                    onChange={e => setTtsRate(parseFloat(e.target.value))}
                    onMouseUp={() => { if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className="flex-1 accent-[var(--highlight)]" />
                <span className="text-xs opacity-50">🐇</span>
                <span className="text-xs font-black opacity-70 min-w-[32px] text-right">{ttsRate.toFixed(1)}×</span>
            </div>
            <p className="text-[9px] font-black uppercase opacity-40 tracking-widest mb-1">Motor de voz</p>
            <div className="flex gap-1 mb-3">
                <button onClick={() => { setTtsEngine('neural'); if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-black transition ${ttsEngine === 'neural' ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-60 hover:opacity-100'}`}>
                    ✨ Neural
                </button>
                <button onClick={() => { setTtsEngine('system'); if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-black transition ${ttsEngine === 'system' ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-60 hover:opacity-100'}`}>
                    💻 Sistema
                </button>
            </div>
            <p className="text-[9px] font-black uppercase opacity-40 tracking-widest mb-1">Voz</p>
            {ttsEngine === 'neural' ? (
                <NeuralVoiceControls prefs={voicePrefs} reading={ttsStatus === 'playing'} onChanged={onVoicePrefsChanged} />
            ) : (
                <select
                    value={ttsVoiceURI}
                    onChange={e => { setTtsVoiceURI(e.target.value); if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className="w-full rounded-xl bg-black/5 dark:bg-white/5 px-2 py-2 text-xs font-medium outline-none border border-transparent focus:border-[var(--highlight)] transition"
                    style={{ color: 'var(--text-color)', backgroundColor: 'var(--surface-bg)' }}>
                    <option value="">Voz del sistema (auto)</option>
                    {ttsVoices.filter(v => v.lang?.toLowerCase().startsWith(lang === 'es' ? 'es' : 'en')).map(v => (
                        <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>
                    ))}
                </select>
            )}
            {ttsEngine === 'system' && ttsVoices.length === 0 && (
                <p className="mt-2 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[10px] font-bold text-amber-500">
                    ⚠ No se encontraron voces instaladas en el sistema. Prueba el motor Neural, o instala voces desde la configuración de idioma de Windows.
                </p>
            )}
            <p className="text-[9px] opacity-40 mt-2 leading-relaxed">
                Lee la página actual y pasa sola a la siguiente. Toca cualquier párrafo mientras lee para saltar ahí.
                {ttsEngine === 'system' && ttsVoices.length > 0 ? ` ${ttsVoices.length} voces disponibles.` : ''}
            </p>
        </div>
    );
}

export function PdfOutlinePanel({
    hasTabs,
    outline,
    outlineSearch,
    setOutlineSearch,
    currentPage,
    onSelectPage,
    onClose,
}) {
    return (
        <div className="absolute left-0 bottom-7 w-72 z-50 flex flex-col shadow-2xl border-r fade-in"
            style={{ top: hasTabs ? '88px' : '64px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b flex-shrink-0" style={{ borderColor: 'var(--border-color)' }}>
                <span className="font-black text-sm" style={{ color: 'var(--text-color)' }}>Índice</span>
                <button onClick={onClose} aria-label="Cerrar índice" className="p-1 opacity-50 hover:opacity-100 transition"><Icons.Close /></button>
            </div>
            <div className="px-3 pt-2.5 pb-1 flex-shrink-0">
                <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/5 rounded-lg px-2 py-1.5">
                    <Icons.Search className="w-3 h-3 opacity-40 flex-shrink-0" />
                    <input type="text" value={outlineSearch} onChange={e => setOutlineSearch(e.target.value)}
                        placeholder="Buscar en índice..." className="bg-transparent outline-none text-xs flex-1 min-w-0" style={{ color: 'var(--text-color)' }} />
                    {outlineSearch && <button onClick={() => setOutlineSearch('')} aria-label="Limpiar búsqueda en índice" className="opacity-40 hover:opacity-100 text-xs leading-none">×</button>}
                </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2" style={{ maxHeight: '460px', overscrollBehavior: 'contain' }}>
                {outline
                    .filter(it => !outlineSearch.trim() || it.title?.toLowerCase().includes(outlineSearch.trim().toLowerCase()) || String(it.page || '').includes(outlineSearch.trim()))
                    .map((it, i) => (
                        <button key={`${it.title}-${i}`} onClick={() => { if (it.page) onSelectPage(it.page); }}
                            disabled={!it.page}
                            className={`w-full text-left rounded-lg px-2 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/5 transition disabled:opacity-40 flex items-center gap-2 ${it.page === currentPage ? 'bg-[var(--highlight)]/15 font-black' : ''}`}
                            style={{ paddingLeft: `${8 + it.depth * 14}px`, color: 'var(--text-color)' }}>
                            <span className="flex-1 truncate opacity-80">{it.title}</span>
                            {it.page && <span className="text-[10px] font-black opacity-40 flex-shrink-0">{it.page}</span>}
                        </button>
                    ))}
            </div>
        </div>
    );
}

export function PdfSearchPanel({
    hasTabs,
    searchInputRef,
    searchQuery,
    setSearchQuery,
    searchResults,
    searchActiveIndex,
    isSearching,
    onRunSearch,
    onMoveSearchResult,
    onJumpToSearchIndex,
    onClose,
}) {
    return (
        <div className="absolute right-0 bottom-7 w-80 z-50 flex flex-col shadow-2xl border-l fade-in"
            style={{ top: hasTabs ? '88px' : '64px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 p-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex-1 min-w-0 flex items-center gap-2 bg-black/5 dark:bg-white/5 rounded-xl px-3 py-2">
                    <Icons.Search />
                    <input ref={searchInputRef} type="text" placeholder="Buscar en el PDF..." value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        onKeyDown={e => {
                            if (e.key !== 'Enter') return;
                            if (searchResults.length > 0) onMoveSearchResult(e.shiftKey ? -1 : 1);
                            else onRunSearch(searchQuery);
                        }}
                        className="flex-1 min-w-0 w-full bg-transparent outline-none text-sm font-medium"
                        style={{ color: 'var(--text-color)' }} />
                </div>
                <button onClick={() => onRunSearch(searchQuery)}
                    className="px-3 py-2 rounded-xl text-white text-xs font-black"
                    style={{ backgroundColor: 'var(--highlight)' }}>Ir</button>
                {searchResults.length > 0 && (
                    <div className="flex items-center gap-1">
                        <button onClick={() => onMoveSearchResult(-1)} aria-label="Resultado anterior" className="px-2 py-2 rounded-xl text-xs font-black bg-black/5 dark:bg-white/5 hover:opacity-80">↑</button>
                        <button onClick={() => onMoveSearchResult(1)} aria-label="Resultado siguiente" className="px-2 py-2 rounded-xl text-xs font-black bg-black/5 dark:bg-white/5 hover:opacity-80">↓</button>
                    </div>
                )}
                <button onClick={onClose} aria-label="Cerrar búsqueda" className="p-2 opacity-50 hover:opacity-100"><Icons.Close /></button>
            </div>
            <div className="flex-1 overflow-y-auto" style={{ maxHeight: '400px' }}>
                {isSearching && (
                    <div className="flex items-center justify-center p-8 gap-3 opacity-60">
                        <div className="loader" style={{ width: 20, height: 20, borderWidth: 2 }}></div>
                        <span className="text-sm font-bold">Buscando...</span>
                    </div>
                )}
                {!isSearching && searchResults.length === 0 && searchQuery && (
                    <p className="p-6 text-sm opacity-50 text-center font-medium">Sin resultados para &quot;{searchQuery}&quot;</p>
                )}
                {!isSearching && searchResults.length === 0 && !searchQuery && (
                    <p className="p-6 text-sm opacity-40 text-center">Escribe algo y presiona Enter</p>
                )}
                {!isSearching && searchResults.length > 0 && (
                    <div className="p-2">
                        <p className="text-[10px] font-black uppercase opacity-40 tracking-widest px-3 py-2">
                            {searchActiveIndex >= 0 ? `${searchActiveIndex + 1} / ` : ''}{searchResults.length}{searchResults.length >= 80 ? '+' : ''} resultados
                        </p>
                        {searchResults.map((r, i) => (
                            <button key={i} onClick={() => onJumpToSearchIndex(i)}
                                className={`w-full text-left px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition mb-1 ${searchActiveIndex === i ? 'ring-1 ring-[var(--highlight)]' : ''}`}>
                                <span className="text-[10px] font-black opacity-40 block mb-1">Pág. {r.page}</span>
                                <ReaderSearchExcerpt
                                    text={r.excerpt}
                                    query={searchQuery}
                                    className="text-xs leading-relaxed font-medium opacity-80 line-clamp-2"
                                />
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

export function PdfAnnotationsPanel({
    hasTabs,
    hasBookmarks,
    pdfAnnotationStats,
    filteredPdfAnnotations,
    annotationKindFilter,
    setAnnotationKindFilter,
    annotationColorFilter,
    setAnnotationColorFilter,
    annotationSearch,
    setAnnotationSearch,
    highlightColors,
    highlightLabels,
    onExportAnnotations,
    onJumpToPage,
    onDeleteHighlight,
    onClose,
}) {
    return (
        <div className="absolute right-0 bottom-7 w-80 z-50 flex flex-col shadow-2xl border-l fade-in"
            style={{ top: hasTabs ? '88px' : '64px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b flex-shrink-0"
                style={{ borderColor: 'var(--border-color)' }}>
                <span className="font-black text-sm" style={{ color: 'var(--text-color)' }}>Anotaciones</span>
                <div className="flex items-center gap-1">
                    {hasBookmarks && (
                        <button onClick={onExportAnnotations} className="px-2 py-1 rounded-lg text-[10px] font-black hover:bg-black/5 dark:hover:bg-white/5 transition opacity-50 hover:opacity-100" title="Exportar como Markdown">↓ MD</button>
                    )}
                    <button onClick={onClose} aria-label="Cerrar anotaciones" className="p-1 opacity-50 hover:opacity-100 transition"><Icons.Close /></button>
                </div>
            </div>
            {pdfAnnotationStats.total > 0 && (
                <div className="px-3 pt-2.5 pb-1 flex-shrink-0 space-y-2">
                    <div className="grid grid-cols-4 gap-1">
                        {[
                            ['all', 'Todo', pdfAnnotationStats.total],
                            ['highlight', 'Subr.', pdfAnnotationStats.highlight],
                            ['note', 'Notas', pdfAnnotationStats.note],
                            ['bookmark', 'Marks', pdfAnnotationStats.bookmark],
                        ].map(([id, label, count]) => (
                            <button key={id} onClick={() => setAnnotationKindFilter(id)}
                                className={`rounded-lg px-2 py-1 text-[10px] font-black transition ${annotationKindFilter === id ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-70 hover:opacity-100'}`}>
                                {label} {count || 0}
                            </button>
                        ))}
                    </div>
                    {pdfAnnotationStats.highlight > 0 && (
                        <div className="flex items-center gap-1">
                            <button onClick={() => setAnnotationColorFilter('all')}
                                className={`rounded-lg px-2 py-1 text-[10px] font-black transition ${annotationColorFilter === 'all' ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-70 hover:opacity-100'}`}>
                                Colores
                            </button>
                            {Object.entries(highlightColors).map(([id, bg]) => (
                                <button key={id} onClick={() => setAnnotationColorFilter(id)}
                                    title={`${highlightLabels[id]} (${pdfAnnotationStats.colors[id] || 0})`}
                                    className={`h-6 min-w-6 rounded-lg border px-1 text-[9px] font-black transition ${annotationColorFilter === id ? 'scale-105 border-white' : 'border-transparent opacity-80 hover:opacity-100'}`}
                                    style={{ background: bg }}>
                                    {pdfAnnotationStats.colors[id] || 0}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/5 rounded-lg px-2 py-1.5">
                        <Icons.Search className="w-3 h-3 opacity-40 flex-shrink-0" />
                        <input type="text" value={annotationSearch} onChange={e => setAnnotationSearch(e.target.value)}
                            placeholder="Buscar en anotaciones..." className="bg-transparent outline-none text-xs flex-1 min-w-0" style={{ color: 'var(--text-color)' }} />
                        {annotationSearch && <button onClick={() => setAnnotationSearch('')} aria-label="Limpiar búsqueda de anotaciones" className="opacity-40 hover:opacity-100 text-xs leading-none">×</button>}
                    </div>
                </div>
            )}
            <div className="flex-1 overflow-y-auto p-2" style={{ maxHeight: '420px', overscrollBehavior: 'contain' }}>
                {!filteredPdfAnnotations.length ? (
                    <p className="p-6 text-sm opacity-40 text-center font-medium">{annotationSearch.trim() ? `Sin resultados para "${annotationSearch}".` : 'Sin anotaciones todavía.'}</p>
                ) : filteredPdfAnnotations.map((b, i) => (
                    <div key={i} className="rounded-xl px-3 py-2.5 mb-1 group hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
                        onClick={() => onJumpToPage(b._page)}>
                        <div className="flex items-start gap-2">
                            {b._kind === 'highlight' && (
                                <span className="mt-0.5 w-3 h-3 rounded-sm flex-shrink-0"
                                    style={{ background: highlightColors[b._data.color] || highlightColors.yellow }} />
                            )}
                            {b._kind === 'note' && <span className="text-sm flex-shrink-0">N</span>}
                            {b._kind === 'bookmark' && <span className="text-sm flex-shrink-0">B</span>}
                            <div className="flex-1 min-w-0">
                                <span className="text-[10px] font-black opacity-40 block mb-0.5">Pág. {b._page}</span>
                                <p className="text-xs font-medium opacity-80 line-clamp-2">
                                    {b._kind === 'highlight' ? b._data.text : (b.note || `Página ${b._page}`)}
                                </p>
                            </div>
                            {b._kind === 'highlight' && (
                                <button onClick={(e) => { e.stopPropagation(); onDeleteHighlight(b._data.id); }}
                                    aria-label="Eliminar resaltado"
                                    className="opacity-0 group-hover:opacity-40 hover:!opacity-100 p-1 transition flex-shrink-0">
                                    <Icons.Close />
                                </button>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
