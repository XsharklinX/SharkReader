import React, { useEffect, useState } from 'react';
import { getPlatformAPI } from './platformBridge';

/**
 * Ajustes → Datos → «Móvil en la red de casa».
 *
 * Enciende el servidor de `lanSync.js` y enseña la dirección que hay que
 * escribir una vez en el móvil (Ajustes → Sincronización → SharkReader en el
 * ordenador). Después se ponen al día solos cada vez que el móvil abre la app,
 * abre un libro o lo cierra, con las dos apps en la misma wifi.
 */
export default function LanSyncSection() {
    const api = typeof window !== 'undefined' ? getPlatformAPI() : null;
    const [info, setInfo] = useState(null);
    const [copiado, setCopiado] = useState(false);
    const [fallo, setFallo] = useState('');

    useEffect(() => {
        api?.lanSyncInfo?.().then(setInfo).catch(() => {});
    }, [api]);

    if (!api?.lanSyncInfo) return null;

    const activar = async (activo) => {
        setFallo('');
        try {
            const next = await api.lanSyncSet(activo);
            setInfo(next);
            if (next?.error === 'puerto') setFallo('No se pudo abrir la conexión: los puertos 47321–47331 están ocupados o bloqueados por el cortafuegos.');
        } catch {
            setFallo('No se pudo cambiar. Vuelve a intentarlo.');
        }
    };
    const copiar = async () => {
        try {
            await navigator.clipboard.writeText(info.direccion);
            setCopiado(true);
            setTimeout(() => setCopiado(false), 1800);
        } catch { /* sin portapapeles: la dirección se puede seleccionar a mano */ }
    };

    return (
        <section>
            <label className="mb-1 block pl-1 text-xs font-black uppercase tracking-widest opacity-50">Móvil en la red de casa</label>
            <p className="mb-3 px-1 text-xs opacity-50">
                SharkReader para Android se pone al día con este ordenador por tu wifi: por dónde vas, subrayados y notas,
                en los dos sentidos. Sin cuenta y sin nube.
            </p>

            {info?.activo ? (
                <div className="space-y-2">
                    {info.direccion ? (
                        <div className="rounded-xl border border-green-500/30 bg-green-500/10 px-4 py-3">
                            <p className="mb-1 text-xs opacity-60">En el móvil: Ajustes → Sincronización → SharkReader en el ordenador, y escribe:</p>
                            <div className="flex items-center gap-2">
                                <span className="flex-1 select-all font-mono text-base font-bold" style={{ color: 'var(--highlight)' }}>{info.direccion}</span>
                                <button onClick={copiar} className="rounded-lg bg-black/5 px-3 py-1.5 text-xs font-bold dark:bg-white/10">
                                    {copiado ? 'Copiada' : 'Copiar'}
                                </button>
                            </div>
                        </div>
                    ) : (
                        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
                            Este equipo no está conectado a una red local. Conéctalo a la misma wifi que el móvil.
                        </p>
                    )}
                    <p className="px-1 text-xs opacity-50">
                        La primera vez, Windows puede preguntar si SharkReader puede usar la red: elige «Redes privadas».
                    </p>
                    <div className="flex gap-2">
                        <button onClick={() => activar(false)} className="flex-1 rounded-xl bg-black/5 py-2.5 text-sm font-bold transition hover:opacity-80 dark:bg-white/5">
                            Apagar
                        </button>
                        <button
                            onClick={async () => setInfo(await api.lanSyncNewKey())}
                            className="flex-1 rounded-xl bg-black/5 py-2.5 text-sm font-bold transition hover:opacity-80 dark:bg-white/5"
                            title="La dirección anterior deja de funcionar y habrá que volver a emparejar el móvil"
                        >
                            Clave nueva
                        </button>
                    </div>
                </div>
            ) : (
                <button
                    onClick={() => activar(true)}
                    className="w-full rounded-xl py-2.5 text-sm font-bold text-white transition hover:brightness-110"
                    style={{ backgroundColor: 'var(--highlight)' }}
                >
                    Encender
                </button>
            )}
            {fallo && <p className="mt-2 px-1 text-xs font-bold text-red-500">{fallo}</p>}
        </section>
    );
}
