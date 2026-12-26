import { useEffect, useRef } from 'react';
import { buildPortableBackup, mergeBackupData } from '../backupMerge';
import { validateBackupData } from '../backupValidation';
import { migrateBackupToLatest } from '../backupMigrations';
import { stripBookAssetsForSync } from '../bookModel';
import { getPlatformAPI } from '../platformBridge';

/**
 * Lo que el móvil pide por la red de casa. Ver `lanSync.js` en la raíz.
 *
 * ## Lo que se aplica
 *
 * Solo lo de leer: posición, progreso, minutos, terminado y anotaciones. Es lo
 * que cambia al leer en el móvil y lo que hace falta para seguir aquí. Título,
 * portada o colecciones no se tocan desde el móvil: allí se editan poco y aquí
 * es donde se ordena la biblioteca.
 *
 * Lo que no estaba en la sincronización por carpeta y WebDAV: aquellas solo
 * **escribían** el fichero, fusionando lo remoto en lo que escribían, pero nunca
 * aplicaban a esta biblioteca lo que llegaba de otro dispositivo.
 */

const CAMPOS_DE_LECTURA = [
    'progress', 'lastLocation', 'lastReadDate', 'progressUpdatedAt', 'readingMinutes',
    'isFinished', 'dateStarted', 'dateFinished', 'bookmarks', 'annotationsUpdatedAt',
];

/**
 * Vacío es vacío: la fusión rellena los campos que faltan con `0`, `null`,
 * `false` o `[]`, y un libro que nunca se abrió no ha «cambiado» porque su
 * `lastReadDate` pase de no existir a valer cero.
 */
const normalizar = (valor) => {
    if (valor === undefined || valor === null || valor === 0 || valor === false || valor === '') return null;
    if (Array.isArray(valor) && valor.length === 0) return null;
    return valor;
};

const igual = (a, b) => JSON.stringify(normalizar(a)) === JSON.stringify(normalizar(b));

/**
 * Los cambios que hay que hacer en un libro para dejarlo como la fusión.
 *
 * @returns {Object|null} `null` si no hay nada que cambiar
 */
export const cambiosDesdeFusion = (libro, fusionado) => {
    if (!libro || !fusionado) return null;
    const cambios = {};
    for (const campo of CAMPOS_DE_LECTURA) {
        if (fusionado[campo] === undefined) continue;
        if (!igual(libro[campo], fusionado[campo])) cambios[campo] = fusionado[campo];
    }
    // Solo marcas de tiempo no es un cambio: la fusión pone «ahora» cuando
    // ninguno de los dos lados tenía la marca, sin que se haya leído nada.
    const reales = Object.keys(cambios).filter((campo) => !campo.endsWith('UpdatedAt'));
    return reales.length ? cambios : null;
};

/** El backup portable de esta biblioteca, sin portadas: viaja por la wifi. */
const copiaLocal = ({ books, deletedBookTombstones, stats, achievements }) => buildPortableBackup({
    books: books.filter((book) => !book.loading).map(stripBookAssetsForSync),
    deletedBooks: deletedBookTombstones,
    categories: [],
    collections: undefined,
    stats,
    user: {},
    workshop: undefined,
    achievements,
    settingsUpdatedAt: 0,
});

/**
 * @param {Object} estado
 * @param {Object[]} estado.books
 * @param {Function} estado.setBooks
 * @param {Object} estado.deletedBookTombstones
 * @param {Object} estado.stats
 * @param {Object} estado.achievements
 */
export function useLanSync(estado) {
    const ref = useRef(estado);
    ref.current = estado;

    useEffect(() => {
        const api = typeof window !== 'undefined' ? getPlatformAPI() : null;
        if (!api?.onLanSyncRequest) return undefined;

        const suscripcion = api.onLanSyncRequest(async ({ id, tipo, cuerpo }) => {
            try {
                const local = copiaLocal(ref.current);

                if (tipo === 'leer') {
                    await api.lanSyncRespond(id, { contenido: JSON.stringify(local) });
                    return;
                }

                if (tipo === 'escribir') {
                    const { backup } = validateBackupData(migrateBackupToLatest(JSON.parse(cuerpo)));
                    const fusion = mergeBackupData(local, backup);
                    const porId = new Map(fusion.books.map((libro) => [libro.id, libro]));

                    const cambios = new Map();
                    for (const libro of ref.current.books) {
                        const c = cambiosDesdeFusion(libro, porId.get(libro.id));
                        if (c) cambios.set(libro.id, c);
                    }
                    if (cambios.size) {
                        ref.current.setBooks((anteriores) => anteriores.map((libro) => (
                            cambios.has(libro.id) ? { ...libro, ...cambios.get(libro.id), updatedAt: Date.now() } : libro
                        )));
                    }
                    await api.lanSyncRespond(id, { aplicados: cambios.size });
                    return;
                }

                await api.lanSyncRespond(id, { error: `Petición desconocida: ${tipo}` });
            } catch (error) {
                api.lanSyncRespond(id, { error: error?.message || 'Error' }).catch(() => {});
            }
        });

        return () => api.offLanSyncRequest?.(suscripcion);
    }, []);
}
