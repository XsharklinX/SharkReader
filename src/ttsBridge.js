// E2 — Puente entre la lectura en voz alta (vive dentro del lector) y el mini
// reproductor de la biblioteca. El lector publica su estado y deja sus
// controles; quien quiera (App, MiniPlayer) se suscribe.
import { useSyncExternalStore } from 'react';

const IDLE = Object.freeze({ status: 'idle', bookId: null, bookName: '', author: '', chapter: '', coverUrl: null, voiceLabel: '', rate: 1 });

let state = IDLE;
let controller = null;
const listeners = new Set();

function emit() { listeners.forEach(fn => { try { fn(); } catch (_) {} }); }

export const ttsBridge = {
    get: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    publish(partial) {
        const next = { ...state, ...partial };
        const changed = Object.keys(next).some(k => next[k] !== state[k]);
        if (!changed) return;
        state = next;
        emit();
    },
    /** El lector que deja de leer (o se desmonta) limpia solo si es el suyo. */
    clear(bookId) {
        if (bookId && state.bookId && state.bookId !== bookId) return;
        controller = null;
        if (state !== IDLE) { state = IDLE; emit(); }
    },
    setController(bookId, ctrl) { if (!state.bookId || state.bookId === bookId) controller = ctrl; },
    control(action) {
        const fn = controller?.[action];
        if (typeof fn === 'function') fn();
    },
};

export function useTtsBridge() {
    return useSyncExternalStore(ttsBridge.subscribe, ttsBridge.get, ttsBridge.get);
}
