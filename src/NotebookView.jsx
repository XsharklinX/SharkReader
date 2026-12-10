// S1 — El Cuaderno: todos tus subrayados, notas y marcadores en una pantalla
// entera. Libros a la izquierda, anotaciones por capítulo en el centro, con la
// nota propia editable ahí mismo, filtros por color y tipo, y exportar a
// Markdown u Obsidian.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EpubCFI } from 'epubjs';
import { Icons } from './icons';
import { useHighlightLabels, setHighlightLabel, HIGHLIGHT_SWATCHES, HIGHLIGHT_LABEL_DEFAULTS } from './highlightLabels';
import { useModalA11y } from './hooks/useModalA11y';
import { buildAnnotationEntries, buildObsidianNote, HIGHLIGHT_COLOR_LABELS } from './annotationExport';
import { getSectionLabels, normalizeForSearch } from './fullTextSearch';

const NOTE_SWATCH = '#a78bfa';
const BOOKMARK_SWATCH = '#f59e0b';
const COLOR_ORDER = ['yellow', 'green', 'blue', 'pink'];
const cfiTool = new EpubCFI();

function spineIndexOf(cfi) {
    const m = /^epubcfi\(\/6\/(\d+)/.exec(String(cfi || ''));
    return m ? Number(m[1]) / 2 - 1 : -1;
}

function compareEntries(a, b) {
    if (a.page || b.page) return (Number(a.page) || 0) - (Number(b.page) || 0);
    const ia = spineIndexOf(a.cfi);
    const ib = spineIndexOf(b.cfi);
    if (ia !== ib) return ia - ib;
    try { return cfiTool.compare(a.cfi, b.cfi); } catch (_) { return 0; }
}

function downloadText(name, content, mime = 'text/markdown') {
    const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeFile = (name) => String(name || 'Libro').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Libro';

// Nota propia editable: texto → clic → área de texto; se guarda al salir o con Ctrl+Intro.
function EditableNote({ value, placeholder, onSave, multilineHint, emphasis = false }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value || '');
    const ref = useRef(null);
    useEffect(() => { if (!editing) setDraft(value || ''); }, [value, editing]);
    useEffect(() => {
        if (!editing || !ref.current) return;
        ref.current.focus();
        ref.current.setSelectionRange(ref.current.value.length, ref.current.value.length);
    }, [editing]);
    const commit = () => {
        setEditing(false);
        if ((draft || '').trim() !== (value || '').trim()) onSave(draft);
    };
    if (editing) {
        return (
            <textarea
                ref={ref}
                value={draft}
                rows={Math.min(8, Math.max(2, draft.split('\n').length + 1))}
                onChange={e => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={e => {
                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(value || ''); setEditing(false); }
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); }
                }}
                aria-label={placeholder}
                data-local-escape=""
                className="w-full resize-y rounded-xl border px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-[var(--highlight)]"
                style={{ backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', color: 'var(--text-color)' }}
            />
        );
    }
    return (
        <button onClick={() => setEditing(true)} title={multilineHint}
            className={`w-full text-left rounded-xl px-3 py-2 text-[13px] leading-relaxed transition hover:bg-[color-mix(in_srgb,var(--text-color)_6%,transparent)] ${value ? '' : 'opacity-45'}`}
            style={value || emphasis ? { backgroundColor: 'color-mix(in srgb, var(--text-color) 5%, transparent)', border: '1px solid var(--border-color)' } : undefined}>
            <span aria-hidden="true">✎ </span>{value || placeholder}
        </button>
    );
}

export default function NotebookView({
    books = [],
    onClose,
    openBook,
    toggleBookmarkInApp,
    updateAnnotation,
    exportAnnotations,
    exportSingleQuote,
    exportQuotesAsImage,
    addons = {},
    appliedTheme,
}) {
    const highlightLabels = useHighlightLabels();
    const dialogRef = useModalA11y(true, onClose);
    const [search, setSearch] = useState('');
    const [kindFilter, setKindFilter] = useState('all');   // all | highlight | note | bookmark
    const [colorFilter, setColorFilter] = useState('all'); // all | yellow | green | blue | pink
    const [showLabelEditor, setShowLabelEditor] = useState(false);
    const [copiedId, setCopiedId] = useState(null);

    const entries = useMemo(() => buildAnnotationEntries(books, {
        getColorLabel: (color) => highlightLabels[color] || HIGHLIGHT_COLOR_LABELS[color] || HIGHLIGHT_COLOR_LABELS.yellow,
    }), [books, highlightLabels]);

    const bookList = useMemo(() => {
        const map = new Map();
        entries.forEach(entry => {
            if (!map.has(entry.bookId)) {
                const book = books.find(b => b.id === entry.bookId);
                map.set(entry.bookId, { bookId: entry.bookId, book, name: entry.bookName, author: entry.bookAuthor, total: 0, highlights: 0, notes: 0, bookmarks: 0 });
            }
            const g = map.get(entry.bookId);
            g.total += 1;
            if (entry.kind === 'highlight') g.highlights += 1;
            else if (entry.kind === 'note') g.notes += 1;
            else g.bookmarks += 1;
        });
        return [...map.values()].sort((a, b) => (b.book?.lastReadDate || 0) - (a.book?.lastReadDate || 0));
    }, [entries, books]);

    const [selected, setSelected] = useState(() => 'all');
    useEffect(() => {
        if (selected !== 'all' && !bookList.some(b => b.bookId === selected)) setSelected('all');
    }, [bookList, selected]);

    // Nombres de capítulo del libro elegido (se leen del propio EPUB).
    const [chapterLabels, setChapterLabels] = useState({ bookId: null, map: new Map() });
    useEffect(() => {
        if (selected === 'all') return undefined;
        const record = books.find(b => b.id === selected);
        if (!record || record.type !== 'epub') return undefined;
        let alive = true;
        getSectionLabels(record)
            .then(map => { if (alive) setChapterLabels({ bookId: selected, map }); })
            .catch(() => {});
        return () => { alive = false; };
    }, [selected, books]);

    const chapterOf = (entry) => {
        if (entry.page) return `Página ${entry.page}`;
        const idx = spineIndexOf(entry.cfi);
        if (idx < 0) return '';
        const label = chapterLabels.bookId === entry.bookId ? chapterLabels.map.get(idx) : '';
        return label || `Parte ${idx + 1}`;
    };

    const needle = normalizeForSearch(search.trim());
    const visible = useMemo(() => entries
        .filter(e => selected === 'all' || e.bookId === selected)
        .filter(e => kindFilter === 'all' || e.kind === kindFilter)
        .filter(e => colorFilter === 'all' || (e.kind === 'highlight' && e.color === colorFilter))
        .filter(e => !needle || normalizeForSearch(`${e.text} ${e.comment} ${e.bookName} ${e.colorLabel}`).includes(needle))
        .sort((a, b) => (a.bookId === b.bookId ? compareEntries(a, b) : 0)),
    [entries, selected, kindFilter, colorFilter, needle]);

    // Grupos: por libro (vista «Todos») o por capítulo (un libro).
    const groups = useMemo(() => {
        const out = [];
        visible.forEach(entry => {
            const key = selected === 'all' ? entry.bookId : chapterOf(entry);
            const title = selected === 'all' ? entry.bookName : key;
            const last = out[out.length - 1];
            if (last && last.key === key) last.items.push(entry);
            else out.push({ key, title, items: [entry] });
        });
        return out;
    }, [visible, selected, chapterLabels]); // eslint-disable-line react-hooks/exhaustive-deps

    const current = selected === 'all' ? null : bookList.find(b => b.bookId === selected);
    const totals = current || bookList.reduce((acc, b) => ({
        total: acc.total + b.total, highlights: acc.highlights + b.highlights, notes: acc.notes + b.notes, bookmarks: acc.bookmarks + b.bookmarks,
    }), { total: 0, highlights: 0, notes: 0, bookmarks: 0 });

    const exportObsidian = () => {
        if (!current) return;
        const items = entries.filter(e => e.bookId === current.bookId).sort(compareEntries);
        downloadText(`${safeFile(current.name)}.md`, buildObsidianNote({ bookName: current.name, bookAuthor: current.author, items }, { chapterOf }));
    };

    const copyEntry = async (entry) => {
        const text = entry.kind === 'highlight' ? `«${entry.text}» — ${entry.bookName}` : entry.text;
        try { await navigator.clipboard.writeText(text); setCopiedId(entry.id); setTimeout(() => setCopiedId(null), 1500); } catch (_) {}
    };

    const deleteEntry = (entry) => {
        const what = entry.kind === 'highlight' ? 'este subrayado' : entry.kind === 'note' ? 'esta nota' : 'este marcador';
        if (!window.confirm(`¿Eliminar ${what}?`)) return;
        toggleBookmarkInApp(entry.bookId, entry.cfi, entry.rawNote || entry.text, true);
    };

    const goTo = (entry) => { openBook(entry.bookId, entry.page ? String(entry.page) : entry.cfi); onClose(); };

    const chip = (active) => ({
        backgroundColor: active ? 'color-mix(in srgb, var(--highlight) 16%, transparent)' : 'transparent',
        color: active ? 'var(--highlight)' : 'var(--text-color)',
        borderColor: active ? 'color-mix(in srgb, var(--highlight) 45%, transparent)' : 'var(--border-color)',
    });

    return (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Cuaderno" tabIndex={-1}
            className="fixed inset-0 z-[350] flex flex-col outline-none fade-in"
            style={{ backgroundColor: 'var(--bg-color)', color: 'var(--text-color)' }}>

            {/* Cabecera */}
            <header className="flex h-14 flex-shrink-0 items-center gap-3 border-b px-4" style={{ borderColor: 'var(--border-color)' }}>
                <button onClick={onClose} className="rb-btn"><Icons.Back /><span>Volver</span></button>
                <h1 className="text-base font-black">Cuaderno</h1>
                <span className="text-xs font-semibold opacity-50">{bookList.reduce((n, b) => n + b.total, 0)} anotaciones en {bookList.length} {bookList.length === 1 ? 'libro' : 'libros'}</span>
                <div className="ml-auto flex w-full max-w-sm items-center gap-2 rounded-xl border px-3 py-1.5" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--surface-bg)' }}>
                    <span className="opacity-45 [&>svg]:h-4 [&>svg]:w-4"><Icons.Search /></span>
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar en subrayados y notas…"
                        aria-label="Buscar en subrayados y notas"
                        className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ color: 'var(--text-color)' }} />
                    {search && <button onClick={() => setSearch('')} aria-label="Limpiar búsqueda" className="opacity-50 hover:opacity-100">×</button>}
                </div>
                <button onClick={onClose} aria-label="Cerrar el Cuaderno" className="rb-btn"><Icons.Close /></button>
            </header>

            <div className="flex min-h-0 flex-1">
                {/* Libros */}
                <nav aria-label="Libros con anotaciones" className="w-[270px] flex-shrink-0 overflow-y-auto border-r p-2.5" style={{ borderColor: 'var(--border-color)' }}>
                    <button onClick={() => setSelected('all')}
                        className="mb-1 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-bold transition hover:bg-[color-mix(in_srgb,var(--text-color)_6%,transparent)]"
                        style={selected === 'all' ? { backgroundColor: 'color-mix(in srgb, var(--highlight) 15%, transparent)' } : undefined}
                        aria-current={selected === 'all' ? 'true' : undefined}>
                        <span className="flex h-9 w-6 items-center justify-center rounded opacity-70 [&>svg]:h-4 [&>svg]:w-4"><Icons.Library /></span>
                        <span className="flex-1">Todos los libros</span>
                        <span className="text-xs font-black opacity-50 tabular-nums">{bookList.reduce((n, b) => n + b.total, 0)}</span>
                    </button>
                    {bookList.map(item => (
                        <button key={item.bookId} onClick={() => setSelected(item.bookId)}
                            className="mb-0.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-[color-mix(in_srgb,var(--text-color)_6%,transparent)]"
                            style={selected === item.bookId ? { backgroundColor: 'color-mix(in srgb, var(--highlight) 15%, transparent)' } : undefined}
                            aria-current={selected === item.bookId ? 'true' : undefined}>
                            <span className="h-9 w-6 flex-shrink-0 overflow-hidden rounded bg-cover bg-center shadow flex items-center justify-center text-[10px] font-black text-white"
                                style={{ backgroundImage: item.book?.coverUrl ? `url(${item.book.coverUrl})` : 'none', backgroundColor: item.book?.color || '#334155' }}>
                                {!item.book?.coverUrl && (item.name || '?').charAt(0)}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13px] font-bold">{item.name}</span>
                                {item.author && <span className="block truncate text-[11px] opacity-50">{item.author}</span>}
                            </span>
                            <span className="text-xs font-black opacity-50 tabular-nums">{item.total}</span>
                        </button>
                    ))}
                </nav>

                {/* Anotaciones */}
                <main className="min-w-0 flex-1 overflow-y-auto">
                    <div className="mx-auto max-w-3xl px-6 py-5">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 className="mr-1 text-lg font-black">{current ? current.name : 'Todos los libros'}</h2>
                            {totals.highlights > 0 && <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ backgroundColor: 'color-mix(in srgb, var(--text-color) 8%, transparent)' }}>{totals.highlights} {totals.highlights === 1 ? 'subrayado' : 'subrayados'}</span>}
                            {totals.notes > 0 && <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ backgroundColor: 'color-mix(in srgb, var(--text-color) 8%, transparent)' }}>{totals.notes} {totals.notes === 1 ? 'nota' : 'notas'}</span>}
                            {totals.bookmarks > 0 && <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ backgroundColor: 'color-mix(in srgb, var(--text-color) 8%, transparent)' }}>{totals.bookmarks} {totals.bookmarks === 1 ? 'marcador' : 'marcadores'}</span>}
                            <div className="ml-auto flex items-center gap-1.5">
                                <button className="rb-btn" style={{ border: '1px solid var(--border-color)' }}
                                    onClick={() => exportAnnotations('md', current ? { bookId: current.bookId } : {})}>
                                    <Icons.Export /> Markdown
                                </button>
                                <button className="rb-btn" style={{ border: '1px solid var(--border-color)' }} disabled={!current}
                                    title={current ? 'Una nota de Obsidian con los subrayados por capítulo' : 'Elige un libro para exportarlo a Obsidian'}
                                    onClick={exportObsidian}>
                                    <Icons.Export /> Obsidian
                                </button>
                                {addons.quotePosters && (
                                    <button className="rb-btn" onClick={exportQuotesAsImage} title="Subrayados como imagen"><Icons.Image /></button>
                                )}
                            </div>
                        </div>

                        {/* Filtros */}
                        <div className="mt-4 flex flex-wrap items-center gap-1.5">
                            {[['all', 'Todo'], ['highlight', 'Subrayados'], ['note', 'Notas'], ['bookmark', 'Marcadores']].map(([id, label]) => (
                                <button key={id} onClick={() => { setKindFilter(id); if (id !== 'highlight' && id !== 'all') setColorFilter('all'); }}
                                    aria-pressed={kindFilter === id}
                                    className="rounded-full border px-3 py-1 text-xs font-bold transition" style={chip(kindFilter === id)}>
                                    {label}
                                </button>
                            ))}
                            <span className="mx-1.5 h-4 w-px" style={{ backgroundColor: 'var(--border-color)' }} />
                            {COLOR_ORDER.map(color => (
                                <button key={color} onClick={() => { setColorFilter(c => c === color ? 'all' : color); setKindFilter(k => (k === 'note' || k === 'bookmark') ? 'all' : k); }}
                                    aria-pressed={colorFilter === color}
                                    className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold transition" style={chip(colorFilter === color)}>
                                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: HIGHLIGHT_SWATCHES[color] }} />
                                    {highlightLabels[color] || HIGHLIGHT_LABEL_DEFAULTS[color]}
                                </button>
                            ))}
                            <button onClick={() => setShowLabelEditor(p => !p)} aria-expanded={showLabelEditor}
                                className="ml-1 rounded-full px-2 py-1 text-xs font-semibold opacity-55 transition hover:opacity-100">
                                Nombres de los colores…
                            </button>
                        </div>
                        {showLabelEditor && (
                            <div className="mt-3 grid gap-2 rounded-2xl border p-3 sm:grid-cols-2" style={{ borderColor: 'var(--border-color)' }}>
                                {COLOR_ORDER.map(color => (
                                    <label key={color} className="flex items-center gap-2">
                                        <span className="h-4 w-4 flex-shrink-0 rounded-full" style={{ backgroundColor: HIGHLIGHT_SWATCHES[color] }} />
                                        <input type="text" defaultValue={highlightLabels[color]} maxLength={24}
                                            placeholder={HIGHLIGHT_LABEL_DEFAULTS[color]}
                                            onBlur={e => setHighlightLabel(color, e.target.value)}
                                            onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
                                            className="min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-xs outline-none focus:border-[var(--highlight)]"
                                            style={{ backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', color: 'var(--text-color)' }} />
                                    </label>
                                ))}
                            </div>
                        )}

                        {/* Lista */}
                        {groups.length === 0 ? (
                            <div className="mt-16 text-center">
                                <p className="text-base font-black">{entries.length === 0 ? 'Aún no tienes anotaciones' : 'Nada con esos filtros'}</p>
                                <p className="mx-auto mt-1.5 max-w-sm text-sm opacity-55">
                                    {entries.length === 0
                                        ? 'En el lector, «Anotar» → «Subrayar al seleccionar» y selecciona una frase. Aparecerá aquí, en su capítulo.'
                                        : 'Prueba con otro libro, otra palabra o quita algún filtro.'}
                                </p>
                                {entries.length > 0 && (
                                    <button className="rb-btn mt-4" style={{ border: '1px solid var(--border-color)' }}
                                        onClick={() => { setSearch(''); setKindFilter('all'); setColorFilter('all'); }}>Quitar filtros</button>
                                )}
                            </div>
                        ) : groups.map(group => (
                            <section key={`${group.key}-${group.items[0].id}`} className="mt-7">
                                <h3 className="mb-3 text-[11px] font-black uppercase tracking-[0.16em] opacity-50">{group.title}</h3>
                                <div className="space-y-4">
                                    {group.items.map(entry => {
                                        const swatch = entry.kind === 'highlight' ? (HIGHLIGHT_SWATCHES[entry.color] || HIGHLIGHT_SWATCHES.yellow)
                                            : entry.kind === 'note' ? NOTE_SWATCH : BOOKMARK_SWATCH;
                                        return (
                                            <article key={entry.id} className="group rounded-2xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--surface-bg)' }}>
                                                {entry.kind === 'highlight' ? (
                                                    <blockquote className="border-l-[3px] pl-3 text-[15.5px] leading-relaxed" style={{ borderColor: swatch, fontFamily: 'Georgia, "Times New Roman", serif' }}>
                                                        {entry.text || 'Sin texto'}
                                                    </blockquote>
                                                ) : entry.kind === 'bookmark' ? (
                                                    <p className="flex items-center gap-2 text-sm font-semibold"><span style={{ color: swatch }}>🔖</span>{entry.text || 'Marcador'}</p>
                                                ) : null}

                                                {entry.kind === 'highlight' && (
                                                    <div className="mt-2.5">
                                                        <EditableNote value={entry.comment} placeholder="Añadir una nota a este subrayado"
                                                            multilineHint="Clic para escribir · Ctrl+Intro guarda · Esc cancela"
                                                            onSave={(text) => updateAnnotation(entry.bookId, entry.cfi, entry.rawNote, { comment: text })} />
                                                    </div>
                                                )}
                                                {entry.kind === 'note' && (
                                                    <div className="border-l-[3px] pl-1" style={{ borderColor: swatch }}>
                                                        <EditableNote value={entry.text} placeholder="Nota vacía" emphasis
                                                            multilineHint="Clic para editar · Ctrl+Intro guarda · Esc cancela"
                                                            onSave={(text) => { if (text.trim()) updateAnnotation(entry.bookId, entry.cfi, entry.rawNote, { note: text.trim() }); }} />
                                                    </div>
                                                )}

                                                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold">
                                                    {entry.kind === 'highlight' && (
                                                        <span className="flex items-center gap-1.5 opacity-70"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: swatch }} />{entry.colorLabel}</span>
                                                    )}
                                                    {entry.kind === 'note' && <span className="opacity-70" style={{ color: swatch }}>Nota al margen</span>}
                                                    {selected === 'all' && <span className="opacity-50">{chapterOf(entry)}</span>}
                                                    {entry.date && <span className="opacity-45">{entry.date}</span>}
                                                    <span className="ml-auto flex items-center gap-1 opacity-60 transition group-hover:opacity-100 group-focus-within:opacity-100">
                                                        <button onClick={() => goTo(entry)} className="rounded-lg px-2 py-1 hover:bg-[color-mix(in_srgb,var(--text-color)_8%,transparent)]">Abrir en el libro</button>
                                                        {entry.kind !== 'bookmark' && (
                                                            <button onClick={() => copyEntry(entry)} className="rounded-lg px-2 py-1 hover:bg-[color-mix(in_srgb,var(--text-color)_8%,transparent)]">
                                                                {copiedId === entry.id ? 'Copiado' : 'Copiar'}
                                                            </button>
                                                        )}
                                                        {addons.quotePosters && entry.kind === 'highlight' && (
                                                            <button onClick={() => exportSingleQuote(entry.text, entry.bookName, entry.bookAuthor, appliedTheme)} className="rounded-lg px-2 py-1 hover:bg-[color-mix(in_srgb,var(--text-color)_8%,transparent)]">Imagen</button>
                                                        )}
                                                        <button onClick={() => deleteEntry(entry)} className="rounded-lg px-2 py-1 text-red-400 hover:bg-red-500/10">Eliminar</button>
                                                    </span>
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>
                            </section>
                        ))}
                    </div>
                </main>
            </div>
        </div>
    );
}
