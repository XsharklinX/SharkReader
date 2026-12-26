import { describe, it, expect } from 'vitest';
import { splitDialogue, splitDialogueWithin } from './ttsDialogue';
import { locateWords, wordAt, pdfWordRect } from './ttsWords';
import { detectTextLanguage, pickBookVoice, saveBookVoice, defaultDialogueVoice, pickDialogueVoice } from './ttsVoicePrefs';
import { buildPdfTtsQueue, splitPdfQueueByDialogue } from './pdfTts';

const memStorage = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), dump: () => Object.fromEntries(m) };
};

describe('splitDialogue (E4)', () => {
    it('raya: diálogo e inciso del narrador', () => {
        const s = splitDialogue('—¿Qué gigantes? —dijo Sancho Panza.');
        expect(s.map(x => [x.role, x.text])).toEqual([['dialogue', '¿Qué gigantes?'], ['narrator', 'dijo Sancho Panza.']]);
    });
    it('raya: el diálogo sigue tras el inciso', () => {
        const s = splitDialogue('—Aquellos que allí ves —respondió su amo— de los brazos largos.');
        expect(s.map(x => x.role)).toEqual(['dialogue', 'narrator', 'dialogue']);
        expect(s[2].text).toBe('de los brazos largos.');
    });
    it('narración con incisos de raya en medio no se toca', () => {
        const s = splitDialogue('Era tarde —muy tarde— cuando llegó.');
        expect(s).toEqual([{ text: 'Era tarde —muy tarde— cuando llegó.', role: 'narrator', start: 0, end: 35 }]);
    });
    it('comillas inglesas y españolas', () => {
        expect(splitDialogue('He said, “Run!” and left.').map(x => [x.role, x.text]))
            .toEqual([['narrator', 'He said,'], ['dialogue', 'Run!'], ['narrator', 'and left.']]);
        expect(splitDialogue('Dijo: «Ven aquí».').map(x => x.role)).toEqual(['narrator', 'dialogue']);
    });
    it('las posiciones señalan el texto original', () => {
        const src = 'Ana dijo "hola" y se fue.';
        splitDialogue(src).forEach(seg => expect(src.slice(seg.start, seg.end)).toBe(seg.text));
    });
    it('trozos de solo puntuación se descartan', () => {
        expect(splitDialogue('—Sí. —.')).toEqual([{ text: 'Sí.', role: 'dialogue', start: 1, end: 4 }]);
        expect(splitDialogue('* * *')).toEqual([]);
    });
});

describe('palabras (E2)', () => {
    it('locateWords busca en orden y no confunde repeticiones', () => {
        expect(locateWords('la casa y la mesa', [{ text: 'la' }, { text: 'casa' }, { text: 'la' }, { text: 'mesa' }])).toEqual([0, 3, 10, 13]);
        expect(locateWords('hola', [{ text: 'adiós' }, { text: 'hola' }])).toEqual([-1, 0]);
    });
    it('wordAt devuelve la última palabra que ya empezó', () => {
        const w = [{ t: 0 }, { t: 300 }, { t: 700 }];
        expect(wordAt(w, -5)).toBe(-1);
        expect(wordAt(w, 0)).toBe(0);
        expect(wordAt(w, 699)).toBe(1);
        expect(wordAt(w, 5000)).toBe(2);
    });
    it('pdfWordRect reparte la línea en proporción', () => {
        const lines = [{ start: 0, end: 10, rect: { xp: 0.1, yp: 0.2, wp: 0.5, hp: 0.02 } }, { start: 11, end: 21, rect: { xp: 0.1, yp: 0.25, wp: 0.5, hp: 0.02 } }];
        const r = pdfWordRect(lines, 13, 2);
        expect(r.yp).toBe(0.25);
        expect(r.xp).toBeCloseTo(0.2);
        expect(r.wp).toBeCloseTo(0.1);
        expect(pdfWordRect(lines, 10, 1)).toBeNull();
        expect(pdfWordRect([], 0, 1)).toBeNull();
    });
});

