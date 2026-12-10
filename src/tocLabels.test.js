import { describe, it, expect } from 'vitest';
import { friendlyTocLabel } from './tocLabels';

describe('friendlyTocLabel', () => {
    it('traduce los nombres internos del archivo', () => {
        expect(friendlyTocLabel('Titlepage')).toBe('Portada');
        expect(friendlyTocLabel('Title Page')).toBe('Portada');
        expect(friendlyTocLabel('Imprint')).toBe('Créditos');
        expect(friendlyTocLabel('Dedication')).toBe('Dedicatoria');
        expect(friendlyTocLabel('Halftitlepage')).toBe('Anteportada');
        expect(friendlyTocLabel('Uncopyright')).toBe('Licencia');
        expect(friendlyTocLabel('  colophon ')).toBe('Colofón');
    });
    it('respeta los títulos del autor', () => {
        expect(friendlyTocLabel('Preface')).toBe('Preface');
        expect(friendlyTocLabel('Capítulo VIII')).toBe('Capítulo VIII');
        expect(friendlyTocLabel('Contents of the Bag')).toBe('Contents of the Bag');
    });
    it('en inglés usa nombres ingleses legibles', () => {
        expect(friendlyTocLabel('Titlepage', 'en')).toBe('Title page');
    });
    it('vacío da un nombre genérico', () => {
        expect(friendlyTocLabel('')).toBe('Sección sin título');
        expect(friendlyTocLabel(null, 'en')).toBe('Untitled section');
    });
});
