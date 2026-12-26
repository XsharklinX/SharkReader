import { describe, it, expect } from 'vitest';
import { searchSettings, SETTINGS_SEARCH_ITEMS } from './settingsSearch';

describe('settingsSearch', () => {
    it('returns empty array for empty or whitespace queries', () => {
        expect(searchSettings('')).toEqual([]);
        expect(searchSettings('   ')).toEqual([]);
    });

    it('matches accent-insensitively across titles and keywords', () => {
        const res = searchSettings('diagnostico');
        expect(res.some(item => item.id === 'diagnostics' && item.section === 'avanzado')).toBe(true);

        const webdav = searchSettings('Nextcloud');
        expect(webdav.some(item => item.id === 'webdav' && item.section === 'datos')).toBe(true);
    });

    it('supports multi-word queries', () => {
        const res = searchSettings('modo calido');
        expect(res.map(i => i.id)).toContain('warmMode');
    });

    it('returns empty when no setting matches', () => {
        expect(searchSettings('zzzz-no-existe')).toEqual([]);
    });

    it('covers all 6 settings sections', () => {
        const sections = new Set(SETTINGS_SEARCH_ITEMS.map(i => i.section));
        expect([...sections].sort()).toEqual(['avanzado', 'biblioteca', 'datos', 'lectura', 'sharky', 'workshop']);
    });
});
