// E4 — Separa narrador y diálogos dentro de un texto, para leerlos con voces distintas.
//
// Dos convenciones:
//  · Raya (español): si el párrafo empieza con «—», es diálogo; cada raya siguiente
//    alterna entre diálogo e inciso del narrador.
//      —¿Qué gigantes? —dijo Sancho Panza.          → D «¿Qué gigantes?» · N «dijo Sancho Panza.»
//      —Aquellos —respondió su amo— de los brazos.  → D · N · D
//    Un párrafo de narración con rayas en medio (incisos) no se toca.
//  · Comillas: lo que va entre “…”, «…» o "…" es diálogo; lo de fuera, narrador.
//
// Devuelve [{ text, role: 'narrator'|'dialogue', start, end }] con las posiciones en
// el texto original (start/end), sin las rayas ni las comillas y sin trozos que solo
// tengan puntuación.

const RAYA = /[—―]/;
const QUOTES = { '“': '”', '«': '»', '"': '"' };
const HAS_WORD = /[\p{L}\p{N}]/u;

export function splitDialogue(input) {
    const s = String(input || '');
    const segs = [];
    const push = (a, b, role) => {
        while (a < b && /[\s—―]/.test(s[a])) a++;
        while (b > a && /[\s—―]/.test(s[b - 1])) b--;
        if (b <= a) return;
        const text = s.slice(a, b);
        if (!HAS_WORD.test(text)) return;
        const prev = segs[segs.length - 1];
        if (prev && prev.role === role) {
            prev.end = b;
            prev.text = s.slice(prev.start, b);
            return;
        }
        segs.push({ text, role, start: a, end: b });
    };

    const lead = s.search(/\S/);
    if (lead >= 0 && RAYA.test(s[lead])) {
        let role = 'dialogue';
        let from = lead + 1;
        for (let i = from; i < s.length; i++) {
            if (!RAYA.test(s[i])) continue;
            push(from, i, role);
            role = role === 'dialogue' ? 'narrator' : 'dialogue';
            from = i + 1;
        }
        push(from, s.length, role);
        return segs;
    }

    let close = null;
    let from = 0;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (!close && QUOTES[ch]) {
            push(from, i, 'narrator');
            close = QUOTES[ch];
            from = i + 1;
        } else if (close && ch === close) {
            push(from, i, 'dialogue');
            close = null;
            from = i + 1;
        }
    }
    push(from, s.length, close ? 'dialogue' : 'narrator');
    return segs;
}

// Igual que splitDialogue, pero solo con el tramo [from, to) del texto: sirve cuando la
// página empieza o acaba a mitad de párrafo. El párrafo se analiza entero (para saber
// si empezaba con raya) y luego se recorta.
export function splitDialogueWithin(input, from = 0, to = undefined) {
    const s = String(input || '');
    const lo = Math.max(0, from);
    const hi = Math.min(s.length, to == null ? s.length : to);
    const out = [];
    for (const seg of splitDialogue(s)) {
        let a = Math.max(seg.start, lo);
        let b = Math.min(seg.end, hi);
        while (a < b && /[\s—―]/.test(s[a])) a++;
        while (b > a && /[\s—―]/.test(s[b - 1])) b--;
        if (b <= a) continue;
        const text = s.slice(a, b);
        if (!HAS_WORD.test(text)) continue;
        out.push({ text, role: seg.role, start: a, end: b });
    }
    return out;
}

export default { splitDialogue, splitDialogueWithin };
