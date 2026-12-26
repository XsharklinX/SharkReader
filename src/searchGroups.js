// R4 — Resultados de «Buscar en el libro» agrupados por capítulo, en orden de lectura.
// Cada resultado trae { chapter, section } (y su posición en el libro, pct 0–1).
// Devuelve [{ key, chapter, items: [{ result, index }] }], donde index es la posición
// del resultado en la lista original (la que usan ↑/↓ y el resultado activo).

export function groupSearchResults(results = []) {
    const groups = [];
    (Array.isArray(results) ? results : []).forEach((result, index) => {
        const key = `${result?.section ?? ''}|${result?.chapter ?? ''}`;
        const last = groups[groups.length - 1];
        if (last && last.key === key) last.items.push({ result, index });
        else groups.push({ key, chapter: result?.chapter || 'Sin capítulo', items: [{ result, index }] });
    });
    return groups;
}

/** Posición 0–1 de un resultado en el libro, a partir de lo que se sepa. */
export function searchResultPosition({ locationsPct, sectionIndex = 0, sectionCount = 1, indexInSection = 0, countInSection = 1 } = {}) {
    if (Number.isFinite(locationsPct) && locationsPct >= 0 && locationsPct <= 1) return locationsPct;
    const n = Math.max(1, sectionCount);
    const within = (indexInSection + 0.5) / Math.max(1, countInSection);
    return Math.min(1, Math.max(0, (sectionIndex + within) / n));
}

export default { groupSearchResults, searchResultPosition };
