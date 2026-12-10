// L5 — Notas al pie en burbuja: reconocer las llamadas a nota de un EPUB y
// sacar el texto de la nota sin el enlace de vuelta.

export const OPS_NS = 'http://www.idpf.org/2007/ops';

/**
 * ¿Este enlace es una llamada a nota? Recibe datos planos del <a> para poder
 * probarse sin DOM: href, epub:type, role, class, texto y si está en un <sup>.
 */
export function looksLikeNoteRef({ href = '', type = '', role = '', cls = '', text = '', inSup = false } = {}) {
    const h = String(href || '');
    if (!h.includes('#') || /^[a-z][a-z0-9+.-]*:/i.test(h)) return false; // sin ancla o enlace externo
    const t = String(type || '').toLowerCase();
    const r = String(role || '').toLowerCase();
    if (/backlink/.test(t) || r === 'doc-backlink') return false;
    if (/\b(noteref|footnote|endnote|rearnote)\b/.test(t) || r === 'doc-noteref') return true;
    const c = String(cls || '').toLowerCase();
    if (/(^|[\s_-])(noteref|note-ref|footnote|fnref|fn-ref|endnote|ftnref)/.test(c)) return true;
    const label = String(text || '').trim();
    const isMarker = label.length > 0 && label.length <= 6 && /^[[(]?(\d{1,4}|[*†‡§¶]+|[a-z])[\])]?$/i.test(label);
    if (!isMarker) return false;
    const fragment = h.split('#')[1] || '';
    return inSup || /(note|fn|foot|ftn|nota|endn)/i.test(fragment);
}

/** Lee los datos de un <a> real y llama a looksLikeNoteRef. */
export function isNoteRefAnchor(a) {
    if (!a) return false;
    let type = '';
    try { type = a.getAttributeNS?.(OPS_NS, 'type') || a.getAttribute('epub:type') || ''; } catch (_) { type = ''; }
    return looksLikeNoteRef({
        href: a.getAttribute('href') || '',
        type,
        role: a.getAttribute('role') || '',
        cls: a.getAttribute('class') || '',
        text: a.textContent || '',
        inSup: !!(a.closest?.('sup') || a.querySelector?.('sup')),
    });
}

/** Limpia el texto de una nota: espacios, flechas de vuelta y el número inicial repetido. */
export function cleanNoteText(raw, marker = '') {
    let s = String(raw || '').replace(/[↩↑⤴︎]/g, '').replace(/\s+/g, ' ').trim();
    const m = String(marker || '').replace(/[[\]()]/g, '').trim();
    if (m) {
        const esc = m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp(`^[[(]?${esc}[\\]).:]?\\s+`), '');
    }
    return s;
}

/**
 * Saca el texto de la nota con id `fragment` de un documento. Si el id está
 * en un ancla diminuta, usa el bloque que la contiene. null si no hay nota.
 */
export function extractNoteText(doc, fragment, marker = '') {
    if (!doc || !fragment) return null;
    let el = null;
    try { el = doc.getElementById(fragment); } catch (_) { el = null; }
    if (!el) {
        try { el = doc.querySelector(`[id="${String(fragment).replace(/"/g, '\\"')}"], [name="${String(fragment).replace(/"/g, '\\"')}"]`); } catch (_) { el = null; }
    }
    if (!el) return null;
    if ((el.textContent || '').trim().length < 4) {
        el = el.closest?.('p,li,aside,dd,div,section') || el.parentElement || el;
    }
    const clone = el.cloneNode(true);
    clone.querySelectorAll?.('a').forEach(link => {
        let type = '';
        try { type = link.getAttributeNS?.(OPS_NS, 'type') || link.getAttribute('epub:type') || ''; } catch (_) { type = ''; }
        const role = link.getAttribute('role') || '';
        const txt = (link.textContent || '').trim();
        if (/backlink/i.test(type) || role === 'doc-backlink' || /^[↩↑⤴]/.test(txt) || /^(back|volver)$/i.test(txt)) link.remove();
    });
    const text = cleanNoteText(clone.textContent, marker);
    if (!text || text.length > 4000) return null;
    return text;
}

/** Resuelve un href relativo («../text/endnotes.xhtml») contra la sección actual. */
export function resolveHref(baseHref, relative) {
    try {
        const url = new URL(relative, `https://book.invalid/${String(baseHref || '').replace(/^\/+/, '')}`);
        return decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    } catch (_) {
        return relative;
    }
}
