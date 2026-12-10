// Nombres internos de las secciones de un EPUB («Titlepage», «Imprint»…) que
// algunos libros dejan tal cual en su índice. Solo se traducen los que son
// estructura del archivo; los títulos que escribió el autor («Preface»,
// «Chapter I») se respetan.

const STRUCTURAL = [
    { re: /^(title\s*-?\s*page|titlepage|portada)$/i, es: 'Portada', en: 'Title page' },
    { re: /^(half\s*-?\s*title(\s*page)?|halftitlepage)$/i, es: 'Anteportada', en: 'Half title' },
    { re: /^(cover|cover\s*page|coverpage)$/i, es: 'Cubierta', en: 'Cover' },
    { re: /^(imprint|copyright(\s*page)?|copyright-page)$/i, es: 'Créditos', en: 'Credits' },
    { re: /^(colophon)$/i, es: 'Colofón', en: 'Colophon' },
    { re: /^(uncopyright)$/i, es: 'Licencia', en: 'License' },
    { re: /^(dedication)$/i, es: 'Dedicatoria', en: 'Dedication' },
    { re: /^(epigraph)$/i, es: 'Epígrafe', en: 'Epigraph' },
    { re: /^(endnotes)$/i, es: 'Notas', en: 'Notes' },
    { re: /^(table\s*of\s*contents|toc|contents)$/i, es: 'Índice', en: 'Contents' },
    { re: /^(loi|list\s*of\s*illustrations)$/i, es: 'Ilustraciones', en: 'Illustrations' },
];

/** Devuelve el nombre legible de una entrada del índice. */
export function friendlyTocLabel(label, lang = 'es') {
    const raw = String(label ?? '').replace(/\s+/g, ' ').trim();
    if (!raw) return lang === 'en' ? 'Untitled section' : 'Sección sin título';
    for (const entry of STRUCTURAL) {
        if (entry.re.test(raw)) return lang === 'en' ? entry.en : entry.es;
    }
    return raw;
}
