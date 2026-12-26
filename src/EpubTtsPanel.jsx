import React from 'react';
import NeuralVoiceControls from './NeuralVoiceControls';

export default function EpubTtsPanel({
    dock,
    ttsStatus,
    savedTtsCfi,
    ttsRate,
    setTtsRate,
    ttsEngine,
    setTtsEngine,
    ttsVoiceURI,
    setTtsVoiceURI,
    ttsVoices,
    voiceList,
    voicePrefs,
    onStart,
    onResumeFromSaved,
    onPause,
    onResume,
    onStop,
    onRestartFromCurrent,
    onVoicePrefsChanged,
}) {
    return (
        <div className={dock ? 'dock-popup active' : 'topbar-popup active'} style={{ minWidth: '240px' }} onWheel={e => e.stopPropagation()}>
            <p className="text-[10px] font-black uppercase opacity-50 tracking-widest mb-3">Leer en voz alta</p>
            {ttsStatus === 'idle' && savedTtsCfi && (
                <button onClick={onResumeFromSaved}
                    className="w-full mb-2 py-2 rounded-xl font-bold text-sm transition border"
                    style={{ borderColor: 'var(--highlight)', color: 'var(--highlight)' }}>
                    ⏵ Continuar escucha donde la dejaste
                </button>
            )}
            <div className="flex gap-1.5 mb-3">
                {ttsStatus === 'idle' && (
                    <button onClick={onStart}
                        className="flex-1 py-2 rounded-xl font-bold text-sm text-white transition"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        ▶ Leer desde esta página
                    </button>
                )}
                {ttsStatus === 'playing' && (
                    <button onClick={onPause}
                        className="flex-1 py-2 rounded-xl font-bold text-sm bg-black/10 dark:bg-white/10 transition hover:opacity-80">
                        ⏸ Pausar
                    </button>
                )}
                {ttsStatus === 'paused' && (
                    <button onClick={onResume}
                        className="flex-1 py-2 rounded-xl font-bold text-sm text-white transition"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        ▶ Continuar
                    </button>
                )}
                {ttsStatus !== 'idle' && (
                    <button onClick={onStop}
                        className="px-3 py-2 rounded-xl font-bold text-sm bg-red-500/15 text-red-500 transition hover:bg-red-500/25">
                        ■
                    </button>
                )}
            </div>
            <p className="text-[9px] font-black uppercase opacity-40 tracking-widest mb-1">Velocidad</p>
            <div className="flex items-center gap-2 mb-3">
                <span className="text-xs opacity-50">🐢</span>
                <input type="range" min="0.5" max="2" step="0.1" value={ttsRate}
                    onChange={e => { setTtsRate(parseFloat(e.target.value)); }}
                    onMouseUp={() => { if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className="flex-1 accent-[var(--highlight)]" />
                <span className="text-xs opacity-50">🐇</span>
                <span className="text-xs font-black opacity-70 min-w-[32px] text-right">{ttsRate.toFixed(1)}×</span>
            </div>
            <p className="text-[9px] font-black uppercase opacity-40 tracking-widest mb-1">Motor de voz</p>
            <div className="flex gap-1 mb-3">
                <button onClick={() => { setTtsEngine('neural'); if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-black transition ${ttsEngine === 'neural' ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-60 hover:opacity-100'}`}>
                    ✨ Neural
                </button>
                <button onClick={() => { setTtsEngine('system'); if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-black transition ${ttsEngine === 'system' ? 'bg-[var(--highlight)] text-white' : 'bg-black/5 dark:bg-white/5 opacity-60 hover:opacity-100'}`}>
                    💻 Sistema
                </button>
            </div>
            <p className="text-[9px] font-black uppercase opacity-40 tracking-widest mb-1">Voz</p>
            {ttsEngine === 'neural' ? (
                <NeuralVoiceControls prefs={voicePrefs} reading={ttsStatus === 'playing'} onChanged={onVoicePrefsChanged} />
            ) : (
                <select
                    value={ttsVoiceURI}
                    onChange={e => { setTtsVoiceURI(e.target.value); if (ttsStatus === 'playing') onRestartFromCurrent(); }}
                    className="w-full rounded-xl bg-black/5 dark:bg-white/5 px-2 py-2 text-xs font-medium outline-none border border-transparent focus:border-[var(--highlight)] transition"
                    style={{ color: 'var(--text-color)', backgroundColor: 'var(--surface-bg)' }}>
                    <option value="">Voz del sistema (auto)</option>
                    {voiceList.map(v => (
                        <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>
                    ))}
                </select>
            )}
            {ttsEngine === 'system' && ttsVoices.length === 0 && (
                <p className="mt-2 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[10px] font-bold text-amber-500">
                    ⚠ No se encontraron voces instaladas en el sistema. Prueba el motor Neural, o instala voces desde la configuración de idioma de Windows.
                </p>
            )}
            <p className="text-[9px] opacity-40 mt-2 leading-relaxed">
                {ttsEngine === 'neural'
                    ? 'Voces neuronales de alta calidad (requieren internet). Si falla la conexión, sigue con la voz del sistema.'
                    : `Voces instaladas en Windows (funcionan sin internet)${ttsVoices.length > 0 ? ` — ${ttsVoices.length} disponibles` : ''}.`}
                {' '}Empieza en lo visible, sombrea el párrafo actual y pasa de página sola. Toca cualquier párrafo mientras lee para saltar ahí.
            </p>
        </div>
    );
}
