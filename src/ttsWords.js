// E2 — Iluminar la palabra que está sonando. El servicio de voz neuronal devuelve,
// junto al audio, cada palabra con el instante en que suena ({ t, d, text } en ms).
// Aquí se sitúa cada palabra en el texto (EPUB: en el DOM; PDF: en la línea) y se
// sincroniza con la reproducción.

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Posición de cada palabra dentro de text, buscando en orden (-1 si no aparece). */
export function locateWords(text, words = []) {
    const src = String(text || '');
    let cursor = 0;
    return words.map((w) => {
        const word = String(w?.text || '');
        if (!word) return -1;
        const idx = src.indexOf(word, cursor);
        if (idx < 0 || idx - cursor > 200) return -1;
        cursor = idx + word.length;
        return idx;
    });
}

/** Índice de la palabra que suena en el instante ms (la última que ya empezó), o -1. */
export function wordAt(words = [], ms = 0) {
    let lo = 0;
    let hi = words.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (words[mid].t <= ms) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
}

/**
 * PDF: rectángulo aproximado de la palabra que empieza en charIdx, dentro de las líneas
 * del trozo ([{ start, end, rect: { xp, yp, wp, hp } }]). Reparte el ancho de la línea
 * en proporción a los caracteres: no es exacto con letra proporcional, pero cae encima.
 */
export function pdfWordRect(lines = [], charIdx = -1, length = 0) {
    if (charIdx < 0 || !Array.isArray(lines)) return null;
    const line = lines.find(l => charIdx >= l.start && charIdx < l.end);
    if (!line?.rect) return null;
    const span = Math.max(1, line.end - line.start);
    const from = (charIdx - line.start) / span;
    const to = Math.min(1, (charIdx - line.start + Math.max(1, length)) / span);
    return {
        xp: line.rect.xp + line.rect.wp * from,
        yp: line.rect.yp,
        wp: Math.max(0.004, line.rect.wp * (to - from)),
        hp: line.rect.hp,
    };
}

/**
 * EPUB: busca palabras en el texto de un elemento del DOM, en orden, y devuelve un
 * Range por cada una. seek(text) coloca el cursor al principio de un trozo (por sus
 * primeras palabras), para no confundir una palabra con otra igual más atrás.
 */
export function createDomWordFinder(el) {
    const doc = el?.ownerDocument;
    if (!doc) return null;
    const nodes = [];
    let full = '';
    const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    let n;
    while ((n = walker.nextNode())) {
        nodes.push({ node: n, start: full.length });
        full += n.nodeValue || '';
    }
    let cursor = 0;
    const at = (idx) => {
        let lo = 0;
        let hi = nodes.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (nodes[mid].start <= idx) lo = mid; else hi = mid - 1;
        }
        const e = nodes[lo];
        return e ? { node: e.node, offset: idx - e.start } : null;
    };
    return {
        el,
        seek(text) {
            const head = String(text || '').trim().split(/\s+/).slice(0, 4).filter(Boolean);
            if (!head.length) return;
            const re = new RegExp(head.map(escapeRe).join('\\s+'), 'g');
            re.lastIndex = cursor;
            let m = re.exec(full);
            if (!m) { re.lastIndex = 0; m = re.exec(full); }
            if (m) cursor = m.index;
        },
        find(word) {
            const w = String(word || '');
            if (!w) return null;
            const idx = full.indexOf(w, cursor);
            if (idx < 0 || idx - cursor > 300) return null;
            cursor = idx + w.length;
            const a = at(idx);
            const b = at(idx + w.length - 1);
            if (!a || !b) return null;
            try {
                const range = doc.createRange();
                range.setStart(a.node, a.offset);
                range.setEnd(b.node, b.offset + 1);
                return range;
            } catch (_) { return null; }
        },
    };
}

/** Sigue la reproducción de audio y avisa cada vez que cambia la palabra. Devuelve cómo pararlo. */
export function startWordSync(audio, words, onWord, alive = () => true) {
    if (!audio || !Array.isArray(words) || !words.length) return () => {};
    let raf = 0;
    let last = -1;
    const tick = () => {
        if (!alive() || audio.ended) return;
        const i = wordAt(words, audio.currentTime * 1000 + 40);
        if (i !== last) { last = i; if (i >= 0) onWord(i); }
        raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
}

export default { locateWords, wordAt, pdfWordRect, createDomWordFinder, startWordSync };