describe('voz por libro (E3)', () => {
    it('detecta el idioma del texto', () => {
        expect(detectTextLanguage('En un lugar de la Mancha, de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía un hidalgo de los de lanza en astillero.')).toBe('es');
        expect(detectTextLanguage('Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book.')).toBe('en');
        expect(detectTextLanguage('Hola mundo')).toBe('');
    });
    it('elige por idioma y respeta la elección del libro', () => {
        const st = memStorage({ sr_tts_neural_voice: 'es-MX-DaliaNeural' });
        expect(pickBookVoice({ bookId: 'a', bookLang: 'en-GB', storage: st })).toEqual({ voice: 'en-US-AriaNeural', auto: true });
        expect(pickBookVoice({ bookId: 'a', bookLang: 'es', storage: st })).toEqual({ voice: 'es-MX-DaliaNeural', auto: true });
        expect(pickBookVoice({ bookId: 'a', bookLang: '', storage: st })).toEqual({ voice: 'es-MX-DaliaNeural', auto: false });
        saveBookVoice('a', 'en-GB-SoniaNeural', st);
        expect(pickBookVoice({ bookId: 'a', bookLang: 'en', storage: st })).toEqual({ voice: 'en-GB-SoniaNeural', auto: false });
        // otro libro en inglés hereda la última voz inglesa elegida
        expect(pickBookVoice({ bookId: 'b', bookLang: 'en', storage: st })).toEqual({ voice: 'en-GB-SoniaNeural', auto: true });
        expect(pickBookVoice({ bookId: 'c', bookLang: 'ja', storage: st }).auto).toBe(false);
    });
    it('voz de diálogos: otra del mismo acento y del mismo idioma que el narrador', () => {
        expect(defaultDialogueVoice('es-ES-ElviraNeural')).toBe('es-ES-AlvaroNeural');
        expect(defaultDialogueVoice('en-US-GuyNeural')).toBe('en-US-AriaNeural');
        const st = memStorage({ sr_tts_book_dialogue_a: 'es-MX-JorgeNeural' });
        expect(pickDialogueVoice({ bookId: 'a', narrator: 'es-ES-ElviraNeural', storage: st })).toBe('es-MX-JorgeNeural');
        expect(pickDialogueVoice({ bookId: 'a', narrator: 'en-US-AriaNeural', storage: st })).toBe('en-US-GuyNeural');
    });
});

describe('cola del PDF con líneas y diálogos', () => {
    const rect = (y) => ({ xp: 0.1, yp: y, wp: 0.8, hp: 0.02 });
    it('cada trozo sabe dónde empieza cada línea', () => {
        const q = buildPdfTtsQueue([{ text: 'Primera línea.', rect: rect(0.1) }, { text: 'Segunda línea.', rect: rect(0.12) }], 200);
        expect(q).toHaveLength(1);
        expect(q[0].lines.map(l => q[0].text.slice(l.start, l.end))).toEqual(['Primera línea.', 'Segunda línea.']);
    });
    it('splitPdfQueueByDialogue reparte también las líneas', () => {
        const q = buildPdfTtsQueue([{ text: 'Ella dijo: «Vamos', rect: rect(0.1) }, { text: 'ya». Y salieron.', rect: rect(0.12) }], 200);
        const out = splitPdfQueueByDialogue(q, splitDialogue);
        expect(out.map(c => [c.role, c.text])).toEqual([['narrator', 'Ella dijo:'], ['dialogue', 'Vamos ya'], ['narrator', '. Y salieron.']]);
        expect(out[1].lines.map(l => out[1].text.slice(l.start, l.end))).toEqual(['Vamos', 'ya']);
        expect(out[2].lines[0].rect.yp).toBe(0.12);
    });
});

