import { describe, it, expect } from 'vitest';
import { pickReaderSnapshot } from './useStableReaderBook.js';

const file = {};
const book = (extra = {}) => ({ id: 'a', name: 'Libro', type: 'pdf', file, lastLocation: '1', progress: 0, ...extra });

describe('pickReaderSnapshot', () => {
    it('con el lector a la vista, pasar de página no cambia el libro que recibe', () => {
        const first = book();
        expect(pickReaderSnapshot(first, book({ lastLocation: '7', progress: 50 }), true)).toBe(first);
    });

    it('fuera del lector sigue al libro, para volver en la página guardada', () => {
        const first = book();
        const later = book({ lastLocation: '7' });
        expect(pickReaderSnapshot(first, later, false)).toBe(later);
    });

    it('otro libro u otro título siempre renuevan', () => {
        const first = book();
        expect(pickReaderSnapshot(first, book({ id: 'b' }), true).id).toBe('b');
        expect(pickReaderSnapshot(first, book({ name: 'Otro' }), true).name).toBe('Otro');
        expect(pickReaderSnapshot(first, null, true)).toBeNull();
    });
});
