// SharkReader - EpubReader Component
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ePub from 'epubjs';
import { Icons } from './icons';
import { getCachedLocations, setCachedLocations } from './locationsCache';
import EpubReaderSettings, { READING_PRESETS } from './EpubReaderSettings';
import { useHighlightLabels } from './highlightLabels';
import { groupSearchResults, searchResultPosition } from './searchGroups';
import { BOOK_END_EVENT } from './bookFinish';
import { useReaderSearchTask } from './hooks/useReaderSearchTask';
import { addDiagnosticEntry } from './diagnostics';
import { friendlyTocLabel } from './tocLabels';
import { normalizeHrefPath, hrefMatches, findSpineItem, displayResolvedTarget } from './tocResolve';
import { isNoteRefAnchor, extractNoteText, resolveHref } from './footnotes';
import { localDateKey } from './localDate';
import { spineIndexFromCfi, buildSharkCss, HIGHLIGHT_PRESETS, formatRemainingText } from './epubReaderUtils';
import { useEpubTts } from './hooks/useEpubTts';
import EpubAnnotationsPanel from './EpubAnnotationsPanel';
import EpubSearchPanel from './EpubSearchPanel';
import EpubTtsPanel from './EpubTtsPanel';
import EpubQuoteModal from './EpubQuoteModal';
import { EpubTocPanel, EpubSmartTocSidebar } from './EpubTocPanel';

