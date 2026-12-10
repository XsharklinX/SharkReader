import { describe, it, expect } from 'vitest';
import { localDateKey } from './localDate';

describe('localDateKey', () => {
    it('usa la fecha local, no la de UTC', () => {
        const lateNight = new Date(2026, 11, 9, 23, 30); // 9 dic, 23:30 hora local
        expect(localDateKey(lateNight)).toBe('2026-12-09');
    });
    it('rellena con ceros', () => {
        expect(localDateKey(new Date(2026, 0, 5, 8))).toBe('2026-01-05');
    });
});
