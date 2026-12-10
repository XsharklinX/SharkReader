import React, { useEffect, useState } from 'react';

// B5 · Ajustes › Datos: la carpeta de la biblioteca (o la de Calibre).
const sinceLabel = (ts) => {
    if (!ts) return 'aún no mirada';
    const minutes = Math.round((Date.now() - ts) / 60000);
    if (minutes < 1) return 'mirada ahora mismo';
    if (minutes < 60) return `mirada hace ${minutes} min`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `mirada hace ${hours} h`;
    const days = Math.round(hours / 24);
    return `mirada hace ${days} ${days === 1 ? 'día' : 'días'}`;
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function LibraryFolderSection({ linkedLibrary }) {
    const [calibrePath, setCalibrePath] = useState(null);
    const folder = linkedLibrary?.folder || null;
    const findCalibre = linkedLibrary?.findCalibre;

    useEffect(() => {
        if (folder || !findCalibre) return;
        let alive = true;
        findCalibre().then(found => { if (alive) setCalibrePath(found || null); });
        return () => { alive = false; };
    }, [folder, findCalibre]);

    if (!linkedLibrary?.hasBridge) return null;
    const { syncing, migrating, linkedCount, storedCount, missingCount } = linkedLibrary;
    const busy = !!syncing || !!migrating;

    return (
        <section className="rounded-2xl border border-white/5 bg-black/5 p-4 dark:bg-white/[0.03]" data-testid="library-folder">
            <label className="mb-1 block text-xs font-black uppercase tracking-widest opacity-50">Tu biblioteca en el disco</label>
            <p className="mb-3 text-xs opacity-60">
                Los libros se quedan en una carpeta tuya y la app los lee de allí, sin guardar otra copia.
                Si es una biblioteca de Calibre, se usan su título, autor, serie y portada.
            </p>

            {!folder && (
                <>
                    {calibrePath && (
                        <div className="mb-3 rounded-xl border border-[var(--highlight)]/30 bg-[var(--highlight)]/10 px-4 py-3">
                            <p className="text-xs font-bold">Tienes una biblioteca de Calibre</p>
                            <p className="mt-0.5 truncate font-mono text-[11px] opacity-70" title={calibrePath}>{calibrePath}</p>
                            <button onClick={() => linkedLibrary.linkFolder(calibrePath)} disabled={busy}
                                className="mt-2 rounded-lg bg-[var(--highlight)] px-3 py-1.5 text-xs font-black text-white transition hover:brightness-110 disabled:opacity-50">
                                Usarla
                            </button>
                        </div>
                    )}
                    <button onClick={linkedLibrary.chooseFolder} disabled={busy}
                        className="w-full rounded-xl py-2.5 text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-50"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        {syncing ? 'Mirando la carpeta…' : 'Elegir carpeta'}
                    </button>
                </>
            )}

            {folder && (
                <>
                    <div className="mb-3 rounded-xl border border-white/10 bg-black/5 px-4 py-3 dark:bg-white/[0.04]">
                        <div className="flex items-center gap-2">
                            <span className="flex-1 truncate font-mono text-xs opacity-80" title={folder.path}>{folder.path}</span>
                            {folder.isCalibre && <span className="rounded-md bg-[var(--highlight)]/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[var(--highlight)]">Calibre</span>}
                        </div>
                        <p className="mt-1 text-[11px] opacity-60">
                            {plural(linkedCount, 'libro', 'libros')} en tu biblioteca
                            {missingCount > 0 && <span className="text-amber-500"> · {missingCount} no {missingCount === 1 ? 'está' : 'están'} en la carpeta</span>}
                            {' · '}{syncing ? 'mirando ahora…' : sinceLabel(folder.lastScan)}
                        </p>
                    </div>
                    <div className="flex gap-2">
                        <button onClick={linkedLibrary.rescan} disabled={busy}
                            className="flex-1 rounded-xl bg-[var(--highlight)] py-2.5 text-sm font-black text-white transition hover:brightness-110 disabled:opacity-50">
                            {syncing ? 'Mirando…' : 'Volver a mirar'}
                        </button>
                        <button onClick={linkedLibrary.chooseFolder} disabled={busy}
                            className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-bold transition hover:bg-white/5 disabled:opacity-50">
                            Cambiar
                        </button>
                    </div>
                    <p className="mt-3 text-xs opacity-60">
                        {folder.isCalibre
                            ? 'Los libros se añaden y se editan desde Calibre; aquí aparecen al volver a mirar o al abrir la app.'
                            : 'Lo que importes a partir de ahora se copia a esta carpeta.'}
                        {' '}El backup completo no incluye estos archivos: ya están en tu disco.
                    </p>
                    {!folder.isCalibre && storedCount > 0 && (
                        <div className="mt-3 rounded-xl border border-white/10 px-4 py-3">
                            <p className="text-xs">
                                {plural(storedCount, 'libro sigue guardado', 'libros siguen guardados')} dentro de la app.
                            </p>
                            <button onClick={linkedLibrary.migrateStoredBooks} disabled={busy}
                                className="mt-2 rounded-lg border border-[var(--highlight)]/40 bg-[var(--highlight)]/10 px-3 py-1.5 text-xs font-black text-[var(--highlight)] transition hover:bg-[var(--highlight)]/20 disabled:opacity-50">
                                {migrating ? `Pasando ${migrating.done} de ${migrating.total}…` : 'Pasarlos a la carpeta'}
                            </button>
                        </div>
                    )}
                    <button onClick={linkedLibrary.stopUsingFolder} disabled={busy}
                        className="mt-3 text-xs font-bold text-red-500 opacity-70 transition hover:opacity-100 disabled:opacity-30">
                        Dejar de usar la carpeta
                    </button>
                </>
            )}
        </section>
    );
}
