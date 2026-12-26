import React from 'react';
import { Icons } from './icons';
import ReaderSearchExcerpt from './ReaderSearchExcerpt';

export default function EpubSearchPanel({
    hasTabs,
    searchInputRef,
    searchQuery,
    setSearchQuery,
    onSearchKey,
    onRunSearch,
    searchResults,
    searchGroups,
    searchActiveIndex,
    openSearchGroups,
    setOpenSearchGroups,
    isSearching,
    searchLimit,
    onMoveSearchResult,
    onJumpToSearchIndex,
    onClose,
}) {
    return (
        <div
            className="absolute right-0 bottom-7 w-80 z-50 flex flex-col shadow-2xl border-l fade-in"
            style={{ top: hasTabs ? '88px' : '64px', backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)' }}
            onClick={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
        >
            <div className="flex items-center gap-2 p-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex-1 min-w-0 flex items-center gap-2 bg-black/5 dark:bg-white/5 rounded-xl px-3 py-2">
                    <Icons.Search />
                    <input
                        ref={searchInputRef}
                        type="text"
                        placeholder="Buscar en el libro..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        onKeyDown={onSearchKey}
                        className="flex-1 min-w-0 w-full bg-transparent outline-none text-sm font-medium"
                        style={{ color: 'var(--text-color)' }}
                    />
                </div>
                <button onClick={() => onRunSearch(searchQuery)}
                    className="px-3 py-2 rounded-xl text-white text-xs font-black transition"
                    style={{ backgroundColor: 'var(--highlight)' }}>
                    Ir
                </button>
                {searchResults.length > 0 && (
                    <div className="flex items-center gap-1">
                        <button onClick={() => onMoveSearchResult(-1)} aria-label="Resultado anterior" className="px-2 py-2 rounded-xl text-xs font-black bg-black/5 dark:bg-white/5 hover:opacity-80">↑</button>
                        <button onClick={() => onMoveSearchResult(1)} aria-label="Resultado siguiente" className="px-2 py-2 rounded-xl text-xs font-black bg-black/5 dark:bg-white/5 hover:opacity-80">↓</button>
                    </div>
                )}
                <button onClick={onClose} aria-label="Cerrar búsqueda" className="p-2 opacity-50 hover:opacity-100 transition">
                    <Icons.Close />
                </button>
            </div>

            <div className="flex-1 overflow-y-auto">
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
                    <p className="p-6 text-sm opacity-40 text-center">Escribe algo y presiona Enter o &quot;Ir&quot;</p>
                )}
                {!isSearching && searchResults.length > 0 && (
                    <div className="p-2">
                        <p className="text-[10px] font-black uppercase opacity-40 tracking-widest px-3 py-2">
                            {searchActiveIndex >= 0 ? `${searchActiveIndex + 1} / ` : ''}{searchResults.length}{searchResults._truncated ? '+' : ''} resultados en {searchGroups.length} {searchGroups.length === 1 ? 'capítulo' : 'capítulos'}
                        </p>
                        {searchResults._truncated && (
                            <p className="text-[10px] px-3 pb-2 opacity-50">Hay más de {searchLimit}: se muestran los primeros. Usa un término más específico para verlos todos.</p>
                        )}
                        <p className="text-[10px] px-3 pb-2 opacity-50">Las marcas amarillas de la barra de abajo son los resultados.</p>
                        {searchGroups.map(group => {
                            const hasActive = group.items.some(it => it.index === searchActiveIndex);
                            const open = hasActive || openSearchGroups.has(group.key);
                            return (
                                <div key={group.key} className="mb-1">
                                    <button type="button" aria-expanded={open}
                                        onClick={() => setOpenSearchGroups(prev => { const next = new Set(prev); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next; })}
                                        className={`w-full flex items-center gap-2 text-left px-3 py-2 rounded-xl text-xs font-bold transition hover:bg-black/5 dark:hover:bg-white/5 ${hasActive ? 'bg-black/5 dark:bg-white/5' : ''}`}>
                                        <span className="opacity-40 text-[10px] w-3">{open ? '▾' : '▸'}</span>
                                        <span className="flex-1 truncate">{group.chapter}</span>
                                        <span className="text-[10px] font-black opacity-50">{group.items.length}</span>
                                    </button>
                                    {open && group.items.map(({ result, index }) => (
                                        <button key={index} onClick={() => onJumpToSearchIndex(index)}
                                            className={`w-full text-left pl-8 pr-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition mb-0.5 ${searchActiveIndex === index ? 'ring-1 ring-[var(--highlight)]' : ''}`}>
                                            <ReaderSearchExcerpt
                                                text={result.excerpt}
                                                query={searchQuery}
                                                className="text-xs leading-relaxed font-medium opacity-80 line-clamp-3"
                                            />
                                        </button>
                                    ))}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
