import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Icons } from './icons';
import { useHighlightLabels } from './highlightLabels';
import { NEURAL_VOICES } from './ttsVoices';
import { buildPdfTtsBlocks, buildPdfTtsQueue, splitPdfQueueByDialogue } from './pdfTts';
import { useNeuralVoicePrefs } from './hooks/useNeuralVoicePrefs';
import { splitDialogue } from './ttsDialogue';
import { locateWords, pdfWordRect, startWordSync } from './ttsWords';
import { BOOK_END_EVENT } from './bookFinish';
import { useReaderSearchTask } from './hooks/useReaderSearchTask';
import { addDiagnosticEntry } from './diagnostics';
import { localDateKey } from './localDate';
import PdfTextView from './PdfTextView';
import EpubQuoteModal from './EpubQuoteModal';
import { PdfTtsPanel, PdfOutlinePanel, PdfSearchPanel, PdfAnnotationsPanel } from './PdfSidePanels';
import { FONTS } from './EpubReaderSettings';
import { crearFuentePdf } from './pdfFuente';
import { crearOcrEscritorio, ocrDisponible } from './pdfOcr';
import { cajaDeContenido, unirCajas, recorteRelativo } from './pdfCrop';
import { tieneTexto } from './pdfReflow';
import { getPlatformAPI } from './platformBridge';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

// Mismos 4 colores que EPUB (highlightLabels.js): el color en sí es fijo,
// solo la etiqueta de texto es personalizable — y esa etiqueta se comparte
// entre ambos lectores a través de useHighlightLabels().
const HIGHLIGHT_COLORS = {
    yellow: 'rgba(250,204,21,0.5)',
    green:  'rgba(74,222,128,0.5)',
    blue:   'rgba(96,165,250,0.5)',
    pink:   'rgba(251,113,133,0.5)',
};

const TTS_HIGHLIGHT_FILL = 'rgba(56, 189, 248, 0.20)';
const TTS_CHUNK_MAX_LEN = 200;

// M2 — Modo texto: si el PDF aún no tiene letra propia, se usa la del último
// EPUB leído («tu letra»), y si no hay ninguno, la del lector EPUB por defecto.
const defaultTextPrefs = (books) => {
    const ultimo = (books || [])
        .filter(b => b && b.type === 'epub' && b.readerPreferences && typeof b.readerPreferences === 'object' && b.readerPreferences.fontFamily)
        .sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0))[0];
    const r = ultimo?.readerPreferences || {};
    return { fontFamily: r.fontFamily || 'Inter', fontSize: r.fontSize || 110, lineHeight: r.lineHeight || 1.6 };
};

// Muestras repartidas por el documento (sin la portada, que suele ir a sangre)
// para decidir un único recorte de márgenes para todo el PDF.
const CROP_SAMPLES = 4;
const detectPdfCrop = async (pdf, isCancelled) => {
    const total = pdf.numPages;
    const indices = [...new Set(Array.from({ length: CROP_SAMPLES }, (_, i) =>
        Math.max(1, Math.min(total, Math.round(((i + 1) / (CROP_SAMPLES + 1)) * total)))))];
    const cajas = [];
    let ancho = 0;
    let alto = 0;
    for (const n of indices) {
        if (isCancelled()) return undefined;
        try {
            const page = await pdf.getPage(n);
            const vista = page.getViewport({ scale: 0.4 });
            const lienzo = document.createElement('canvas');
            lienzo.width = Math.max(1, Math.round(vista.width));
            lienzo.height = Math.max(1, Math.round(vista.height));
            const ctx = lienzo.getContext('2d', { willReadFrequently: true });
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, lienzo.width, lienzo.height);
            await page.render({ canvasContext: ctx, viewport: vista }).promise;
            const caja = cajaDeContenido(ctx.getImageData(0, 0, lienzo.width, lienzo.height));
            // Todas las cajas en el tamaño de la primera página medida: una página
            // apaisada entre verticales no descuadra el recorte.
            if (!ancho) { ancho = lienzo.width; alto = lienzo.height; }
            if (caja) {
                const sx = ancho / lienzo.width;
                const sy = alto / lienzo.height;
                cajas.push({ x: caja.x * sx, y: caja.y * sy, w: caja.w * sx, h: caja.h * sy });
            } else {
                cajas.push(null);
            }
            lienzo.width = 0;
        } catch (_) { /* una página que no se deja pintar no impide decidir con las demás */ }
    }
    // Ninguna página se pudo pintar: no se decide nada (ni se recuerda «sin márgenes»).
    if (!ancho) return 'failed';
    return recorteRelativo(unirCajas(cajas), ancho, alto);
};

const CANVAS_FILTER_PRESETS = {
    normal:   { label: 'Normal', icon: '☀', filter: 'none' },
    dark:     { label: 'Oscuro', icon: '🌙', filter: 'invert(1) hue-rotate(180deg)' },
    sepia:    { label: 'Sepia', icon: '📜', filter: 'sepia(0.6) contrast(0.9) brightness(0.95)' },
    contrast: { label: 'Alto contraste', icon: '◐', filter: 'contrast(1.35) brightness(0.97)' },
};

const HighlightLayer = ({ pageNum, bookmarks }) => {
    const highlights = (bookmarks || [])
        .filter(b => b.kind === 'highlight')
        .map(b => { try { return JSON.parse(b.note); } catch { return null; } })
        .filter(h => h?.pageNum === pageNum);
    if (!highlights.length) return null;
    return (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            {highlights.flatMap(h =>
                h.rects.map((r, i) => (
                    <div key={`${h.id}-${i}`} style={{
                        position: 'absolute',
                        left: `${r.xp * 100}%`, top: `${r.yp * 100}%`,
                        width: `${r.wp * 100}%`, height: `${r.hp * 100}%`,
                        background: HIGHLIGHT_COLORS[h.color] || HIGHLIGHT_COLORS.yellow,
                        borderRadius: '2px',
                    }} />
                ))
            )}
        </div>
    );
};

// E2 — la palabra que suena, encima del sombreado del trozo
const TtsWordLayer = ({ rect }) => {
    if (!rect) return null;
    return (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <div style={{
                position: 'absolute',
                left: `${rect.xp * 100}%`, top: `${rect.yp * 100}%`,
                width: `${rect.wp * 100}%`, height: `${rect.hp * 100}%`,
                background: 'rgba(56, 189, 248, 0.45)',
                borderRadius: '3px',
                transition: 'left 0.12s ease, width 0.12s ease',
            }} />
        </div>
    );
};

const TtsHighlightLayer = ({ rect }) => {
    if (!rect) return null;
    return (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <div style={{
                position: 'absolute',
                left: `${rect.xp * 100}%`, top: `${rect.yp * 100}%`,
                width: `${rect.wp * 100}%`, height: `${rect.hp * 100}%`,
                background: TTS_HIGHLIGHT_FILL,
                boxShadow: '0 0 0 5px rgba(56, 189, 248, 0.20)',
                borderRadius: '4px',
                transition: 'all 0.2s ease',
            }} />
        </div>
    );
};

function formatRemainingText(minutes, lang = 'es') {
    if (!minutes || minutes < 1) return '';
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (lang === 'en') {
        if (hours > 0) return `${hours}h ${mins}m left`;
        return `${mins}m left`;
    }
    if (hours > 0) return `${hours}h ${mins}min para terminar`;
    return `${mins}min para terminar`;
}

