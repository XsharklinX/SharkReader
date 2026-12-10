/**
 * CBR → CBZ en el proceso principal. node-unrar-js (Emscripten) usa `new Function`,
 * que la política de seguridad de la ventana no permite; aquí no hay esa política.
 */
const JSZip = require('jszip');

const COMIC_IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const MAX_BYTES = 1024 * 1024 * 1024;

async function cbrToCbzBuffer(bytes) {
    const data = Buffer.from(bytes);
    if (!data.length || data.length > MAX_BYTES) throw new Error('Tamaño no válido');
    if (data[0] === 0x50 && data[1] === 0x4b) return data; // ZIP con extensión .cbr
    // El código de Emscripten de node-unrar-js añade a `process` manejadores de
    // `uncaughtException` y `unhandledRejection` que vuelven a lanzar el error: con
    // ellos, cualquier fallo suelto del proceso principal cerraría la app. Se quitan
    // en cuanto acaba.
    const watched = ['uncaughtException', 'unhandledRejection'];
    const before = new Map(watched.map(ev => [ev, new Set(process.listeners(ev))]));
    let files;
    try {
        const { createExtractorFromData } = require('node-unrar-js');
        const extractor = await createExtractorFromData({ data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
        ({ files } = extractor.extract({ files: (header) => !header.flags.directory && COMIC_IMAGE.test(header.name) }));
        files = [...files];
    } finally {
        watched.forEach(ev => process.listeners(ev).forEach((fn) => {
            if (!before.get(ev).has(fn)) process.removeListener(ev, fn);
        }));
    }
    const zip = new JSZip();
    let count = 0;
    for (const file of files) {
        if (!file.extraction) continue;
        zip.file(file.fileHeader.name.replace(/\\/g, '/'), file.extraction, { compression: 'STORE' });
        count += 1;
    }
    if (!count) throw new Error('El CBR no tiene imágenes.');
    return zip.generateAsync({ type: 'nodebuffer' });
}

module.exports = { cbrToCbzBuffer };
