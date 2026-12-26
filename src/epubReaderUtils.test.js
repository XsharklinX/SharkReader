import { describe, it, expect } from 'vitest';
import { spineIndexFromCfi, buildSharkCss, formatRemainingText, HIGHLIGHT_PRESETS } from './epubReaderUtils';

describe('epubReaderUtils', () => {
    describe('spineIndexFromCfi', () => {
        it('extracts 0-based spine index from valid EPUB CFI', () => {
            expect(spineIndexFromCfi('epubcfi(/6/14!/4/2/1:0)')).toBe(6);
            expect(spineIndexFromCfi('epubcfi(/6/2!/4/2)')).toBe(0);
        });

        it('returns -1 for invalid or empty inputs', () => {
            expect(spineIndexFromCfi('')).toBe(-1);
            expect(spineIndexFromCfi(null)).toBe(-1);
            expect(spineIndexFromCfi('not-a-cfi')).toBe(-1);
        });
    });

    describe('formatRemainingText', () => {
        it('formats Spanish and English durations', () => {
            expect(formatRemainingText(45, 'es')).toBe('45min para terminar');
            expect(formatRemainingText(135, 'es')).toBe('2h 15min para terminar');
            expect(formatRemainingText(45, 'en')).toBe('45m left');
            expect(formatRemainingText(135, 'en')).toBe('2h 15m left');
        });

        it('returns empty string for zero or negative minutes', () => {
            expect(formatRemainingText(0, 'es')).toBe('');
            expect(formatRemainingText(-5, 'en')).toBe('');
        });
    });

    describe('buildSharkCss', () => {
        it('injects dark theme overrides and customText at the end', () => {
            const css = buildSharkCss({
                fontFamily: 'Georgia',
                fontSize: 110,
                lineHeight: 1.6,
                pageMargins: 24,
                customBg: '#111111',
                customText: '#fafafa',
                textJustify: true,
                firstLineIndent: false,
                letterSpacing: 0,
                hyphenation: false,
                paragraphSpacing: 0,
                theme: 'dark',
            });
            expect(css).toContain('font-size:110%');
            expect(css).toContain('padding-left:24px');
            expect(css).toContain('background-color:#111111');
            expect(css).toContain('filter:invert(1)');
            expect(css.trim().endsWith('color:#fafafa !important; }')).toBe(true);
        });

        it('adds dyslexia spacing rules when OpenDyslexic is selected', () => {
            const css = buildSharkCss({
                fontFamily: 'OpenDyslexic',
                fontSize: 100,
                lineHeight: 1.5,
                pageMargins: 20,
                customBg: '',
                customText: '',
                textJustify: false,
                firstLineIndent: false,
                letterSpacing: 0,
                hyphenation: false,
                paragraphSpacing: 0,
                theme: 'light',
            });
            expect(css).toContain('word-spacing:0.12em');
            expect(css).toContain('letter-spacing:0.055em');
        });
    });

    it('exports 4 highlight presets', () => {
        expect(Object.keys(HIGHLIGHT_PRESETS)).toEqual(['yellow', 'green', 'blue', 'pink']);
    });
});