const EpubReader = ({ bookData, targetCfi, theme, t, lang, readFlow, readLayout, updateLocationAndProgress, toggleBookmark, isFullscreen, focusMode, pageTransition, smartTocAddon, dyslexiaAddon, dyslexiaModeActive, onToggleDyslexiaMode, onClose, onOpenSettings, onStatsUpdate, onOpenBookInfo, onSaveWord, tabs, activeTabId, allBooks, onSwitchTab, onCloseTab, onGoToLibrary, onToggleSpread, onPersistReaderPreferences, isBackground = false }) => {
        const viewerRef = useRef(null);
        const renditionRef = useRef(null);
        const bookRef = useRef(null);
        const locationsReadyRef = useRef(false);
        const tocMapRef = useRef(new Map());          // href ←’ chapter label, built once on load
        const saveCfiThrottleRef = useRef(0);         // timestamp of last CFI+stats save in scroll mode
        const autoScrollRafRef = useRef(null);         // rAF id for auto-scroll
        const autoScrollLastTsRef = useRef(0);
        const currentPercentRef = useRef(bookData.progress || 0);
        const readerTimeoutsRef = useRef(new Set());

        const scheduleReaderTimeout = useCallback((callback, delay) => {
            const timer = setTimeout(() => {
                readerTimeoutsRef.current.delete(timer);
                callback();
            }, delay);
            readerTimeoutsRef.current.add(timer);
            return timer;
        }, []);

        const highlightLabels = useHighlightLabels();
        const _bookFontKey = `sr_font_${bookData.id}`;
        const _savedFont = (() => {
            if (bookData.readerPreferences && typeof bookData.readerPreferences === 'object') {
                return bookData.readerPreferences;
            }
            try {
                const raw = localStorage.getItem(_bookFontKey);
                return raw ? JSON.parse(raw) : null;
            } catch {
                return null;
            }
        })();
        const [fontSize, setFontSize] = useState(_savedFont?.fontSize ?? 110);
        const [fontFamily, setFontFamily] = useState(_savedFont?.fontFamily ?? 'Inter');
        const [lineHeight, setLineHeight] = useState(_savedFont?.lineHeight ?? 1.6);
        const [pageMargins, setPageMargins] = useState(_savedFont?.pageMargins ?? 20);
        const [customBg, setCustomBg] = useState(_savedFont?.customBg ?? '');
        const [customText, setCustomText] = useState(_savedFont?.customText ?? '');
        const [currentCfi, setCurrentCfi] = useState('');
        // Progreso dentro del capítulo (páginas de la sección actual, solo paginado)
        const [chapterPage, setChapterPage] = useState(0);
        const [chapterTotal, setChapterTotal] = useState(0);
        // Historial de posiciones: pila de CFIs previos a saltos (TOC, búsqueda, anotaciones)
        const historyRef = useRef([]);
        const [historyCount, setHistoryCount] = useState(0);
        // Imagen de cita
        const [quotePrompt, setQuotePrompt] = useState(null);   // { text, x, y } popup flotante
        const [quoteModal, setQuoteModal] = useState(null);      // { text } modal con canvas
        // Lectura en voz alta (TTS)
        const [showTtsPanel, setShowTtsPanel] = useState(false);
        const [isLoading, setIsLoading] = useState(true);
        const [isReady, setIsReady] = useState(false);
        const [epubError, setEpubError] = useState(null);
        const [locationsGenerating, setLocationsGenerating] = useState(false);
        const [currentPercent, setCurrentPercent] = useState(bookData.progress || 0);
        const [currentSection, setCurrentSection] = useState(0);
        const [totalSections, setTotalSections] = useState(0);

        const [toc, setToc] = useState([]);
        const [sectionSizes, setSectionSizes] = useState({}); // spine index → nº de locations (~1024 letras)
        const [copiedAnnotations, setCopiedAnnotations] = useState(false);
        const [annotationSearch, setAnnotationSearch] = useState('');
        const [annotationKindFilter, setAnnotationKindFilter] = useState('all');
        const [annotationColorFilter, setAnnotationColorFilter] = useState('all');
        const [showToolbar, setShowToolbar] = useState(true);
        const [showToc, setShowToc] = useState(false);
        const [showFontMenu, setShowFontMenu] = useState(false);
        const [showBrightness, setShowBrightness] = useState(false);
        const [brightness, setBrightness] = useState(100);
        const [dictionaryPopup, setDictionaryPopup] = useState(null);
        // L5 — burbuja de nota al pie: { marker, text, href, x, y } | { loading: true, … }
        const [footnote, setFootnote] = useState(null);
        const openFootnoteRef = useRef(null);
        openFootnoteRef.current = async (anchor, contents) => {
            const book = bookRef.current;
            if (!book) return;
            const rawHref = anchor.getAttribute('href') || '';
            const hashAt = rawHref.indexOf('#');
            const path = rawHref.slice(0, hashAt);
            const fragment = decodeURIComponent(rawHref.slice(hashAt + 1));
            const section = book.spine.get(contents.sectionIndex);
            const targetHref = path ? resolveHref(section?.href || '', path) : (section?.href || '');
            const marker = (anchor.textContent || '').trim();
            // Posición: rectángulo del enlace dentro del iframe + posición del iframe.
            let x = 40, y = 40;
            try {
                const aRect = anchor.getBoundingClientRect();
                const frame = contents.window?.frameElement?.getBoundingClientRect();
                const wrap = viewerWrapRef.current?.getBoundingClientRect();
                if (frame && wrap) {
                    x = frame.left + aRect.left - wrap.left;
                    y = frame.top + aRect.bottom - wrap.top + 8;
                    const maxX = wrap.width - 360;
                    x = Math.max(12, Math.min(x - 24, maxX));
                    if (y > wrap.height - 220) y = Math.max(12, frame.top + aRect.top - wrap.top - 210);
                }
            } catch (_) {}
            const goHref = `${targetHref}#${fragment}`;
            setDictionaryPopup(null);
            setQuotePrompt(null);
            setFootnote({ loading: true, marker, href: goHref, x, y });
            let text = null;
            try {
                let doc = null;
                if (!path || targetHref === section?.href) doc = contents.document;
                else {
                    const target = book.spine.get(targetHref);
                    if (target) doc = await book.load(target.url);
                }
                text = extractNoteText(doc, fragment, marker);
            } catch (err) {
                console.warn('[SharkReader] nota al pie:', err);
            }
            setFootnote(prev => (prev && prev.href === goHref) ? { marker, text, href: goHref, x, y } : prev);
        };
        const goToFootnote = useCallback(() => {
            const href = footnote?.href;
            setFootnote(null);
            if (!href || !renditionRef.current) return;
            pushHistory();
            displayResolvedTarget(renditionRef.current, bookRef.current, href).catch(() => {});
        }, [footnote]); // eslint-disable-line react-hooks/exhaustive-deps
        const dictCacheRef = useRef({});
        const stylesRef = useRef({ fontFamily: 'Inter', fontSize: 110, lineHeight: 1.6, pageMargins: 20, customBg: '', customText: '', textJustify: false, firstLineIndent: false, letterSpacing: 0, hyphenation: false, paragraphSpacing: 0, theme: 'dark' });

        const [showSearch, setShowSearch] = useState(false);
        const [searchQuery, setSearchQuery] = useState('');
        const [searchResults, setSearchResults] = useState([]);
        const [openSearchGroups, setOpenSearchGroups] = useState(() => new Set()); // R4 — capítulos desplegados
        const searchGroups = useMemo(() => groupSearchResults(searchResults), [searchResults]);
        const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
        const [isSearching, setIsSearching] = useState(false);
        const searchInputRef = useRef(null);
        const { beginSearchTask, cancelSearchTask } = useReaderSearchTask();

        useEffect(() => {
            if (showSearch) return;
            cancelSearchTask();
            setIsSearching(false);
        }, [showSearch, cancelSearchTask]);
        const [showAnnotationsPanel, setShowAnnotationsPanel] = useState(false);

        const [bookmarkNote, setBookmarkNote] = useState('');
        const [pendingBookmarkCfi, setPendingBookmarkCfi] = useState(null);
        const [pendingBookmarkType, setPendingBookmarkType] = useState('bookmark');
        const bookmarkNoteInputRef = useRef(null);

        const [isHighlighting, setIsHighlighting] = useState(false);
        const [highlightColor, setHighlightColor] = useState(() => {
            try { return localStorage.getItem('sr_highlight_color') || 'yellow'; } catch { return 'yellow'; }
        });
        const isHighlightingRef = useRef(isHighlighting);
        const highlightColorRef = useRef(highlightColor);

        // Page transitions
        const viewerWrapRef = useRef(null);
        const pageTransitionRef = useRef(pageTransition || 'slide');
        useEffect(() => { pageTransitionRef.current = pageTransition || 'none'; }, [pageTransition]);

        // Auto-scroll
        const [autoScroll, setAutoScroll] = useState(false);
        const [autoScrollSpeed, setAutoScrollSpeed] = useState(2);
        const [showAutoScrollPanel, setShowAutoScrollPanel] = useState(false);

        const [currentChapterTitle, setCurrentChapterTitle] = useState('');

        // Guarda la posición actual antes de un salto (TOC, búsqueda, anotación).
        const pushHistory = useCallback(() => {
            const loc = renditionRef.current?.currentLocation?.();
            const cfi = loc?.start?.cfi;
            if (!cfi) return;
            const stack = historyRef.current;
            if (stack[stack.length - 1] !== cfi) {
                stack.push(cfi);
                if (stack.length > 50) stack.shift();
                setHistoryCount(stack.length);
            }
        }, []);

        const {
            savedTtsCfi,
            ttsStatus,
            ttsRate,
            setTtsRate,
            ttsVoiceURI,
            setTtsVoiceURI,
            ttsVoices,
            ttsEngine,
            setTtsEngine,
            ttsNotice,
            voicePrefs,
            ttsActiveRef,
            stopTtsRef,
            jumpTtsToElementRef,
            ensureTtsStyles,
            startTts,
            resumeTtsFromSaved,
            pauseTts,
            resumeTts,
            stopTts,
            restartTtsFromCurrent,
            onVoicePrefsChanged,
            advanceTtsOnManualNext,
        } = useEpubTts({
            bookData,
            lang,
            readFlow,
            currentChapterTitle,
            showTtsPanel,
            renditionRef,
            viewerRef,
            isHighlightingRef,
            scheduleReaderTimeout,
            pushHistory,
        });
        const [showChapterHint, setShowChapterHint] = useState(false);
        const prevChapterRef = useRef(null);
        const chapterHintTimerRef = useRef(null);
        // Anuncio para lectores de pantalla — cambia de página/capítulo es
        // invisible sin ver la pantalla; esta región aria-live lo dice en voz.
        const [readerAnnouncement, setReaderAnnouncement] = useState('');
        const [tocCollapsed, setTocCollapsed] = useState(false);
        const [tocSearch, setTocSearch] = useState('');
        const [tocActiveHref, setTocActiveHref] = useState('');

        // Typography — defaults are all "off" so we never override the book's own CSS
        const [textJustify, setTextJustify] = useState(_savedFont?.textJustify ?? false);
        const [firstLineIndent, setFirstLineIndent] = useState(_savedFont?.firstLineIndent ?? false);
        const [letterSpacing, setLetterSpacing] = useState(_savedFont?.letterSpacing ?? 0);
        const [hyphenation, setHyphenation] = useState(_savedFont?.hyphenation ?? false);
        const [paragraphSpacing, setParagraphSpacing] = useState(_savedFont?.paragraphSpacing ?? 0);
        const [columnWidth, setColumnWidth] = useState(() => _savedFont?.columnWidth || (readFlow === 'scrolled-doc' ? 'narrow' : 'normal'));
        const dyslexiaPreviousRef = useRef(null);
        const estimatedRemainingText = useMemo(() => {
            const progress = Number(currentPercent || 0);
            const readingMinutes = Number(bookData.readingMinutes || 0);
            if (progress < 3 || readingMinutes < 3) return '';
            const estimatedTotal = readingMinutes / (progress / 100);
            const remaining = Math.max(1, Math.round(estimatedTotal - readingMinutes));
            return formatRemainingText(remaining, lang);
        }, [bookData.readingMinutes, currentPercent, lang]);

        const currentAnnotations = useMemo(() => {
            return (bookData.bookmarks || []).map((bookmark, index) => {
                const kind = bookmark.kind === 'note'
                    ? 'note'
                    : bookmark.note?.includes('[Subrayado]')
                        ? 'highlight'
                        : 'bookmark';
                const preview = kind === 'highlight'
                    ? String(bookmark.note || '')
                        .replace('[Subrayado] ', '')
                        .replace(/^"|"$/g, '')
                        .replace(/\.\.\.$/, '')
                    : (bookmark.note || (kind === 'note' ? 'Nota' : 'Marcador'));
                return {
                    id: `${bookmark.cfi}:${bookmark.note || ''}:${index}`,
                    cfi: bookmark.cfi,
                    note: bookmark.note || '',
                    preview,
                    date: bookmark.date || '',
                    color: bookmark.color || 'yellow',
                    kind,
                };
            });
        }, [bookData.bookmarks]);

        const annotationStats = useMemo(() => {
            return currentAnnotations.reduce((acc, item) => {
                acc.total += 1;
                acc[item.kind] = (acc[item.kind] || 0) + 1;
                if (item.kind === 'highlight') {
                    acc.colors[item.color] = (acc.colors[item.color] || 0) + 1;
                }
                return acc;
            }, { total: 0, highlight: 0, note: 0, bookmark: 0, colors: {} });
        }, [currentAnnotations]);

        const filteredAnnotations = useMemo(() => {
            const q = annotationSearch.trim().toLowerCase();
            return currentAnnotations.filter(entry => {
                if (annotationKindFilter !== 'all' && entry.kind !== annotationKindFilter) return false;
                if (annotationColorFilter !== 'all' && entry.color !== annotationColorFilter) return false;
                if (!q) return true;
                const label = entry.kind === 'highlight'
                    ? (highlightLabels[entry.color] || '')
                    : entry.kind === 'note' ? 'nota' : 'marcador';
                return [entry.preview, entry.note, label, entry.date]
                    .filter(Boolean)
                    .some(value => String(value).toLowerCase().includes(q));
            });
        }, [annotationColorFilter, annotationKindFilter, annotationSearch, currentAnnotations, highlightLabels]);

        const flattenTocItems = useCallback((items = [], depth = 0, output = []) => {
            items.forEach(item => {
                output.push({ ...item, depth });
                if (item.subitems?.length) flattenTocItems(item.subitems, depth + 1, output);
            });
            return output;
        }, []);

        const flatToc = useMemo(() => flattenTocItems(toc), [flattenTocItems, toc]);

        // L4 — por cada entrada del índice: su sección, si ya se leyó, cuánto dura
        // a tu ritmo y cuántos subrayados/notas tiene. Los minutos y las marcas
        // solo van en la primera entrada de cada sección (las demás son anclas dentro).
        const tocInfo = useMemo(() => {
            const spine = bookRef.current?.spine;
            const map = new Map();
            if (!spine) return map;
            const totalLocs = Object.values(sectionSizes).reduce((a, b) => a + b, 0);
            const progress = Number(currentPercent || 0);
            const readMin = Number(bookData.readingMinutes || 0);
            let minPerLoc = 1024 / 5.5 / 230; // ~230 palabras por minuto
            if (totalLocs > 0 && progress >= 3 && readMin >= 10) {
                const personal = (readMin / (progress / 100)) / totalLocs;
                if (personal > 0.2 && personal < 5) minPerLoc = personal;
            }
            const ann = {};
            (bookData.bookmarks || []).forEach(b => {
                const i = spineIndexFromCfi(b.cfi);
                if (i < 0) return;
                const k = b.kind === 'note' ? 'notes' : (b.note?.includes('[Subrayado]') ? 'hl' : null);
                if (!k) return;
                ann[i] = ann[i] || { hl: 0, notes: 0 };
                ann[i][k] += 1;
            });
            const seen = new Set();
            flatToc.forEach(item => {
                let idx = -1;
                try { idx = item.href ? (findSpineItem(bookRef.current, item.href)?.index ?? -1) : -1; } catch (_) { idx = -1; }
                const first = idx >= 0 && !seen.has(idx);
                if (first) seen.add(idx);
                const size = sectionSizes[idx] || 0;
                map.set(item.href, {
                    idx,
                    first,
                    minutes: first && size ? Math.max(1, Math.round(size * minPerLoc)) : 0,
                    ann: first ? ann[idx] || null : null,
                });
            });
            return map;
        }, [flatToc, sectionSizes, currentPercent, bookData.readingMinutes, bookData.bookmarks]);


        // Cleanup reader timers on unmount
        useEffect(() => () => {
            clearTimeout(chapterHintTimerRef.current);
            readerTimeoutsRef.current.forEach(timer => clearTimeout(timer));
            readerTimeoutsRef.current.clear();
        }, []);

        // Block page-turn wheel while any panel/overlay is open.
        // showTtsPanel queda fuera a propósito: se deja abierto mientras se escucha,
        // y el propio popup ya corta la propagación de wheel sobre sí mismo.
        const anyPanelOpenRef = useRef(false);
        useEffect(() => {
            anyPanelOpenRef.current = showToc || showFontMenu || showBrightness || showSearch ||
                showAutoScrollPanel || showAnnotationsPanel || !!pendingBookmarkCfi || !!quoteModal;
        }, [showToc, showFontMenu, showBrightness, showSearch, showAutoScrollPanel, showAnnotationsPanel, pendingBookmarkCfi, quoteModal]);

        // Focus mode: hide toolbar on mouse idle, show on hover near top
        const focusToolbarHideTimer = useRef(null);
        const [focusToolbarVisible, setFocusToolbarVisible] = useState(true);

        useEffect(() => {
            if (!focusMode) { setFocusToolbarVisible(true); return; }
            const onMove = (e) => {
                // Avoid setState on every pixel — only act on state transitions
                setFocusToolbarVisible(prev => {
                    if (!prev) return true;
                    return prev;
                });
                clearTimeout(focusToolbarHideTimer.current);
                if (e.clientY > 80) {
                    focusToolbarHideTimer.current = setTimeout(() => setFocusToolbarVisible(false), 2500);
                }
            };
            document.addEventListener('mousemove', onMove);
            focusToolbarHideTimer.current = setTimeout(() => setFocusToolbarVisible(false), 2500);
            return () => {
                document.removeEventListener('mousemove', onMove);
                clearTimeout(focusToolbarHideTimer.current);
                setFocusToolbarVisible(true);
            };
        }, [focusMode]);

        useEffect(() => { isHighlightingRef.current = isHighlighting; }, [isHighlighting]);
        useEffect(() => { highlightColorRef.current = highlightColor; }, [highlightColor]);

        useEffect(() => {
            try { localStorage.setItem('sr_highlight_color', highlightColor); } catch (_) {}
        }, [highlightColor]);

        useEffect(() => {
            if (!dyslexiaAddon) return;
            if (dyslexiaModeActive && !dyslexiaPreviousRef.current) {
                dyslexiaPreviousRef.current = { fontFamily, fontSize, lineHeight, letterSpacing, paragraphSpacing, textJustify };
                setFontFamily('OpenDyslexic');
                setFontSize(prev => Math.max(prev, 118));
                setLineHeight(prev => Math.max(prev, 1.8));
                setLetterSpacing(prev => Math.max(prev, 0.055));
                setParagraphSpacing(prev => Math.max(prev, 0.45));
                setTextJustify(false);
            }
            if (!dyslexiaModeActive && dyslexiaPreviousRef.current) {
                const previous = dyslexiaPreviousRef.current;
                dyslexiaPreviousRef.current = null;
                setFontFamily(previous.fontFamily);
                setFontSize(previous.fontSize);
                setLineHeight(previous.lineHeight);
                setLetterSpacing(previous.letterSpacing);
                setParagraphSpacing(previous.paragraphSpacing);
                setTextJustify(previous.textJustify);
            }
        }, [dyslexiaAddon, dyslexiaModeActive]); // eslint-disable-line react-hooks/exhaustive-deps

        // ── Barra del lector (L1): menús «Anotar» y «⋯», y ocultarse sola mientras lees ──
        const [showAnnotateMenu, setShowAnnotateMenu] = useState(false);
        const [showMoreMenu, setShowMoreMenu] = useState(false);
        const closeBarMenus = useCallback(() => { setShowAnnotateMenu(false); setShowMoreMenu(false); }, []);
        const [barAutoHide, setBarAutoHide] = useState(() => {
            try { return localStorage.getItem('sr_reader_bar_autohide') !== 'false'; } catch { return true; }
        });
        useEffect(() => {
            try { localStorage.setItem('sr_reader_bar_autohide', barAutoHide ? 'true' : 'false'); } catch (_) {}
        }, [barAutoHide]);
        const [barIdle, setBarIdle] = useState(false);
        const barHoverRef = useRef(false);
        const barHideTimerRef = useRef(null);
        const barMustStay = showToc || showFontMenu || showBrightness || showSearch || showAutoScrollPanel ||
            showAnnotationsPanel || showTtsPanel || showAnnotateMenu || showMoreMenu || isHighlighting ||
            !!pendingBookmarkCfi || !!quoteModal;
        const scheduleBarHide = useCallback((delay = 2500) => {
            clearTimeout(barHideTimerRef.current);
            barHideTimerRef.current = setTimeout(() => {
                if (!barHoverRef.current) setBarIdle(true);
            }, delay);
        }, []);
        useEffect(() => {
            if (!barAutoHide || isFullscreen || focusMode || barMustStay || !isReady) {
                clearTimeout(barHideTimerRef.current);
                setBarIdle(false);
                return;
            }
            scheduleBarHide(4000);
            return () => clearTimeout(barHideTimerRef.current);
        }, [barAutoHide, isFullscreen, focusMode, barMustStay, isReady, scheduleBarHide]);
        const onBarEnter = useCallback(() => {
            barHoverRef.current = true;
            clearTimeout(barHideTimerRef.current);
            setBarIdle(false);
        }, []);
        const onBarLeave = useCallback(() => {
            barHoverRef.current = false;
            if (barAutoHide && !isFullscreen && !focusMode && !barMustStay) scheduleBarHide();
        }, [barAutoHide, isFullscreen, focusMode, barMustStay, scheduleBarHide]);

        // Cerrar popups al click fuera
        useEffect(() => {
            const close = () => { setShowToc(false); setShowFontMenu(false); setShowBrightness(false); setShowTtsPanel(false); setShowAnnotateMenu(false); setShowMoreMenu(false); setFootnote(null); };
            document.addEventListener('click', close);
            return () => document.removeEventListener('click', close);
        }, []);

        useEffect(() => {
            if (!showSearch) return;
            const timer = setTimeout(() => searchInputRef.current?.focus(), 30);
            return () => clearTimeout(timer);
        }, [showSearch]);

        // B1 — la biblioteca enseña en qué capítulo vas («Seguir leyendo»).
        useEffect(() => {
            if (!currentChapterTitle) return;
            try { localStorage.setItem(`sr_last_chapter_${bookData.id}`, currentChapterTitle); } catch (_) {}
        }, [currentChapterTitle, bookData.id]);

        // Escape cierra la burbuja de la nota.
        useEffect(() => {
            if (!footnote) return;
            const onKey = (e) => { if (e.key === 'Escape') setFootnote(null); };
            window.addEventListener('keydown', onKey);
            return () => window.removeEventListener('keydown', onKey);
        }, [footnote]);

        // Al abrir el índice, el capítulo en curso queda a la vista.
        const tocListRef = useRef(null);
        useEffect(() => {
            if (!showToc) return;
            const timer = setTimeout(() => {
                tocListRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
            }, 40);
            return () => clearTimeout(timer);
        }, [showToc]);

        const getPercentage = useCallback((book, cfi) => {
            if (!book || !cfi) return 0;
            if (locationsReadyRef.current && book.locations && book.locations.total > 0) {
                const pct = book.locations.percentageFromCfi(cfi);
                if (pct !== null && pct >= 0) return Math.round(pct * 100);
            }
            if (book.spine) {
                try {
                    const spineItem = book.spine.get(cfi);
                    if (spineItem) return Math.round((spineItem.index / book.spine.length) * 100);
                } catch (e) {
                    console.warn('[SharkReader] getPercentage spine lookup failed:', e);
                }
            }
            return 0;
        }, []);

        const doTransition = useCallback((direction, action) => {
            const pt = pageTransitionRef.current;
            if (pt === 'none' || !viewerWrapRef.current) { action(); return; }
            const el = viewerWrapRef.current;
            const exitClass = pt === 'fade' ? 'pt-fade-exit' : `pt-${pt}-exit-${direction}`;
            const enterClass = pt === 'fade' ? 'pt-fade-enter' : `pt-${pt}-enter-${direction}`;
            const exitMs = pt === 'slide' ? 150 : pt === 'rise' ? 140 : pt === 'curl' ? 180 : pt === 'cover' ? 80 : 130;
            const enterMs = pt === 'zoom' ? 240 : pt === 'fade' ? 220 : pt === 'curl' ? 300 : pt === 'cover' ? 320 : 260;
            el.classList.add(exitClass);
            scheduleReaderTimeout(() => {
                action();
                el.classList.remove(exitClass);
                el.classList.add(enterClass);
                scheduleReaderTimeout(() => el.classList.remove(enterClass), enterMs);
            }, exitMs);
        }, [scheduleReaderTimeout]);

        const prevPage = useCallback(() => {
            if (renditionRef.current && readFlow === 'paginated') {
                if (ttsActiveRef.current) stopTtsRef.current(); // navegación manual: cortar lectura
                doTransition('prev', () => renditionRef.current.prev());
            }
        }, [readFlow, doTransition]);

        const nextPage = useCallback(() => {
            if (renditionRef.current && readFlow === 'paginated') {
                if (advanceTtsOnManualNext()) return;
                doTransition('next', () => renditionRef.current.next());
            }
        }, [readFlow, doTransition, advanceTtsOnManualNext]);

        const goBackHistory = useCallback(() => {
            const cfi = historyRef.current.pop();
            setHistoryCount(historyRef.current.length);
            if (cfi && renditionRef.current) {
                if (ttsActiveRef.current) stopTtsRef.current();
                renditionRef.current.display(cfi).catch(() => {});
            }
        }, []);

        useEffect(() => {
            if (!viewerRef.current) return;

            let isMounted = true;
            setIsReady(false);
            setIsLoading(true);
            locationsReadyRef.current = false;

            const book = ePub();
            bookRef.current = book;

            const loadBook = async () => {
                try {
                    let fileData = bookData.file;
                    if (fileData instanceof Blob) fileData = await fileData.arrayBuffer();
                    if (!isMounted) return;

                    await book.open(fileData);
                    if (!isMounted) return;
                    try { voicePrefs.applyBookLang(book.packaging?.metadata?.language); } catch (_) {}

                    const rendition = book.renderTo(viewerRef.current, {
                        width: "100%", height: "100%", spread: readLayout, manager: "continuous", flow: readFlow, allowScriptedContent: false
                    });
                    renditionRef.current = rendition;

                    // In spread/auto mode epubjs manages its own column layout;
                    // adding body padding causes text to overflow outside the virtual page.
                    const paddingPx = readLayout === 'auto' ? "0 8px" : "0 20px";
                    rendition.themes.register("light", { "body": { "background": "transparent", "color": "#0f172a", "padding": `${paddingPx} !important` } });
                    rendition.themes.register("dark", { "body": { "background": "transparent", "color": "#f1f5f9", "padding": `${paddingPx} !important` } });
                    rendition.themes.register("sepia", { "body": { "background": "transparent", "color": "#451a03", "padding": `${paddingPx} !important` } });
                    rendition.themes.default({
                        '::selection': { 'background': 'rgba(255, 255, 0, 0.45)' },
                        '.epubjs-hl': { 'fill': 'yellow', 'background-color': 'rgba(255, 255, 0, 0.62)' }
                    });

                    rendition.hooks.content.register((contents) => {
                        const el = contents.document.documentElement;
                        if (el) {
                            el.addEventListener('wheel', (e) => {
                                window.dispatchEvent(new CustomEvent('epub-wheel', { detail: { deltaY: e.deltaY } }));
                            }, { passive: true });
                            // Relay arrow keys from inside the epub iframe to the parent
                            el.addEventListener('keydown', (e) => {
                                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                                    e.preventDefault();
                                    window.dispatchEvent(new CustomEvent('epub-keydown', {
                                        detail: { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey },
                                    }));
                                    return;
                                }
                                if (readFlow !== 'paginated') return;
                                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                                    e.preventDefault();
                                    window.dispatchEvent(new CustomEvent('epub-keydown', {
                                        detail: { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey },
                                    }));
                                }
                            }, { capture: true });
                        }
                        const head = contents.document.head;
                        if (head) {
                            // Google Fonts via @font-face (more reliable in Electron than <link>)
                            if (!head.querySelector('#shark-fonts')) {
                                const fontStyle = contents.document.createElement('style');
                                fontStyle.id = 'shark-fonts';
                                fontStyle.textContent = `
                                    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Lora:ital,wght@0,400;0,700;1,400&family=Merriweather:ital,wght@0,400;0,700;1,400&family=Crimson+Text:ital,wght@0,400;0,600;1,400&family=Roboto+Slab:wght@400;700&display=swap');
                                    @font-face { font-family: 'OpenDyslexic'; src: url('https://fonts.cdnfonts.com/s/14614/OpenDyslexic-Regular.woff') format('woff'), url('https://fonts.gstatic.com/s/opendyslexic/v2/LYjAdGzzklQtCMp9pgfFx7HnLzA.woff2') format('woff2'); }
                                `;
                                head.appendChild(fontStyle);
                            }
                            // Pagination quality: orphans/widows, prevent breaks inside headings/figures
                            if (!head.querySelector('#shark-pagination')) {
                                const style = contents.document.createElement('style');
                                style.id = 'shark-pagination';
                                style.textContent = `
                                    p { orphans: 3; widows: 3; }
                                    h1,h2,h3,h4,h5,h6 { break-after: avoid; page-break-after: avoid; break-inside: avoid; page-break-inside: avoid; }
                                    img, figure, table, pre { break-inside: avoid; page-break-inside: avoid; }
                                `;
                                head.appendChild(style);
                            }
                            {
                                let sStyle = head.querySelector('#shark-styles');
                                if (!sStyle) {
                                    sStyle = contents.document.createElement('style');
                                    sStyle.id = 'shark-styles';
                                    head.appendChild(sStyle);
                                }
                                sStyle.textContent = buildSharkCss(stylesRef.current);
                            }
                            if (readFlow === 'scrolled-doc' && !head.querySelector('#shark-scroll')) {
                                const sStyle = contents.document.createElement('style');
                                sStyle.id = 'shark-scroll';
                                sStyle.textContent = `* { page-break-before: auto !important; page-break-after: auto !important; break-before: auto !important; break-after: auto !important; } body { padding-bottom: 2rem !important; }`;
                                head.appendChild(sStyle);
                            }
                        }
                        // L5 — Notas al pie: la llamada abre una burbuja en vez de saltar al final.
                        // Escucha en captura en el documento para adelantarse al onclick de epub.js.
                        try {
                            const noteDoc = contents.document;
                            if (noteDoc && !noteDoc.__sharkNotes) {
                                noteDoc.__sharkNotes = true;
                                noteDoc.addEventListener('click', (e) => {
                                    const a = e.target?.closest?.('a[href]');
                                    if (!a || !isNoteRefAnchor(a)) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    openFootnoteRef.current?.(a, contents);
                                }, true);
                            }
                        } catch (_) {}
                        // Títulos «ocultos» colocados muy fuera de la página (p. ej. left:-999em
                        // en las portadas de Standard Ebooks): epub.js mide el ancho del capítulo
                        // con un Range que los incluye, y una portada de una página salía con
                        // ~50 páginas en blanco. Se quitan del flujo y se vuelve a medir.
                        try {
                            const win = contents.window;
                            const body = contents.document.body;
                            let hidden = 0;
                            if (win && body) {
                                for (const node of body.querySelectorAll('*')) {
                                    const pos = win.getComputedStyle(node).position;
                                    if (pos !== 'absolute' && pos !== 'fixed') continue;
                                    const r = node.getBoundingClientRect();
                                    if (r.right < -50 || r.bottom < -50) {
                                        node.style.setProperty('display', 'none', 'important');
                                        hidden++;
                                    }
                                }
                            }
                            if (hidden && typeof contents.expand === 'function') contents.expand();
                        } catch (_) {}
                    });

                    rendition.on('click', (e) => {
                        setShowToc(false);
                        setShowAnnotateMenu(false);
                        setShowMoreMenu(false);
                        setFootnote(null);
                        setShowFontMenu(false);
                        setShowBrightness(false);
                        setDictionaryPopup(null);
                        setQuotePrompt(null);
                        if (isFullscreen) setShowToolbar(prev => !prev);
                        if (ttsActiveRef.current && e?.target) jumpTtsToElementRef.current?.(e.target);
                    });

                    rendition.on('rendered', (_section, view) => {
                        const doc = view?.document;
                        if (!doc) return;
                        doc.addEventListener('dblclick', async (e) => {
                            const sel = doc.getSelection();
                            const text = sel?.toString().trim().replace(/[^a-zA-ZÀ-ÿ'-]/g, '');
                            if (!text || text.split(' ').length > 1 || text.length < 2) return;
                            // El idioma del libro, no el de la interfaz: con la app en español, un libro
                            // en inglés buscaba en el diccionario español y nunca encontraba nada.
                            const bookLang = String(bookRef.current?.packaging?.metadata?.language || '').slice(0, 2).toLowerCase();
                            const langCode = bookLang === 'en' || bookLang === 'es' ? bookLang : (lang === 'es' ? 'es' : 'en');
                            const cacheKey = `${langCode}:${text.toLowerCase()}`;
                            let def = dictCacheRef.current[cacheKey];
                            try {
                                if (!def) {
                                    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/${langCode}/${text}`);
                                    if (!res.ok) throw new Error('not found');
                                    const data = await res.json();
                                    def = data?.[0]?.meanings?.[0]?.definitions?.[0]?.definition;
                                    if (def) dictCacheRef.current[cacheKey] = def;
                                }
                                if (def) {
                                    const range = sel.getRangeAt(0);
                                    const rect = range.getBoundingClientRect();
                                    setDictionaryPopup({ word: text, def, x: rect.left, y: rect.bottom + 10 });
                                }
                            } catch (_) {}
                        });
                    });

                    rendition.on('markClicked', (cfiRange) => {
                        if (window.confirm("¿Deseas eliminar este subrayado?")) {
                            rendition.annotations.remove(cfiRange, "highlight");
                            toggleBookmark(bookData.id, cfiRange, null, true);
                        }
                    });

                    rendition.on('selected', async (cfiRange, contents) => {
                        try {
                        const selection = contents.window.getSelection();
                        if (!selection) return;
                        const text = selection.toString().trim();
                        if (isHighlightingRef.current && text.length > 0) {
                            const activeHighlightColor = highlightColorRef.current || 'yellow';
                            const highlightStyle = { fill: HIGHLIGHT_PRESETS[activeHighlightColor]?.fill || HIGHLIGHT_PRESETS.yellow.fill };
                            try { rendition.annotations.highlight(cfiRange, {}, () => { }, undefined, highlightStyle); } catch (_) {}
                            toggleBookmark(bookData.id, cfiRange, `[Subrayado] "${text.substring(0, 60)}..."`, false, { color: activeHighlightColor, kind: 'highlight' });
                            try { contents.window.getSelection()?.removeAllRanges(); } catch (_) {}
                        } else if (text && text.length > 2 && text.split(' ').length === 1) {
                            try {
                                // El idioma del libro, no el de la interfaz: con la app en español, un libro
                                // en inglés buscaba en el diccionario español y nunca encontraba nada.
                                const bookLang = String(bookRef.current?.packaging?.metadata?.language || '').slice(0, 2).toLowerCase();
                                const langCode = bookLang === 'en' || bookLang === 'es' ? bookLang : (lang === 'es' ? 'es' : 'en');
                                const cacheKey = `${langCode}:${text.toLowerCase()}`;
                                let def = dictCacheRef.current[cacheKey];
                                if (!def) {
                                    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/${langCode}/${text}`);
                                    if (!res.ok) throw new Error('not found');
                                    const data = await res.json();
                                    def = data?.[0]?.meanings?.[0]?.definitions?.[0]?.definition;
                                    if (def) dictCacheRef.current[cacheKey] = def;
                                }
                                if (def) {
                                    const range = selection.getRangeAt(0);
                                    const rect = range.getBoundingClientRect();
                                    setDictionaryPopup({ word: text, def, x: rect.left, y: rect.bottom + 10 });
                                }
                            } catch (err) {
                                if (err?.message !== 'not found') console.warn('[SharkReader] dictionary lookup failed:', err);
                            }
                            try { contents.window.getSelection()?.removeAllRanges(); } catch (_) {}
                        } else if (text && text.split(/\s+/).length >= 3) {
                            // Selección de frase: ofrecer crear imagen de cita
                            try {
                                const range = selection.getRangeAt(0);
                                const rect = range.getBoundingClientRect();
                                setQuotePrompt({ text: text.slice(0, 500), x: rect.left, y: rect.bottom + 10 });
                            } catch (_) {}
                        }
                        } catch (err) {
                            console.warn('[SharkReader] selectionchanged handler error:', err);
                        }
                    });

                    book.loaded.navigation.then((nav) => {
                        if (!isMounted || !nav?.toc) return;
                        // Nombres internos del archivo («Titlepage», «Imprint») → «Portada», «Créditos».
                        const relabel = (items) => items.map(item => ({
                            ...item,
                            label: friendlyTocLabel(item.label, lang),
                            subitems: item.subitems?.length ? relabel(item.subitems) : item.subitems,
                        }));
                        nav = { ...nav, toc: relabel(nav.toc) };
                        setToc(nav.toc);
                        // Build flat href→label Map for chapter lookup in relocated
                        tocMapRef.current = new Map();
                        const buildTocMap = (items) => {
                            items.forEach(item => {
                                if (item.href) {
                                    const norm = normalizeHrefPath(item.href);
                                    if (norm && !tocMapRef.current.has(norm)) tocMapRef.current.set(norm, item.label);
                                    const rawKey = item.href.split('#')[0];
                                    if (rawKey && !tocMapRef.current.has(rawKey)) tocMapRef.current.set(rawKey, item.label);
                                }
                                if (item.subitems?.length) buildTocMap(item.subitems);
                            });
                        };
                        buildTocMap(nav.toc);
                    }).catch(() => {});

                    book.ready.then(() => {
                        if (!isMounted) return;
                        if (book.spine && book.spine.spineItems) {
                            setTotalSections(book.spine.spineItems.length);
                        }
                        if (bookData.bookmarks && bookData.bookmarks.length > 0) {
                            bookData.bookmarks.forEach(bm => {
                                if (bm.note && bm.note.includes('[Subrayado]')) {
                                    const highlightStyle = { fill: HIGHLIGHT_PRESETS[bm.color || 'yellow']?.fill || HIGHLIGHT_PRESETS.yellow.fill };
                                    try { rendition.annotations.highlight(bm.cfi, {}, () => { }, undefined, highlightStyle); } catch (_) {}
                                } else if (bm.kind === 'note' && bm.cfi) {
                                    // Marca de nota visible en el texto + tooltip con el contenido.
                                    const noteText = (bm.note || 'Nota').slice(0, 280);
                                    try {
                                        rendition.annotations.underline(bm.cfi, {}, () => {}, 'shark-note-mark', {
                                            'border-bottom': '2px dotted var(--highlight, #6366f1)',
                                            'cursor': 'help',
                                        });
                                        // Tooltip nativo en el elemento de anotación creado por epub.js
                                        scheduleReaderTimeout(() => {
                                            try {
                                                rendition.getContents().forEach(c => {
                                                    c.document?.querySelectorAll('.shark-note-mark')?.forEach(el => { if (!el.getAttribute('title')) el.setAttribute('title', noteText); });
                                                });
                                            } catch (_) {}
                                        }, 300);
                                    } catch (_) {}
                                }
                            });
                        }
                    }).catch(() => {});

                    // Separar CFI del scroll pct si existe
                    const rawLocation = targetCfi || bookData.lastLocation || undefined;
                    let cleanCfi = rawLocation;
                    let savedScrollPct = null;
                    if (rawLocation && rawLocation.includes('|scrollpct:')) {
                        const parts = rawLocation.split('|scrollpct:');
                        cleanCfi = parts[0];
                        savedScrollPct = parseFloat(parts[1]);
                    }
                    try {
                        await rendition.display(cleanCfi || undefined);
                    } catch (e) {
                        await rendition.display();
                    }
                    // Restaurar scroll exacto en modo continuo
                    if (savedScrollPct !== null && readFlow === 'scrolled-doc') {
                        scheduleReaderTimeout(() => {
                            const el = renditionRef.current?.manager?.container || viewerRef.current;
                            if (el && el.scrollHeight > el.clientHeight) {
                                el.scrollTop = savedScrollPct * (el.scrollHeight - el.clientHeight);
                            }
                        }, 400);
                    }

                    if (!isMounted) return;
                    setIsReady(true);
                    setIsLoading(false);

                    // Locations: load from cache or generate once then cache
                    const finishLocations = () => {
                        if (!isMounted) return;
                        locationsReadyRef.current = true;
                        setLocationsGenerating(false);
                        // Tamaño de cada sección (en «locations» de ~1024 letras) para el índice
                        try {
                            const counts = {};
                            (book.locations._locations || []).forEach(cfi => {
                                const idx = spineIndexFromCfi(cfi);
                                if (idx >= 0) counts[idx] = (counts[idx] || 0) + 1;
                            });
                            setSectionSizes(counts);
                        } catch (_) {}
                        const loc = renditionRef.current && renditionRef.current.currentLocation();
                        if (loc && loc.start && loc.start.cfi) {
                            const pct = Math.round((book.locations.percentageFromCfi(loc.start.cfi) || 0) * 100);
                            setCurrentPercent(pct);
                            const saveCfi = (loc.end && loc.end.cfi) ? loc.end.cfi : loc.start.cfi;
                            updateLocationAndProgress(bookData.id, saveCfi, pct);
                        }
                    };

                    setLocationsGenerating(true);
                    getCachedLocations(bookData.id).then(cached => {
                        if (!isMounted) return;
                        if (cached && cached.length > 0) {
                            // Restore from cache — zero CPU cost
                            book.locations.load(cached);
                            finishLocations();
                        } else {
                            // First open: generate and cache for future opens
                            book.locations.generate(1024).then(() => {
                                if (!isMounted) return;
                                // Persist to IDB in background (non-blocking)
                                setCachedLocations(bookData.id, book.locations.save());
                                finishLocations();
                            }).catch(() => { if (isMounted) setLocationsGenerating(false); });
                        }
                    }).catch(() => {
                        // Cache unavailable — fall back to generate
                        book.locations.generate(1024)
                            .then(finishLocations)
                            .catch(() => { if (isMounted) setLocationsGenerating(false); });
                    });

                    rendition.on('relocated', (location) => {
                        if (!isMounted) return;
                        const displayCfi = location.start.cfi;
                        setFootnote(null);
                        const saveCfi = (location.end && location.end.cfi) ? location.end.cfi : displayCfi;
                        setCurrentCfi(displayCfi);
                        // B2 — última página del libro: App enseña la tarjeta de «terminado»
                        if (location.atEnd) window.dispatchEvent(new CustomEvent(BOOK_END_EVENT, { detail: { bookId: bookData.id } }));

                        // Cheap UI updates — always run
                        try {
                            // Progreso dentro del capítulo: página X de Y de la sección actual
                            const displayed = location.start.displayed;
                            if (displayed && displayed.total > 0) {
                                setChapterPage(displayed.page || 0);
                                setChapterTotal(displayed.total || 0);
                            } else {
                                setChapterPage(0);
                                setChapterTotal(0);
                            }
                            const spineItem = bookRef.current.spine.get(displayCfi);
                            if (spineItem && spineItem.index !== undefined) {
                                setCurrentSection(spineItem.index + 1);
                            }
                            // Chapter lookup normalizado (funciona aunque TOC y spine difieran en OEBPS/ o ../)
                            const spineHref = spineItem?.href?.split('#')[0];
                            if (spineHref) setTocActiveHref(spineHref);
                            let ch = null;
                            if (spineHref) {
                                ch = tocMapRef.current.get(normalizeHrefPath(spineHref))
                                    || tocMapRef.current.get(spineHref)
                                    || null;
                                if (!ch) {
                                    for (const [key, label] of tocMapRef.current.entries()) {
                                        if (hrefMatches(key, spineHref)) { ch = label; break; }
                                    }
                                }
                            }
                            if (ch) {
                                setCurrentChapterTitle(ch);
                                if (prevChapterRef.current !== null && prevChapterRef.current !== ch) {
                                    setShowChapterHint(true);
                                    clearTimeout(chapterHintTimerRef.current);
                                    chapterHintTimerRef.current = setTimeout(() => setShowChapterHint(false), 6000);
                                }
                                prevChapterRef.current = ch;
                            }
                            const pageBit = (displayed && displayed.total > 0) ? `Página ${displayed.page || 0} de ${displayed.total || 0}` : '';
                            setReaderAnnouncement([pageBit, ch].filter(Boolean).join(' — '));
                        } catch (e) {
                            console.warn('[SharkReader] chapter hint update failed:', e);
                        }

                        // Expensive saves — throttle to once per 2s in scroll mode to avoid
                        // flooding setBooks+setStats ←’ persist effect on every section boundary
                        const now = Date.now();
                        const isPaginated = readFlow !== 'scrolled-doc';
                        const shouldSave = isPaginated || (now - saveCfiThrottleRef.current > 2000);

                        if (shouldSave) {
                            saveCfiThrottleRef.current = now;
                            let percent = undefined;
                            if (locationsReadyRef.current) {
                                const raw = getPercentage(bookRef.current, displayCfi);
                                const prev = currentPercentRef.current;
                                percent = raw;
                                currentPercentRef.current = percent;
                                setCurrentPercent(percent);
                            }
                            let finalCfi = saveCfi;
                            if (!isPaginated) {
                                const el = renditionRef.current?.manager?.container || viewerRef.current;
                                if (el) {
                                    const scrollPct = el.scrollHeight > el.clientHeight
                                        ? el.scrollTop / (el.scrollHeight - el.clientHeight)
                                        : 0;
                                    finalCfi = `${saveCfi}|scrollpct:${scrollPct.toFixed(4)}`;
                                }
                            }
                            updateLocationAndProgress(bookData.id, finalCfi, percent);
                            onStatsUpdate(1);
                        }

                        // Re-apply user styles after every page render (getContents returns fresh content here)
                        try {
                            const css = buildSharkCss(stylesRef.current);
                            renditionRef.current.getContents().forEach(c => {
                                if (!c?.document?.head) return;
                                let el = c.document.head.querySelector('#shark-styles');
                                if (!el) { el = c.document.createElement('style'); el.id = 'shark-styles'; c.document.head.appendChild(el); }
                                el.textContent = css;
                            });
                        } catch (e) {
                            console.warn('[SharkReader] shark-styles inject failed:', e);
                        }
                    });

                } catch (error) {
                    console.error("Error loading epub:", error);
                    if (isMounted) {
                        setIsLoading(false);
                        setEpubError(error?.message || 'El archivo EPUB no se pudo abrir.');
                    }
                }
            };

            loadBook();
            return () => {
                isMounted = false;
                if (bookRef.current) {
                    try { bookRef.current.destroy(); } catch (_) {}
                    bookRef.current = null;
                }
            };
        }, [bookData.file, readFlow, readLayout, scheduleReaderTimeout]);

        useEffect(() => {
            if (!isReady || !renditionRef.current) return;
            renditionRef.current.themes.select(theme);
            // Re-inject CSS immediately so dark/sepia overrides take effect on current page
            stylesRef.current = { ...stylesRef.current, theme };
            const css = buildSharkCss(stylesRef.current);
            try {
                renditionRef.current.getContents().forEach(c => {
                    if (!c?.document?.head) return;
                    let el = c.document.head.querySelector('#shark-styles');
                    if (!el) { el = c.document.createElement('style'); el.id = 'shark-styles'; c.document.head.appendChild(el); }
                    el.textContent = css;
                });
            } catch (_) {}
        }, [theme, isReady]);
        useEffect(() => {
            const opts = { fontFamily, fontSize, lineHeight, pageMargins, customBg, customText, textJustify, firstLineIndent, letterSpacing, hyphenation, paragraphSpacing, theme };
            stylesRef.current = opts;
            if (!renditionRef.current || !isReady) return;

            const css = buildSharkCss(opts);
            const injectIntoDoc = (doc) => {
                if (!doc?.head) return false;
                let el = doc.head.querySelector('#shark-styles');
                if (!el) { el = doc.createElement('style'); el.id = 'shark-styles'; doc.head.appendChild(el); }
                el.textContent = css;
                return true;
            };

            // Primary: epub.js getContents()
            let injected = false;
            try {
                const contents = renditionRef.current.getContents();
                if (contents && contents.length > 0) {
                    contents.forEach(c => injectIntoDoc(c.document));
                    injected = true;
                }
            } catch (e) {
                console.warn('[SharkReader] getContents() style inject failed:', e);
            }

            // Fallback: query iframes directly (works when getContents() returns empty)
            if (!injected && viewerRef.current) {
                const iframes = viewerRef.current.querySelectorAll('iframe');
                iframes.forEach(iframe => {
                    try { injectIntoDoc(iframe.contentDocument || iframe.contentWindow?.document); injected = true; } catch (e) {
                        console.warn('[SharkReader] iframe style inject failed:', e);
                    }
                });
            }

            // Last resort: force a re-display — hooks.content.register will pick up the new stylesRef
            if (!injected) {
                try {
                    const scrollState = readFlow === 'scrolled-doc' && viewerRef.current
                        ? {
                            top: viewerRef.current.scrollTop,
                            ratio: viewerRef.current.scrollHeight > viewerRef.current.clientHeight
                                ? viewerRef.current.scrollTop / (viewerRef.current.scrollHeight - viewerRef.current.clientHeight)
                                : 0,
                        }
                        : null;
                    const loc = renditionRef.current.currentLocation();
                    renditionRef.current.display(loc?.start?.cfi || undefined).then(() => {
                        if (!scrollState || !viewerRef.current) return;
                        requestAnimationFrame(() => {
                            if (!viewerRef.current) return;
                            const targetTop = viewerRef.current.scrollHeight > viewerRef.current.clientHeight
                                ? scrollState.ratio * (viewerRef.current.scrollHeight - viewerRef.current.clientHeight)
                                : scrollState.top;
                            viewerRef.current.scrollTop = Number.isFinite(targetTop) ? targetTop : scrollState.top;
                        });
                    }).catch(() => {});
                } catch (e) {
                    console.warn('[SharkReader] force re-display fallback failed:', e);
                }
            }

            if (readFlow === 'paginated') {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        try {
                            renditionRef.current?.resize?.();
                        } catch (e) {
                            console.warn('[SharkReader] paginated style relayout failed:', e);
                        }
                    });
                });
            }
        }, [fontFamily, fontSize, lineHeight, pageMargins, customBg, customText, textJustify, firstLineIndent, letterSpacing, hyphenation, paragraphSpacing, theme, isReady, readFlow]);

        useEffect(() => {
            const readerPreferences = {
                fontSize,
                fontFamily,
                lineHeight,
                pageMargins,
                paragraphSpacing,
                textJustify,
                firstLineIndent,
                letterSpacing,
                hyphenation,
                customBg,
                customText,
                columnWidth,
            };
            const timer = setTimeout(() => {
                if (onPersistReaderPreferences) {
                    onPersistReaderPreferences(bookData.id, readerPreferences);
                    try { localStorage.removeItem(_bookFontKey); } catch (_) {}
                    return;
                }
                try { localStorage.setItem(_bookFontKey, JSON.stringify(readerPreferences)); } catch (_) {}
            }, 300);
            return () => clearTimeout(timer);
        }, [
            _bookFontKey,
            bookData.id,
            columnWidth,
            customBg,
            customText,
            firstLineIndent,
            fontFamily,
            fontSize,
            hyphenation,
            letterSpacing,
            lineHeight,
            onPersistReaderPreferences,
            pageMargins,
            paragraphSpacing,
            textJustify,
        ]);

        // When columnWidth changes, the #viewer div gets a new maxWidth — force epub.js to re-layout.
        useEffect(() => {
            if (readFlow !== 'paginated' || !renditionRef.current || !isReady) return;
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    if (!renditionRef.current) return;
                    const loc = renditionRef.current.currentLocation();
                    const cfi = loc?.start?.cfi;
                    renditionRef.current.display(cfi || undefined).catch(() => {});
                });
            });
        }, [columnWidth, isReady, readFlow]);

        useEffect(() => {
            // E2 — con el lector en segundo plano (la voz sigue en la biblioteca),
            // las flechas y la rueda son de la biblioteca, no pasan páginas.
            if (isBackground) return undefined;
            let wheelTimeout;
            const handleUniversalWheel = (e) => {
                if (readFlow !== 'paginated') return;
                if (anyPanelOpenRef.current) return;
                if (wheelTimeout) return;
                wheelTimeout = scheduleReaderTimeout(() => { wheelTimeout = null; }, 300);
                const delta = e.deltaY || (e.detail && e.detail.deltaY);
                if (delta > 0) nextPage(); else if (delta < 0) prevPage();
            };
            const handleKeyDown = (e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                    e.preventDefault();
                    setShowSearch(true);
                    setShowToc(false);
                    setShowAnnotationsPanel(false);
                    setShowTtsPanel(false);
                    return;
                }
                const target = e.target;
                if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
                if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goBackHistory(); return; }
                if (readFlow !== 'paginated') return;
                if (anyPanelOpenRef.current) return;
                if (e.key === 'ArrowLeft') prevPage();
                if (e.key === 'ArrowRight') nextPage();
            };
            const handleEpubKey = (e) => {
                if ((e.detail?.ctrlKey || e.detail?.metaKey) && String(e.detail?.key || '').toLowerCase() === 'f') {
                    setShowSearch(true);
                    setShowToc(false);
                    setShowAnnotationsPanel(false);
                    setShowTtsPanel(false);
                    return;
                }
                if (readFlow !== 'paginated') return;
                if (anyPanelOpenRef.current) return;
                if (e.detail?.key === 'ArrowLeft') prevPage();
                if (e.detail?.key === 'ArrowRight') nextPage();
            };
            document.addEventListener('keydown', handleKeyDown);
            window.addEventListener('epub-keydown', handleEpubKey);
            if (readFlow === 'paginated') {
                document.addEventListener('wheel', handleUniversalWheel);
                window.addEventListener('epub-wheel', handleUniversalWheel);
            }
            return () => {
                document.removeEventListener('keydown', handleKeyDown);
                window.removeEventListener('epub-keydown', handleEpubKey);
                document.removeEventListener('wheel', handleUniversalWheel);
                window.removeEventListener('epub-wheel', handleUniversalWheel);
                if (wheelTimeout) clearTimeout(wheelTimeout);
            };
        }, [readFlow, prevPage, nextPage, scheduleReaderTimeout, goBackHistory, isBackground]);

        // Auto-scroll — requestAnimationFrame (smooth 60fps, replaces jittery setInterval)
        useEffect(() => {
            if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
            autoScrollLastTsRef.current = 0;
            if (!autoScroll || readFlow !== 'scrolled-doc') return;
            const tick = (ts) => {
                const scroller = renditionRef.current?.manager?.container || viewerRef.current;
                if (!scroller) { autoScrollRafRef.current = requestAnimationFrame(tick); return; }
                if (autoScrollLastTsRef.current) {
                    // Keep same px/s rate as the old setInterval(50ms): speed px per 50ms = speed*20 px/s
                    const dt = Math.min(ts - autoScrollLastTsRef.current, 100);
                    scroller.scrollTop += autoScrollSpeed * dt / 50;
                }
                autoScrollLastTsRef.current = ts;
                autoScrollRafRef.current = requestAnimationFrame(tick);
            };
            autoScrollRafRef.current = requestAnimationFrame(tick);
            return () => cancelAnimationFrame(autoScrollRafRef.current);
        }, [autoScroll, autoScrollSpeed, readFlow]);

        const jumpToToc = async (href) => {
            if (!renditionRef.current || !href) return;
            if (ttsActiveRef.current) stopTtsRef.current();
            pushHistory();
            setShowToc(false);
            // Si esta entrada es la primera (o única) del TOC para su archivo,
            // navegamos al principio exacto del capítulo ignorando posibles #anclas
            // de <section>/<body> que en epub.js desplazan varias páginas adelante.
            const normTarget = normalizeHrefPath(href);
            const firstMatch = flatToc.find((it) => normalizeHrefPath(it.href) === normTarget);
            const preferStart = !firstMatch || firstMatch.href === href;
            const ok = await displayResolvedTarget(renditionRef.current, bookRef.current, href, { preferStart });
            if (!ok) {
                addDiagnosticEntry('warning', `No se pudo abrir el capítulo del índice: ${href}`, { source: 'toc' });
            }
        };

        const SEARCH_LIMIT = 300; // R4 — con las marcas en la barra hace falta ver el libro entero
        const runSearch = useCallback(async (query) => {
            const needle = query.trim();
            if (!bookRef.current || !needle) {
                cancelSearchTask();
                setSearchResults([]);
                setSearchActiveIndex(-1);
                setIsSearching(false);
                return;
            }
            const isCurrentSearch = beginSearchTask();
            setIsSearching(true);
            setOpenSearchGroups(new Set());
            try {
                const book = bookRef.current;
                const allResults = [];
                let truncated = false;
                for (const item of book.spine.spineItems) {
                    if (!isCurrentSearch()) return;
                    try {
                        await item.load(book.load.bind(book));
                        if (!isCurrentSearch()) return;
                        const found = item.find(needle);
                        // R4 — cada resultado sabe su capítulo y en qué parte del libro está
                        const spineHref = item.href?.split('#')[0];
                        const chapter = (spineHref && tocMapRef.current.get(spineHref)) || `Sección ${item.index + 1}`;
                        const sectionCount = book.spine.spineItems.length;
                        const canLocate = locationsReadyRef.current && book.locations?.length?.() > 0;
                        for (let k = 0; k < found.length; k++) {
                            if (allResults.length >= SEARCH_LIMIT) {
                                truncated = true;
                                break;
                            }
                            const result = found[k];
                            let locationsPct = NaN;
                            if (canLocate) { try { locationsPct = book.locations.percentageFromCfi(result.cfi); } catch (_) {} }
                            allResults.push({
                                ...result,
                                section: item.index,
                                chapter,
                                pct: searchResultPosition({ locationsPct, sectionIndex: item.index, sectionCount, indexInSection: k, countInSection: found.length }),
                            });
                        }
                    } finally {
                        try { item.unload(); } catch (_) {}
                    }
                    if (truncated) break;
                }
                if (!isCurrentSearch()) return;
                if (truncated) {
                    allResults._truncated = true;
                }
                setSearchResults(allResults);
                setSearchActiveIndex(allResults.length > 0 ? 0 : -1);
            } catch (e) {
                if (!isCurrentSearch()) return;
                console.warn('[SharkReader] EPUB search failed:', e);
                setSearchResults([]);
                setSearchActiveIndex(-1);
            } finally {
                if (isCurrentSearch()) setIsSearching(false);
            }
        }, [beginSearchTask, cancelSearchTask]);

        const jumpToSearchIndex = useCallback((index) => {
            const result = searchResults[index];
            if (!result?.cfi || !renditionRef.current) return;
            pushHistory();
            setSearchActiveIndex(index);
            renditionRef.current.display(result.cfi).then(() => {
                // Iluminar brevemente la coincidencia encontrada usando CSS Custom Highlight (sin tocar el DOM)
                scheduleReaderTimeout(() => {
                    try {
                        const range = renditionRef.current?.getRange?.(result.cfi);
                        const win = range?.startContainer?.ownerDocument?.defaultView;
                        if (range && win?.CSS?.highlights && win.Highlight) {
                            ensureTtsStyles(range.startContainer.ownerDocument);
                            win.CSS.highlights.set('shark-tts-word', new win.Highlight(range));
                            scheduleReaderTimeout(() => {
                                if (!ttsActiveRef.current) {
                                    try { win.CSS.highlights.delete('shark-tts-word'); } catch (_) {}
                                }
                            }, 2600);
                        }
                    } catch (_) {}
                }, 120);
            }).catch(() => {});
        }, [searchResults, pushHistory, scheduleReaderTimeout, ensureTtsStyles]);

        const moveSearchResult = useCallback((direction) => {
            if (!searchResults.length) return;
            const next = searchActiveIndex < 0
                ? 0
                : (searchActiveIndex + direction + searchResults.length) % searchResults.length;
            jumpToSearchIndex(next);
        }, [jumpToSearchIndex, searchActiveIndex, searchResults.length]);

        const handleSearchKey = (e) => {
            if (e.key !== 'Enter') return;
            if (searchResults.length > 0) {
                moveSearchResult(e.shiftKey ? -1 : 1);
            } else {
                runSearch(searchQuery);
            }
        };

        const jumpToResult = (cfi) => {
            if (renditionRef.current) { pushHistory(); renditionRef.current.display(cfi); setShowSearch(false); }
        };

        const jumpToAnnotation = (cfi) => {
            if (!renditionRef.current || !cfi) return;
            pushHistory();
            renditionRef.current.display(cfi).catch(() => {});
            setShowAnnotationsPanel(false);
        };

        const deleteAnnotation = (entry) => {
            if (!entry?.cfi) return;
            if (entry.kind === 'highlight') {
                try { renditionRef.current?.annotations?.remove(entry.cfi, 'highlight'); } catch (_) {}
            }
            toggleBookmark(bookData.id, entry.cfi, entry.note || null, true);
        };

        // Resuelve el capítulo de una anotación (best-effort) vía spine + TOC.
        const resolveChapter = (cfi) => {
            try {
                const sec = bookRef.current?.spine?.get?.(cfi);
                const href = sec?.href;
                if (href) return tocMapRef.current.get(href.split('#')[0]) || null;
            } catch (_) {}
            return null;
        };

        const labelFor = (a) => a.kind === 'highlight'
            ? (highlightLabels[a.color] || 'Subrayado')
            : a.kind === 'note' ? 'Nota' : 'Marcador';

        const slugName = () => (bookData.name || 'libro').replace(/[^a-z0-9]/gi, '_');

        const downloadText = (content, filename, mime = 'text/markdown;charset=utf-8') => {
            const url = URL.createObjectURL(new Blob([content], { type: mime }));
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            link.click();
            URL.revokeObjectURL(url);
        };

        // Construye el cuerpo Markdown plano (sin frontmatter).
        const buildPlainMarkdown = () => {
            const lines = [
                `# ${bookData.name || 'Libro'}`,
                bookData.author ? `*${bookData.author}*` : '',
                `*Exportado: ${new Date().toLocaleDateString()}*`,
                '---',
                '',
            ].filter(l => l !== '');
            if (bookData.notes?.trim()) {
                lines.push('## Notas del libro', '', bookData.notes.trim(), '', '---', '');
            }
            currentAnnotations.forEach(a => {
                lines.push(`**[${labelFor(a)}]** ${a.preview}`);
                if (a.date) lines.push(`> *${a.date}*`);
                lines.push('');
            });
            return lines.join('\n');
        };

        const exportAnnotations = () => {
            if (currentAnnotations.length === 0) return;
            downloadText(buildPlainMarkdown(), `${slugName()}_anotaciones.md`);
        };

        // Export pensado para pegar en Obsidian: frontmatter YAML + agrupado por capítulo.
        const buildObsidianMarkdown = () => {
            const today = localDateKey();
            const esc = (s) => String(s).replace(/"/g, "'");
            const tags = (bookData.tags && bookData.tags.length)
                ? bookData.tags.map(t => `"${esc(t)}"`).join(', ')
                : '"lectura"';
            const out = [
                '---',
                `title: "${esc(bookData.name || 'Libro')}"`,
                bookData.author ? `author: "${esc(bookData.author)}"` : null,
                `date: ${today}`,
                'source: SharkReader',
                `tags: [${tags}]`,
                '---',
                '',
                `# ${bookData.name || 'Libro'}`,
                bookData.author ? `> por ${bookData.author}` : null,
                '',
            ].filter(l => l !== null);

            if (bookData.notes?.trim()) {
                out.push('## Notas del libro', '', bookData.notes.trim(), '');
            }

            // Agrupar por capítulo preservando el orden de aparición.
            const groups = new Map();
            currentAnnotations.forEach(a => {
                const ch = resolveChapter(a.cfi) || 'Sin capítulo';
                if (!groups.has(ch)) groups.set(ch, []);
                groups.get(ch).push(a);
            });
            groups.forEach((items, chapter) => {
                out.push(`## ${chapter}`, '');
                items.forEach(a => {
                    out.push(`> ${a.preview}`);
                    out.push(`> — **${labelFor(a)}**${a.date ? ` · ${a.date}` : ''}`);
                    out.push('');
                });
            });
            return out.join('\n');
        };

        const exportToObsidian = () => {
            if (currentAnnotations.length === 0) return;
            downloadText(buildObsidianMarkdown(), `${slugName()}.md`);
            try { localStorage.setItem('sr_obsidian_exported', '1'); } catch (_) {}
        };

        const copyAnnotations = async () => {
            if (currentAnnotations.length === 0) return;
            try {
                await navigator.clipboard.writeText(buildObsidianMarkdown());
                setCopiedAnnotations(true);
                scheduleReaderTimeout(() => setCopiedAnnotations(false), 1500);
            } catch (_) {}
        };

        const openAnnotationComposer = (type) => {
            if (!renditionRef.current) return;
            const loc = renditionRef.current.currentLocation();
            if (!loc || !loc.start) return;
            const cfi = loc.start.cfi;
            const hasBookmark = bookData.bookmarks.some(b => b.cfi === cfi && !b.note?.includes('[Subrayado]') && b.kind !== 'note');
            if (type === 'bookmark' && hasBookmark) {
                toggleBookmark(bookData.id, cfi, null, true);
            } else {
                setPendingBookmarkType(type);
                setBookmarkNote(type === 'note' ? '' : `Página ~${currentPercent}%`);
                setPendingBookmarkCfi(cfi);
                scheduleReaderTimeout(() => bookmarkNoteInputRef.current && bookmarkNoteInputRef.current.focus(), 50);
            }
        };

        const handleAddBookmark = () => openAnnotationComposer('bookmark');
        const handleAddMarginNote = () => openAnnotationComposer('note');
        const toggleAnnotationsPanel = () => {
            setShowSearch(false);
            setShowToc(false);
            setShowAnnotationsPanel(prev => !prev);
        };

        const confirmBookmark = () => {
            if (pendingBookmarkCfi) {
                const fallback = pendingBookmarkType === 'note' ? `Nota en ~${currentPercent}%` : `Página ~${currentPercent}%`;
                toggleBookmark(bookData.id, pendingBookmarkCfi, bookmarkNote.trim() || fallback, false, { kind: pendingBookmarkType });
                setPendingBookmarkCfi(null);
                setBookmarkNote('');
                setPendingBookmarkType('bookmark');
            }
        };

        const applyReadingPreset = useCallback((presetId) => {
            const preset = READING_PRESETS.find(item => item.id === presetId);
            if (!preset) return;
            const values = preset.values || {};
            if (values.fontFamily) setFontFamily(values.fontFamily);
            if (values.lineHeight != null) setLineHeight(values.lineHeight);
            if (values.pageMargins != null) setPageMargins(values.pageMargins);
            if (values.letterSpacing != null) setLetterSpacing(values.letterSpacing);
            if (values.paragraphSpacing != null) setParagraphSpacing(values.paragraphSpacing);
            if (values.textJustify != null) setTextJustify(values.textJustify);
            if (values.firstLineIndent != null) setFirstLineIndent(values.firstLineIndent);
            if (values.hyphenation != null) setHyphenation(values.hyphenation);
            if (values.columnWidth) setColumnWidth(values.columnWidth);
        }, []);

        const toggleFullscreen = () => {
            if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { });
            else if (document.exitFullscreen) document.exitFullscreen();
        };


        const isBookmarked = currentCfi && bookData.bookmarks.some(b => b.cfi === currentCfi && !b.note?.includes('[Subrayado]') && b.kind !== 'note');
        const colPx = { narrow: 640, normal: 760, wide: 960 };
        const isSpread = readFlow === 'paginated' && readLayout === 'auto';
        // In spread mode, double the column width (two pages side-by-side) so the control is still meaningful
        const maxWidthStr = isSpread ? `${(colPx[columnWidth] || 760) * 2 + 80}px` : `${colPx[columnWidth] || 760}px`;

        // --- Sub-componentes de controles compartidos ---
        const ZoomControls = ({ small }) => (
            <div className={`flex items-center ${small ? 'gap-0.5' : 'gap-1'} bg-black/20 rounded-xl overflow-hidden`}>
                <button
                    onClick={(e) => { e.stopPropagation(); setFontSize(s => Math.max(50, s - 10)); }}
                    className="px-2 py-1.5 hover:bg-white/20 transition font-bold text-base leading-none"
                    title="Reducir texto"
                >−</button>
                <span className="px-2 text-xs font-black opacity-90 min-w-[40px] text-center">{fontSize}%</span>
                <button
                    onClick={(e) => { e.stopPropagation(); setFontSize(s => Math.min(250, s + 10)); }}
                    className="px-2 py-1.5 hover:bg-white/20 transition font-bold text-base leading-none"
                    title="Aumentar texto"
                >+</button>
            </div>
        );

        const renderFontMenu = (dock, bar = false) => (
            <EpubReaderSettings
                dock={dock}
                bar={bar}
                onOpen={closeBarMenus}
                showFontMenu={showFontMenu} setShowFontMenu={setShowFontMenu}
                setShowToc={setShowToc} setShowBrightness={setShowBrightness} setShowAutoScrollPanel={setShowAutoScrollPanel}
                fontFamily={fontFamily} setFontFamily={setFontFamily}
                lineHeight={lineHeight} setLineHeight={setLineHeight}
                pageMargins={pageMargins} setPageMargins={setPageMargins}
                customBg={customBg} setCustomBg={setCustomBg}
                customText={customText} setCustomText={setCustomText}
                textJustify={textJustify} setTextJustify={setTextJustify}
                firstLineIndent={firstLineIndent} setFirstLineIndent={setFirstLineIndent}
                hyphenation={hyphenation} setHyphenation={setHyphenation}
                letterSpacing={letterSpacing} setLetterSpacing={setLetterSpacing}
                paragraphSpacing={paragraphSpacing} setParagraphSpacing={setParagraphSpacing}
                columnWidth={columnWidth} setColumnWidth={setColumnWidth}
                applyReadingPreset={applyReadingPreset}
            />
        );

        const BrightnessBtn = ({ dock }) => (
            <div className="relative" onClick={e => e.stopPropagation()}>
                <button
                    onClick={() => { setShowBrightness(p => !p); setShowToc(false); setShowFontMenu(false); }}
                    className={`p-2 rounded-xl transition ${showBrightness ? 'bg-white/25' : 'hover:bg-white/15'}`}
                    title="Brillo"
                ><Icons.Sun /></button>
                {showBrightness && (
                    <div className={dock ? "dock-popup active" : "topbar-popup active"} style={{ minWidth: '200px' }} onWheel={e => e.stopPropagation()}>
                        <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-3">Brillo de pantalla</p>
                        <div className="flex items-center gap-2">
                            <span className="text-xs opacity-50">🌑</span>
                            <input
                                type="range" min="10" max="100" value={brightness}
                                onChange={e => setBrightness(Number(e.target.value))}
                                className="w-full accent-[var(--highlight)]"
                            />
                            <span className="text-xs opacity-50">☀️</span>
                        </div>
                        <p className="text-center text-xs font-black opacity-60 mt-2">{brightness}%</p>
                    </div>
                )}
            </div>
        );

        const DyslexiaBtn = () => {
            if (!dyslexiaAddon) return null;
            return (
                <button
                    onClick={onToggleDyslexiaMode}
                    className={`px-2 py-1.5 rounded-xl transition text-xs font-black ${dyslexiaModeActive ? 'bg-cyan-400 text-slate-950' : 'hover:bg-white/15'}`}
                    title={lang === 'en' ? 'Toggle dyslexia mode' : 'Activar/desactivar modo dislexia'}>
                    <span style={{ fontFamily: 'OpenDyslexic, Arial, sans-serif', letterSpacing: '0.02em' }}>Dx</span>
                </button>
            );
        };

        const AutoScrollBtn = ({ dock }) => readFlow === 'scrolled-doc' ? (
            <div className="relative" onClick={e => e.stopPropagation()}>
                <button
                    onClick={() => { setShowAutoScrollPanel(p => !p); setShowToc(false); setShowFontMenu(false); setShowBrightness(false); }}
                    className={`p-2 rounded-xl transition text-base leading-none ${showAutoScrollPanel ? 'bg-white/25' : autoScroll ? 'text-green-400 hover:bg-white/15' : 'hover:bg-white/15'}`}
                    title="Auto-scroll">
                    {autoScroll ? '⏸' : '▶'}
                </button>
                {showAutoScrollPanel && (
                    <div className={dock ? "dock-popup active" : "topbar-popup active"} style={{ minWidth: '200px' }} onWheel={e => e.stopPropagation()}>
                        <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-3">Auto-scroll</p>
                        <div className="flex items-center gap-2 mb-3">
                            <span className="text-xs opacity-50">🐢</span>
                            <input type="range" min="1" max="10" value={autoScrollSpeed}
                                onChange={e => setAutoScrollSpeed(Number(e.target.value))}
                                className="flex-1 accent-[var(--highlight)]" />
                            <span className="text-xs opacity-50">🐇</span>
                            <span className="text-xs font-black opacity-70 min-w-[16px]">{autoScrollSpeed}</span>
                        </div>
                        <button onClick={() => setAutoScroll(p => !p)}
                            className="w-full py-2 rounded-xl font-bold text-sm text-white transition"
                            style={{ backgroundColor: autoScroll ? '#ef4444' : 'var(--highlight)' }}>
                            {autoScroll ? '⏸ Pausar' : '▶ Iniciar auto-scroll'}
                        </button>
                    </div>
                )}
            </div>
        ) : null;

        const TtsBtn = ({ dock, bar }) => {
            if (!window.speechSynthesis) return null;
            const preferredVoices = ttsVoices.filter(v => v.lang?.toLowerCase().startsWith(lang === 'es' ? 'es' : 'en'));
            const voiceList = preferredVoices.length > 0 ? preferredVoices : ttsVoices;
            const toggle = () => { setShowTtsPanel(p => !p); setShowToc(false); setShowSearch(false); setShowAnnotationsPanel(false); setShowFontMenu(false); setShowBrightness(false); setShowAutoScrollPanel(false); closeBarMenus(); };
            return (
                <div className="relative" onClick={e => e.stopPropagation()}>
                    {bar ? (
                        <button onClick={toggle} className="rb-btn" aria-expanded={showTtsPanel}
                            aria-pressed={ttsStatus === 'playing' && !showTtsPanel ? true : undefined}
                            title="Leer en voz alta">
                            <Icons.Speaker />
                            <span className="hidden md:inline">{ttsStatus === 'playing' ? 'Escuchando' : ttsStatus === 'paused' ? 'En pausa' : 'Escuchar'}</span>
                        </button>
                    ) : (
                        <button
                            onClick={toggle}
                            className={`p-2 rounded-xl transition ${showTtsPanel ? 'bg-white/25' : ttsStatus === 'playing' ? 'text-green-400 hover:bg-white/15' : 'hover:bg-white/15'}`}
                            title="Leer en voz alta">
                            <Icons.Speaker />
                        </button>
                    )}
                    {showTtsPanel && (
                        <EpubTtsPanel
                            dock={dock}
                            ttsStatus={ttsStatus}
                            savedTtsCfi={savedTtsCfi}
                            ttsRate={ttsRate}
                            setTtsRate={setTtsRate}
                            ttsEngine={ttsEngine}
                            setTtsEngine={setTtsEngine}
                            ttsVoiceURI={ttsVoiceURI}
                            setTtsVoiceURI={setTtsVoiceURI}
                            ttsVoices={ttsVoices}
                            voiceList={voiceList}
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
            );
        };

        const TocBtn = ({ dock, bar }) => bar ? (
            <div className="relative" onClick={e => e.stopPropagation()}>
                <button
                    onClick={() => { setShowToc(p => !p); setShowFontMenu(false); setShowBrightness(false); setShowSearch(false); setShowAnnotationsPanel(false); setShowTtsPanel(false); closeBarMenus(); }}
                    className="rb-btn" aria-expanded={showToc} title={`${t.toc} — capítulos y tu avance`}>
                    <Icons.Toc /><span className="hidden md:inline">Índice</span>
                </button>
            </div>
        ) : (
            <div className="relative" onClick={e => e.stopPropagation()}>
                <button
                    onClick={() => { setShowToc(p => !p); setShowFontMenu(false); setShowBrightness(false); setShowSearch(false); setShowAnnotationsPanel(false); }}
                    className={`p-2 rounded-xl transition flex items-center gap-2 ${showToc ? 'bg-black/30' : 'hover:bg-white/15'}`}
                    title={t.toc}
                >
                    <Icons.Toc />
                    {!dock && <span className="hidden lg:inline text-xs font-bold uppercase">Índice</span>}
                </button>
            </div>
        );

        return (
            <div className={`w-full h-full flex flex-col relative bg-transparent ${isFullscreen ? 'fixed inset-0 z-50' : ''}`}
                style={isFullscreen ? { backgroundColor: 'var(--bg-color)' } : {}}>

                {/* Overlay de Brillo */}
                <div style={{
                    opacity: 1 - (brightness / 100),
                    backgroundColor: '#000',
                    pointerEvents: 'none',
                    zIndex: 999998,
                    position: 'fixed',
                    inset: 0,
                    transition: 'opacity 0.3s ease'
                }} />

                {epubError && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center z-50 gap-5 p-8 text-center"
                        style={{ backgroundColor: 'var(--bg-color)' }}>
                        <span className="text-6xl">📕</span>
                        <h2 className="text-xl font-black" style={{ color: 'var(--text-color)' }}>Error al cargar el libro</h2>
                        <p className="text-sm opacity-60 max-w-sm font-medium" style={{ color: 'var(--text-color)' }}>
                            {epubError}
                        </p>
                        <p className="text-xs opacity-40 max-w-xs" style={{ color: 'var(--text-color)' }}>
                            El archivo puede estar dañado, tener DRM, o no ser un EPUB válido.
                        </p>
                        <button onClick={onClose}
                            className="px-6 py-3 rounded-2xl font-black text-sm text-white transition hover:opacity-80"
                            style={{ backgroundColor: 'var(--highlight)' }}>
                            ← Volver a la biblioteca
                        </button>
                    </div>
                )}

                {isLoading && !epubError && (
                    <div className="absolute inset-0 flex items-center justify-center z-50 bg-black/10 backdrop-blur-sm">
                        <div className="loader"></div>
                    </div>
                )}

                {/* ── BARRA SUPERIOR — Modo Normal (L1: sobria, con nombres, se esconde sola) ── */}
                {!isFullscreen && (
                    <div className={`reader-bar flex-shrink-0 flex flex-col z-40 focus-mode-toolbar ${focusMode && !focusToolbarVisible ? 'hidden' : ''} ${barIdle ? 'is-idle' : ''}`}
                        onMouseEnter={onBarEnter} onMouseLeave={onBarLeave}>

                        {/* Fila 1: pestañas (solo cuando se pasan tabs) */}
                        {tabs && (
                            <div role="tablist" aria-label="Libros abiertos" className="reader-tabs flex items-stretch flex-shrink-0 overflow-x-auto overflow-y-hidden select-none" style={{ height: '30px' }}>
                                {tabs.map(tab => {
                                    const book = allBooks && allBooks.find(b => b.id === tab.bookId);
                                    const isTabActive = tab.id === activeTabId;
                                    return (
                                        <div key={tab.id}
                                            role="tab"
                                            aria-selected={isTabActive}
                                            tabIndex={0}
                                            title={book?.name || 'Libro'}
                                            className={`flex items-center gap-1.5 px-3 flex-shrink-0 max-w-[200px] min-w-[80px] cursor-pointer group relative transition-all ${isTabActive ? '' : 'opacity-55 hover:opacity-90'}`}
                                            style={{ borderRight: '1px solid var(--border-color)', backgroundColor: isTabActive ? 'var(--bg-color)' : 'transparent' }}
                                            onClick={() => onSwitchTab && onSwitchTab(tab.id)}
                                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSwitchTab && onSwitchTab(tab.id); } }}>
                                            {isTabActive && <div className="absolute top-0 left-0 right-0 h-0.5 rounded-b" style={{ backgroundColor: 'var(--highlight)' }} />}
                                            <span className="text-[11px] font-semibold truncate flex-1 leading-none">
                                                {book?.name || 'Cargando...'}
                                            </span>
                                            <button
                                                onClick={(e) => onCloseTab && onCloseTab(tab.id, e)}
                                                aria-label={`Cerrar pestaña: ${book?.name || 'Libro'}`}
                                                className="opacity-0 group-hover:opacity-60 hover:!opacity-100 focus-visible:opacity-100 rounded w-4 h-4 flex items-center justify-center flex-shrink-0 transition text-xs leading-none">
                                                ×
                                            </button>
                                        </div>
                                    );
                                })}
                                <button onClick={onGoToLibrary} title="Abrir otro libro de la biblioteca" aria-label="Abrir otro libro"
                                    className="px-3 h-full opacity-45 hover:opacity-100 transition flex-shrink-0 flex items-center justify-center text-lg font-light leading-none">
                                    +
                                </button>
                            </div>
                        )}

                        {/* Fila 2: Biblioteca · título y capítulo · Índice, Texto, Anotar, Escuchar, ⋯ */}
                        <div className="h-12 flex items-center gap-2 px-2.5">
                            <button onClick={tabs ? onGoToLibrary : onClose} className="rb-btn flex-shrink-0" title="Volver a la biblioteca">
                                <Icons.Back /><span className="hidden sm:inline">Biblioteca</span>
                            </button>

                            <button onClick={onOpenBookInfo} className="flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg transition hover:bg-[color-mix(in_srgb,var(--text-color)_7%,transparent)]" title="Información del libro">
                                <span className="truncate text-[13px] font-bold">{bookData.name}</span>
                                {currentChapterTitle && currentChapterTitle !== bookData.name && (
                                    <span className="hidden lg:inline truncate text-[13px] font-medium opacity-55">· {currentChapterTitle}</span>
                                )}
                            </button>

                            <div className="flex items-center gap-0.5 flex-shrink-0">
                                {TocBtn({ bar: true })}
                                {renderFontMenu(false, true)}

                                {/* Anotar: subrayar, marcador, nota y panel */}
                                <div className="relative" onClick={e => e.stopPropagation()}>
                                    <button className="rb-btn" aria-expanded={showAnnotateMenu} aria-pressed={isHighlighting && !showAnnotateMenu ? true : undefined}
                                        onClick={() => { setShowAnnotateMenu(p => !p); setShowMoreMenu(false); setShowToc(false); setShowFontMenu(false); setShowTtsPanel(false); }}
                                        title="Subrayar, marcadores y notas">
                                        <Icons.Highlighter />
                                        <span className="hidden md:inline">{isHighlighting ? 'Subrayando' : 'Anotar'}</span>
                                        {isHighlighting && (
                                            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: (HIGHLIGHT_PRESETS[highlightColor] || HIGHLIGHT_PRESETS.yellow).fill.replace(/0\.\d+\)/, '1)') }} />
                                        )}
                                        {isBookmarked && <span className="text-[10px]" style={{ color: '#facc15' }} aria-label="Página con marcador">●</span>}
                                    </button>
                                    {showAnnotateMenu && (
                                        <div className="topbar-popup active rb-menu" onWheel={e => e.stopPropagation()} role="menu">
                                            <button role="menuitemcheckbox" aria-checked={isHighlighting} className="rb-item"
                                                onClick={() => setIsHighlighting(v => !v)}>
                                                <Icons.Highlighter /> Subrayar al seleccionar
                                                <span className="rb-hint">{isHighlighting ? 'Activado' : 'Desactivado'}</span>
                                            </button>
                                            <div className="flex items-center gap-2 px-3 pb-2 pt-1">
                                                {Object.entries(HIGHLIGHT_PRESETS).map(([id, preset]) => (
                                                    <button key={id}
                                                        onClick={() => { setHighlightColor(id); setIsHighlighting(true); }}
                                                        title={highlightLabels[id] || preset.label}
                                                        aria-label={`Color: ${highlightLabels[id] || preset.label}`}
                                                        aria-pressed={highlightColor === id}
                                                        className="flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-semibold transition"
                                                        style={{ backgroundColor: highlightColor === id ? 'color-mix(in srgb, var(--text-color) 10%, transparent)' : 'transparent' }}>
                                                        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.fill.replace(/0\.\d+\)/, '1)') }} />
                                                        {highlightLabels[id] || preset.label}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="rb-sep" />
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowAnnotateMenu(false); handleAddBookmark(); }}>
                                                <Icons.Bookmark fill={isBookmarked ? '#facc15' : 'none'} color={isBookmarked ? '#facc15' : 'currentColor'} />
                                                {isBookmarked ? 'Quitar el marcador de esta página' : 'Marcador en esta página'}
                                            </button>
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowAnnotateMenu(false); handleAddMarginNote(); }}>
                                                <Icons.Notes /> Nota al margen
                                            </button>
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowAnnotateMenu(false); toggleAnnotationsPanel(); }}>
                                                <Icons.AnnotationPanel /> Ver mis anotaciones
                                                <span className="rb-hint">{currentAnnotations.length}</span>
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {TtsBtn({ bar: true })}

                                {/* ⋯ Lo demás */}
                                <div className="relative" onClick={e => e.stopPropagation()}>
                                    <button className="rb-btn" aria-expanded={showMoreMenu} aria-label="Más opciones" title="Más opciones"
                                        onClick={() => { setShowMoreMenu(p => !p); setShowAnnotateMenu(false); setShowToc(false); setShowFontMenu(false); setShowTtsPanel(false); }}>
                                        <Icons.More />
                                    </button>
                                    {showMoreMenu && (
                                        <div className="topbar-popup active rb-menu" style={{ maxHeight: 'calc(100vh - 140px)', overflowY: 'auto' }} onWheel={e => e.stopPropagation()} role="menu">
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowMoreMenu(false); setShowSearch(true); setShowTtsPanel(false); }}>
                                                <Icons.Search /> Buscar en el libro <span className="rb-hint">Ctrl+F</span>
                                            </button>
                                            <div className="rb-sep" />
                                            <div className="rb-label">Tamaño del texto</div>
                                            <div className="flex items-center gap-2 px-2.5 pb-1.5">
                                                <button className="rb-btn" aria-label="Reducir texto" onClick={() => setFontSize(s => Math.max(50, s - 10))}>−</button>
                                                <span className="flex-1 text-center text-xs font-black tabular-nums">{fontSize} %</span>
                                                <button className="rb-btn" aria-label="Aumentar texto" onClick={() => setFontSize(s => Math.min(250, s + 10))}>+</button>
                                            </div>
                                            <div className="rb-label">Brillo</div>
                                            <div className="flex items-center gap-2 px-3 pb-2">
                                                <input type="range" min="10" max="100" value={brightness} aria-label="Brillo"
                                                    onChange={e => setBrightness(Number(e.target.value))}
                                                    className="w-full accent-[var(--highlight)]" />
                                                <span className="text-xs font-black tabular-nums opacity-70 w-12 text-right whitespace-nowrap">{brightness} %</span>
                                            </div>
                                            {readFlow === 'scrolled-doc' && (
                                                <>
                                                    <div className="rb-label">Desplazamiento automático</div>
                                                    <div className="flex items-center gap-2 px-3 pb-2">
                                                        <input type="range" min="1" max="10" value={autoScrollSpeed} aria-label="Velocidad"
                                                            onChange={e => setAutoScrollSpeed(Number(e.target.value))}
                                                            className="flex-1 accent-[var(--highlight)]" />
                                                        <button className="rb-btn" aria-pressed={autoScroll} onClick={() => setAutoScroll(p => !p)}>
                                                            {autoScroll ? 'Pausar' : 'Empezar'}
                                                        </button>
                                                    </div>
                                                </>
                                            )}
                                            <div className="rb-sep" />
                                            {dyslexiaAddon && (
                                                <button role="menuitemcheckbox" aria-checked={!!dyslexiaModeActive} className="rb-item" onClick={onToggleDyslexiaMode}>
                                                    <span className="w-4 text-center text-xs font-black" style={{ fontFamily: 'OpenDyslexic, Arial, sans-serif' }}>Dx</span>
                                                    Lectura para dislexia <span className="rb-hint">{dyslexiaModeActive ? 'Activada' : 'Desactivada'}</span>
                                                </button>
                                            )}
                                            {onToggleSpread && (
                                                <button role="menuitemcheckbox" aria-checked={readLayout === 'auto'} className="rb-item" onClick={onToggleSpread}>
                                                    <Icons.DoublePage /> Doble página <span className="rb-hint">{readLayout === 'auto' ? 'Activada' : 'Desactivada'}</span>
                                                </button>
                                            )}
                                            <button role="menuitemcheckbox" aria-checked={barAutoHide} className="rb-item" onClick={() => setBarAutoHide(v => !v)}>
                                                <Icons.FlowVertical /> Ocultar esta barra mientras lees <span className="rb-hint">{barAutoHide ? 'Sí' : 'No'}</span>
                                            </button>
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowMoreMenu(false); toggleFullscreen(); }}>
                                                <Icons.Fullscreen /> Pantalla completa
                                            </button>
                                            <div className="rb-sep" />
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowMoreMenu(false); onOpenBookInfo?.(); }}>
                                                <Icons.Info /> Información del libro
                                            </button>
                                            <button role="menuitem" className="rb-item" onClick={() => { setShowMoreMenu(false); onOpenSettings?.(); }}>
                                                <Icons.Settings /> Ajustes de SharkReader
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* ── DOCK FLOTANTE — Modo Fullscreen ── */}
                {isFullscreen && (
                    <>
                        <div className={`absolute top-4 left-4 right-4 flex items-center justify-between text-white z-40 pointer-events-none transition-all duration-500 ${showToolbar ? 'translate-y-0 opacity-100' : '-translate-y-16 opacity-0'}`}>
                            <button onClick={onClose} className="p-3 bg-slate-900/80 backdrop-blur-xl border border-white/10 hover:bg-black/60 rounded-full transition shadow-xl pointer-events-auto" title="Cerrar"><Icons.Back /></button>
                            <button onClick={toggleFullscreen} className="p-3 bg-slate-900/80 backdrop-blur-xl border border-white/10 hover:bg-black/60 rounded-full transition shadow-xl pointer-events-auto" title="Salir de pantalla completa"><Icons.FullscreenExit /></button>
                        </div>

                        <div className={`absolute bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-slate-900/85 backdrop-blur-2xl border border-white/10 text-white z-40 rounded-full px-2.5 py-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.5)] transition-all duration-500 ${showToolbar ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-24 opacity-0 scale-95 pointer-events-none'}`}>

                            <TocBtn dock={true} />

                            <div className="w-px h-5 bg-white/10 mx-1"></div>

                            <ZoomControls small />

                            <BrightnessBtn dock={true} />
                            <DyslexiaBtn />

                            {renderFontMenu(true)}

                            <div className="w-px h-5 bg-white/10 mx-1"></div>

                            <button onClick={handleAddBookmark} className="p-2.5 hover:bg-white/15 rounded-full transition" title="Marcador rápido">
                                <Icons.Bookmark fill={isBookmarked ? "#facc15" : "none"} color={isBookmarked ? "#facc15" : "currentColor"} />
                            </button>
                            <button onClick={handleAddMarginNote} className="p-2.5 hover:bg-white/15 rounded-full transition" title="Crear nota al margen">
                                <Icons.Notes />
                            </button>
                            <button onClick={toggleAnnotationsPanel} className={`p-2.5 rounded-full transition ${showAnnotationsPanel ? 'bg-white/25' : 'hover:bg-white/15'}`} title="Abrir panel de anotaciones">
                                <span className="relative inline-flex">
                                    <Icons.AnnotationPanel />
                                    {currentAnnotations.length > 0 && <span className="absolute -right-2 -top-2 min-w-[16px] rounded-full bg-fuchsia-400 px-1 text-[9px] font-black text-slate-950">{currentAnnotations.length}</span>}
                                </span>
                            </button>

                            <button onClick={() => setIsHighlighting(!isHighlighting)}
                                className={`p-2.5 rounded-full transition ${isHighlighting ? 'bg-yellow-400 text-yellow-900' : 'hover:bg-white/15'}`}
                                title={t.highlight}>
                                <Icons.Highlighter />
                            </button>
                            {isHighlighting && (
                                <div className="flex items-center gap-1 px-1">
                                    {Object.entries(HIGHLIGHT_PRESETS).map(([id, preset]) => (
                                        <button
                                            key={id}
                                            onClick={() => setHighlightColor(id)}
                                            title={highlightLabels[id] || preset.label}
                                            className={`h-4 w-4 rounded-full border transition ${highlightColor === id ? 'scale-110 border-white' : 'border-white/30'}`}
                                            style={{ backgroundColor: preset.fill.replace(/0\.\d+\)/, '1)') }}
                                        />
                                    ))}
                                </div>
                            )}

                            <button onClick={() => { setShowSearch(p => !p); setShowTtsPanel(false); }}
                                className={`p-2.5 rounded-full transition ${showSearch ? 'bg-white/25' : 'hover:bg-white/15'}`}
                                title="Buscar en el libro">
                                <Icons.Search />
                            </button>

                            <AutoScrollBtn dock={true} />
                            <TtsBtn dock={true} />

                            <div className="w-px h-5 bg-white/10 mx-1"></div>

                            {onToggleSpread && (
                                <button onClick={onToggleSpread} className={`p-2.5 rounded-full transition text-sm leading-none ${readLayout === 'auto' ? 'bg-white/25' : 'hover:bg-white/15'}`} title={readLayout === 'auto' ? 'Vista simple' : 'Doble página'}>
                                    ⊞
                                </button>
                            )}
                            <button onClick={onOpenSettings} className="p-2.5 hover:bg-white/15 rounded-full transition" title={t.settings}>
                                <Icons.Settings />
                            </button>
                            <button onClick={onOpenBookInfo} className="p-2.5 hover:bg-white/15 rounded-full transition" title="Info del libro">
                                <Icons.Info />
                            </button>
                        </div>
                    </>
                )}

                {/* Zonas de navegación laterales */}
                {readFlow === 'paginated' && (!focusMode || focusToolbarVisible) && (
                    <>
                        <div onClick={prevPage} className="reader-nav-zone" style={{ left: 0 }}>
                            <div className="reader-nav-btn"><Icons.ChevronLeft /></div>
                        </div>
                        <div onClick={nextPage} className="reader-nav-zone" style={{ right: 0 }}>
                            <div className="reader-nav-btn"><Icons.ChevronRight /></div>
                        </div>
                    </>
                )}

                {/* Área del libro */}
                <div ref={viewerWrapRef} className="flex-1 relative flex items-center justify-center overflow-hidden w-full pt-2">
                    <div
                        id="viewer"
                        ref={viewerRef}
                        className={`w-full h-full`}
                        style={{
                            maxWidth: maxWidthStr,
                            margin: '0 auto',
                            boxSizing: 'border-box',
                            overflowY: readFlow === 'scrolled-doc' ? 'auto' : 'hidden',
                            paddingLeft: `${pageMargins}px`,
                            paddingRight: `${pageMargins}px`,
                        }}
                    ></div>

                    {/* Anuncio para lectores de pantalla: página/capítulo actual —
                        invisible en pantalla, solo lo escucha un lector de pantalla. */}
                    <div className="sr-only" role="status" aria-live="polite">{readerAnnouncement}</div>

                    {/* Aviso de capítulo nuevo — discreto y auto-ocultable, orienta sin
                        interrumpir la lectura en modo continuo. El estado ya existía
                        (showChapterHint se disparaba en 'relocated') pero nunca se
                        renderizaba nada con él. */}
                    {showChapterHint && currentChapterTitle && !(showTtsPanel || showFontMenu || showToc || showBrightness || showAutoScrollPanel || showAnnotateMenu || showMoreMenu) && (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 pointer-events-none fade-in" role="status" aria-live="polite">
                            <div className="flex items-center gap-2.5 rounded-full border px-4 py-2 shadow-xl backdrop-blur-xl"
                                style={{ backgroundColor: 'color-mix(in srgb, var(--surface-bg) 92%, transparent)', borderColor: 'var(--border-color)' }}>
                                <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'color-mix(in srgb, var(--highlight) 18%, transparent)', color: 'var(--highlight)' }}>
                                    <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5-5 5M6 7l5 5-5 5" /></svg>
                                </span>
                                <span className="min-w-0 truncate text-xs font-bold" style={{ color: 'var(--text-color)' }}>{currentChapterTitle}</span>
                            </div>
                        </div>
                    )}

                    {ttsNotice && (
                        <div role="status" className="absolute top-16 left-1/2 -translate-x-1/2 z-40 pointer-events-none fade-in px-4 py-2 rounded-full text-xs font-bold text-white shadow-lg"
                            style={{ background: 'rgba(15,23,42,0.88)' }}>{ttsNotice}</div>
                    )}

                    {/* L5 — Burbuja de nota al pie */}
                    {footnote && (
                        <div role="dialog" aria-label={`Nota ${footnote.marker || ''}`.trim()}
                            className="absolute z-50 w-[340px] rounded-2xl border p-4 shadow-2xl fade-in"
                            style={{ top: footnote.y, left: footnote.x, backgroundColor: 'var(--surface-bg)', borderColor: 'var(--border-color)', color: 'var(--text-color)' }}
                            onClick={e => e.stopPropagation()}
                            onWheel={e => e.stopPropagation()}>
                            <p className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] opacity-50">
                                Nota {footnote.marker}
                            </p>
                            <div className="max-h-[220px] overflow-y-auto pr-1 text-[13.5px] leading-relaxed" style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
                                {footnote.loading
                                    ? <span className="opacity-50">Cargando la nota…</span>
                                    : footnote.text
                                        ? footnote.text
                                        : <span className="opacity-60">No se pudo leer esta nota aquí. Puedes abrirla en su página.</span>}
                            </div>
                            <div className="mt-3 flex gap-2">
                                <button onClick={goToFootnote} className="rb-btn" style={{ border: '1px solid var(--border-color)' }}>
                                    Ir a la nota
                                </button>
                                <button onClick={() => setFootnote(null)} className="rb-btn" autoFocus>
                                    Cerrar
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Popup Diccionario */}
                    {dictionaryPopup && (
                        <div className="absolute z-50 bg-[var(--surface-bg)] border border-[var(--border-color)] shadow-2xl p-5 rounded-3xl max-w-[300px]"
                            style={{ top: dictionaryPopup.y, left: dictionaryPopup.x }}>
                            <div className="flex justify-between items-start mb-3">
                                <h4 className="font-black text-[var(--highlight)] text-sm uppercase tracking-widest">{dictionaryPopup.word}</h4>
                                <button onClick={() => setDictionaryPopup(null)} aria-label="Cerrar diccionario" className="opacity-50 hover:opacity-100 transition ml-3"><Icons.Close /></button>
                            </div>
                            <p className="text-sm opacity-80 leading-relaxed font-medium mb-3">{dictionaryPopup.def}</p>
                            {onSaveWord && (
                                <button
                                    onClick={() => { onSaveWord(dictionaryPopup.word, dictionaryPopup.def, bookData.id, bookData.name); setDictionaryPopup(null); }}
                                    className="w-full py-2 rounded-xl text-xs font-black text-white transition hover:opacity-80"
                                    style={{ backgroundColor: 'var(--highlight)' }}>
                                    💾 Guardar en vocabulario
                                </button>
                            )}
                        </div>
                    )}

                    {/* Popup Crear imagen de cita */}
                    {quotePrompt && (
                        <div className="absolute z-50 flex items-center gap-1 bg-[var(--surface-bg)] border border-[var(--border-color)] shadow-2xl px-2 py-1.5 rounded-2xl fade-in"
                            style={{ top: Math.min(quotePrompt.y, (viewerWrapRef.current?.clientHeight || 600) - 60), left: Math.min(quotePrompt.x, (viewerWrapRef.current?.clientWidth || 800) - 220) }}>
                            <button
                                onClick={() => { setQuoteModal({ text: quotePrompt.text }); setQuotePrompt(null); }}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black text-white transition hover:opacity-80"
                                style={{ backgroundColor: 'var(--highlight)' }}>
                                <Icons.Quote /> Imagen de cita
                            </button>
                            <button onClick={() => setQuotePrompt(null)} aria-label="Descartar" className="p-1.5 opacity-50 hover:opacity-100 transition">
                                <Icons.Close />
                            </button>
                        </div>
                    )}
                </div>

                {/* ── MODAL IMAGEN DE CITA ── */}
                {quoteModal && (
                    <EpubQuoteModal
                        text={quoteModal.text}
                        bookName={bookData.name}
                        author={bookData.author}
                        theme={theme}
                        slugName={slugName}
                        onClose={() => setQuoteModal(null)}
                    />
                )}

                {/* ── PANEL ÍNDICE (TOC) ── */}
                {showToc && (
                    <EpubTocPanel
                        hasTabs={Boolean(tabs)}
                        currentPercent={currentPercent}
                        toc={toc}
                        flatToc={flatToc}
                        tocSearch={tocSearch}
                        setTocSearch={setTocSearch}
                        tocListRef={tocListRef}
                        tocActiveHref={tocActiveHref}
                        tocInfo={tocInfo}
                        currentSection={currentSection}
                        readFlow={readFlow}
                        chapterPage={chapterPage}
                        chapterTotal={chapterTotal}
                        onJumpToToc={jumpToToc}
                        onClose={() => setShowToc(false)}
                    />
                )}

                {showAnnotationsPanel && (
                    <EpubAnnotationsPanel
                        hasTabs={Boolean(tabs)}
                        annotationStats={annotationStats}
                        currentAnnotations={currentAnnotations}
                        filteredAnnotations={filteredAnnotations}
                        copiedAnnotations={copiedAnnotations}
                        annotationKindFilter={annotationKindFilter}
                        setAnnotationKindFilter={setAnnotationKindFilter}
                        annotationColorFilter={annotationColorFilter}
                        setAnnotationColorFilter={setAnnotationColorFilter}
                        annotationSearch={annotationSearch}
                        setAnnotationSearch={setAnnotationSearch}
                        highlightLabels={highlightLabels}
                        onCopyAnnotations={copyAnnotations}
                        onExportToObsidian={exportToObsidian}
                        onExportAnnotations={exportAnnotations}
                        onDeleteAnnotation={deleteAnnotation}
                        onJumpToAnnotation={jumpToAnnotation}
                        onOpenQuoteModal={text => setQuoteModal({ text })}
                        onClose={() => setShowAnnotationsPanel(false)}
                    />
                )}

                {pendingBookmarkCfi && (
                    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/40 backdrop-blur-sm fade-in"
                        onClick={() => { setPendingBookmarkCfi(null); setPendingBookmarkType('bookmark'); }}>
                        <div role="dialog" aria-modal="true" aria-label={pendingBookmarkType === 'note' ? 'Añadir nota al margen' : 'Añadir marcador'} className="bg-[var(--surface-bg)] rounded-2xl p-6 w-80 shadow-2xl border border-[var(--border-color)]"
                            onClick={e => e.stopPropagation()}>
                            <h3 className="font-black text-base mb-1">{pendingBookmarkType === 'note' ? 'Añadir nota al margen' : 'Añadir marcador'}</h3>
                            <p className="text-xs opacity-50 mb-4">{pendingBookmarkType === 'note' ? 'Esta nota quedará atada a este punto del libro.' : 'Escribe una nota para este punto (opcional).'}</p>
                            <input
                                ref={bookmarkNoteInputRef}
                                type="text"
                                value={bookmarkNote}
                                onChange={e => setBookmarkNote(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && confirmBookmark()}
                                placeholder={pendingBookmarkType === 'note' ? 'Escribe tu nota...' : `Página ~${currentPercent}%`}
                                className="w-full bg-black/5 dark:bg-white/5 rounded-xl px-4 py-3 text-sm font-medium outline-none border border-transparent focus:border-[var(--highlight)] transition mb-4"
                                style={{ color: 'var(--text-color)' }}
                            />
                            <div className="flex gap-2">
                                <button onClick={() => { setPendingBookmarkCfi(null); setPendingBookmarkType('bookmark'); }}
                                    className="flex-1 py-2.5 rounded-xl font-bold text-sm bg-black/5 dark:bg-white/5 hover:opacity-80 transition">
                                    Cancelar
                                </button>
                                <button onClick={confirmBookmark}
                                    className="flex-1 py-2.5 rounded-xl font-bold text-sm text-white transition"
                                    style={{ backgroundColor: 'var(--highlight)' }}>
                                    Guardar
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ── PANEL DE BÚSQUEDA ── */}
                {showSearch && (
                    <EpubSearchPanel
                        hasTabs={Boolean(tabs)}
                        searchInputRef={searchInputRef}
                        searchQuery={searchQuery}
                        setSearchQuery={setSearchQuery}
                        onSearchKey={handleSearchKey}
                        onRunSearch={runSearch}
                        searchResults={searchResults}
                        searchGroups={searchGroups}
                        searchActiveIndex={searchActiveIndex}
                        openSearchGroups={openSearchGroups}
                        setOpenSearchGroups={setOpenSearchGroups}
                        isSearching={isSearching}
                        searchLimit={SEARCH_LIMIT}
                        onMoveSearchResult={moveSearchResult}
                        onJumpToSearchIndex={jumpToSearchIndex}
                        onClose={() => { setShowSearch(false); setSearchResults([]); setSearchQuery(''); setSearchActiveIndex(-1); }}
                    />
                )}


                {/* ── SMART TOC FLOTANTE ── */}
                {smartTocAddon && toc.length > 0 && (
                    <EpubSmartTocSidebar
                        hasTabs={Boolean(tabs)}
                        toc={toc}
                        tocCollapsed={tocCollapsed}
                        setTocCollapsed={setTocCollapsed}
                        tocSearch={tocSearch}
                        setTocSearch={setTocSearch}
                        currentChapterTitle={currentChapterTitle}
                        onDisplayHref={(href) => {
                            jumpToToc(href);
                        }}
                    />
                )}

                {/* Barra de progreso */}
                <div className={`flex-shrink-0 relative ${focusMode && !focusToolbarVisible ? 'hidden' : ''}`} style={{ height: '28px', backgroundColor: 'var(--surface-bg)', borderTop: '1px solid var(--border-color)', zIndex: 25 }}>
                    <div className="h-1.5 absolute top-0 left-0 right-0" style={{ backgroundColor: 'var(--border-color)' }}>
                        <div
                            className="h-full transition-all duration-700 ease-out"
                            style={{
                                width: `${currentPercent}%`,
                                background: 'linear-gradient(90deg, var(--progress-bg), var(--highlight))'
                            }}
                        />
                        {/* R4 — dónde caen los resultados de la búsqueda */}
                        {showSearch && searchResults.map((result, i) => (
                            <button key={i} type="button" onClick={() => jumpToSearchIndex(i)}
                                title={`${result.chapter || ''} · resultado ${i + 1}`}
                                aria-label={`Ir al resultado ${i + 1}${result.chapter ? `, ${result.chapter}` : ''}`}
                                className="absolute -top-1 h-3.5 w-1.5 -translate-x-1/2 flex justify-center"
                                style={{ left: `${(result.pct ?? 0) * 100}%`, zIndex: searchActiveIndex === i ? 2 : 1 }}>
                                <span className="block h-full rounded-sm" style={{ width: searchActiveIndex === i ? 3 : 2, backgroundColor: searchActiveIndex === i ? 'var(--highlight)' : '#facc15' }} />
                            </button>
                        ))}
                    </div>
                    <div className="absolute inset-0 flex items-end justify-between px-4 pb-1">
                        <div className="flex items-center gap-2 min-w-0 max-w-[55%]">
                            {historyCount > 0 && (
                                <button onClick={goBackHistory}
                                    className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10px] font-black transition hover:bg-black/10 dark:hover:bg-white/10"
                                    style={{ color: 'var(--highlight)' }}
                                    title={`Volver a la posición anterior (Alt+←) · ${historyCount} en historial`}>
                                    <Icons.HistoryBack className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">Volver</span>
                                </button>
                            )}
                            <span className="text-[10px] font-black opacity-40 truncate">
                                {currentChapterTitle || bookData.name}
                                {readFlow === 'paginated' && chapterTotal > 1 && (
                                    <span className="opacity-80"> · pág. {chapterPage}/{chapterTotal}</span>
                                )}
                            </span>
                        </div>
                        <div className="flex items-center gap-3">
                            {locationsGenerating && (
                                <span className="text-[9px] font-bold opacity-40 animate-pulse">Calculando...</span>
                            )}
                            {estimatedRemainingText && (
                                <span className="text-[10px] font-bold opacity-50">{estimatedRemainingText}</span>
                            )}
                            {currentSection > 0 && totalSections > 0 && (
                                <span className="text-[10px] font-bold opacity-50">
                                    Sec. {currentSection} / {totalSections}
                                </span>
                            )}
                            <span className="text-[11px] font-black" style={{ color: 'var(--highlight)' }}>{currentPercent}%</span>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

export default EpubReader;