import { groupSearchResults, searchResultPosition } from './searchGroups';
describe('búsqueda por capítulos (R4)', () => {
    it('agrupa resultados seguidos del mismo capítulo y conserva el índice', () => {
        const g = groupSearchResults([
            { section: 1, chapter: 'I' }, { section: 1, chapter: 'I' }, { section: 4, chapter: 'IV' }, { section: 9 },
        ]);
        expect(g.map(x => [x.chapter, x.items.map(i => i.index)])).toEqual([['I', [0, 1]], ['IV', [2]], ['Sin capítulo', [3]]]);
        expect(groupSearchResults(null)).toEqual([]);
    });
    it('posición: usa las ubicaciones si las hay; si no, reparte por secciones', () => {
        expect(searchResultPosition({ locationsPct: 0.42 })).toBe(0.42);
        expect(searchResultPosition({ sectionIndex: 1, sectionCount: 4, indexInSection: 0, countInSection: 2 })).toBeCloseTo(0.3125);
        expect(searchResultPosition({ locationsPct: NaN, sectionIndex: 3, sectionCount: 4, indexInSection: 0, countInSection: 1 })).toBeCloseTo(0.875);
    });
});

import { finishSummary, nextBookAfter, formatMinutes, highlightQuote } from './bookFinish';
describe('tarjeta de libro terminado (B2)', () => {
    const now = Date.UTC(2026, 11, 11);
    const book = {
        id: 'd', name: 'Dracula', readingMinutes: 580, dateStarted: now - 11.5 * 86400000, series: '', seriesIndex: 0,
        bookmarks: [
            { kind: 'highlight', note: '[Subrayado] "Bienvenido a mi casa. Entre libremente..."' },
            { kind: 'note', note: 'Una nota' },
            { kind: 'highlight', note: JSON.stringify({ text: 'Los muertos viajan deprisa.', pageNum: 3 }) },
        ],
    };
    it('resume tiempo, días, subrayados y la última cita', () => {
        const s = finishSummary(book, [], now);
        expect(s.minutes).toBe(580);
        expect(s.days).toBe(12);
        expect(s.highlights).toBe(2);
        expect(s.quote).toBe('Los muertos viajan deprisa.');
        expect(highlightQuote(book.bookmarks[0])).toBe('Bienvenido a mi casa. Entre libremente');
        expect(formatMinutes(580)).toBe('9 h 40 min');
        expect(formatMinutes(35)).toBe('35 min');
        expect(formatMinutes(120)).toBe('2 h');
    });
    it('siguiente: primero la serie; si no, el último añadido sin empezar', () => {
        const books = [
            { id: 'a', series: 'S', seriesIndex: 3 }, { id: 'b', series: 'S', seriesIndex: 2, isFinished: true },
            { id: 'c', dateAdded: 5 }, { id: 'e', dateAdded: 9 }, { id: 'f', dateAdded: 20, lastReadDate: 1 },
        ];
        expect(nextBookAfter({ id: 'x', series: 'S', seriesIndex: 1 }, books)).toEqual({ book: books[0], reason: 'series' });
        expect(nextBookAfter({ id: 'x' }, books)).toEqual({ book: books[3], reason: 'unstarted' });
        expect(nextBookAfter({ id: 'x' }, [])).toBeNull();
    });
});

describe('splitDialogueWithin (E4, página que corta el párrafo)', () => {
    const full = '—Pues yo creo, señor, que nos hablan al oído —dijo el doctor— y nada más.';
    it('el tramo final de una réplica sigue siendo diálogo', () => {
        const from = full.indexOf('señor');
        const segs = splitDialogueWithin(full, from);
        expect(segs.map(x => [x.role, x.text])).toEqual([
            ['dialogue', 'señor, que nos hablan al oído'],
            ['narrator', 'dijo el doctor'],
            ['dialogue', 'y nada más.'],
        ]);
    });
    it('recorta también por el final y descarta trozos sin palabras', () => {
        const to = full.indexOf('dijo') + 'dijo'.length;
        const segs = splitDialogueWithin(full, 0, to);
        expect(segs.map(x => [x.role, x.text])).toEqual([
            ['dialogue', 'Pues yo creo, señor, que nos hablan al oído'],
            ['narrator', 'dijo'],
        ]);
        expect(splitDialogueWithin(full, full.length - 1)).toEqual([]);
    });
    it('sin recorte da lo mismo que splitDialogue', () => {
        expect(splitDialogueWithin(full)).toEqual(splitDialogue(full));
    });
});
