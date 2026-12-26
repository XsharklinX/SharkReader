import React from 'react';
import { Icons } from './icons';
import { HIGHLIGHT_PRESETS } from './epubReaderUtils';

export default function EpubAnnotationsPanel({
    hasTabs,
    annotationStats,
    currentAnnotations,
    filteredAnnotations,
    copiedAnnotations,
    annotationKindFilter,
    setAnnotationKindFilter,
    annotationColorFilter,
    setAnnotationColorFilter,
    annotationSearch,
    setAnnotationSearch,
    highlightLabels,
    onCopyAnnotations,
    onExportToObsidian,
    onExportAnnotations,
    onDeleteAnnotation,
    onJumpToAnnotation,
    onOpenQuoteModal,
    onClose,
}) {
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
                    <p className="text-[10px] font-black uppercase tracking-[0.22em] opacity-45">Anotaciones</p>
                    <p className="text-sm font-black">{annotationStats.total} en este libro</p>
                </div>
                <div className="flex items-center gap-1">
                    {currentAnnotations.length > 0 && (
                        <>
                            <button onClick={onCopyAnnotations} className="px-2 py-1 rounded-lg text-[10px] font-black hover:bg-black/5 dark:hover:bg-white/5 transition opacity-50 hover:opacity-100" title="Copiar (formato Obsidian)">
                                {copiedAnnotations ? '✓' : '⧉'}
                            </button>
                            <button onClick={onExportToObsidian} className="px-2 py-1 rounded-lg text-[10px] font-black hover:bg-black/5 dark:hover:bg-white/5 transition opacity-50 hover:opacity-100" title="Exportar a Obsidian (frontmatter + por capítulo)">
                                Obsidian
                            </button>
                            <button onClick={onExportAnnotations} className="px-2 py-1 rounded-lg text-[10px] font-black hover:bg-black/5 dark:hover:bg-white/5 transition opacity-50 hover:opacity-100" title="Exportar como Markdown">
                                ↓ MD
                            </button>
                        </>
                    )}
                    <button onClick={onClose} aria-label="Cerrar anotaciones" className="p-2 opacity-50 hover:opacity-100 transition">
                        <Icons.Close />
                    </button>
                </div>
            </div>
            {currentAnnotations.length > 0 && (
                <div className="px-3 pt-2.5 pb-1 space-y-2">
                    <div className="grid grid-cols-4 gap-1">
                        {[
                            ['all', 'Todo', annotationStats.total],
                            ['highlight', 'Subr.', annotationStats.highlight],
                            ['note', 'Notas', annotationStats.note],
                            ['bookmark', 'Marks', annotationStats.bookmark],
                        ].map(([id, label, count]) => (
                            <button key={id} onClick={() => setAnnotationKindFilter(id)}
                                className={`rounded-lg px-2 py-1 text-[10px] font-black transition ${annotationKindFilter === id ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-70 hover:opacity-100'}`}>
                                {label} {count || 0}
                            </button>
                        ))}
                    </div>
                    {annotationStats.highlight > 0 && (
                        <div className="flex items-center gap-1">
                            <button onClick={() => setAnnotationColorFilter('all')}
                                className={`rounded-lg px-2 py-1 text-[10px] font-black transition ${annotationColorFilter === 'all' ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-70 hover:opacity-100'}`}>
                                Colores
                            </button>
                            {Object.entries(HIGHLIGHT_PRESETS).map(([id, preset]) => (
                                <button key={id} onClick={() => setAnnotationColorFilter(id)}
                                    title={`${highlightLabels[id] || preset.label} (${annotationStats.colors[id] || 0})`}
                                    className={`h-6 min-w-6 rounded-lg border px-1 text-[9px] font-black transition ${annotationColorFilter === id ? 'scale-105 border-white' : 'border-transparent opacity-80 hover:opacity-100'}`}
                                    style={{ backgroundColor: preset.fill.replace(/0\.\d+\)/, '0.8)') }}>
                                    {annotationStats.colors[id] || 0}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/5 rounded-lg px-2 py-1.5">
                        <Icons.Search className="w-3 h-3 opacity-40 flex-shrink-0" />
                        <input
                            type="text"
                            value={annotationSearch}
                            onChange={e => setAnnotationSearch(e.target.value)}
                            placeholder="Buscar en anotaciones..."
                            className="bg-transparent outline-none text-xs flex-1 min-w-0"
                            style={{ color: 'var(--text-color)' }}
                        />
                        {annotationSearch && <button onClick={() => setAnnotationSearch('')} aria-label="Limpiar búsqueda de anotaciones" className="opacity-40 hover:opacity-100 text-xs leading-none">×</button>}
                    </div>
                </div>
            )}
            <div className="flex-1 overflow-y-auto p-3 space-y-2" style={{ overscrollBehavior: 'contain' }}>
                {currentAnnotations.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-black/10 dark:border-white/10 p-4 text-sm opacity-60">
                        Todavía no hay anotaciones en este libro.
                    </div>
                ) : (() => {
                    const filtered = filteredAnnotations;
                    if (!filtered.length) {
                        return <div className="rounded-2xl border border-dashed border-black/10 dark:border-white/10 p-4 text-sm opacity-50">Sin resultados para “{annotationSearch}”.</div>;
                    }
                    return filtered.map(entry => (
                        <div key={entry.id} className="rounded-2xl border border-black/5 bg-black/5 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                        <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-widest" style={{
                                            backgroundColor: entry.kind === 'highlight'
                                                ? HIGHLIGHT_PRESETS[entry.color]?.fill?.replace(/0\.\d+\)/, '0.35)') || 'rgba(250, 204, 21, 0.35)'
                                                : 'rgba(148, 163, 184, 0.16)',
                                            color: 'var(--text-color)',
                                        }}>
                                            {entry.kind === 'highlight' ? (highlightLabels[entry.color] || 'Subrayado') : entry.kind === 'note' ? 'Nota' : 'Marcador'}
                                        </span>
                                        {entry.date && <span className="text-[10px] opacity-40 font-bold">{entry.date}</span>}
                                    </div>
                                    <p className="text-sm font-semibold leading-relaxed break-words">{entry.preview || 'Sin texto'}</p>
                                </div>
                                <button onClick={() => onDeleteAnnotation(entry)} className="p-1.5 rounded-xl text-red-500/70 hover:text-red-500 hover:bg-red-500/10 transition">
                                    <Icons.Trash className="w-4 h-4" />
                                </button>
                            </div>
                            <div className="mt-3 flex items-center gap-2">
                                <button onClick={() => onJumpToAnnotation(entry.cfi)} className="rounded-xl bg-[var(--highlight)]/15 px-3 py-1.5 text-xs font-black text-[var(--highlight)] hover:bg-[var(--highlight)]/20 transition">
                                    Ir a la anotación
                                </button>
                                {entry.kind === 'highlight' && entry.preview && (
                                    <button onClick={() => onOpenQuoteModal(entry.preview)}
                                        className="rounded-xl bg-black/5 dark:bg-white/5 px-3 py-1.5 text-xs font-black opacity-70 hover:opacity-100 transition"
                                        title="Crear imagen de cita con este subrayado">
                                        🖼 Imagen
                                    </button>
                                )}
                            </div>
                        </div>
                    ));
                })()}
            </div>
        </div>
    );
}
