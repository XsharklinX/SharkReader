import { describe, it, expect } from 'vitest';
import { normalizeForSearch, searchAnnotations, splitForHighlight } from './fullTextSearch';

describe('normalizeForSearch', () => {
    it('quita tildes y mayúsculas sin cambiar la longitud', () => {
        expect(normalizeForSearch('Corazón ÁRBOL ñandú')).toBe('corazon arbol nandu');
        expect(normalizeForSearch('Corazón').length).toBe('Corazón'.length);
    });
});

describe('searchAnnotations', () => {
    const books = [{
        id: 'q', name: 'Don Quijote', bookmarks: [
            { cfi: 'c1', note: '[Subrayado] "no son gigantes, sino molinos de viento..."', color: 'yellow', kind: 'highlight' },
            { cfi: 'c2', note: 'Releer lo de los molinos para el club', kind: 'note' },
            { cfi: 'c3', note: 'Página ~15%' },
        ],
    }];
    it('separa subrayados y notas', () => {
        const r = searchAnnotations(books, 'MOLINOS');
        expect(r.highlights).toHaveLength(1);
        expect(r.highlights[0]).toMatchObject({ bookId: 'q', cfi: 'c1', text: 'no son gigantes, sino molinos de viento…' });
        expect(r.notes).toHaveLength(1);
        expect(r.notes[0].cfi).toBe('c2');
    });
    it('los marcadores sin texto no cuentan', () => {
        expect(searchAnnotations(books, 'pagina')).toEqual({ highlights: [], notes: [] });
    });
});

describe('splitForHighlight', () => {
    it('marca la coincidencia aunque lleve tilde', () => {
        expect(splitForHighlight('El corazón late', 'corazon')).toEqual([
            { text: 'El ', match: false },
            { text: 'corazón', match: true },
            { text: ' late', match: false },
        ]);
    });
});
