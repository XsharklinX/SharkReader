import JSZip from 'jszip';
import { getPlatformAPI } from '../platformBridge';

/**
 * Cómics: CBZ (un ZIP de imágenes) y CBR (un RAR de imágenes).
 *
 * El CBR se pasa a CBZ al importarlo: así el lector solo tiene que saber leer
 * ZIP, y el RAR (que necesita una librería de 600 KB en WebAssembly) solo se
 * carga si alguien importa uno.
 */

export const COMIC_IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

/** Orden natural: «pag2» antes que «pag10». */
export const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Nombres de las páginas de un ZIP ya abierto, en orden de lectura. */
export const comicPageNames = (zip) => Object.keys(zip.files)
    .filter((name) => !zip.files[name].dir && COMIC_IMAGE.test(name) && !/(^|\/)(__MACOSX|\.)/.test(name))
    .sort(naturalSort);

export const imageMime = (name) => {
    const ext = String(name).toLowerCase().split('.').pop();
    return ext === 'png' ? 'image/png'
        : ext === 'webp' ? 'image/webp'
        : ext === 'gif' ? 'image/gif'
        : ext === 'avif' ? 'image/avif'
        : ext === 'bmp' ? 'image/bmp'
        : 'image/jpeg';
};

const isZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b;

/**
 * Un CBR a CBZ. Muchos «.cbr» son en realidad ZIP renombrados: esos pasan tal cual.
 *
 * @param {Blob} blob
 * @returns {Promise<Blob>}
 */
export const cbrToCbz = async (blob) => {
    const data = new Uint8Array(await blob.arrayBuffer());
    if (isZip(data)) return new Blob([data], { type: 'application/vnd.comicbook+zip' });
    // En la app de escritorio se hace en el proceso principal: el RAR en WebAssembly
    // necesita `new Function`, que la política de seguridad de la ventana bloquea.
    const bridge = typeof window !== 'undefined' ? getPlatformAPI() : null;
    if (bridge?.cbrToCbz) {
        const res = await bridge.cbrToCbz(data);
        if (!res?.ok) throw new Error(res?.msg || 'No se pudo abrir el CBR.');
        return new Blob([res.data], { type: 'application/vnd.comicbook+zip' });
    }
    const [{ createExtractorFromData }, wasmUrl] = await Promise.all([
        import('node-unrar-js'),
        import('node-unrar-js/esm/js/unrar.wasm?url').then((m) => m.default),
    ]);
    const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
    const extractor = await createExtractorFromData({ wasmBinary, data: data.buffer });
    const { files } = extractor.extract({ files: (header) => !header.flags.directory && COMIC_IMAGE.test(header.name) });
    const zip = new JSZip();
    let count = 0;
    for (const file of files) {
        if (!file.extraction) continue;
        zip.file(file.fileHeader.name.replace(/\\/g, '/'), file.extraction, { compression: 'STORE' });
        count += 1;
    }
    if (!count) throw new Error('El CBR no tiene imágenes.');
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.comicbook+zip' });
};

/** Primera página de un CBZ, como Blob, para hacer la portada. */
export const comicFirstPage = async (blob) => {
    const zip = await JSZip.loadAsync(blob);
    const [first] = comicPageNames(zip);
    if (!first) return null;
    const bytes = await zip.file(first).async('uint8array');
    return new Blob([bytes], { type: imageMime(first) });
};