const PdfReader = ({
    bookData, targetPage, theme, t, lang = 'es', isFullscreen, focusMode,
    onClose, onOpenSettings, onOpenBookInfo,
    updateLocationAndProgress, toggleBookmark, onStatsUpdate, onPersistPdfZoom, onPersistReaderPreferences,
    tabs, activeTabId, allBooks, onSwitchTab, onCloseTab, onGoToLibrary
}) => {
    const canvasRef = useRef(null);
    const textLayerRef = useRef(null);
    const canvasRef2 = useRef(null);
    const textLayerRef2 = useRef(null);
    const containerRef = useRef(null);
    const pageWrapRef = useRef(null);
    const pageWrap1Ref = useRef(null);
    const pageWrap2Ref = useRef(null);
    const pdfRef = useRef(null);
    const renderTaskRef = useRef(null);
    const renderTaskRef2 = useRef(null);
    const selectionTimerRef = useRef(null);
    const wheelTimeout = useRef(null);
    const lastTrackedPageRef = useRef(null);
    const currentPageRef = useRef(1);
    const totalPagesRef = useRef(0);

    const [totalPages, setTotalPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);
    // Anuncio para lectores de pantalla — ver EpubReader.jsx para el porqué.
    const [readerAnnouncement, setReaderAnnouncement] = useState('');
    useEffect(() => {
        if (!currentPage || !totalPages) return;
        setReaderAnnouncement(`Página ${currentPage} de ${totalPages}`);
    }, [currentPage, totalPages]);
    const [scale, setScale] = useState(bookData.pdfScale || 1.2);
    const [dualPage, setDualPage] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [pdfError, setPdfError] = useState(null);
    const [inputPage, setInputPage] = useState('1');
    const [showToolbar, setShowToolbar] = useState(true);
    const [isBookmarked, setIsBookmarked] = useState(false);
    const [pendingNote, setPendingNote] = useState('');
    const [showNoteModal, setShowNoteModal] = useState(false);
    const [focusToolbarVisible, setFocusToolbarVisible] = useState(true);
    const focusHideTimer = useRef(null);

    // Historial de posiciones: pila de páginas previas a saltos (índice, búsqueda, anotaciones)
    const historyRef = useRef([]);
    const [historyCount, setHistoryCount] = useState(0);

    // Imagen de cita
    const [quoteModal, setQuoteModal] = useState(null); // { text }

    // Lectura en voz alta (TTS) — misma arquitectura de motor dual que EpubReader,
    // adaptada a páginas en vez de bloques DOM.
    const [showTtsPanel, setShowTtsPanel] = useState(false);
    const savedTtsPage = useMemo(() => {
        if (!showTtsPanel) return null;
        try { return parseInt(localStorage.getItem(`sr_tts_pos_${bookData.id}`), 10) || null; } catch { return null; }
    }, [showTtsPanel, bookData.id]);
    const [ttsStatus, setTtsStatus] = useState('idle'); // idle | playing | paused
    const [ttsRate, setTtsRate] = useState(() => { const r = parseFloat(localStorage.getItem('sr_tts_rate')); return Number.isFinite(r) ? r : 1; });
    const [ttsVoiceURI, setTtsVoiceURI] = useState(() => { try { return localStorage.getItem('sr_tts_voice') || ''; } catch { return ''; } });
    const [ttsVoices, setTtsVoices] = useState([]);
    const [ttsEngine, setTtsEngine] = useState(() => { try { return localStorage.getItem('sr_tts_engine') || 'neural'; } catch { return 'neural'; } });
    // E3/E4 — voz del libro (según su idioma) y voz de los diálogos
    const voicePrefs = useNeuralVoicePrefs(bookData.id);
    const ttsNeuralVoice = voicePrefs.voice;
    const ttsDialogueOnRef = voicePrefs.dialogueOnRef;
    const ttsDialogueVoiceRef = voicePrefs.dialogueVoiceRef;
    const ensureTtsLang = voicePrefs.ensureLangFromText;
    const [ttsHighlightRect, setTtsHighlightRect] = useState(null); // { xp, yp, wp, hp, pageNum }
    const [ttsWordRect, setTtsWordRect] = useState(null);           // E2 — palabra que suena { xp, yp, wp, hp, pageNum }
    const ttsQueueRef = useRef([]);
    const ttsIndexRef = useRef(0);
    const ttsActiveRef = useRef(false);
    const ttsUttRef = useRef(null);
    const ttsRateRef = useRef(ttsRate);
    const ttsVoiceRef = useRef(ttsVoiceURI);
    const ttsEngineRef = useRef(ttsEngine);
    const ttsNeuralVoiceRef = voicePrefs.voiceRef;
    const ttsNeuralDownRef = useRef(false); // la voz neuronal falló en esta lectura: se sigue con la del sistema
    const ttsAudioRef = useRef(null);
    const ttsAudioCacheRef = useRef(new Map());
    const stopTtsRef = useRef(() => {});
    const restartTtsFromCurrentRef = useRef(() => {}); // fallback de resumeTts si resume() no reanuda de verdad
    const speakTtsElRef = useRef(() => {});
    const advanceTtsPageRef = useRef(() => {});

    const highlightLabels = useHighlightLabels();

    // B2 — en la última página (o la última pareja, a doble página) App enseña la tarjeta de «terminado»
    useEffect(() => {
        if (totalPages < 2 || isLoading) return;
        if (currentPage >= totalPages - (dualPage ? 1 : 0)) {
            window.dispatchEvent(new CustomEvent(BOOK_END_EVENT, { detail: { bookId: bookData.id } }));
        }
    }, [currentPage, totalPages, dualPage, isLoading, bookData.id]);

    // Search
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
    const [isSearching, setIsSearching] = useState(false);
    const searchInputRef = useRef(null);
    const { beginSearchTask, cancelSearchTask } = useReaderSearchTask();

    useEffect(() => {
        if (showSearch) return;
        cancelSearchTask();
        setIsSearching(false);
    }, [showSearch, cancelSearchTask]);

    // Highlights & annotations
    const [highlightPopup, setHighlightPopup] = useState(null); // { x, y, text, rects, pageNum }
    const [showAnnotationsPanel, setShowAnnotationsPanel] = useState(false);
    const [annotationSearch, setAnnotationSearch] = useState('');
    const [annotationKindFilter, setAnnotationKindFilter] = useState('all');
    const [annotationColorFilter, setAnnotationColorFilter] = useState('all');

    // v3.4 — presets de filtro visual sobre el canvas (v5.0: más que solo invertir) + outline/TOC
    const [pdfFilterPreset, setPdfFilterPreset] = useState('normal');
    const [showFilterMenu, setShowFilterMenu] = useState(false);
    const [outline, setOutline] = useState([]);
    const [showOutline, setShowOutline] = useState(false);
    const [outlineSearch, setOutlineSearch] = useState('');
    const canvasFilter = (CANVAS_FILTER_PRESETS[pdfFilterPreset] || CANVAS_FILTER_PRESETS.normal).filter;

    // ── M2: PDF cómodo — recortar márgenes y modo texto (por libro) ──
    const initialPdfPrefs = (bookData.readerPreferences && typeof bookData.readerPreferences === 'object') ? bookData.readerPreferences : {};
    const cropKey = `sr_pdf_crop_${bookData.id}`;
    const [cropOn, setCropOn] = useState(!!initialPdfPrefs.pdfCrop);
    const [cropBox, setCropBox] = useState(() => {
        try {
            const raw = localStorage.getItem(cropKey);
            return raw && raw !== 'none' ? JSON.parse(raw) : null;
        } catch { return null; }
    });
    const [cropBusy, setCropBusy] = useState(false);
    const [pdfNotice, setPdfNotice] = useState('');
    const [pageDims, setPageDims] = useState({});
    const [textMode, setTextMode] = useState(!!initialPdfPrefs.pdfTextMode);
    const [textPrefs, setTextPrefs] = useState(() => initialPdfPrefs.pdfText || defaultTextPrefs(allBooks));
    const [showTextMenu, setShowTextMenu] = useState(false);
    const [ocrPage, setOcrPage] = useState(null);
    const [textFuente, setTextFuente] = useState(null);
    const [noText, setNoText] = useState(false);
    const textViewRef = useRef(null);
    const textModeRef = useRef(textMode);
    useEffect(() => { textModeRef.current = textMode; }, [textMode]);
    const cropActive = cropOn && !!cropBox && !textMode;

    useEffect(() => {
        if (!pdfNotice) return undefined;
        const timer = setTimeout(() => setPdfNotice(''), 4000);
        return () => clearTimeout(timer);
    }, [pdfNotice]);

    const toggleCrop = useCallback(() => {
        if (cropOn) { setCropOn(false); return; }
        let cached = null;
        try { cached = localStorage.getItem(cropKey); } catch (_) {}
        if (cached === 'none') { setPdfNotice('Este PDF casi no tiene márgenes que quitar.'); return; }
        setCropOn(true);
    }, [cropKey, cropOn]);

    // Abrir el libro no cuenta como cambio: solo se guarda lo que se toca.
    const persistedPrefsRef = useRef(null);
    if (persistedPrefsRef.current === null) persistedPrefsRef.current = JSON.stringify({ pdfCrop: cropOn, pdfTextMode: textMode, pdfText: textPrefs });
    useEffect(() => {
        if (!onPersistReaderPreferences) return undefined;
        const next = { pdfCrop: cropOn, pdfTextMode: textMode, pdfText: textPrefs };
        const json = JSON.stringify(next);
        if (json === persistedPrefsRef.current) return undefined;
        const timer = setTimeout(() => {
            persistedPrefsRef.current = json;
            onPersistReaderPreferences(bookData.id, { ...(bookData.readerPreferences || {}), ...next });
        }, 300);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cropOn, textMode, textPrefs]);

    useEffect(() => { currentPageRef.current = currentPage; }, [currentPage]);
    useEffect(() => { totalPagesRef.current = totalPages; }, [totalPages]);
    useEffect(() => {
        ttsRateRef.current = ttsRate;
        try { localStorage.setItem('sr_tts_rate', String(ttsRate)); } catch (_) {}
    }, [ttsRate]);
    useEffect(() => {
        ttsVoiceRef.current = ttsVoiceURI;
        try { localStorage.setItem('sr_tts_voice', ttsVoiceURI); } catch (_) {}
    }, [ttsVoiceURI]);
    useEffect(() => {
        ttsEngineRef.current = ttsEngine;
        ttsNeuralDownRef.current = false;
        try { localStorage.setItem('sr_tts_engine', ttsEngine); } catch (_) {}
    }, [ttsEngine]);
    useEffect(() => {
        if (!window.speechSynthesis) return;
        const load = () => setTtsVoices(window.speechSynthesis.getVoices() || []);
        load();
        window.speechSynthesis.onvoiceschanged = load;
        return () => { if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = null; };
    }, []);

    // Parar TTS al cambiar de libro
    useEffect(() => () => {
        ttsActiveRef.current = false;
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
    }, [bookData.id]);

    useEffect(() => () => {
        clearTimeout(focusHideTimer.current);
        clearTimeout(selectionTimerRef.current);
        clearTimeout(wheelTimeout.current);
        try { renderTaskRef.current?.cancel?.(); } catch (_) {}
        try { renderTaskRef2.current?.cancel?.(); } catch (_) {}
        try { pdfRef.current?.destroy?.(); } catch (_) {}
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        renderTaskRef.current = null;
        renderTaskRef2.current = null;
        pdfRef.current = null;
    }, []);

    // Exporta las anotaciones del PDF como Markdown (ordenadas por página).
    const exportPdfAnnotations = () => {
        const items = (bookData.bookmarks || []).map(b => {
            if (b.kind === 'highlight') { try { const d = JSON.parse(b.note); return { page: d.pageNum, kind: 'Subrayado', text: d.text }; } catch { return null; } }
            return { page: parseInt(b.cfi, 10) || 0, kind: b.kind === 'note' ? 'Nota' : 'Marcador', text: b.note || '' };
        }).filter(Boolean).sort((a, z) => a.page - z.page);
        if (!items.length) return;
        const today = localDateKey();
        const esc = (s) => String(s).replace(/"/g, "'");
        const lines = [
            '---',
            `title: "${esc(bookData.name || 'PDF')}"`,
            bookData.author ? `author: "${esc(bookData.author)}"` : null,
            `date: ${today}`,
            'source: SharkReader',
            'tags: ["lectura"]',
            '---',
            '',
            `# ${bookData.name || 'PDF'}`,
            '',
        ].filter(l => l !== null);
        items.forEach(a => {
            lines.push(`> ${a.text || '(sin texto)'}`);
            lines.push(`> — **${a.kind}** · pág. ${a.page}`);
            lines.push('');
        });
        const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${(bookData.name || 'pdf').replace(/[^a-z0-9]/gi, '_')}.md`;
        link.click();
        URL.revokeObjectURL(url);
    };


    useEffect(() => {
        if (!focusMode) { setFocusToolbarVisible(true); return; }
        const onMove = (e) => {
            setFocusToolbarVisible(true);
            clearTimeout(focusHideTimer.current);
            if (e.clientY > 80) focusHideTimer.current = setTimeout(() => setFocusToolbarVisible(false), 2500);
        };
        document.addEventListener('mousemove', onMove);
        focusHideTimer.current = setTimeout(() => setFocusToolbarVisible(false), 2500);
        return () => { document.removeEventListener('mousemove', onMove); clearTimeout(focusHideTimer.current); setFocusToolbarVisible(true); };
    }, [focusMode]);

    useEffect(() => {
        setIsBookmarked(bookData.bookmarks?.some(b => b.cfi === String(currentPage) && !b.note?.includes('[Subrayado]') && b.kind !== 'note' && b.kind !== 'highlight') || false);
    }, [currentPage, bookData.bookmarks]);

    useEffect(() => {
        setScale(bookData.pdfScale || 1.2);
        lastTrackedPageRef.current = null;
    }, [bookData.id, bookData.pdfScale]);

    useEffect(() => {
        const requestedPage = parseInt(targetPage, 10);
        if (!totalPages || !Number.isFinite(requestedPage) || requestedPage < 1) return;
        setCurrentPage(Math.min(requestedPage, totalPages));
    }, [targetPage, totalPages]);

    useEffect(() => {
        if (!onPersistPdfZoom) return;
        const timer = setTimeout(() => onPersistPdfZoom(bookData.id, scale), 250);
        return () => clearTimeout(timer);
    }, [bookData.id, onPersistPdfZoom, scale]);


    // Load PDF
    useEffect(() => {
        let isMounted = true;
        let loadingTask = null;
        setIsLoading(true);
        setPdfError(null);
        setOutline([]);
        try { pdfRef.current?.destroy?.(); } catch (_) {}
        pdfRef.current = null;
        const load = async () => {
            try {
                let data = bookData.file;
                if (data instanceof Blob) data = await data.arrayBuffer();
                loadingTask = pdfjsLib.getDocument({ data });
                const pdf = await loadingTask.promise;
                if (!isMounted) return;
                pdfRef.current = pdf;
                setTotalPages(pdf.numPages);
                const requestedPage = parseInt(targetPage, 10);
                const savedPage = Number.isFinite(requestedPage) && requestedPage > 0
                    ? requestedPage
                    : (bookData.lastLocation ? parseInt(bookData.lastLocation, 10) || 1 : 1);
                const startPage = Math.min(Math.max(1, savedPage), pdf.numPages);
                setCurrentPage(startPage);
                setInputPage(String(startPage));
                setIsLoading(false);
                // Outline / índice del PDF (best-effort)
                try {
                    const ol = await pdf.getOutline();
                    if (isMounted && ol && ol.length) {
                        const flatten = async (items, depth = 0, acc = []) => {
                            for (const it of items) {
                                let page = null;
                                try {
                                    const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest;
                                    if (dest && dest[0]) page = (await pdf.getPageIndex(dest[0])) + 1;
                                } catch (_) {}
                                acc.push({ title: it.title, page, depth });
                                if (it.items?.length && depth < 3) await flatten(it.items, depth + 1, acc);
                            }
                            return acc;
                        };
                        const flat = await flatten(ol);
                        if (isMounted) setOutline(flat);
                    }
                } catch (_) {}
            } catch (err) {
                console.error('Error loading PDF:', err);
                if (isMounted) { setIsLoading(false); setPdfError(err?.message || 'No se pudo cargar el PDF.'); }
            }
        };
        load();
        return () => {
            isMounted = false;
            try { loadingTask?.destroy?.(); } catch (_) {}
        };
    }, [bookData.file]);

    // Helper: render a single page onto a canvas + text layer
    const renderPage = useCallback(async (pageNum, canvas, textLayer, taskRef, containerW, isMountedCheck, dual) => {
        try {
            if (taskRef.current) { taskRef.current.cancel(); taskRef.current = null; }
            const page = await pdfRef.current.getPage(pageNum);
            if (!isMountedCheck()) return;
            const baseVp = page.getViewport({ scale: 1 });
            const usableW = dual ? (containerW / 2 - 32) : (containerW - 48);
            const autoScale = Math.min(scale, usableW / baseVp.width);
            let finalScale = Math.max(autoScale, 0.7);
            // Con los márgenes recortados, lo que tiene que caber es el trozo
            // con texto: la página se pinta más grande y el marco la recorta.
            if (cropActive && cropBox) finalScale = Math.min(finalScale / cropBox.w, usableW / (baseVp.width * cropBox.w));
            const viewport = page.getViewport({ scale: finalScale });
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const slot = canvas === canvasRef2.current ? 'b' : 'a';
            setPageDims(prev => (prev[slot]?.w === viewport.width && prev[slot]?.h === viewport.height)
                ? prev : { ...prev, [slot]: { w: viewport.width, h: viewport.height } });
            const ctx = canvas.getContext('2d');
            const task = page.render({ canvasContext: ctx, viewport });
            taskRef.current = task;
            await task.promise;
            if (!isMountedCheck()) return;
            if (textLayer && pdfjsLib.TextLayer) {
                textLayer.innerHTML = '';
                textLayer.style.width = `${viewport.width}px`;
                textLayer.style.height = `${viewport.height}px`;
                try {
                    const tc = await page.getTextContent();
                    if (!isMountedCheck()) return;
                    const tl = new pdfjsLib.TextLayer({ textContentSource: tc, container: textLayer, viewport });
                    await tl.render();
                } catch (err) {
                    console.warn('[SharkReader] PDF text layer render failed:', err);
                }
            }
        } catch (err) {
            if (err?.name !== 'RenderingCancelledException') console.error('Render error:', err);
        }
    }, [scale, cropActive, cropBox]);

    // Render page + text layer
    useEffect(() => {
        if (!pdfRef.current || !canvasRef.current || isLoading) return;
        let isMounted = true;
        const isMountedCheck = () => isMounted;
        const containerW = containerRef.current?.clientWidth || 800;

        const doRender = async () => {
            // dualPage just enabled: canvas2 may not be in the DOM yet — wait one frame
            if (dualPage && !canvasRef2.current) {
                await new Promise(r => requestAnimationFrame(r));
            }
            await renderPage(currentPage, canvasRef.current, textLayerRef.current, renderTaskRef, containerW, isMountedCheck, dualPage);
            if (!isMounted) return;
            if (dualPage && currentPage + 1 <= totalPages && canvasRef2.current) {
                await renderPage(currentPage + 1, canvasRef2.current, textLayerRef2.current, renderTaskRef2, containerW, isMountedCheck, dualPage);
            } else if (canvasRef2.current) {
                // Clear second canvas when no second page
                const ctx2 = canvasRef2.current.getContext('2d');
                ctx2.clearRect(0, 0, canvasRef2.current.width, canvasRef2.current.height);
                canvasRef2.current.width = 0;
            }
            if (!isMounted) return;
            if (lastTrackedPageRef.current !== currentPage) {
                lastTrackedPageRef.current = currentPage;
                const pct = Math.round((currentPage / totalPages) * 100);
                updateLocationAndProgress(bookData.id, String(currentPage), pct);
                onStatsUpdate && onStatsUpdate(1);
            }
            setInputPage(String(currentPage));
        };
        doRender();
        return () => {
            isMounted = false;
            try { renderTaskRef.current?.cancel?.(); } catch (_) {}
            try { renderTaskRef2.current?.cancel?.(); } catch (_) {}
        };
    }, [pdfRef.current, currentPage, scale, totalPages, isLoading, dualPage, textMode, cropActive, cropBox, renderPage]);

    // Modo texto: no hay canvas que pintar, pero el progreso se guarda igual.
    useEffect(() => {
        if (!textMode || !totalPages || isLoading) return;
        if (lastTrackedPageRef.current !== currentPage) {
            lastTrackedPageRef.current = currentPage;
            updateLocationAndProgress(bookData.id, String(currentPage), Math.round((currentPage / totalPages) * 100));
            onStatsUpdate && onStatsUpdate(1);
        }
        setInputPage(String(currentPage));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [textMode, currentPage, totalPages, isLoading]);

    // Recorte: se calcula una vez por libro y se recuerda.
    useEffect(() => {
        if (!cropOn || cropBox || isLoading || !pdfRef.current) return undefined;
        let cancelled = false;
        setCropBusy(true);
        detectPdfCrop(pdfRef.current, () => cancelled).then((box) => {
            if (cancelled || box === undefined) return;
            if (box === 'failed') {
                setCropOn(false);
                setPdfNotice('No se pudieron medir los márgenes de este PDF. Prueba otra vez más tarde.');
                return;
            }
            try { localStorage.setItem(cropKey, box ? JSON.stringify(box) : 'none'); } catch (_) {}
            if (box) setCropBox(box);
            else { setCropOn(false); setPdfNotice('Este PDF casi no tiene márgenes que quitar.'); }
        }).finally(() => { if (!cancelled) setCropBusy(false); });
        return () => { cancelled = true; setCropBusy(false); };
    }, [cropOn, cropBox, isLoading, cropKey]);

    // Fuente del texto (pdf.js u OCR de Windows), creada al entrar en modo texto.
    useEffect(() => {
        if (!textMode || isLoading || !pdfRef.current || textFuente) return undefined;
        const pdf = pdfRef.current;
        const ocr = ocrDisponible()
            ? crearOcrEscritorio({
                bookId: bookData.id,
                lang: bookData.language || lang,
                alEmpezar: (n) => setOcrPage(n),
                alTerminar: () => setOcrPage(null),
            })
            : undefined;
        const fuente = crearFuentePdf(pdf, { ocr });
        setTextFuente(fuente);
        let cancelled = false;
        if (!ocr) {
            const muestra = Math.min(pdf.numPages, 3);
            fuente.paginas(1, muestra).then((paginas) => {
                if (!cancelled) setNoText(!tieneTexto(paginas));
            }).catch(() => {});
        }
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [textMode, isLoading, textFuente]);

    const changeTextSize = useCallback((delta) => {
        setTextPrefs(p => ({ ...p, fontSize: delta === 0 ? 110 : Math.min(220, Math.max(70, (p.fontSize || 110) + delta)) }));
    }, []);

    const goTo = useCallback((n) => {
        if (!totalPages) return;
        setCurrentPage(Math.min(Math.max(1, n), totalPages));
    }, [totalPages]);

    // Guarda la página actual antes de un salto (índice, búsqueda, anotación).
    const pushHistory = useCallback(() => {
        const stack = historyRef.current;
        const page = currentPageRef.current;
        if (stack[stack.length - 1] !== page) {
            stack.push(page);
            if (stack.length > 50) stack.shift();
            setHistoryCount(stack.length);
        }
    }, []);

    const goBackHistory = useCallback(() => {
        const page = historyRef.current.pop();
        setHistoryCount(historyRef.current.length);
        if (page) {
            if (ttsActiveRef.current) stopTtsRef.current();
            goTo(page);
        }
    }, [goTo]);

    const prevPage = useCallback(() => {
        if (ttsActiveRef.current) stopTtsRef.current();
        goTo(currentPage - (dualPage ? 2 : 1));
    }, [currentPage, dualPage, goTo]);

    const nextPage = useCallback(() => {
        if (ttsActiveRef.current) {
            try { window.speechSynthesis.cancel(); } catch (_) {}
            try { ttsAudioRef.current?.pause(); } catch (_) {}
            ttsAudioRef.current = null;
            advanceTtsPageRef.current?.();
            return;
        }
        goTo(currentPage + (dualPage ? 2 : 1));
    }, [currentPage, dualPage, goTo]);

    useEffect(() => {
        const onKey = (e) => {
            if (textModeRef.current && (e.ctrlKey || e.metaKey) && ['=', '+', '-', '0'].includes(e.key)) {
                e.preventDefault();
                changeTextSize(e.key === '-' ? -10 : e.key === '0' ? 0 : 10);
                return;
            }
            if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) { e.preventDefault(); setScale(s => Math.min(4, parseFloat((s + 0.2).toFixed(1)))); return; }
            if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); setScale(s => Math.max(0.7, parseFloat((s - 0.2).toFixed(1)))); return; }
            if ((e.ctrlKey || e.metaKey) && e.key === '0') { e.preventDefault(); setScale(1.2); return; }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); setShowSearch(p => !p); setShowTtsPanel(false); return; }
            const activeElement = document.activeElement;
            if (
                activeElement?.tagName === 'INPUT' ||
                activeElement?.tagName === 'TEXTAREA' ||
                activeElement?.tagName === 'SELECT' ||
                activeElement?.isContentEditable
            ) return;
            if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goBackHistory(); return; }
            if (textModeRef.current) {
                // En modo texto las teclas desplazan el texto, no pasan de folio.
                const view = textViewRef.current;
                if (!view) return;
                const screen = view.clientHeight * 0.9;
                const step = { ArrowDown: 60, ArrowUp: -60, PageDown: screen, PageUp: -screen, ' ': e.shiftKey ? -screen : screen, ArrowRight: screen, ArrowLeft: -screen }[e.key];
                if (step) { e.preventDefault(); view.scrollBy({ top: step, behavior: Math.abs(step) > 100 ? 'smooth' : 'auto' }); }
                if (e.key === 'Home') view.scrollTo({ top: 0 });
                return;
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') prevPage();
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextPage();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [prevPage, nextPage, goBackHistory, changeTextSize]);

    const handleWheel = (e) => {
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setScale(s => {
                const delta = e.deltaY > 0 ? -0.1 : 0.1;
                return Math.min(4, Math.max(0.4, parseFloat((s + delta).toFixed(1))));
            });
            return;
        }
        if (wheelTimeout.current) return;
        wheelTimeout.current = setTimeout(() => { wheelTimeout.current = null; }, 350);
        if (e.deltaY > 0) nextPage(); else prevPage();
    };

    // Search across all pages
    const runSearch = useCallback(async (query) => {
        const needle = query.trim();
        const pdf = pdfRef.current;
        if (!pdf || !needle) {
            cancelSearchTask();
            setSearchResults([]);
            setSearchActiveIndex(-1);
            setIsSearching(false);
            return;
        }
        const isCurrentSearch = beginSearchTask();
        setIsSearching(true);
        const results = [];
        try {
            const lowerNeedle = needle.toLowerCase();
            for (let p = 1; p <= pdf.numPages; p++) {
                if (!isCurrentSearch()) return;
                const page = await pdf.getPage(p);
                try {
                    const tc = await page.getTextContent();
                    if (!isCurrentSearch()) return;
                    const pageText = tc.items.map(i => i.str).join(' ');
                    const lowerText = pageText.toLowerCase();
                    let idx = lowerText.indexOf(lowerNeedle);
                    while (idx !== -1 && results.length < 80) {
                        const start = Math.max(0, idx - 60);
                        const excerpt = pageText.slice(start, idx + needle.length + 60);
                        results.push({ page: p, excerpt, index: idx });
                        idx = lowerText.indexOf(lowerNeedle, idx + lowerNeedle.length);
                    }
                } finally {
                    page.cleanup?.();
                }
                if (results.length >= 80) break;
            }
        } catch (err) {
            if (!isCurrentSearch()) return;
            console.warn('[SharkReader] PDF search failed:', err);
        } finally {
            if (isCurrentSearch()) {
                setSearchResults(results);
                setSearchActiveIndex(results.length > 0 ? 0 : -1);
                setIsSearching(false);
            }
        }
    }, [beginSearchTask, cancelSearchTask]);

    const jumpToSearchIndex = useCallback((index) => {
        const result = searchResults[index];
        if (!result) return;
        pushHistory();
        setSearchActiveIndex(index);
        goTo(result.page);
    }, [goTo, searchResults, pushHistory]);

    const moveSearchResult = useCallback((direction) => {
        if (!searchResults.length) return;
        const next = searchActiveIndex < 0
            ? 0
            : (searchActiveIndex + direction + searchResults.length) % searchResults.length;
        jumpToSearchIndex(next);
    }, [jumpToSearchIndex, searchActiveIndex, searchResults.length]);

    useEffect(() => {
        if (showSearch && searchInputRef.current) searchInputRef.current.focus();
    }, [showSearch]);

    // ── TTS: construye la cola de una página a partir de getTextContent(), ──
    // independiente del render visual (así no hay que esperar al canvas).
    const buildQueueForPage = useCallback(async (pageNum) => {
        if (!pdfRef.current) return [];
        try {
            const page = await pdfRef.current.getPage(pageNum);
            const baseVp = page.getViewport({ scale: 1 });
            const tc = await page.getTextContent();
            page.cleanup?.();
            const blocks = buildPdfTtsBlocks(tc.items, baseVp.width, baseVp.height);
            let queue = buildPdfTtsQueue(blocks, TTS_CHUNK_MAX_LEN);
            // E4 — con «Otra voz para los diálogos», cada trozo sabe si es narrador o diálogo
            if (ttsEngineRef.current === 'neural' && ttsDialogueOnRef.current) queue = splitPdfQueueByDialogue(queue, splitDialogue);
            return queue.map(chunk => ({ ...chunk, pageNum }));
        } catch (_) {
            return [];
        }
    }, []);

    const stopTts = useCallback(() => {
        if (ttsActiveRef.current) {
            try { localStorage.setItem(`sr_tts_pos_${bookData.id}`, String(currentPageRef.current)); } catch (_) {}
        }
        ttsActiveRef.current = false;
        ttsUttRef.current = null;
        ttsQueueRef.current = [];
        ttsIndexRef.current = 0;
        setTtsHighlightRect(null);
        setTtsWordRect(null);
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        ttsAudioCacheRef.current.clear();
        setTtsStatus('idle');
    }, [bookData.id]);
    useEffect(() => { stopTtsRef.current = stopTts; }, [stopTts]);

    // Limpieza al cerrar el libro / desmontar el lector — ver EpubReader.jsx
    // para el porqué: sin esto la lectura en voz alta seguía sonando después
    // de cerrar el PDF.
    useEffect(() => () => {
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
    }, []);

    const fetchNeuralAudio = useCallback((index) => {
        const chunk = ttsQueueRef.current[index];
        const text = (chunk?.text || '').trim();
        if (!text || !getPlatformAPI()?.synthesizeNeuralTts) return Promise.resolve(null);
        const cache = ttsAudioCacheRef.current;
        if (!cache.has(index)) {
            const pct = Math.round((ttsRateRef.current - 1) * 100);
            const voice = chunk.role === 'dialogue' && ttsDialogueOnRef.current ? ttsDialogueVoiceRef.current : ttsNeuralVoiceRef.current;
            cache.set(index, getPlatformAPI().synthesizeNeuralTts({
                text,
                voice,
                rate: `${pct >= 0 ? '+' : ''}${pct}%`,
            }).then(res => (res ? (res.audio ? res : { audio: res, words: [] }) : null)).catch(() => null));
        }
        return cache.get(index);
    }, []);

    // Al agotar la cola de la página visible, pasa página y sigue leyendo.
    // depth evita bucles si una página no aporta texto (p. ej. solo imágenes).
    const advanceTtsPage = useCallback((depth = 0) => {
        if (!ttsActiveRef.current || depth >= 4) { stopTts(); return; }
        const next = currentPageRef.current + 1;
        if (next > totalPagesRef.current) { stopTts(); return; }
        goTo(next);
        buildQueueForPage(next).then(queue => {
            if (!ttsActiveRef.current) return;
            if (!queue.length) { advanceTtsPage(depth + 1); return; }
            ensureTtsLang(queue.map(c => c.text).join(' '));
            ttsQueueRef.current = queue;
            ttsAudioCacheRef.current.clear();
            speakTtsElRef.current?.(0);
        });
    }, [goTo, buildQueueForPage, stopTts, ensureTtsLang]);
    useEffect(() => { advanceTtsPageRef.current = advanceTtsPage; }, [advanceTtsPage]);

    const speakTtsEl = useCallback((index) => {
        if (!ttsActiveRef.current) return;
        const queue = ttsQueueRef.current;
        if (index >= queue.length) {
            setTtsHighlightRect(null);
        setTtsWordRect(null);
            advanceTtsPage();
            return;
        }
        const chunk = queue[index];
        ttsIndexRef.current = index;
        if (!chunk.text) { speakTtsEl(index + 1); return; }

        setTtsHighlightRect({ ...chunk.rect, pageNum: chunk.pageNum });
        setTtsWordRect(null);
        // E2 — sitúa una palabra (por su posición en el texto del trozo) sobre su línea
        const markWordAt = (charIdx, length) => {
            const r = pdfWordRect(chunk.lines, charIdx, length);
            if (r) setTtsWordRect({ ...r, pageNum: chunk.pageNum });
        };

        const advance = () => {
            if (!ttsActiveRef.current) return;
            speakTtsEl(index + 1);
        };

        // ── Motor del sistema (offline) ──
        const speakWithSystem = () => {
            const utt = new SpeechSynthesisUtterance(chunk.text);
            utt.rate = ttsRateRef.current;
            utt.lang = lang === 'es' ? 'es-ES' : 'en-US';
            const voice = (window.speechSynthesis.getVoices() || []).find(v => v.voiceURI === ttsVoiceRef.current);
            if (voice) { utt.voice = voice; utt.lang = voice.lang; }
            utt.onend = advance;
            utt.onboundary = (e) => {
                if (e?.name && e.name !== 'word') return;
                const idx = e.charIndex || 0;
                const word = chunk.text.slice(idx).match(/^[\p{L}\p{N}'’-]+/u)?.[0];
                if (word) markWordAt(idx, word.length);
            };
            utt.onerror = (e) => {
                if (e?.error === 'interrupted' || e?.error === 'canceled') return;
                addDiagnosticEntry('warning', `TTS del sistema: ${e?.error || 'error desconocido'}`, { source: 'tts', engine: 'system' });
                if (ttsActiveRef.current) stopTts();
            };
            ttsUttRef.current = utt;
            if (window.speechSynthesis.paused) {
                try { window.speechSynthesis.resume(); } catch (_) {}
            }
            window.speechSynthesis.speak(utt);
        };

        // ── Motor neuronal (Edge, requiere internet) ──
        if (ttsEngineRef.current === 'neural' && !ttsNeuralDownRef.current && getPlatformAPI()?.synthesizeNeuralTts) {
            fetchNeuralAudio(index).then(data => {
                if (!ttsActiveRef.current || ttsIndexRef.current !== index) return;
                if (!data) {
                    // Sin internet o servicio caído: sigue con la voz del sistema en vez de pararse callado.
                    addDiagnosticEntry('warning', 'TTS neuronal: sin datos de audio (sin internet o servicio caído); se sigue con la voz del sistema', { source: 'tts', engine: 'neural' });
                    ttsNeuralDownRef.current = true;
                    ttsAudioCacheRef.current.clear();
                    setPdfNotice('La voz neuronal no responde. Sigo leyendo con la voz del sistema.');
                    if (window.speechSynthesis) speakWithSystem(); else stopTts();
                    return;
                }
                fetchNeuralAudio(index + 1); // prefetch
                const url = URL.createObjectURL(new Blob([data.audio], { type: 'audio/mpeg' }));
                const audio = new Audio(url);
                ttsAudioRef.current = audio;
                const words = data.words || [];
                const at = locateWords(chunk.text, words);
                const stopWords = startWordSync(audio, words, i => { if (at[i] >= 0) markWordAt(at[i], words[i].text.length); }, () => ttsAudioRef.current === audio);
                audio.onended = () => { stopWords(); URL.revokeObjectURL(url); advance(); };
                audio.onerror = () => {
                    addDiagnosticEntry('warning', 'TTS neuronal: error al reproducir el audio generado', { source: 'tts', engine: 'neural' });
                    stopWords();
                    URL.revokeObjectURL(url);
                    if (!ttsActiveRef.current) return;
                    ttsNeuralDownRef.current = true;
                    setPdfNotice('Error al reproducir la voz neuronal. Sigo con la voz del sistema.');
                    if (window.speechSynthesis) speakWithSystem(); else stopTts();
                };
                audio.play().catch((err) => {
                    addDiagnosticEntry('warning', `TTS neuronal: audio.play() rechazado — ${err?.message || err}`, { source: 'tts', engine: 'neural' });
                    stopWords();
                    URL.revokeObjectURL(url);
                    if (!ttsActiveRef.current) return;
                    ttsNeuralDownRef.current = true;
                    if (window.speechSynthesis) speakWithSystem(); else stopTts();
                });
            });
            return;
        }

        speakWithSystem();
    }, [lang, advanceTtsPage, stopTts, fetchNeuralAudio]);
    useEffect(() => { speakTtsElRef.current = speakTtsEl; }, [speakTtsEl]);

    const startTts = useCallback(() => {
        if (!window.speechSynthesis || !pdfRef.current) return;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        buildQueueForPage(currentPageRef.current).then(queue => {
            ttsIndexRef.current = 0;
            ttsAudioCacheRef.current.clear();
            ttsNeuralDownRef.current = false; // cada lectura nueva vuelve a probar la voz neuronal
            ttsActiveRef.current = true;
            setTtsStatus('playing');
            // Página sin texto (portada, imagen): antes el botón no hacía nada; ahora
            // avanza hasta la primera página con texto.
            if (!queue.length) { ttsQueueRef.current = []; advanceTtsPage(); return; }
            ensureTtsLang(queue.map(c => c.text).join(' '));
            ttsQueueRef.current = queue;
            speakTtsEl(0);
        });
    }, [buildQueueForPage, speakTtsEl, advanceTtsPage, ensureTtsLang]);

    // Retoma la escucha desde la última página guardada de este libro.
    const resumeTtsFromSaved = useCallback(() => {
        if (!window.speechSynthesis || !pdfRef.current || !savedTtsPage) return;
        pushHistory();
        goTo(savedTtsPage);
        buildQueueForPage(savedTtsPage).then(queue => {
            if (!queue.length) return;
            try { window.speechSynthesis.cancel(); } catch (_) {}
            ttsQueueRef.current = queue;
            ttsIndexRef.current = 0;
            ttsAudioCacheRef.current.clear();
            ttsActiveRef.current = true;
            setTtsStatus('playing');
            speakTtsEl(0);
        });
    }, [savedTtsPage, goTo, pushHistory, buildQueueForPage, speakTtsEl]);

    const pauseTts = useCallback(() => {
        if (ttsEngineRef.current === 'neural') {
            try { ttsAudioRef.current?.pause(); } catch (_) {}
        } else {
            try { window.speechSynthesis?.pause(); } catch (_) {}
        }
        setTtsStatus('paused');
    }, []);

    const resumeTts = useCallback(() => {
        if (ttsEngineRef.current === 'neural') {
            try { ttsAudioRef.current?.play?.(); } catch (_) {}
        } else {
            try { window.speechSynthesis?.resume(); } catch (_) {}
            // Bug conocido de speechSynthesis en varios motores: resume() no
            // siempre reanuda de verdad tras una pausa larga. Si sigue marcada
            // como pausada un instante después, se reinicia desde el mismo
            // trozo en vez de dejar la UI en "reproduciendo" sin audio.
            setTimeout(() => {
                if (ttsActiveRef.current && ttsEngineRef.current !== 'neural' && window.speechSynthesis?.paused) {
                    addDiagnosticEntry('warning', 'TTS: resume() no reanudó la síntesis — reiniciando desde el trozo actual', { source: 'tts', engine: 'system' });
                    restartTtsFromCurrentRef.current();
                }
            }, 400);
        }
        setTtsStatus('playing');
    }, []);

    // Cambiar velocidad/voz/motor en caliente: reinicia desde el trozo actual
    const restartTtsFromCurrent = useCallback(() => {
        if (!ttsActiveRef.current) return;
        const index = ttsIndexRef.current;
        ttsActiveRef.current = false;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        ttsAudioCacheRef.current.clear();
        setTtsStatus('playing');
        setTimeout(() => {
            if (!ttsQueueRef.current.length) return;
            ttsActiveRef.current = true;
            speakTtsEl(index);
        }, 80);
    }, [speakTtsEl]);
    useEffect(() => { restartTtsFromCurrentRef.current = restartTtsFromCurrent; }, [restartTtsFromCurrent]);

    // E3/E4 — cambió la voz o la opción de diálogos desde el panel
    const onVoicePrefsChanged = useCallback((kind) => {
        ttsAudioCacheRef.current.clear(); // el audio ya pedido lleva la voz anterior
        if (ttsStatus !== 'playing') return;
        if (kind !== 'dialogue-on') { restartTtsFromCurrent(); return; }
        // Hay que volver a trocear la página; se sigue desde la línea por la que iba
        const cur = ttsQueueRef.current[ttsIndexRef.current];
        if (!cur) return;
        const y = cur.lines?.[0]?.rect?.yp ?? cur.rect?.yp ?? 0;
        buildQueueForPage(cur.pageNum).then(queue => {
            if (!ttsActiveRef.current || !queue.length) return;
            let from = queue.findIndex(c => (c.lines?.[0]?.rect?.yp ?? c.rect?.yp ?? 0) >= y - 0.001);
            if (from < 0) from = 0;
            ttsQueueRef.current = queue;
            ttsIndexRef.current = from;
            restartTtsFromCurrent();
        });
    }, [ttsStatus, restartTtsFromCurrent, buildQueueForPage]);

    // Clic en un párrafo mientras se lee: salta la lectura ahí (solo en modo página única)
    const handlePageClick = useCallback((e) => {
        if (isFullscreen) setShowToolbar(p => !p);
        if (!ttsActiveRef.current || dualPage) return;
        const wrap = pageWrapRef.current;
        if (!wrap) return;
        const rect = wrap.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const yp = (e.clientY - rect.top) / rect.height;
        const queue = ttsQueueRef.current;
        if (!queue.length) return;
        let bestIdx = -1, bestDist = Infinity;
        queue.forEach((chunk, i) => {
            if (!chunk.rect) return;
            const mid = chunk.rect.yp + chunk.rect.hp / 2;
            const dist = Math.abs(mid - yp);
            if (dist < bestDist) { bestDist = dist; bestIdx = i; }
        });
        if (bestIdx === -1) return;
        ttsActiveRef.current = false;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        ttsAudioCacheRef.current.clear();
        ttsIndexRef.current = bestIdx;
        ttsActiveRef.current = true;
        setTtsStatus('playing');
        speakTtsEl(bestIdx);
    }, [isFullscreen, dualPage, speakTtsEl]);

    const handleAddBookmark = () => {
        if (isBookmarked) toggleBookmark(bookData.id, String(currentPage), null, true);
        else toggleBookmark(bookData.id, String(currentPage), `Página ${currentPage}`);
    };

    const handleAddPageNote = () => {
        setPendingNote('');
        setShowNoteModal(true);
    };

    const savePageNote = () => {
        toggleBookmark(bookData.id, String(currentPage), pendingNote.trim() || `Nota en página ${currentPage}`, false, { kind: 'note' });
        setShowNoteModal(false);
        setPendingNote('');
    };

    const handleTextMouseUp = useCallback((e, pageNum, pageWrapEl) => {
        clearTimeout(selectionTimerRef.current);
        selectionTimerRef.current = setTimeout(() => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount) return;
            const selText = sel.toString().trim();
            if (selText.length < 2) return;
            const range = sel.getRangeAt(0);
            const pageRect = pageWrapEl?.getBoundingClientRect();
            if (!pageRect || pageRect.width === 0) return;
            const clientRects = Array.from(range.getClientRects());
            const rects = clientRects.map(r => ({
                xp: (r.left - pageRect.left) / pageRect.width,
                yp: (r.top - pageRect.top) / pageRect.height,
                wp: r.width / pageRect.width,
                hp: r.height / pageRect.height,
            })).filter(r => r.wp > 0.001 && r.hp > 0.001);
            if (!rects.length) return;
            const last = clientRects[clientRects.length - 1];
            setHighlightPopup({ x: last.left + last.width / 2, y: last.bottom, text: selText, rects, pageNum });
            selectionTimerRef.current = null;
        }, 10);
    }, []);

    const saveHighlight = useCallback((color) => {
        if (!highlightPopup) return;
        const id = `hl-${Date.now()}`;
        const data = { id, pageNum: highlightPopup.pageNum, rects: highlightPopup.rects, color, text: highlightPopup.text };
        toggleBookmark(bookData.id, id, JSON.stringify(data), false, { kind: 'highlight' });
        window.getSelection()?.removeAllRanges();
        setHighlightPopup(null);
    }, [highlightPopup, bookData.id, toggleBookmark]);

    const deleteHighlight = useCallback((hlId) => {
        toggleBookmark(bookData.id, hlId, null, true, { kind: 'highlight' });
    }, [bookData.id, toggleBookmark]);

    const slugName = () => (bookData.name || 'pdf').replace(/[^a-z0-9]/gi, '_');

    const pdfAnnotations = useMemo(() => {
        return (bookData.bookmarks || [])
            .map(b => {
                if (b.kind === 'highlight') {
                    try { const data = JSON.parse(b.note); return { ...b, _page: data.pageNum, _data: data, _kind: 'highlight', _text: data.text || '' }; } catch { return null; }
                }
                const kind = b.kind === 'note' ? 'note' : 'bookmark';
                return { ...b, _page: parseInt(b.cfi, 10) || 0, _kind: kind, _text: b.note || '' };
            })
            .filter(Boolean)
            .sort((a, z) => a._page - z._page);
    }, [bookData.bookmarks]);

    const pdfAnnotationStats = useMemo(() => {
        return pdfAnnotations.reduce((acc, item) => {
            acc.total += 1;
            acc[item._kind] = (acc[item._kind] || 0) + 1;
            if (item._kind === 'highlight') acc.colors[item._data.color] = (acc.colors[item._data.color] || 0) + 1;
            return acc;
        }, { total: 0, highlight: 0, note: 0, bookmark: 0, colors: {} });
    }, [pdfAnnotations]);

    const filteredPdfAnnotations = useMemo(() => {
        const q = annotationSearch.trim().toLowerCase();
        return pdfAnnotations.filter(item => {
            if (annotationKindFilter !== 'all' && item._kind !== annotationKindFilter) return false;
            if (annotationColorFilter !== 'all' && item._kind === 'highlight' && item._data.color !== annotationColorFilter) return false;
            if (annotationColorFilter !== 'all' && item._kind !== 'highlight') return false;
            if (!q) return true;
            return [item._text, item.note, item._kind, item._page].filter(Boolean)
                .some(value => String(value).toLowerCase().includes(q));
        });
    }, [annotationColorFilter, annotationKindFilter, annotationSearch, pdfAnnotations]);

    const pct = totalPages > 0 ? Math.round((currentPage / totalPages) * 100) : 0;
    const estimatedRemainingText = (() => {
        const readingMinutes = Number(bookData.readingMinutes || 0);
        if (pct < 3 || readingMinutes < 3) return '';
        const estimatedTotal = readingMinutes / (pct / 100);
        const remaining = Math.max(1, Math.round(estimatedTotal - readingMinutes));
        return formatRemainingText(remaining, lang);
    })();
    // Marco de una página: con los márgenes recortados, la página entera se
    // desplaza dentro de un marco más pequeño. Las capas (texto, subrayados,
    // voz) van en porcentajes de la página, así que se mueven con ella.
    const framePage = (slot, innerRef, children) => {
        if (!cropActive) {
            return <div ref={innerRef} style={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>{children}</div>;
        }
        const d = pageDims[slot];
        return (
            <div className="pdf-crop-frame" style={{ width: d ? d.w * cropBox.w : 0, height: d ? d.h * cropBox.h : 0 }}>
                <div ref={innerRef} style={{
                    position: 'relative', lineHeight: 0,
                    width: d ? d.w : undefined, height: d ? d.h : undefined,
                    transform: d ? `translate(${-d.w * cropBox.x}px, ${-d.h * cropBox.y}px)` : undefined,
                }}>{children}</div>
            </div>
        );
    };

    const bgColor = theme === 'dark' ? '#0f172a' : theme === 'sepia' ? '#f5f0e8' : '#f8fafc';

    return (
        <div className={`w-full h-full flex flex-col relative ${isFullscreen ? 'fixed inset-0 z-50' : ''}`}
            style={{ backgroundColor: bgColor }}>

            {/* Anuncio para lectores de pantalla: página actual — invisible en
                pantalla, solo lo escucha un lector de pantalla. */}
            <div className="sr-only" role="status" aria-live="polite">{readerAnnouncement}</div>

            {/* Error screen */}
            {pdfError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center z-50 gap-5 p-8 text-center"
                    style={{ backgroundColor: bgColor, color: 'var(--text-color)' }}>
                    <span className="text-6xl">📄</span>
                    <h2 className="text-xl font-black">Error al cargar el PDF</h2>
                    <p className="text-sm opacity-60 max-w-sm font-medium">{pdfError}</p>
                    <button onClick={onClose} className="px-6 py-3 rounded-2xl font-black text-sm text-white"
                        style={{ backgroundColor: 'var(--highlight)' }}>← Volver</button>
                </div>
            )}

            {/* ── BARRA SUPERIOR ── */}
            {!isFullscreen && (
                <div className={`flex-shrink-0 flex flex-col text-white shadow-md z-40 focus-mode-toolbar ${focusMode && !focusToolbarVisible ? 'hidden' : ''}`}
                    style={{ background: 'linear-gradient(to right, var(--topbar-bg), var(--highlight))' }}>

                    {/* Pestañas */}
                    {tabs && (
                        <div className="flex items-stretch flex-shrink-0 overflow-x-auto overflow-y-hidden select-none"
                            style={{ height: '34px', backgroundColor: 'rgba(0,0,0,0.22)', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                            <button onClick={onGoToLibrary} aria-label="Ir a la biblioteca" className="px-3 h-full hover:bg-white/10 transition flex-shrink-0 flex items-center opacity-70 hover:opacity-100">
                                <Icons.Library />
                            </button>
                            <div className="w-px bg-white/10 flex-shrink-0 self-stretch my-1"></div>
                            {tabs.map(tab => {
                                const book = allBooks?.find(b => b.id === tab.bookId);
                                const isActive = tab.id === activeTabId;
                                return (
                                    <div key={tab.id}
                                        role="tab"
                                        aria-selected={isActive}
                                        tabIndex={0}
                                        title={book?.name || 'Libro'}
                                        className={`flex items-center gap-1.5 px-3 flex-shrink-0 max-w-[180px] min-w-[80px] cursor-pointer group border-r border-white/10 relative transition-all ${isActive ? 'bg-white/15' : 'hover:bg-white/10 opacity-70 hover:opacity-100'}`}
                                        onClick={() => onSwitchTab?.(tab.id)}
                                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSwitchTab?.(tab.id); } }}>
                                        {isActive && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white rounded-t" />}
                                        <span className="text-white text-[11px] font-semibold truncate flex-1 leading-none">{book?.name || '…'}</span>
                                        <button onClick={(e) => onCloseTab?.(tab.id, e)}
                                            aria-label={`Cerrar pestaña: ${book?.name || 'Libro'}`}
                                            className="opacity-0 group-hover:opacity-50 hover:!opacity-100 text-white hover:bg-white/20 rounded w-4 h-4 flex items-center justify-center flex-shrink-0 transition text-xs leading-none">×</button>
                                    </div>
                                );
                            })}
                            <button onClick={onGoToLibrary} className="px-3 h-full text-white/40 hover:text-white hover:bg-white/10 transition flex-shrink-0 flex items-center justify-center text-xl font-light leading-none">+</button>
                        </div>
                    )}

                    {/* Controles */}
                    <div className="h-14 flex items-center justify-between px-3 gap-2">
                        <div className="flex items-center gap-1 min-w-0">
                            <button onClick={onClose} aria-label="Volver a la biblioteca" className="p-2 hover:bg-black/20 rounded-full transition flex-shrink-0"><Icons.Back /></button>
                            <button onClick={onOpenBookInfo} className="flex items-center gap-1 hover:bg-black/10 px-2 py-1 rounded-xl transition min-w-0">
                                <span className="font-bold text-sm truncate max-w-[140px] sm:max-w-xs">{bookData.name}</span>
                                <Icons.Info />
                            </button>
                        </div>

                        <div className="flex items-center gap-1 flex-shrink-0">
                            {/* M2: Página / Texto */}
                            <div className="flex items-center bg-black/20 rounded-xl overflow-hidden" role="group" aria-label="Cómo ver el PDF">
                                <button onClick={() => { setTextMode(false); setShowTextMenu(false); }} aria-pressed={!textMode}
                                    className={`px-2.5 py-1.5 text-xs font-black transition ${!textMode ? 'bg-white/25' : 'hover:bg-white/15 opacity-75'}`}
                                    title="Ver el PDF tal cual, página a página">Página</button>
                                <button onClick={() => { setTextMode(true); setShowFilterMenu(false); }} aria-pressed={textMode}
                                    className={`px-2.5 py-1.5 text-xs font-black transition ${textMode ? 'bg-white/25' : 'hover:bg-white/15 opacity-75'}`}
                                    title="Leer el PDF como texto que fluye, con tu letra, tamaño y tema">Texto</button>
                            </div>
                            {!textMode ? (
                                <>
                                    <button onClick={toggleCrop} aria-pressed={cropOn}
                                        className={`p-1.5 rounded-xl transition flex items-center gap-1 text-xs font-black ${cropOn ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                        title={cropOn ? 'Volver a enseñar los márgenes' : 'Quitar los márgenes blancos para que el texto llene la pantalla'}>
                                        <Icons.Crop />
                                        <span className="hidden lg:inline">{cropBusy ? 'Midiendo…' : 'Márgenes'}</span>
                                    </button>
                                    {/* Zoom */}
                                    <div className="flex items-center bg-black/20 rounded-xl overflow-hidden">
                                        <button onClick={() => setScale(s => Math.max(0.7, parseFloat((s - 0.2).toFixed(1))))}
                                            aria-label="Alejar" className="px-2 py-1.5 hover:bg-white/20 transition font-bold text-base leading-none">−</button>
                                        <span className="px-2 text-xs font-black min-w-[44px] text-center">{Math.round(scale * 100)}%</span>
                                        <button onClick={() => setScale(s => Math.min(4, parseFloat((s + 0.2).toFixed(1))))}
                                            aria-label="Acercar" className="px-2 py-1.5 hover:bg-white/20 transition font-bold text-base leading-none">+</button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    {/* Tamaño de letra del modo texto */}
                                    <div className="flex items-center bg-black/20 rounded-xl overflow-hidden">
                                        <button onClick={() => changeTextSize(-10)} aria-label="Letra más pequeña"
                                            className="px-2 py-1.5 hover:bg-white/20 transition font-bold text-xs leading-none">A−</button>
                                        <span className="px-1 text-xs font-black min-w-[44px] text-center">{textPrefs.fontSize}%</span>
                                        <button onClick={() => changeTextSize(10)} aria-label="Letra más grande"
                                            className="px-2 py-1.5 hover:bg-white/20 transition font-bold text-sm leading-none">A+</button>
                                    </div>
                                    <div className="relative" onClick={e => e.stopPropagation()}>
                                        <button onClick={() => setShowTextMenu(p => !p)} aria-expanded={showTextMenu}
                                            className={`p-1.5 rounded-xl transition flex items-center gap-1 text-xs font-black ${showTextMenu ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                            title="Letra e interlineado del modo texto">
                                            <Icons.TextSize /><span className="hidden lg:inline">Letra</span>
                                        </button>
                                        {showTextMenu && (
                                            <div className="topbar-popup active" style={{ minWidth: '220px' }}>
                                                <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-2">Letra</p>
                                                <div className="flex flex-col gap-1 mb-3">
                                                    {FONTS.map(f => (
                                                        <button key={f.id} onClick={() => setTextPrefs(p => ({ ...p, fontFamily: f.id }))}
                                                            className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-sm transition text-left ${textPrefs.fontFamily === f.id ? 'bg-[var(--highlight)] text-white' : 'hover:bg-black/5 dark:hover:bg-white/10'}`}
                                                            style={{ fontFamily: f.id === 'Inter' ? 'Inter, sans-serif' : `"${f.id}", Georgia, serif` }}>
                                                            {f.label}
                                                        </button>
                                                    ))}
                                                </div>
                                                <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-1">Interlineado</p>
                                                <div className="flex items-center gap-2">
                                                    <input type="range" min="1.2" max="2.2" step="0.1" value={textPrefs.lineHeight}
                                                        onChange={e => setTextPrefs(p => ({ ...p, lineHeight: parseFloat(e.target.value) }))}
                                                        className="flex-1 accent-[var(--highlight)]" aria-label="Interlineado" />
                                                    <span className="text-xs font-black opacity-70 min-w-[28px] text-right">{Number(textPrefs.lineHeight).toFixed(1)}</span>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                            <div className="w-px h-5 bg-white/20 mx-0.5"></div>
                            <button onClick={prevPage} disabled={currentPage <= 1}
                                className="p-1.5 hover:bg-white/15 rounded-xl transition disabled:opacity-30"><Icons.ChevronLeft /></button>
                            <div className="flex items-center gap-1 bg-black/20 rounded-xl px-2 py-1">
                                <input type="text" value={inputPage}
                                    onChange={e => setInputPage(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') { const n = parseInt(inputPage, 10); if (!isNaN(n)) goTo(n); } }}
                                    onBlur={() => { const n = parseInt(inputPage, 10); if (!isNaN(n)) goTo(n); else setInputPage(String(currentPage)); }}
                                    className="w-10 bg-transparent text-center text-xs font-black outline-none" />
                                <span className="text-xs opacity-60">/ {totalPages}</span>
                            </div>
                            <button onClick={nextPage} disabled={currentPage >= totalPages}
                                className="p-1.5 hover:bg-white/15 rounded-xl transition disabled:opacity-30"><Icons.ChevronRight /></button>
                            <div className="w-px h-5 bg-white/20 mx-0.5"></div>
                            {/* Índice / TOC (solo si el PDF lo trae) */}
                            {outline.length > 0 && (
                                <button onClick={() => { setShowOutline(p => !p); setShowSearch(false); setShowAnnotationsPanel(false); }}
                                    className={`p-1.5 rounded-xl transition ${showOutline ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                    title="Índice del documento">
                                    <Icons.List />
                                </button>
                            )}
                            {/* Presets de filtro visual (normal / oscuro / sepia / alto contraste) */}
                            {!textMode && <div className="relative" onClick={e => e.stopPropagation()}>
                                <button onClick={() => setShowFilterMenu(p => !p)}
                                    className={`p-1.5 rounded-xl transition text-sm leading-none ${pdfFilterPreset !== 'normal' ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                    title="Tema visual de la página">
                                    {CANVAS_FILTER_PRESETS[pdfFilterPreset].icon}
                                </button>
                                {showFilterMenu && (
                                    <div className="topbar-popup active" style={{ minWidth: '170px' }}>
                                        <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-2">Tema visual</p>
                                        <div className="flex flex-col gap-1">
                                            {Object.entries(CANVAS_FILTER_PRESETS).map(([id, preset]) => (
                                                <button key={id} onClick={() => { setPdfFilterPreset(id); setShowFilterMenu(false); }}
                                                    className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-bold transition text-left ${pdfFilterPreset === id ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-70 hover:opacity-100'}`}>
                                                    <span>{preset.icon}</span> {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>}
                            {/* Search */}
                            <button onClick={() => { setShowSearch(p => !p); setShowTtsPanel(false); }}
                                className={`p-1.5 rounded-xl transition ${showSearch ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                title="Buscar en el PDF (Ctrl+F)">
                                <Icons.Search />
                            </button>
                            <button onClick={handleAddBookmark} className="p-1.5 hover:bg-white/15 rounded-xl transition" title="Marcador">
                                <Icons.Bookmark fill={isBookmarked ? '#facc15' : 'none'} color={isBookmarked ? '#facc15' : 'currentColor'} />
                            </button>
                            <button onClick={handleAddPageNote} className="p-1.5 hover:bg-white/15 rounded-xl transition" title="Nota de página">
                                <Icons.Notes />
                            </button>
                            <button onClick={() => { setShowAnnotationsPanel(p => !p); setShowSearch(false); }}
                                className={`p-1.5 rounded-xl transition ${showAnnotationsPanel ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                title="Anotaciones">
                                <Icons.AnnotationPanel />
                            </button>
                            {window.speechSynthesis && (
                                <div className="relative" onClick={e => e.stopPropagation()}>
                                    <button onClick={() => { setShowTtsPanel(p => !p); setShowSearch(false); }}
                                        className={`p-1.5 rounded-xl transition ${showTtsPanel ? 'bg-white/25' : ttsStatus === 'playing' ? 'text-green-400 hover:bg-white/15' : 'hover:bg-white/15'}`}
                                        title="Leer en voz alta">
                                        <Icons.Speaker />
                                    </button>
                                    {showTtsPanel && (
                                        <PdfTtsPanel
                                            ttsStatus={ttsStatus}
                                            savedTtsPage={savedTtsPage}
                                            currentPage={currentPage}
                                            ttsRate={ttsRate}
                                            setTtsRate={setTtsRate}
                                            ttsEngine={ttsEngine}
                                            setTtsEngine={setTtsEngine}
                                            ttsVoiceURI={ttsVoiceURI}
                                            setTtsVoiceURI={setTtsVoiceURI}
                                            ttsVoices={ttsVoices}
                                            lang={lang}
                                            voicePrefs={voicePrefs}
                                            onStart={startTts}
                                            onResumeFromSaved={resumeTtsFromSaved}
                                            onPause={pauseTts}
                                            onResume={resumeTts}
                                            onStop={stopTts}
                                            onRestartFromCurrent={restartTtsFromCurrent}
                                            onVoicePrefsChanged={onVoicePrefsChanged}
                                        />
                                    )}
                                </div>
                            )}
                            {!textMode && <button onClick={() => setDualPage(p => !p)}
                                className={`p-1.5 rounded-xl transition hidden sm:flex items-center gap-1 text-xs font-black ${dualPage ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                title="Doble página">
                                ⊟⊟
                            </button>}
                            <button onClick={onOpenSettings} className="p-1.5 hover:bg-white/15 rounded-xl transition hidden sm:block" title={t.settings}>
                                <Icons.Settings />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {pdfNotice && (
                <div role="status" className="absolute left-1/2 -translate-x-1/2 top-28 z-50 px-4 py-2 rounded-full text-xs font-bold text-white shadow-lg"
                    style={{ background: 'rgba(15,23,42,0.88)' }}>{pdfNotice}</div>
            )}

            {/* ── MODO TEXTO (M2) ── */}
            {textMode && !isLoading && textFuente ? (
                <PdfTextView
                    pdf={pdfRef.current}
                    fuente={textFuente}
                    page={currentPage}
                    onPage={(n) => setCurrentPage(n)}
                    prefs={textPrefs}
                    bgColor={bgColor}
                    ocrPage={ocrPage}
                    noText={noText}
                    viewRef={textViewRef}
                />
            ) : textMode ? (
                <div className="flex-1 flex items-center justify-center" style={{ backgroundColor: bgColor }}><div className="loader" /></div>
            ) : (
            <>
            {/* ── CANVAS + TEXT LAYER ── */}
            <div ref={containerRef} className="flex-1 overflow-auto flex items-start justify-center p-4"
                style={{ backgroundColor: bgColor }}
                onWheel={handleWheel}
                onClick={handlePageClick}>

                {isLoading ? (
                    <div className="flex items-center justify-center h-full w-full"><div className="loader" /></div>
                ) : dualPage ? (
                    <div ref={pageWrapRef} className="flex gap-3 items-start">
                        {framePage('a', pageWrap1Ref, <>
                            <canvas ref={canvasRef} className="shadow-2xl" style={{ maxWidth: '100%', display: 'block', borderRadius: '2px', filter: canvasFilter }} />
                            <HighlightLayer pageNum={currentPage} bookmarks={bookData.bookmarks} />
                            <TtsHighlightLayer rect={ttsHighlightRect?.pageNum === currentPage ? ttsHighlightRect : null} />
                            <TtsWordLayer rect={ttsWordRect?.pageNum === currentPage ? ttsWordRect : null} />
                            <div ref={textLayerRef} className="pdf-text-layer"
                                style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'auto', overflow: 'hidden', opacity: 1, lineHeight: 1 }}
                                onMouseUp={(e) => handleTextMouseUp(e, currentPage, pageWrap1Ref.current)} />
                        </>)}
                        {currentPage + 1 <= totalPages && (
                            framePage('b', pageWrap2Ref, <>
                                <canvas ref={canvasRef2} className="shadow-2xl" style={{ maxWidth: '100%', display: 'block', borderRadius: '2px', filter: canvasFilter }} />
                                <HighlightLayer pageNum={currentPage + 1} bookmarks={bookData.bookmarks} />
                                <TtsHighlightLayer rect={ttsHighlightRect?.pageNum === currentPage + 1 ? ttsHighlightRect : null} />
                                <TtsWordLayer rect={ttsWordRect?.pageNum === currentPage + 1 ? ttsWordRect : null} />
                                <div ref={textLayerRef2} className="pdf-text-layer"
                                    style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'auto', overflow: 'hidden', opacity: 1, lineHeight: 1 }}
                                    onMouseUp={(e) => handleTextMouseUp(e, currentPage + 1, pageWrap2Ref.current)} />
                            </>)
                        )}
                    </div>
                ) : (
                    framePage('a', pageWrapRef, <>
                        <canvas ref={canvasRef} className="shadow-2xl" style={{ maxWidth: '100%', display: 'block', borderRadius: '2px', filter: canvasFilter }} />
                        <HighlightLayer pageNum={currentPage} bookmarks={bookData.bookmarks} />
                        <TtsHighlightLayer rect={ttsHighlightRect?.pageNum === currentPage ? ttsHighlightRect : null} />
                            <TtsWordLayer rect={ttsWordRect?.pageNum === currentPage ? ttsWordRect : null} />
                        <div ref={textLayerRef} className="pdf-text-layer"
                            style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'auto', overflow: 'hidden', opacity: 1, lineHeight: 1 }}
                            onMouseUp={(e) => handleTextMouseUp(e, currentPage, pageWrapRef.current)} />
                    </>)
                )}

                {!isLoading && (
                    <>
                        <div onClick={e => { e.stopPropagation(); prevPage(); }} className="reader-nav-zone" style={{ left: 0 }}>
                            <div className="reader-nav-btn"><Icons.ChevronLeft /></div>
                        </div>
                        <div onClick={e => { e.stopPropagation(); nextPage(); }} className="reader-nav-zone" style={{ right: 0 }}>
                            <div className="reader-nav-btn"><Icons.ChevronRight /></div>
                        </div>
                    </>
                )}
            </div>
            </>
            )}

            {/* ── SEARCH PANEL ── */}
            {showNoteModal && (
                <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/40 backdrop-blur-sm fade-in" onClick={() => setShowNoteModal(false)}>
                    <div className="bg-[var(--surface-bg)] rounded-2xl p-6 w-80 shadow-2xl border border-[var(--border-color)]" onClick={e => e.stopPropagation()}>
                        <h3 className="font-black text-base mb-1">Añadir nota de página</h3>
                        <p className="text-xs opacity-50 mb-4">La nota quedará ligada a la página actual.</p>
                        <textarea
                            value={pendingNote}
                            onChange={e => setPendingNote(e.target.value)}
                            placeholder={`Escribe tu nota para la página ${currentPage}...`}
                            className="w-full min-h-[120px] resize-none bg-black/5 dark:bg-white/5 rounded-xl px-4 py-3 text-sm font-medium outline-none border border-transparent focus:border-[var(--highlight)] transition mb-4"
                            style={{ color: 'var(--text-color)' }}
                        />
                        <div className="flex gap-2">
                            <button onClick={() => setShowNoteModal(false)} className="flex-1 py-2.5 rounded-xl font-bold text-sm bg-black/5 dark:bg-white/5 hover:opacity-80 transition">
                                Cancelar
                            </button>
                            <button onClick={savePageNote} className="flex-1 py-2.5 rounded-xl font-bold text-sm text-white transition" style={{ backgroundColor: 'var(--highlight)' }}>
                                Guardar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showOutline && outline.length > 0 && (
                <PdfOutlinePanel
                    hasTabs={Boolean(tabs)}
                    outline={outline}
                    outlineSearch={outlineSearch}
                    setOutlineSearch={setOutlineSearch}
                    currentPage={currentPage}
                    onSelectPage={(page) => { pushHistory(); goTo(page); setShowOutline(false); setOutlineSearch(''); }}
                    onClose={() => setShowOutline(false)}
                />
            )}

            {showSearch && (
                <PdfSearchPanel
                    hasTabs={Boolean(tabs)}
                    searchInputRef={searchInputRef}
                    searchQuery={searchQuery}
                    setSearchQuery={setSearchQuery}
                    searchResults={searchResults}
                    searchActiveIndex={searchActiveIndex}
                    isSearching={isSearching}
                    onRunSearch={runSearch}
                    onMoveSearchResult={moveSearchResult}
                    onJumpToSearchIndex={jumpToSearchIndex}
                    onClose={() => { setShowSearch(false); setSearchResults([]); setSearchQuery(''); setSearchActiveIndex(-1); }}
                />
            )}

            {/* ── HIGHLIGHT COLOR PICKER ── */}
            {highlightPopup && (
                <div className="fixed z-[600] flex items-center gap-1 p-1.5 rounded-2xl shadow-2xl border"
                    style={{
                        left: highlightPopup.x, top: highlightPopup.y + 10,
                        transform: 'translateX(-50%)',
                        backgroundColor: 'var(--surface-bg)',
                        borderColor: 'var(--border-color)',
                    }}
                    onMouseDown={e => e.preventDefault()}
                    onClick={e => e.stopPropagation()}>
                    {Object.entries(HIGHLIGHT_COLORS).map(([color, bg]) => (
                        <button key={color} onClick={() => saveHighlight(color)} title={highlightLabels[color]}
                            className="w-6 h-6 rounded-full transition hover:scale-125 active:scale-110 flex-shrink-0"
                            style={{ background: bg, border: '2px solid rgba(0,0,0,0.15)' }} />
                    ))}
                    <div className="w-px h-5 mx-0.5" style={{ backgroundColor: 'var(--border-color)' }} />
                    <button onClick={() => { setQuoteModal({ text: highlightPopup.text }); setHighlightPopup(null); }}
                        title="Imagen de cita"
                        className="flex items-center gap-1 px-2 py-1 rounded-xl text-xs font-black text-white transition hover:opacity-80 flex-shrink-0"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        <Icons.Quote /> Cita
                    </button>
                    <button onClick={() => { window.getSelection()?.removeAllRanges(); setHighlightPopup(null); }}
                        aria-label="Cerrar selector de resaltado" className="p-1 opacity-40 hover:opacity-100 transition"><Icons.Close /></button>
                </div>
            )}

            {/* ── MODAL IMAGEN DE CITA ── */}
            {quoteModal && (
                <EpubQuoteModal
                    text={quoteModal.text}
                    bookName={bookData.name || 'PDF'}
                    author={bookData.author}
                    theme={theme}
                    slugName={slugName}
                    onClose={() => setQuoteModal(null)}
                />
            )}

            {/* ── ANNOTATIONS PANEL ── */}
            {showAnnotationsPanel && (
                <PdfAnnotationsPanel
                    hasTabs={Boolean(tabs)}
                    hasBookmarks={(bookData.bookmarks || []).length > 0}
                    pdfAnnotationStats={pdfAnnotationStats}
                    filteredPdfAnnotations={filteredPdfAnnotations}
                    annotationKindFilter={annotationKindFilter}
                    setAnnotationKindFilter={setAnnotationKindFilter}
                    annotationColorFilter={annotationColorFilter}
                    setAnnotationColorFilter={setAnnotationColorFilter}
                    annotationSearch={annotationSearch}
                    setAnnotationSearch={setAnnotationSearch}
                    highlightColors={HIGHLIGHT_COLORS}
                    highlightLabels={highlightLabels}
                    onExportAnnotations={exportPdfAnnotations}
                    onJumpToPage={(page) => { pushHistory(); goTo(page); }}
                    onDeleteHighlight={deleteHighlight}
                    onClose={() => setShowAnnotationsPanel(false)}
                />
            )}

            {/* ── BARRA DE PROGRESO ── */}
            <div className="flex-shrink-0 relative"
                style={{ height: '28px', backgroundColor: 'var(--surface-bg)', borderTop: '1px solid var(--border-color)', zIndex: 25 }}>
                <div className="h-1.5 absolute top-0 left-0 right-0" style={{ backgroundColor: 'var(--border-color)' }}>
                    <div className="h-full transition-all duration-700 ease-out"
                        style={{ width: `${pct}%`, background: 'linear-gradient(90deg, var(--progress-bg), var(--highlight))' }} />
                    {/* R4 — dónde caen los resultados de la búsqueda */}
                    {showSearch && totalPages > 0 && searchResults.map((result, i) => (
                        <button key={i} type="button" onClick={() => jumpToSearchIndex(i)}
                            title={`Página ${result.page} · resultado ${i + 1}`}
                            aria-label={`Ir al resultado ${i + 1}, página ${result.page}`}
                            className="absolute -top-1 h-3.5 w-1.5 -translate-x-1/2 flex justify-center"
                            style={{ left: `${((result.page - 0.5) / totalPages) * 100}%`, zIndex: searchActiveIndex === i ? 2 : 1 }}>
                            <span className="block h-full rounded-sm" style={{ width: searchActiveIndex === i ? 3 : 2, backgroundColor: searchActiveIndex === i ? 'var(--highlight)' : '#facc15' }} />
                        </button>
                    ))}
                </div>
                <div className="absolute inset-0 flex items-end justify-between px-4 pb-1">
                    <div className="flex items-center gap-2 min-w-0 max-w-[55%]">
                        {historyCount > 0 && (
                            <button onClick={goBackHistory}
                                className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10px] font-black transition hover:bg-black/10 dark:hover:bg-white/10 flex-shrink-0"
                                style={{ color: 'var(--highlight)' }}
                                title={`Volver a la posición anterior (Alt+←) · ${historyCount} en historial`}>
                                <Icons.HistoryBack className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Volver</span>
                            </button>
                        )}
                        <span className="text-[10px] font-black opacity-40 uppercase tracking-widest truncate">{bookData.name}</span>
                    </div>
                    <div className="flex items-center gap-3">
                        {estimatedRemainingText && (
                            <span className="text-[10px] font-bold opacity-50">{estimatedRemainingText}</span>
                        )}
                        <span className="text-[10px] font-bold opacity-50">Pág. {currentPage} / {totalPages}</span>
                        <span className="text-[11px] font-black" style={{ color: 'var(--highlight)' }}>{pct}%</span>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PdfReader;
