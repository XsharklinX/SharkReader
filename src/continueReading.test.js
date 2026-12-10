import { describe, it, expect } from 'vitest';
import { pickContinueReading } from './continueReading';

const b = (id, extra = {}) => ({ id, name: id, progress: 0, lastReadDate: 0, dateAdded: 0, ...extra });

describe('pickContinueReading', () => {
    it('sin libros empezados no enseña nada', () => {
        expect(pickContinueReading([b('a'), b('b', { isFinished: true, progress: 100 })])).toEqual([]);
    });
    it('los dos empezados más recientes', () => {
        const r = pickContinueReading([
            b('viejo', { progress: 30, lastReadDate: 1 }),
            b('nuevo', { progress: 10, lastReadDate: 3 }),
            b('medio', { progress: 50, lastReadDate: 2 }),
        ]);
        expect(r.map(i => i.book.id)).toEqual(['nuevo', 'medio']);
        expect(r.every(i => i.kind === 'reading')).toBe(true);
    });
    it('con uno solo, al lado el siguiente de la serie', () => {
        const r = pickContinueReading([
            b('t1', { progress: 40, lastReadDate: 5, series: 'S', seriesIndex: 1 }),
            b('t2', { series: 'S', seriesIndex: 2 }),
            b('otro', { dateAdded: 99 }),
        ]);
        expect(r.map(i => [i.book.id, i.kind])).toEqual([['t1', 'reading'], ['t2', 'next-in-series']]);
    });
    it('si no hay serie, lo último añadido sin empezar', () => {
        const r = pickContinueReading([
            b('leyendo', { progress: 40, lastReadDate: 5 }),
            b('antiguo', { dateAdded: 1 }),
            b('reciente', { dateAdded: 9 }),
        ]);
        expect(r[1]).toEqual({ book: expect.objectContaining({ id: 'reciente' }), kind: 'recent' });
    });
    it('no cuenta los terminados aunque tengan progreso', () => {
        const r = pickContinueReading([b('fin', { progress: 100, isFinished: true, lastReadDate: 9 }), b('x', { progress: 5, lastReadDate: 1 })]);
        expect(r[0].book.id).toBe('x');
    });
});
