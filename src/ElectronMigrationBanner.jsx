import React, { useEffect, useState } from 'react';
import { getPlatformAPI, isTauri } from './platformBridge';

const DISMISS_KEY = 'sr_electron_migration_dismissed';

export default function ElectronMigrationBanner({ booksCount, onOpenImport }) {
    const [legacyInfo, setLegacyInfo] = useState(null);

    useEffect(() => {
        if (!isTauri() || booksCount > 0) return;
        try {
            if (localStorage.getItem(DISMISS_KEY) === '1') return;
        } catch (_) {}

        let active = true;
        getPlatformAPI()?.checkElectronMigration?.()
            .then((res) => {
                if (active && res?.hasLegacyElectronData) {
                    setLegacyInfo(res);
                }
            })
            .catch(() => {});
        return () => { active = false; };
    }, [booksCount]);

    if (!legacyInfo || booksCount > 0) return null;

    const dismiss = () => {
        try { localStorage.setItem(DISMISS_KEY, '1'); } catch (_) {}
        setLegacyInfo(null);
    };

    return (
        <div
            role="status"
            className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs shadow-sm fade-in"
            style={{
                backgroundColor: 'color-mix(in srgb, var(--highlight) 10%, var(--surface-bg))',
                borderColor: 'color-mix(in srgb, var(--highlight) 35%, transparent)',
            }}
        >
            <div className="min-w-0 flex-1">
                <p className="font-black text-sm">Detectamos tu biblioteca anterior de SharkReader 3.x</p>
                <p className="opacity-75 mt-0.5">
                    SharkReader 4.0 usa el motor ligero Tauri. Si hiciste un backup JSON/ZIP en la 3.x, puedes importarlo aquí en un clic.
                </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
                <button
                    type="button"
                    onClick={onOpenImport}
                    className="rounded-xl px-3.5 py-2 font-black text-white transition hover:opacity-90"
                    style={{ backgroundColor: 'var(--highlight)' }}
                >
                    Importar backup
                </button>
                <button
                    type="button"
                    onClick={dismiss}
                    className="rounded-xl bg-black/5 px-3 py-2 font-bold opacity-70 transition hover:opacity-100 dark:bg-white/5"
                >
                    Ahora no
                </button>
            </div>
        </div>
    );
}
