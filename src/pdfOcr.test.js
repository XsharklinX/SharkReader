import { describe, it, expect, vi, afterEach } from 'vitest';
import { lineasATrozos, escalaOcr, crearOcrEscritorio, LADO_MAXIMO_OCR } from './pdfOcr.js';
import { reflujo } from './pdfReflow.js';

describe('lineasATrozos', () => {
    it('deshace la escala y da la vuelta al eje vertical', () => {
        const [trozo] = lineasATrozos(
            [{ texto: 'Hola', x: 80, y: 100, ancho: 200, alto: 40 }],
            { escala: 2, altoFolio: 800 }
        );
        expect(trozo.str).toBe('Hola');
        expect(trozo.width).toBe(100);
        expect(trozo.transform[4]).toBe(40);
        expect(trozo.transform[5]).toBe(800 - 70);
    });

    it('descarta las líneas vacías', () => {
        expect(lineasATrozos([{ texto: '  ', x: 0, y: 0, ancho: 1, alto: 1 }, null], { escala: 2, altoFolio: 10 })).toEqual([]);
    });

    it('lo reconocido se convierte en párrafos y títulos como un PDF con texto', () => {
        // Lo que devolvió el OCR de Windows con una página de prueba.
        const lineas = [
            { texto: 'Capítulo primero', x: 81, y: 85, ancho: 292, alto: 32 },
            { texto: 'En un lugar de la Mancha, de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía', x: 81, y: 147, ancho: 926, alto: 22 },
            { texto: 'un hidalgo de los de lanza en astillero, adarga antigua, rocín flaco y galgo corredor.', x: 80, y: 172, ancho: 799, alto: 22 },
            { texto: 'Una olla de algo más vaca que carnero, salpicón las más noches, duelos y quebrantos los', x: 81, y: 219, ancho: 851, alto: 22 },
            { texto: 'sábados.', x: 81, y: 244, ancho: 82, alto: 17 },
        ];
        const trozos = lineasATrozos(lineas, { escala: 1, altoFolio: 700 });
        const bloques = reflujo([{ numero: 1, trozos, ancho: 1100, alto: 700 }]);
        expect(bloques.map((b) => b.tipo)).toEqual(['h', 'p', 'p']);
        expect(bloques[1].texto).toMatch(/vivía un hidalgo/);
        expect(bloques[2].texto).toMatch(/quebrantos los sábados\.$/);
    });
});

describe('escalaOcr', () => {
    it('no pasa del lado máximo que acepta el OCR de Windows', () => {
        expect(escalaOcr(595, 842)).toBe(2);
        expect(Math.round(2000 * escalaOcr(1000, 2000))).toBe(LADO_MAXIMO_OCR);
    });
});

describe('crearOcrEscritorio', () => {
    afterEach(() => { delete globalThis.window; });

    const pagina = { getViewport: ({ scale }) => ({ width: 100 * scale, height: 200 * scale }) };

    it('usa lo guardado sin volver a pintar la página', async () => {
        const ocrPdfPage = vi.fn().mockResolvedValue({ escala: 2, lineas: [{ texto: 'Hola', x: 0, y: 0, ancho: 20, alto: 10 }] });
        globalThis.window = { electronAPI: { ocrPdfPage } };
        const empezar = vi.fn();
        const trozos = await crearOcrEscritorio({ bookId: 'b', alEmpezar: empezar })(3, pagina);
        expect(ocrPdfPage).toHaveBeenCalledTimes(1);
        expect(empezar).not.toHaveBeenCalled();
        expect(trozos[0].str).toBe('Hola');
        expect(trozos[0].transform[5]).toBe(200 - 5);
    });

    it('sin el OCR del escritorio no devuelve nada', async () => {
        globalThis.window = {};
        expect(await crearOcrEscritorio({ bookId: 'b' })(1, pagina)).toBeNull();
    });
});
