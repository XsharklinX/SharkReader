import { getPlatformAPI } from './platformBridge';
/**
 * Reconocimiento de texto de páginas escaneadas (lado del lector).
 *
 * El reconocimiento lo hace el OCR de Windows en el proceso principal
 * (`ocrWindows.js`). Aquí está lo demás: pintar la página, pedir el texto y
 * convertir lo reconocido a la forma de los trozos de pdf.js, para que el modo
 * texto no distinga un PDF de verdad de un escaneado. Viene del móvil
 * (SharkReader-Mobile/src/adapters/Ocr.js), que hace lo mismo con ML Kit.
 */

/**
 * Escala a la que se pinta la página para reconocerla.
 *
 * El OCR quiere letras de unos 16 a 24 píxeles de alto: un folio a escala 2
 * deja el cuerpo de texto ahí.
 */
export const ESCALA_OCR = 2;

/** El OCR de Windows no acepta imágenes con un lado mayor de 2600 px. */
export const LADO_MAXIMO_OCR = 2400;

export const escalaOcr = (ancho, alto) => {
    const lado = Math.max(ancho || 0, alto || 0);
    if (!lado) return ESCALA_OCR;
    return Math.min(ESCALA_OCR, LADO_MAXIMO_OCR / lado);
};

/**
 * Pasa las líneas del OCR a trozos con la forma de pdf.js.
 *
 * El OCR mide en píxeles de la imagen con el origen arriba; pdf.js en unidades
 * del folio con el origen abajo y la `y` en la línea base. Se deshace la escala,
 * se da la vuelta al eje y se toma como base el pie de la caja. El cuerpo de
 * letra se aproxima por el alto de la caja, recortado un poco porque incluye
 * ascendentes y descendentes.
 *
 * @param {Array<{texto: string, x: number, y: number, ancho: number, alto: number}>} lineas
 * @param {{ escala: number, altoFolio: number }} medidas
 */
export const lineasATrozos = (lineas = [], { escala = ESCALA_OCR, altoFolio }) => lineas
    .filter((linea) => linea?.texto?.trim())
    .map((linea) => {
        const cuerpo = (linea.alto / escala) * 0.78;
        return {
            str: linea.texto,
            width: linea.ancho / escala,
            height: cuerpo,
            transform: [cuerpo, 0, 0, cuerpo, linea.x / escala, altoFolio - (linea.y + linea.alto) / escala],
        };
    });

export const ocrDisponible = () => typeof window !== 'undefined' && !!getPlatformAPI()?.ocrPdfPage;

/**
 * Crea la función de OCR que usa `crearFuentePdf`.
 *
 * Primero pregunta sin imagen: si la página ya se reconoció otro día, está en
 * la caché del disco y no hace falta pintarla.
 *
 * @param {{ bookId: string, lang?: string, alEmpezar?: (pagina: number) => void, alTerminar?: (pagina: number) => void }} opciones
 */
export const crearOcrEscritorio = ({ bookId, lang, alEmpezar, alTerminar } = {}) => async (numero, pdfPage) => {
    const api = typeof window !== 'undefined' ? getPlatformAPI() : null;
    if (!api?.ocrPdfPage) return null;
    const altoFolio = pdfPage.getViewport({ scale: 1 }).height;

    let resultado = await api.ocrPdfPage({ bookId, page: numero, lang });
    let escala = ESCALA_OCR;
    if (resultado?.needImage) {
        alEmpezar?.(numero);
        try {
            const base = pdfPage.getViewport({ scale: 1 });
            escala = escalaOcr(base.width, base.height);
            const vista = pdfPage.getViewport({ scale: escala });
            const lienzo = document.createElement('canvas');
            lienzo.width = Math.round(vista.width);
            lienzo.height = Math.round(vista.height);
            const contexto = lienzo.getContext('2d');
            // Fondo blanco: sobre un lienzo transparente no se reconoce nada.
            contexto.fillStyle = '#fff';
            contexto.fillRect(0, 0, lienzo.width, lienzo.height);
            await pdfPage.render({ canvasContext: contexto, viewport: vista }).promise;
            const png = lienzo.toDataURL('image/png');
            lienzo.width = 0;
            lienzo.height = 0;
            resultado = await api.ocrPdfPage({ bookId, page: numero, lang, png, escala });
        } finally {
            alTerminar?.(numero);
        }
    } else if (resultado?.escala) {
        escala = resultado.escala;
    }
    if (!resultado || resultado.error || !Array.isArray(resultado.lineas)) return null;
    return lineasATrozos(resultado.lineas, { escala: resultado.escala || escala, altoFolio });
};
