import { describe, it, expect } from 'vitest';
import { cambiosDesdeFusion } from './useLanSync';
import { mergeBackupData, buildPortableBackup } from '../backupMerge';

const copia = (books) => buildPortableBackup({
    books, deletedBooks: {}, categories: [], collections: [], stats: {}, user: {}, workshop: {}, achievements: {}, settingsUpdatedAt: 0,
});

describe('cambiosDesdeFusion', () => {
    it('trae del móvil la posición más reciente', () => {
        const aqui = { id: 'a', originalTitle: 'Dune', originalAuthor: 'F', type: 'epub', progress: 10, lastLocation: 'cfi-a', progressUpdatedAt: 1000, sourcePath: 'C:\\dune.epub' };
        const movil = { ...aqui, progress: 42, lastLocation: 'cfi-b', progressUpdatedAt: 9000, sourcePath: '/data/a.epub' };
        const fusion = mergeBackupData(copia([aqui]), copia([movil]));
        const cambios = cambiosDesdeFusion(aqui, fusion.books[0]);
        expect(cambios).toMatchObject({ progress: 42, lastLocation: 'cfi-b' });
        // La ruta del fichero nunca viene del otro dispositivo.
        expect(cambios.sourcePath).toBeUndefined();
    });

    it('si lo último fue aquí, no se cambia nada', () => {
        const aqui = { id: 'a', originalTitle: 'Dune', originalAuthor: 'F', type: 'epub', progress: 60, lastLocation: 'cfi-c', progressUpdatedAt: 9000 };
        const movil = { ...aqui, progress: 42, lastLocation: 'cfi-b', progressUpdatedAt: 1000 };
        const fusion = mergeBackupData(copia([aqui]), copia([movil]));
        expect(cambiosDesdeFusion(aqui, fusion.books[0])).toBeNull();
    });

    it('no toca título ni portada', () => {
        const aqui = { id: 'a', originalTitle: 'Dune', customCover: 'data:x', progress: 1, progressUpdatedAt: 1 };
        const cambios = cambiosDesdeFusion(aqui, { ...aqui, originalTitle: 'Otro', customCover: null, progress: 2 });
        expect(cambios).toEqual({ progress: 2 });
    });
});
