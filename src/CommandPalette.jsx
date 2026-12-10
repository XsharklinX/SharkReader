// Paleta de comandos (Ctrl+K): buscador de acciones y libros.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from './icons';
import { filterCommands, filterBooksForPalette } from './commandPaletteSearch';
import { searchInsideBooks, searchAnnotations, splitForHighlight } from './fullTextSearch';

const SECTION_TITLES = {
    book: 'Libros',
    inside: 'Dentro de los libros',
    highlight: 'Tus subrayados',
    note: 'Tus notas',
    command: 'Comandos',
};
const HL_SWATCH = { yellow: 'rgba(250,204,21,0.45)', green: 'rgba(34,197,94,0.4)', blue: 'rgba(99,179,237,0.45)', pink: 'rgba(244,114,182,0.45)' };

function Marked({ text, query }) {
    return splitForHighlight(text, query).map((part, i) => part.match
        ? <mark key={i} className="rounded px-0.5" style={{ backgroundColor: 'color-mix(in srgb, var(--highlight) 30%, transparent)', color: 'inherit' }}>{part.text}</mark>
        : <React.Fragment key={i}>{part.text}</React.Fragment>);
}

export default function CommandPalette({
    open,
    onClose,
    books = [],
    lastReadId,
    openBook,
    setView,
    setSettingsOpen,
    setShowWorkshop,
    setShowAnnotationsModal,
    setTheme,
    exportZipBackup,
    spinBookRoulette,
    openFilePicker,
    openFolderPicker,
    onOpenLibraryRepair,
    lang,
}) {
    const [query, setQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef(null);
    const listRef = useRef(null);
    // B2 — resultados dentro de los libros (asíncronos, con cancelación)
    const [inside, setInside] = useState({ query: '', items: [], done: 0, total: 0, searching: false });
    const searchGenRef = useRef(0);
    useEffect(() => {
        const q = query.trim();
        const gen = ++searchGenRef.current;
        if (!open || q.length < 3) {
            setInside({ query: q, items: [], done: 0, total: 0, searching: false });
            return undefined;
        }
        setInside(prev => ({ query: q, items: prev.query === q ? prev.items : [], done: 0, total: 0, searching: true }));
        const timer = setTimeout(() => {
            const isCancelled = () => searchGenRef.current !== gen;
            // Primero lo que estás leyendo, luego lo más reciente.
            const ordered = [...books].sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0));
            searchInsideBooks(ordered, q, {
                isCancelled,
                onResults: (items) => { if (!isCancelled()) setInside(prev => ({ ...prev, items })); },
                onProgress: (done, total) => { if (!isCancelled()) setInside(prev => ({ ...prev, done, total })); },
            }).finally(() => {
                if (!isCancelled()) setInside(prev => ({ ...prev, searching: false }));
            });
        }, 350);
        return () => clearTimeout(timer);
    }, [query, open, books]);

    useEffect(() => {
        if (open) {
            setQuery('');
            setActiveIndex(0);
            const timer = setTimeout(() => inputRef.current?.focus(), 30);
            return () => clearTimeout(timer);
        }
    }, [open]);

    const lastBook = useMemo(() => books.find(b => b.id === lastReadId) || null, [books, lastReadId]);

    const commands = useMemo(() => {
        const run = (fn) => () => { fn(); onClose(); };
        const list = [];
        if (lastBook) {
            list.push({ id: 'continue', icon: '▶️', label: `Continuar leyendo: ${lastBook.name}`, hint: `${lastBook.progress || 0}%`, keywords: 'continuar leer seguir ultimo', action: run(() => openBook(lastBook.id)) });
        }
        list.push(
            { id: 'go-library', icon: '📚', label: 'Ir a la Biblioteca', keywords: 'biblioteca library inicio home', action: run(() => setView('library')) },
            { id: 'go-analytics', icon: '📊', label: 'Abrir Analíticas', keywords: 'analiticas estadisticas stats analytics', action: run(() => setView('analytics')) },
            { id: 'go-achievements', icon: '🏆', label: 'Ver Logros', keywords: 'logros achievements trofeos', action: run(() => setView('achievements')) },
        );
        if (openFilePicker) list.push({ id: 'add-book', icon: '➕', label: 'Añadir libro', keywords: 'añadir agregar importar libro epub pdf archivo', action: run(() => openFilePicker()) });
        if (openFolderPicker) list.push({ id: 'add-folder', icon: '📂', label: 'Añadir carpeta', keywords: 'añadir agregar importar carpeta folder libros', action: run(() => openFolderPicker()) });
        if (setShowAnnotationsModal) list.push({ id: 'open-annotations', icon: '📝', label: 'Abrir el Cuaderno (subrayados y notas)', keywords: 'cuaderno anotaciones subrayados notas marcadores buscar highlights bookmarks obsidian exportar', action: run(() => setShowAnnotationsModal(true)) });
        list.push(
            { id: 'open-settings', icon: '⚙️', label: 'Abrir Configuración', keywords: 'configuracion ajustes settings opciones', action: run(() => setSettingsOpen(true)) },
            { id: 'open-workshop', icon: '🧩', label: 'Abrir Workshop', keywords: 'workshop addons modulos extensiones', action: run(() => setShowWorkshop(true)) },
        );
        if (onOpenLibraryRepair) list.push({ id: 'library-repair', icon: '🔧', label: 'Reparador de biblioteca', keywords: 'reparar biblioteca portadas duplicados huerfanos repair', action: run(() => onOpenLibraryRepair()) });
        list.push(
            { id: 'theme-dark', icon: '🌙', label: 'Tema oscuro', keywords: 'tema oscuro dark modo noche', action: run(() => setTheme('dark')) },
            { id: 'theme-light', icon: '☀️', label: 'Tema claro', keywords: 'tema claro light dia', action: run(() => setTheme('light')) },
            { id: 'theme-sepia', icon: '📜', label: 'Tema sepia', keywords: 'tema sepia papel calido', action: run(() => setTheme('sepia')) },
            { id: 'roulette', icon: '🎡', label: 'Ruleta: elegir un libro al azar', keywords: 'ruleta azar random roulette sorpresa', action: run(() => spinBookRoulette()) },
            { id: 'backup', icon: '💾', label: 'Exportar backup ZIP', keywords: 'backup exportar copia seguridad zip', action: run(() => exportZipBackup(false)) },
            { id: 'backup-full', icon: '🗄️', label: 'Exportar backup completo (con libros)', keywords: 'backup exportar completo libros epub pdf zip', action: run(() => exportZipBackup(true)) },
        );
        return list;
    }, [lastBook, onClose, openBook, setView, setSettingsOpen, setShowWorkshop, setShowAnnotationsModal, setTheme, exportZipBackup, spinBookRoulette, openFilePicker, openFolderPicker, onOpenLibraryRepair]);

    const results = useMemo(() => {
        const q = query.trim();
        const matchedCommands = filterCommands(query, commands).map(cmd => ({ kind: 'command', ...cmd }));
        if (!q) return matchedCommands;
        const go = (bookId, cfi) => () => { openBook(bookId, cfi || null); onClose(); };
        const matchedBooks = filterBooksForPalette(query, books).map(b => ({
            kind: 'book',
            ...b,
            action: () => { openBook(b.bookId); onClose(); },
        }));
        const insideItems = (inside.query === q ? inside.items : []).map((hit, i) => ({
            kind: 'inside',
            id: `inside-${hit.bookId}-${i}`,
            excerpt: hit.excerpt,
            hint: [hit.bookName, hit.chapter].filter(Boolean).join(' · '),
            action: go(hit.bookId, hit.cfi),
        }));
        const { highlights, notes } = searchAnnotations(books, q);
        const highlightItems = highlights.map((h, i) => ({
            kind: 'highlight', id: `hl-${h.bookId}-${i}`, excerpt: h.text, hint: h.bookName, color: h.color, action: go(h.bookId, h.cfi),
        }));
        const noteItems = notes.map((n, i) => ({
            kind: 'note', id: `note-${n.bookId}-${i}`, excerpt: n.text, hint: n.bookName, action: go(n.bookId, n.cfi),
        }));
        return [...matchedBooks, ...insideItems, ...highlightItems, ...noteItems, ...matchedCommands];
    }, [query, commands, books, openBook, onClose, inside]);

    const sectionCounts = useMemo(() => results.reduce((acc, r) => { acc[r.kind] = (acc[r.kind] || 0) + 1; return acc; }, {}), [results]);

    useEffect(() => { setActiveIndex(0); }, [query]);
    useEffect(() => { setActiveIndex(i => Math.min(i, Math.max(0, results.length - 1))); }, [results.length]);

    useEffect(() => {
        if (!open) return;
        const el = listRef.current?.querySelectorAll('[data-palette-item]')?.[activeIndex];
        el?.scrollIntoView?.({ block: 'nearest' });
    }, [activeIndex, open]);

    if (!open) return null;

    const handleKeyDown = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(i + 1, results.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(i - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); results[activeIndex]?.action?.(); }
        else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    };

    return (
        <div className="fixed inset-0 z-[700] flex items-start justify-center bg-black/50 backdrop-blur-sm pt-[12vh] fade-in" onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label={lang === 'en' ? 'Command palette' : 'Paleta de comandos'} className="w-full max-w-2xl mx-4 rounded-2xl border shadow-2xl overflow-hidden"
                style={{ backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)' }}
                onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-2.5 px-4 py-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
                    <Icons.Search />
                    <input
                        ref={inputRef}
                        type="text"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={lang === 'en' ? 'Search books, text inside them, highlights or commands…' : 'Busca un libro, una frase dentro de tus libros, un subrayado o un comando…'}
                        aria-label={lang === 'en' ? 'Search books, text, highlights or commands' : 'Buscar libros, texto, subrayados o comandos'}
                        className="flex-1 bg-transparent outline-none text-sm font-medium"
                        style={{ color: 'var(--text-color)' }}
                    />
                    <kbd className="text-[9px] font-black uppercase tracking-widest opacity-35 border rounded px-1.5 py-0.5" style={{ borderColor: 'var(--border-color)' }}>Esc</kbd>
                </div>
                <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-1.5">
                    {results.length === 0 && !inside.searching && (
                        <p className="px-4 py-6 text-center text-sm opacity-45 font-medium">Sin resultados para “{query}”.</p>
                    )}
                    {results.map((item, index) => {
                        const showSectionHeader = index === 0 || results[index - 1].kind !== item.kind;
                        const rich = item.kind === 'inside' || item.kind === 'highlight' || item.kind === 'note';
                        return (
                            <React.Fragment key={item.id}>
                                {showSectionHeader && (
                                    <p className="px-3 pb-1 pt-2.5 text-[9px] font-black uppercase tracking-widest opacity-35 first:pt-1">
                                        {SECTION_TITLES[item.kind]}{item.kind !== 'command' ? ` · ${sectionCounts[item.kind]}` : ''}
                                    </p>
                                )}
                                <button
                                    data-palette-item=""
                                    onClick={item.action}
                                    onMouseMove={() => setActiveIndex(index)}
                                    className={`w-full flex ${rich ? 'items-start' : 'items-center'} gap-3 px-3 py-2.5 rounded-xl text-left transition ${index === activeIndex ? 'bg-[var(--highlight)]/15' : ''}`}>
                                    {rich ? (
                                        <span className="flex-1 min-w-0">
                                            <span className="block text-[13px] leading-snug line-clamp-2" style={{ color: 'var(--text-color)', fontFamily: item.kind === 'note' ? undefined : 'Georgia, "Times New Roman", serif' }}>
                                                {item.kind === 'highlight'
                                                    ? <span className="rounded px-0.5" style={{ backgroundColor: HL_SWATCH[item.color] || HL_SWATCH.yellow }}>«<Marked text={item.excerpt} query={query} />»</span>
                                                    : item.kind === 'inside'
                                                        ? <>«<Marked text={item.excerpt} query={query} />»</>
                                                        : <Marked text={item.excerpt} query={query} />}
                                            </span>
                                            <span className="mt-0.5 block truncate text-[10.5px] font-semibold opacity-45">{item.hint}</span>
                                        </span>
                                    ) : (
                                        <>
                                            <span className="text-base flex-shrink-0 w-6 text-center">{item.icon}</span>
                                            <span className="flex-1 min-w-0 text-sm font-semibold truncate" style={{ color: 'var(--text-color)' }}>{item.label}</span>
                                            {item.hint && <span className="text-[10px] font-bold opacity-40 flex-shrink-0">{item.hint}</span>}
                                        </>
                                    )}
                                    {index === activeIndex && <span className="text-[10px] font-black opacity-40 flex-shrink-0">↵</span>}
                                </button>
                            </React.Fragment>
                        );
                    })}
                    {inside.searching && query.trim().length >= 3 && (
                        <p className="px-3 py-2.5 text-[11px] font-semibold opacity-50" role="status">
                            Buscando dentro de tus libros{inside.total ? `… ${inside.done} de ${inside.total}` : '…'}
                        </p>
                    )}
                </div>
                <div className="flex items-center gap-3 px-4 py-2 border-t text-[9px] font-bold uppercase tracking-widest opacity-35" style={{ borderColor: 'var(--border-color)' }}>
                    <span>↑↓ navegar</span>
                    <span>↵ ejecutar</span>
                    <span className="ml-auto">Ctrl+K</span>
                </div>
            </div>
        </div>
    );
}
