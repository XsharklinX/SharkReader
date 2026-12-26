import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { splitIntoSpeechChunks } from '../ttsChunks';
import { NEURAL_VOICES } from '../ttsVoices';
import { useNeuralVoicePrefs } from './useNeuralVoicePrefs';
import { splitDialogue, splitDialogueWithin } from '../ttsDialogue';
import { createDomWordFinder, startWordSync } from '../ttsWords';
import { addDiagnosticEntry } from '../diagnostics';
import { ttsBridge } from '../ttsBridge';
import { getPlatformAPI } from '../platformBridge';

const TTS_BLOCK_SELECTOR = 'p,h1,h2,h3,h4,h5,h6,li,blockquote';
const TTS_CHUNK_MAX_LEN = 200;

// Índice del bloque que contiene un nodo (subiendo por ancestros)
function blockIndexOf(node, blocks) {
    let el = node?.nodeType === 1 ? node : node?.parentElement;
    while (el) {
        const idx = blocks.indexOf(el);
        if (idx !== -1) return idx;
        el = el.parentElement;
    }
    return -1;
}

export function useEpubTts({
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
}) {
    const savedTtsCfi = useMemo(() => {
        if (!showTtsPanel) return null;
        try { return localStorage.getItem(`sr_tts_pos_${bookData.id}`) || null; } catch { return null; }
    }, [showTtsPanel, bookData.id]);

    const [ttsStatus, setTtsStatus] = useState('idle'); // idle | playing | paused
    const [ttsRate, setTtsRate] = useState(() => {
        const r = parseFloat(localStorage.getItem('sr_tts_rate'));
        return Number.isFinite(r) ? r : 1;
    });
    const [ttsVoiceURI, setTtsVoiceURI] = useState(() => {
        try { return localStorage.getItem('sr_tts_voice') || ''; } catch { return ''; }
    });
    const [ttsVoices, setTtsVoices] = useState([]);
    const [ttsEngine, setTtsEngine] = useState(() => {
        try { return localStorage.getItem('sr_tts_engine') || 'neural'; } catch { return 'neural'; }
    });
    const [ttsNotice, setTtsNotice] = useState('');

    // E3/E4 — voz del libro (según su idioma) y voz de los diálogos
    const voicePrefs = useNeuralVoicePrefs(bookData.id);
    const ttsNeuralVoice = voicePrefs.voice;
    const ttsDialogueOnRef = voicePrefs.dialogueOnRef;
    const ttsDialogueVoiceRef = voicePrefs.dialogueVoiceRef;
    const ensureTtsLang = voicePrefs.ensureLangFromText;
    const ttsNeuralVoiceRef = voicePrefs.voiceRef;

    const ttsQueueRef = useRef([]);
    const ttsIndexRef = useRef(0);
    const ttsActiveRef = useRef(false);
    const ttsUttRef = useRef(null);
    const ttsRateRef = useRef(ttsRate);
    const ttsVoiceRef = useRef(ttsVoiceURI);
    const ttsHighlightRef = useRef(null);
    const stopTtsRef = useRef(() => {});
    const restartTtsFromCurrentRef = useRef(() => {});
    const jumpTtsToElementRef = useRef(() => {});
    const advanceTtsPageRef = useRef(() => {});
    const ttsEngineRef = useRef(ttsEngine);
    const ttsWordFinderRef = useRef(null);
    const ttsAudioRef = useRef(null);
    const ttsAudioCacheRef = useRef(new Map());
    const ttsNeuralDownRef = useRef(false);

    useEffect(() => {
        if (!window.speechSynthesis) return;
        const load = () => setTtsVoices(window.speechSynthesis.getVoices() || []);
        load();
        window.speechSynthesis.addEventListener?.('voiceschanged', load);
        return () => window.speechSynthesis.removeEventListener?.('voiceschanged', load);
    }, []);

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
        if (!ttsNotice) return undefined;
        const timer = setTimeout(() => setTtsNotice(''), 5000);
        return () => clearTimeout(timer);
    }, [ttsNotice]);

    const ttsBlocksOf = useCallback((doc) => {
        if (!doc?.body) return [];
        const primary = Array.from(doc.body.querySelectorAll(TTS_BLOCK_SELECTOR)).filter(el =>
            (el.innerText || '').trim().length > 1 && !el.querySelector(TTS_BLOCK_SELECTOR)
        );
        const primaryChars = primary.reduce((sum, el) => sum + (el.innerText || '').trim().length, 0);
        const bodyChars = (doc.body.innerText || '').trim().length;
        if (primary.length > 0 && (primaryChars >= 20 || bodyChars < 40)) {
            return primary;
        }
        const divs = Array.from(doc.body.querySelectorAll('div,p,h1,h2,h3,h4,h5,h6,li,blockquote')).filter(el => {
            const txt = (el.innerText || '').trim();
            if (txt.length <= 1) return false;
            return !Array.from(el.children).some(ch =>
                ch.matches?.('div,p,h1,h2,h3,h4,h5,h6,li,blockquote') && (ch.innerText || '').trim().length > 1
            );
        });
        return divs.length ? divs : primary;
    }, []);

    const ensureTtsStyles = useCallback((doc) => {
        if (!doc?.head || doc.head.querySelector('#shark-tts-style')) return;
        const style = doc.createElement('style');
        style.id = 'shark-tts-style';
        style.textContent = `
            .shark-tts-active {
                background: rgba(56, 189, 248, 0.20) !important;
                box-shadow: 0 0 0 5px rgba(56, 189, 248, 0.20);
                border-radius: 4px;
                transition: background 0.25s ease;
            }
            ::highlight(shark-tts-word) {
                background-color: rgba(56, 189, 248, 0.55);
            }
        `;
        doc.head.appendChild(style);
    }, []);

    const clearTtsHighlight = useCallback(() => {
        try { ttsHighlightRef.current?.ownerDocument?.defaultView?.CSS?.highlights?.delete('shark-tts-word'); } catch (_) {}
        try { ttsHighlightRef.current?.classList?.remove('shark-tts-active'); } catch (_) {}
        ttsHighlightRef.current = null;
    }, []);

    const buildTtsQueue = useCallback((blocks, boundaries = {}) => {
        const { start, end } = boundaries;
        const queue = [];
        blocks.forEach((el, i) => {
            const useStart = i === 0 && start && el.contains(start.node);
            const useEnd = i === blocks.length - 1 && end && el.contains(end.node);
            let text = null;
            let cut = null;
            if (useStart || useEnd) {
                try {
                    const range = el.ownerDocument.createRange();
                    if (useStart) range.setStart(start.node, start.offset); else range.setStart(el, 0);
                    if (useEnd) range.setEnd(end.node, end.offset); else range.setEnd(el, el.childNodes.length);
                    text = range.toString();
                    const whole = el.ownerDocument.createRange();
                    whole.selectNodeContents(el);
                    const full = whole.toString();
                    let from = 0;
                    if (useStart) {
                        const before = el.ownerDocument.createRange();
                        before.setStart(el, 0);
                        before.setEnd(start.node, start.offset);
                        from = before.toString().length;
                    }
                    cut = { full, from, to: from + text.length };
                } catch (_) { text = null; cut = null; }
            }
            if (text == null) text = el.innerText;
            text = (text || '').trim();
            const dialogueOn = ttsEngineRef.current === 'neural' && ttsDialogueOnRef.current;
            const segments = !dialogueOn
                ? [{ text, role: undefined }]
                : cut ? splitDialogueWithin(cut.full, cut.from, cut.to) : splitDialogue(text);
            segments.forEach(seg => {
                splitIntoSpeechChunks(seg.text, TTS_CHUNK_MAX_LEN).forEach(chunkText => {
                    queue.push({ el, text: chunkText, role: seg.role });
                });
            });
        });
        return queue;
    }, [ttsDialogueOnRef]);

    const getVisibleTtsBlocks = useCallback(() => {
        const rendition = renditionRef.current;
        const loc = rendition?.currentLocation?.();
        if (!rendition || !loc?.start?.cfi) return { blocks: [], start: null, end: null };

        if (readFlow === 'scrolled-doc') {
            const viewer = viewerRef.current;
            const vr = viewer?.getBoundingClientRect();
            if (!vr) return { blocks: [], start: null, end: null };
            const allBlocks = [];
            (rendition.getContents() || []).forEach(c => {
                const doc = c.document;
                if (!doc?.body) return;
                ensureTtsStyles(doc);
                const iframe = doc.defaultView?.frameElement;
                const ifr = iframe?.getBoundingClientRect();
                if (!ifr) return;
                ttsBlocksOf(doc).forEach(el => {
                    const r = el.getBoundingClientRect();
                    allBlocks.push({ el, absTop: r.top + ifr.top, absBottom: r.bottom + ifr.top });
                });
            });
            allBlocks.sort((a, b) => a.absTop - b.absTop);
            const startIdx = allBlocks.findIndex(b => b.absBottom > vr.top + 8 && b.absTop < vr.bottom - 8);
            if (startIdx === -1) return { blocks: [], start: null, end: null };
            return { blocks: allBlocks.slice(startIdx).map(b => b.el), start: null, end: null };
        }

        let startRange = null;
        let endRange = null;
        try { startRange = rendition.getRange(loc.start.cfi); } catch (_) {}
        try { endRange = loc.end?.cfi ? rendition.getRange(loc.end.cfi) : null; } catch (_) {}
        const doc = startRange?.startContainer?.ownerDocument || rendition.getContents?.()?.[0]?.document;
        if (!doc?.body) return { blocks: [], start: null, end: null };
        ensureTtsStyles(doc);
        const blocks = ttsBlocksOf(doc);
        if (!blocks.length) return { blocks: [], start: null, end: null };
        if (!startRange) {
            return { blocks, start: null, end: null };
        }
        let startIdx = blockIndexOf(startRange.startContainer, blocks);
        if (startIdx === -1) startIdx = 0;
        let endIdx = endRange && endRange.startContainer.ownerDocument === doc
            ? blockIndexOf(endRange.startContainer, blocks)
            : blocks.length - 1;
        if (endIdx === -1) endIdx = blocks.length - 1;

        const vr = viewerRef.current?.getBoundingClientRect();
        const ifr = doc.defaultView?.frameElement?.getBoundingClientRect();
        const probe = doc.createRange();
        const seen = (node, i) => {
            if (!vr || !ifr || vr.width <= 0) return null;
            try {
                probe.setStart(node, i); probe.setEnd(node, i + 1);
                const r = probe.getClientRects()[0];
                if (!r || (r.width === 0 && r.height === 0)) return null;
                const x = ifr.left + r.left + r.width / 2;
                return x >= vr.left && x <= vr.right;
            } catch (_) { return null; }
        };
        const STEP_LIMIT = 400;
        const fixStart = (node, off) => {
            if (node.nodeType !== 3) return off;
            let steps = 0;
            while (off < node.length && seen(node, off) === false && steps++ < STEP_LIMIT) off += 1;
            steps = 0;
            while (off > 0 && seen(node, off - 1) !== false && steps++ < STEP_LIMIT) off -= 1;
            return off;
        };
        const fixEnd = (node, off) => {
            if (node.nodeType !== 3) return off;
            let steps = 0;
            while (off > 0 && seen(node, off - 1) === false && steps++ < STEP_LIMIT) off -= 1;
            steps = 0;
            while (off < node.length && seen(node, off) === true && steps++ < STEP_LIMIT) off += 1;
            return off;
        };
        const startNode = startRange.startContainer;
        const startOffset = fixStart(startNode, startRange.startOffset);
        const endInfo = endRange
            ? { node: endRange.startContainer, offset: fixEnd(endRange.startContainer, endRange.startOffset) }
            : null;
        return {
            blocks: blocks.slice(startIdx, endIdx + 1),
            start: { node: startNode, offset: startOffset },
            end: endInfo,
        };
    }, [readFlow, ensureTtsStyles, ttsBlocksOf, renditionRef, viewerRef]);

    const collectVisibleTtsQueue = useCallback(() => {
        const { blocks, start, end } = getVisibleTtsBlocks();
        return buildTtsQueue(blocks, { start, end });
    }, [getVisibleTtsBlocks, buildTtsQueue]);

    const stopTts = useCallback(() => {
        if (ttsActiveRef.current) {
            try {
                const cfi = renditionRef.current?.currentLocation?.()?.start?.cfi;
                if (cfi) localStorage.setItem(`sr_tts_pos_${bookData.id}`, cfi);
            } catch (_) {}
        }
        ttsActiveRef.current = false;
        ttsUttRef.current = null;
        ttsQueueRef.current = [];
        ttsIndexRef.current = 0;
        clearTtsHighlight();
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        ttsAudioCacheRef.current.clear();
        setTtsStatus('idle');
    }, [clearTtsHighlight, bookData.id, renditionRef]);
    useEffect(() => { stopTtsRef.current = stopTts; }, [stopTts]);

    const fetchNeuralAudio = useCallback((index) => {
        const chunk = ttsQueueRef.current[index];
        const text = (chunk?.text || '').trim();
        if (!text || !getPlatformAPI()?.synthesizeNeuralTts) return Promise.resolve(null);
        const cache = ttsAudioCacheRef.current;
        if (!cache.has(index)) {
            const pct = Math.round((ttsRateRef.current - 1) * 100);
            const voice = chunk.role === 'dialogue' && ttsDialogueOnRef.current
                ? ttsDialogueVoiceRef.current
                : ttsNeuralVoiceRef.current;
            cache.set(index, getPlatformAPI().synthesizeNeuralTts({
                text,
                voice,
                rate: `${pct >= 0 ? '+' : ''}${pct}%`,
            }).then(res => (res ? (res.audio ? res : { audio: res, words: [] }) : null)).catch(() => null));
        }
        return cache.get(index);
    }, [ttsDialogueOnRef, ttsDialogueVoiceRef, ttsNeuralVoiceRef]);

    const scrollTtsElIntoView = useCallback((el) => {
        if (readFlow !== 'scrolled-doc') return;
        const viewer = viewerRef.current;
        const iframe = el?.ownerDocument?.defaultView?.frameElement;
        if (!viewer || !iframe) return;
        try {
            const ifr = iframe.getBoundingClientRect();
            const vr = viewer.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            const delta = (r.top + ifr.top) - (vr.top + viewer.clientHeight * 0.35);
            if (Math.abs(delta) > 30) viewer.scrollTo({ top: viewer.scrollTop + delta, behavior: 'smooth' });
        } catch (_) {}
    }, [readFlow, viewerRef]);

    const speakTtsElRef = useRef(null);
    const advanceTtsPage = useCallback((depth = 0) => {
        if (!ttsActiveRef.current || readFlow !== 'paginated' || !renditionRef.current || depth >= 6) {
            stopTts();
            return;
        }
        renditionRef.current.next().then(() => {
            scheduleReaderTimeout(() => {
                if (!ttsActiveRef.current) return;
                const els = collectVisibleTtsQueue();
                if (!els.length) { advanceTtsPage(depth + 1); return; }
                ensureTtsLang(els.map(c => c.text).join(' '));
                ttsQueueRef.current = els;
                ttsAudioCacheRef.current.clear();
                speakTtsElRef.current?.(0);
            }, 450);
        }).catch(() => stopTts());
    }, [readFlow, scheduleReaderTimeout, collectVisibleTtsQueue, stopTts, ensureTtsLang, renditionRef]);
    useEffect(() => { advanceTtsPageRef.current = advanceTtsPage; }, [advanceTtsPage]);

    const advanceTtsOnManualNext = useCallback(() => {
        if (!ttsActiveRef.current) return false;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        advanceTtsPageRef.current?.();
        return true;
    }, []);

    const speakTtsEl = useCallback((index) => {
        if (!ttsActiveRef.current) return;
        const queue = ttsQueueRef.current;
        if (index >= queue.length) {
            clearTtsHighlight();
            advanceTtsPage();
            return;
        }
        const { el, text } = queue[index];
        ttsIndexRef.current = index;
        if (!text) { speakTtsEl(index + 1); return; }

        if (ttsHighlightRef.current !== el) {
            clearTtsHighlight();
            try { el.classList.add('shark-tts-active'); ttsHighlightRef.current = el; } catch (_) {}
            scrollTtsElIntoView(el);
        }

        const advance = () => {
            if (!ttsActiveRef.current) return;
            speakTtsEl(index + 1);
        };

        const wordWin = el.ownerDocument?.defaultView;
        const canMarkWords = !!(wordWin?.CSS?.highlights && wordWin.Highlight);
        let finder = ttsWordFinderRef.current;
        if (canMarkWords && (!finder || finder.el !== el)) { finder = createDomWordFinder(el); ttsWordFinderRef.current = finder; }
        if (canMarkWords) finder?.seek(text);
        const markWord = (range) => {
            if (!range || !canMarkWords) return;
            try { wordWin.CSS.highlights.set('shark-tts-word', new wordWin.Highlight(range)); } catch (_) {}
        };

        const speakWithSystem = () => {
            const utt = new SpeechSynthesisUtterance(text);
            utt.rate = ttsRateRef.current;
            utt.lang = lang === 'es' ? 'es-ES' : 'en-US';
            const voice = (window.speechSynthesis.getVoices() || []).find(v => v.voiceURI === ttsVoiceRef.current);
            if (voice) { utt.voice = voice; utt.lang = voice.lang; }
            utt.onend = advance;
            utt.onboundary = (e) => {
                if (!canMarkWords || (e?.name && e.name !== 'word')) return;
                const word = text.slice(e.charIndex || 0).match(/^[\p{L}\p{N}'’-]+/u)?.[0];
                if (word) markWord(finder?.find(word));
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

        if (ttsEngineRef.current === 'neural' && !ttsNeuralDownRef.current && getPlatformAPI()?.synthesizeNeuralTts) {
            fetchNeuralAudio(index).then(data => {
                if (!ttsActiveRef.current || ttsIndexRef.current !== index) return;
                if (!data) {
                    addDiagnosticEntry('warning', 'TTS neuronal: sin datos de audio (sin internet o servicio caído); se sigue con la voz del sistema', { source: 'tts', engine: 'neural' });
                    ttsNeuralDownRef.current = true;
                    ttsAudioCacheRef.current.clear();
                    setTtsNotice('La voz neuronal no responde. Sigo leyendo con la voz del sistema.');
                    if (window.speechSynthesis) speakWithSystem(); else stopTts();
                    return;
                }
                fetchNeuralAudio(index + 1);
                const url = URL.createObjectURL(new Blob([data.audio], { type: 'audio/mpeg' }));
                const audio = new Audio(url);
                ttsAudioRef.current = audio;
                const words = canMarkWords && finder ? (data.words || []) : [];
                const ranges = words.map(w => finder.find(w.text));
                const stopWords = startWordSync(audio, words, i => markWord(ranges[i]), () => ttsAudioRef.current === audio);
                audio.onended = () => { stopWords(); URL.revokeObjectURL(url); advance(); };
                audio.onerror = () => {
                    addDiagnosticEntry('warning', 'TTS neuronal: error al reproducir el audio generado', { source: 'tts', engine: 'neural' });
                    stopWords();
                    URL.revokeObjectURL(url);
                    if (!ttsActiveRef.current) return;
                    ttsNeuralDownRef.current = true;
                    setTtsNotice('Error al reproducir la voz neuronal. Sigo con la voz del sistema.');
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
    }, [lang, clearTtsHighlight, advanceTtsPage, scrollTtsElIntoView, stopTts, fetchNeuralAudio]);
    useEffect(() => { speakTtsElRef.current = speakTtsEl; }, [speakTtsEl]);

    const jumpTtsToElement = useCallback((clickedNode) => {
        if (!ttsActiveRef.current || isHighlightingRef.current) return;
        const { blocks, start, end } = getVisibleTtsBlocks();
        if (!blocks.length) return;
        let target = clickedNode?.nodeType === 1 ? clickedNode : clickedNode?.parentElement;
        while (target && !blocks.includes(target)) target = target.parentElement;
        if (!target) return;
        const newQueue = buildTtsQueue(blocks.slice(blocks.indexOf(target)), { start, end });
        if (!newQueue.length) return;

        ttsActiveRef.current = false;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        ttsAudioCacheRef.current.clear();
        ttsQueueRef.current = newQueue;
        ttsIndexRef.current = 0;
        ttsActiveRef.current = true;
        setTtsStatus('playing');
        speakTtsElRef.current?.(0);
    }, [getVisibleTtsBlocks, buildTtsQueue, isHighlightingRef]);
    useEffect(() => { jumpTtsToElementRef.current = jumpTtsToElement; }, [jumpTtsToElement]);

    const startTts = useCallback(() => {
        if (!window.speechSynthesis) return;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        const els = collectVisibleTtsQueue();
        ttsNeuralDownRef.current = false;
        ttsAudioCacheRef.current.clear();
        if (!els.length) {
            if (readFlow !== 'paginated') {
                setTtsNotice('No hay texto que leer en esta parte. Baja un poco y vuelve a probar.');
                return;
            }
            ttsQueueRef.current = [];
            ttsIndexRef.current = 0;
            ttsActiveRef.current = true;
            setTtsStatus('playing');
            advanceTtsPage();
            return;
        }
        ensureTtsLang(els.map(c => c.text).join(' '));
        ttsQueueRef.current = els;
        ttsIndexRef.current = 0;
        ttsActiveRef.current = true;
        setTtsStatus('playing');
        if (ttsEngineRef.current !== 'neural') {
            scheduleReaderTimeout(() => {
                if (ttsActiveRef.current) speakTtsEl(0);
            }, 60);
        } else {
            speakTtsEl(0);
        }
    }, [collectVisibleTtsQueue, speakTtsEl, advanceTtsPage, readFlow, ensureTtsLang, scheduleReaderTimeout]);

    const resumeTtsFromSaved = useCallback(() => {
        if (!window.speechSynthesis || !renditionRef.current) return;
        let savedCfi = null;
        try { savedCfi = localStorage.getItem(`sr_tts_pos_${bookData.id}`); } catch (_) {}
        if (!savedCfi) return;
        pushHistory();
        renditionRef.current.display(savedCfi).then(() => {
            scheduleReaderTimeout(() => {
                try { window.speechSynthesis.cancel(); } catch (_) {}
                const els = collectVisibleTtsQueue();
                if (!els.length) return;
                ttsQueueRef.current = els;
                ttsIndexRef.current = 0;
                ttsAudioCacheRef.current.clear();
                ttsActiveRef.current = true;
                setTtsStatus('playing');
                speakTtsEl(0);
            }, 350);
        }).catch(() => {});
    }, [bookData.id, collectVisibleTtsQueue, speakTtsEl, scheduleReaderTimeout, pushHistory, renditionRef]);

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
            scheduleReaderTimeout(() => {
                if (ttsActiveRef.current && ttsEngineRef.current !== 'neural' && window.speechSynthesis?.paused) {
                    addDiagnosticEntry('warning', 'TTS: resume() no reanudó la síntesis — reiniciando desde el párrafo actual', { source: 'tts', engine: 'system' });
                    restartTtsFromCurrentRef.current();
                }
            }, 400);
        }
        setTtsStatus('playing');
    }, [scheduleReaderTimeout]);

    const restartTtsFromCurrent = useCallback(() => {
        if (!ttsActiveRef.current) return;
        const index = ttsIndexRef.current;
        ttsActiveRef.current = false;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        ttsAudioCacheRef.current.clear();
        setTtsStatus('playing');
        scheduleReaderTimeout(() => {
            if (!ttsQueueRef.current.length) return;
            ttsActiveRef.current = true;
            speakTtsEl(index);
        }, 80);
    }, [scheduleReaderTimeout, speakTtsEl]);
    useEffect(() => { restartTtsFromCurrentRef.current = restartTtsFromCurrent; }, [restartTtsFromCurrent]);

    const onVoicePrefsChanged = useCallback((kind) => {
        ttsAudioCacheRef.current.clear();
        if (ttsStatus !== 'playing') return;
        if (kind === 'dialogue-on') {
            const el = ttsQueueRef.current[ttsIndexRef.current]?.el;
            if (el) { jumpTtsToElementRef.current(el); return; }
        }
        restartTtsFromCurrent();
    }, [ttsStatus, restartTtsFromCurrent]);

    const skipTts = useCallback((delta) => {
        if (!ttsActiveRef.current) return;
        const queue = ttsQueueRef.current;
        const target = ttsIndexRef.current + delta;
        if (target < 0) return;
        ttsActiveRef.current = false;
        try { window.speechSynthesis.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
        setTtsStatus('playing');
        scheduleReaderTimeout(() => {
            ttsActiveRef.current = true;
            if (target >= queue.length) { clearTtsHighlight(); advanceTtsPageRef.current?.(); return; }
            speakTtsEl(target);
        }, 60);
    }, [scheduleReaderTimeout, speakTtsEl, clearTtsHighlight]);

    // Publicar estado y controles para el mini reproductor de la biblioteca
    useEffect(() => {
        if (ttsStatus === 'idle') { ttsBridge.clear(bookData.id); return; }
        const voiceLabel = ttsEngine === 'neural'
            ? (NEURAL_VOICES.find(v => v.id === ttsNeuralVoice)?.label || '').split(' — ')[0]
            : 'Voz del sistema';
        ttsBridge.publish({
            status: ttsStatus,
            bookId: bookData.id,
            bookName: bookData.name || '',
            author: bookData.author || '',
            chapter: currentChapterTitle || '',
            coverUrl: bookData.coverUrl || null,
            voiceLabel,
            rate: ttsRate,
        });
        ttsBridge.setController(bookData.id, {
            pause: pauseTts,
            resume: resumeTts,
            toggle: () => (ttsStatus === 'playing' ? pauseTts() : resumeTts()),
            stop: stopTts,
            next: () => skipTts(1),
            prev: () => skipTts(-1),
        });
    }, [ttsStatus, ttsEngine, ttsNeuralVoice, ttsRate, currentChapterTitle, bookData.id, bookData.name, bookData.author, bookData.coverUrl, pauseTts, resumeTts, stopTts, skipTts]);
    useEffect(() => () => ttsBridge.clear(bookData.id), [bookData.id]);

    // Teclas multimedia y controles de Windows (Media Session)
    useEffect(() => {
        const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : null;
        if (!ms) return undefined;
        if (ttsStatus === 'idle') {
            try { ms.playbackState = 'none'; ms.metadata = null; } catch (_) {}
            return undefined;
        }
        try {
            ms.metadata = new window.MediaMetadata({
                title: currentChapterTitle || bookData.name || 'SharkReader',
                artist: bookData.author || '',
                album: bookData.name || '',
                artwork: bookData.coverUrl ? [{ src: bookData.coverUrl, sizes: '512x768' }] : [],
            });
            ms.playbackState = ttsStatus === 'playing' ? 'playing' : 'paused';
        } catch (_) {}
        const handlers = {
            play: () => resumeTts(),
            pause: () => pauseTts(),
            stop: () => stopTts(),
            nexttrack: () => skipTts(1),
            previoustrack: () => skipTts(-1),
        };
        Object.entries(handlers).forEach(([action, fn]) => { try { ms.setActionHandler(action, fn); } catch (_) {} });
        return () => {
            Object.keys(handlers).forEach(action => { try { ms.setActionHandler(action, null); } catch (_) {} });
        };
    }, [ttsStatus, currentChapterTitle, bookData.name, bookData.author, bookData.coverUrl, pauseTts, resumeTts, stopTts, skipTts]);

    // Cortar el TTS al desmontar el lector o cambiar de libro
    useEffect(() => () => {
        ttsActiveRef.current = false;
        try { ttsHighlightRef.current?.classList?.remove('shark-tts-active'); } catch (_) {}
        ttsHighlightRef.current = null;
        try { window.speechSynthesis?.cancel(); } catch (_) {}
        try { ttsAudioRef.current?.pause(); } catch (_) {}
        ttsAudioRef.current = null;
    }, [bookData.id]);

    return {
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
    };
}
