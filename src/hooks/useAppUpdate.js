// Actualizaciones de la app (electron-updater + versiones de GitHub).
// El proceso principal recuerda el último estado, así que da igual cuándo se
// monte quien lo enseña (el aviso de la biblioteca o Ajustes).
import { useCallback, useEffect, useState } from 'react';
import { getPlatformAPI } from '../platformBridge';

const IDLE = { status: 'idle', info: null, portable: false, checkedAt: null };

export function useAppUpdate() {
    const api = typeof window !== 'undefined' ? getPlatformAPI() : null;
    const [state, setState] = useState(IDLE);

    useEffect(() => {
        if (!api?.onUpdateStatus) return undefined;
        let alive = true;
        api.getUpdateStatus?.().then((s) => { if (alive && s) setState(prev => (prev.status === 'idle' ? s : prev)); }).catch(() => {});
        const sub = api.onUpdateStatus((payload) => { if (alive) setState(payload || IDLE); });
        return () => { alive = false; api.offUpdateStatus?.(sub); };
    }, [api]);

    const check = useCallback(() => {
        if (!api?.checkForUpdates) return;
        setState(prev => ({ ...prev, status: 'checking' }));
        api.checkForUpdates().catch(() => {});
    }, [api]);
    const install = useCallback(() => { api?.quitAndInstallUpdate?.(); }, [api]);
    const openPage = useCallback(() => { api?.openUpdatePage?.(); }, [api]);

    return { ...state, supported: !!api?.checkForUpdates, check, install, openPage };
}
