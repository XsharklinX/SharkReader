// E3/E4 — Voz del narrador por libro (según su idioma), voz de los diálogos y «Probar».
// Lo usan EpubReader y PdfReader. Los refs se actualizan en el acto (no en un efecto)
// porque al cambiar la voz el lector reinicia la lectura en ese mismo clic.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    detectTextLanguage, normalizeLang, pickBookVoice, saveBookVoice,
    pickDialogueVoice, saveDialogueVoice, sampleText,
} from '../ttsVoicePrefs';
import { getPlatformAPI } from '../platformBridge';

const readFlag = (key) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };

export function useNeuralVoicePrefs(bookId) {
    const [state, setState] = useState(() => {
        const picked = pickBookVoice({ bookId });
        return { ...picked, dialogueVoice: pickDialogueVoice({ bookId, narrator: picked.voice }) };
    });
    const [dialogueOn, setDialogueOnState] = useState(() => readFlag('sr_tts_dialogue_on'));
    const [testing, setTesting] = useState(false);
    const voiceRef = useRef(state.voice);
    const dialogueVoiceRef = useRef(state.dialogueVoice);
    const dialogueOnRef = useRef(dialogueOn);
    const langRef = useRef('');
    const detectedRef = useRef(false); // el idioma ya se dedujo del texto: manda sobre los metadatos
    const testAudioRef = useRef(null);

    const apply = useCallback((next) => {
        voiceRef.current = next.voice;
        dialogueVoiceRef.current = next.dialogueVoice;
        setState(next);
    }, []);

    const adoptLang = useCallback((lang) => {
        if (!lang || lang === langRef.current) return;
        langRef.current = lang;
        const picked = pickBookVoice({ bookId, bookLang: lang });
        apply({ ...picked, dialogueVoice: pickDialogueVoice({ bookId, narrator: picked.voice }) });
    }, [bookId, apply]);

    /** Idioma de los metadatos del libro: si la voz no la eligió el usuario, se ajusta. */
    const applyBookLang = useCallback((tag) => {
        if (detectedRef.current) return;
        adoptLang(normalizeLang(tag));
    }, [adoptLang]);

    /**
     * Idioma deducido del texto que se va a leer. Manda sobre los metadatos, que a
     * menudo vienen mal (muchos EPUB en español dicen «en»). Solo la primera vez.
     */
    const ensureLangFromText = useCallback((text) => {
        if (detectedRef.current) return;
        const lang = detectTextLanguage(text);
        if (!lang) return;
        detectedRef.current = true;
        adoptLang(lang);
    }, [adoptLang]);

    const setVoice = useCallback((voice) => {
        saveBookVoice(bookId, voice);
        apply({ voice, auto: false, dialogueVoice: pickDialogueVoice({ bookId, narrator: voice }) });
    }, [bookId, apply]);

    const setDialogueVoice = useCallback((voice) => {
        saveDialogueVoice(bookId, voice);
        dialogueVoiceRef.current = voice;
        setState(s => ({ ...s, dialogueVoice: voice }));
    }, [bookId]);

    const setDialogueOn = useCallback((on) => {
        dialogueOnRef.current = !!on;
        setDialogueOnState(!!on);
        try { localStorage.setItem('sr_tts_dialogue_on', on ? '1' : '0'); } catch (_) {}
    }, []);

    const stopTest = useCallback(() => {
        try { testAudioRef.current?.pause(); } catch (_) {}
        testAudioRef.current = null;
        setTesting(false);
    }, []);

    /** «Probar»: una frase corta con esa voz. Devuelve false si no se pudo (sin internet). */
    const testVoice = useCallback(async (voice) => {
        if (!getPlatformAPI()?.synthesizeNeuralTts) return false;
        stopTest();
        setTesting(true);
        try {
            const res = await getPlatformAPI().synthesizeNeuralTts({ text: sampleText(voice), voice, rate: '+0%' });
            const audioData = res?.audio || res;
            if (!audioData || !audioData.byteLength && !audioData.length) { setTesting(false); return false; }
            const url = URL.createObjectURL(new Blob([audioData], { type: 'audio/mpeg' }));
            const audio = new Audio(url);
            testAudioRef.current = audio;
            const done = () => { URL.revokeObjectURL(url); if (testAudioRef.current === audio) { testAudioRef.current = null; setTesting(false); } };
            audio.onended = done;
            audio.onerror = done;
            await audio.play();
            return true;
        } catch (_) {
            setTesting(false);
            return false;
        }
    }, [stopTest]);

    useEffect(() => () => { try { testAudioRef.current?.pause(); } catch (_) {} }, []);

    return {
        voice: state.voice, auto: state.auto, setVoice, voiceRef,
        dialogueOn, setDialogueOn, dialogueOnRef,
        dialogueVoice: state.dialogueVoice, setDialogueVoice, dialogueVoiceRef,
        applyBookLang, ensureLangFromText, testVoice, stopTest, testing,
    };
}

export default useNeuralVoicePrefs;
