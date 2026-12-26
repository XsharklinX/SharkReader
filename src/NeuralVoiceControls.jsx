// Controles de la voz neuronal en el panel «Leer en voz alta» (EPUB y PDF):
// voz del libro con «Probar» (E3) y voz aparte para los diálogos (E4).
import React from 'react';
import { NEURAL_VOICES } from './ttsVoices';
import { voiceLang } from './ttsVoicePrefs';

const selectClass = 'w-full rounded-xl bg-black/5 dark:bg-white/5 px-2 py-2 text-xs font-medium outline-none border border-transparent focus:border-[var(--highlight)] transition';
const selectStyle = { color: 'var(--text-color)', backgroundColor: 'var(--surface-bg)' };

export default function NeuralVoiceControls({ prefs, reading, onChanged }) {
    const { voice, auto, setVoice, dialogueOn, setDialogueOn, dialogueVoice, setDialogueVoice, testVoice, stopTest, testing } = prefs;
    const dialogueChoices = NEURAL_VOICES.filter(v => voiceLang(v.id) === voiceLang(voice) && v.id !== voice);
    return (
        <div>
            <div className="flex gap-1.5 items-center">
                <select value={voice} aria-label="Voz de este libro"
                    onChange={e => { setVoice(e.target.value); onChanged?.('voice'); }}
                    className={selectClass} style={selectStyle}>
                    {NEURAL_VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
                <button type="button" disabled={reading}
                    onClick={() => (testing ? stopTest() : testVoice(voice))}
                    title={reading ? 'Pausa la lectura para probar otra voz' : 'Oír cómo suena esta voz'}
                    className="flex-none rounded-xl px-2.5 py-2 text-[11px] font-black transition bg-black/5 dark:bg-white/5 hover:opacity-100 disabled:opacity-40"
                    style={{ color: 'var(--text-color)' }}>
                    {testing ? '■ Parar' : '▶ Probar'}
                </button>
            </div>
            <p className="text-[10px] opacity-50 mt-1">
                {auto ? 'Elegida por el idioma del libro. Si la cambias, se queda en este libro.' : 'Voz de este libro.'}
            </p>

            <label className="mt-3 flex items-center gap-2 cursor-pointer select-none text-[11px] font-bold">
                <input type="checkbox" checked={dialogueOn}
                    onChange={e => { setDialogueOn(e.target.checked); onChanged?.('dialogue-on'); }}
                    className="h-4 w-4 accent-[var(--highlight)]" />
                Otra voz para los diálogos
            </label>
            {dialogueOn && (
                dialogueChoices.length ? (
                    <select value={dialogueVoice} aria-label="Voz de los diálogos"
                        onChange={e => { setDialogueVoice(e.target.value); onChanged?.('voice'); }}
                        className={`${selectClass} mt-1.5`} style={selectStyle}>
                        {!dialogueChoices.some(v => v.id === dialogueVoice) && <option value={dialogueVoice}>—</option>}
                        {dialogueChoices.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
                    </select>
                ) : (
                    <p className="text-[10px] opacity-50 mt-1">No hay otra voz en este idioma.</p>
                )
            )}
        </div>
    );
}
