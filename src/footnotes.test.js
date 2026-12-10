import { describe, it, expect } from 'vitest';
import { looksLikeNoteRef, cleanNoteText, resolveHref } from './footnotes';

describe('looksLikeNoteRef', () => {
    it('reconoce epub:type noteref y role doc-noteref', () => {
        expect(looksLikeNoteRef({ href: 'endnotes.xhtml#note-1', type: 'noteref', text: '1' })).toBe(true);
        expect(looksLikeNoteRef({ href: '#fn3', role: 'doc-noteref', text: '3' })).toBe(true);
    });
    it('reconoce números en <sup> y anclas con nombre de nota', () => {
        expect(looksLikeNoteRef({ href: '#x12', text: '12', inSup: true })).toBe(true);
        expect(looksLikeNoteRef({ href: 'notes.html#ftn4', text: '[4]' })).toBe(true);
        expect(looksLikeNoteRef({ href: '#n1', text: '*', inSup: true })).toBe(true);
    });
    it('no confunde enlaces normales', () => {
        expect(looksLikeNoteRef({ href: 'chapter2.xhtml#start', text: 'Capítulo 2' })).toBe(false);
        expect(looksLikeNoteRef({ href: 'chapter2.xhtml', text: '2', inSup: true })).toBe(false);
        expect(looksLikeNoteRef({ href: 'https://example.com/#a', text: '1', inSup: true })).toBe(false);
        expect(looksLikeNoteRef({ href: 'index.xhtml#p12', text: '12' })).toBe(false);
        expect(looksLikeNoteRef({ href: 'ch1.xhtml#noteref-1', type: 'backlink', text: '↩' })).toBe(false);
    });
});

describe('cleanNoteText', () => {
    it('quita la flecha de vuelta, espacios y el número repetido', () => {
        expect(cleanNoteText('  1. Lanza en astillero:\n soporte  ↩ ', '1')).toBe('Lanza en astillero: soporte');
        expect(cleanNoteText('[4] Texto', '[4]')).toBe('Texto');
        expect(cleanNoteText('Texto sin número', '2')).toBe('Texto sin número');
    });
});

describe('resolveHref', () => {
    it('resuelve rutas relativas a la sección', () => {
        expect(resolveHref('text/chapter-1.xhtml', 'endnotes.xhtml')).toBe('text/endnotes.xhtml');
        expect(resolveHref('text/chapter-1.xhtml', '../notes/n.xhtml')).toBe('notes/n.xhtml');
        expect(resolveHref('OEBPS/ch 1.xhtml', 'ch%202.xhtml')).toBe('OEBPS/ch 2.xhtml');
    });
});
