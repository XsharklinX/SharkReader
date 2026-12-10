import React, { useState } from 'react';
import { useAppUpdate } from './hooks/useAppUpdate';

// Aviso de versión nueva en la biblioteca: se descarga sola y se instala con un
// botón (o al cerrar la app). En la versión portable, abre la página de descarga.
export default function UpdateBanner() {
    const update = useAppUpdate();
    const [dismissed, setDismissed] = useState(null);
    const { status, info, portable } = update;
    const version = info?.version || '';
    const show = (status === 'downloaded' || status === 'downloading' || (status === 'available' && portable))
        && dismissed !== `${status}:${version}`;
    if (!show) return null;

    const pct = info?.percent != null ? Math.max(0, Math.min(100, Math.round(info.percent))) : null;
    const notes = String(info?.notes || '').trim();
    const dismiss = () => setDismissed(`${status}:${version}`);

    return (
        <div role="status" aria-live="polite" data-testid="update-banner"
            className="fixed right-4 top-[76px] z-[60] w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl border p-4 shadow-2xl backdrop-blur-xl fade-in"
            style={{ backgroundColor: 'var(--surface-bg)', color: 'var(--text-color)', borderColor: 'var(--border-color)' }}>
            <p className="text-[10px] font-black uppercase tracking-widest text-[var(--highlight)]">
                {status === 'downloading' ? 'Actualización' : 'Versión nueva'}
            </p>
            <p className="mt-1 text-sm font-black">
                {status === 'downloading' && `Descargando SharkReader ${version}…`}
                {status === 'downloaded' && `SharkReader ${version} está lista`}
                {status === 'available' && `SharkReader ${version} ya está disponible`}
            </p>
            {status === 'downloading' && (
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div className="h-full rounded-full bg-[var(--highlight)] transition-all duration-500" style={{ width: `${pct ?? 3}%` }} />
                </div>
            )}
            {status === 'downloaded' && (
                <p className="mt-1 text-xs opacity-60">Se instala al reiniciar; tus libros y tu avance se quedan como están.</p>
            )}
            {status === 'available' && (
                <p className="mt-1 text-xs opacity-60">Esta es la versión portable: descarga la nueva y sustituye el archivo.</p>
            )}
            {notes && status !== 'downloading' && (
                <p className="mt-2 max-h-24 overflow-y-auto whitespace-pre-line text-xs opacity-75">{notes}</p>
            )}
            <div className="mt-3 flex gap-2">
                {status === 'downloaded' && (
                    <button onClick={update.install}
                        className="flex-1 rounded-xl bg-[var(--highlight)] py-2 text-sm font-black text-white transition hover:brightness-110">
                        Reiniciar y actualizar
                    </button>
                )}
                {status === 'available' && (
                    <button onClick={update.openPage}
                        className="flex-1 rounded-xl bg-[var(--highlight)] py-2 text-sm font-black text-white transition hover:brightness-110">
                        Descargar
                    </button>
                )}
                <button onClick={dismiss}
                    className={`${status === 'downloading' ? 'flex-1' : ''} rounded-xl border px-4 py-2 text-sm font-bold transition hover:bg-black/5 dark:hover:bg-white/5`}
                    style={{ borderColor: 'var(--border-color)' }}>
                    {status === 'downloaded' ? 'Al cerrar la app' : status === 'downloading' ? 'Ocultar' : 'Más tarde'}
                </button>
            </div>
        </div>
    );
}
