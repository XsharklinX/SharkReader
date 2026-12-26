// E3 — Cada libro con la voz de su idioma, y E4 — voz de los diálogos.
//
// Orden para elegir la voz del narrador de un libro:
//  1. la que elegiste tú en ese libro (sr_tts_book_voice_<id>);
//  2. si se sabe el idioma del libro, la última que elegiste para ese idioma
//     (sr_tts_lang_voice_<idioma>) o, si nunca elegiste, la primera de ese idioma;
//  3. la voz general de siempre (sr_tts_neural_voice).
// En 2, la voz es «automática» y el panel lo dice.

import { NEURAL_VOICES } from './ttsVoices';

export const DEFAULT_VOICE = 'es-ES-ElviraNeural';
const isVoice = (id) => NEURAL_VOICES.some(v => v.id === id);
export const voiceLang = (id) => String(id || '').slice(0, 2).toLowerCase();
export const normalizeLang = (tag) => {
    const l = String(tag || '').trim().slice(0, 2).toLowerCase();
    return /^[a-z]{2}$/.test(l) ? l : '';
};

const read = (storage, key) => { try { return storage?.getItem(key) || ''; } catch { return ''; } };
const write = (storage, key, value) => { try { storage?.setItem(key, value); } catch (_) {} };

// Palabras muy frecuentes de cada idioma: bastan unas frases para acertar.
const STOPWORDS = {
    es: ['el', 'la', 'los', 'las', 'que', 'de', 'y', 'en', 'un', 'una', 'por', 'con', 'no', 'se', 'su', 'para', 'es', 'del', 'al', 'lo', 'como', 'más', 'pero'],
    en: ['the', 'and', 'of', 'to', 'a', 'in', 'is', 'that', 'it', 'was', 'he', 'for', 'with', 'as', 'his', 'on', 'be', 'at', 'by', 'had', 'not', 'she', 'you'],
    fr: ['le', 'la', 'les', 'et', 'des', 'un', 'une', 'est', 'que', 'dans', 'pas', 'pour', 'qui', 'sur', 'au', 'il', 'elle', 'ne', 'du', 'avec'],
    de: ['der', 'die', 'und', 'das', 'ist', 'nicht', 'ein', 'eine', 'zu', 'den', 'mit', 'sich', 'auf', 'ich', 'er', 'sie', 'es', 'dem', 'auch', 'von'],
    it: ['il', 'di', 'che', 'e', 'la', 'un', 'una', 'per', 'non', 'sono', 'con', 'del', 'della', 'gli', 'le', 'ma', 'si', 'come', 'anche', 'nel'],
    pt: ['o', 'a', 'os', 'as', 'que', 'de', 'e', 'do', 'da', 'em', 'um', 'uma', 'não', 'para', 'com', 'por', 'mais', 'se', 'ao', 'dos'],
};

/** Idioma probable de un texto ('es', 'en'…) o '' si hay muy poco texto para saberlo. */
export function detectTextLanguage(text) {
    const words = String(text || '').toLowerCase().match(/[\p{L}]+/gu) || [];
    if (words.length < 12) return '';
    const counts = {};
    words.slice(0, 600).forEach(w => {
        for (const [lang, list] of Object.entries(STOPWORDS)) if (list.includes(w)) counts[lang] = (counts[lang] || 0) + 1;
    });
    const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (!ranked.length || ranked[0][1] < 4) return '';
    if (ranked[1] && ranked[0][1] < ranked[1][1] * 1.3) return '';
    return ranked[0][0];
}

/** Voz del narrador para un libro: { voice, auto }. */
export function pickBookVoice({ bookId, bookLang, storage = globalThis.localStorage } = {}) {
    const saved = read(storage, `sr_tts_book_voice_${bookId}`);
    if (bookId && isVoice(saved)) return { voice: saved, auto: false };
    const lang = normalizeLang(bookLang);
    if (lang) {
        const last = read(storage, `sr_tts_lang_voice_${lang}`);
        if (isVoice(last) && voiceLang(last) === lang) return { voice: last, auto: true };
        const general = read(storage, 'sr_tts_neural_voice');
        if (isVoice(general) && voiceLang(general) === lang) return { voice: general, auto: true };
        const first = NEURAL_VOICES.find(v => voiceLang(v.id) === lang);
        if (first) return { voice: first.id, auto: true };
    }
    const general = read(storage, 'sr_tts_neural_voice');
    return { voice: isVoice(general) ? general : DEFAULT_VOICE, auto: false };
}

/** La elección del usuario en un libro: se queda en el libro y como preferida de su idioma. */
export function saveBookVoice(bookId, voice, storage = globalThis.localStorage) {
    if (!isVoice(voice)) return;
    if (bookId) write(storage, `sr_tts_book_voice_${bookId}`, voice);
    write(storage, `sr_tts_lang_voice_${voiceLang(voice)}`, voice);
    write(storage, 'sr_tts_neural_voice', voice);
}

/** Voz para los diálogos si no se eligió ninguna: otra del mismo acento, si no del mismo idioma. */
export function defaultDialogueVoice(narrator) {
    const locale = String(narrator || '').slice(0, 5);
    const sameLocale = NEURAL_VOICES.find(v => v.id !== narrator && v.id.startsWith(locale));
    if (sameLocale) return sameLocale.id;
    const sameLang = NEURAL_VOICES.find(v => v.id !== narrator && voiceLang(v.id) === voiceLang(narrator));
    return sameLang ? sameLang.id : narrator;
}

export function pickDialogueVoice({ bookId, narrator, storage = globalThis.localStorage } = {}) {
    const saved = read(storage, `sr_tts_book_dialogue_${bookId}`);
    if (bookId && isVoice(saved) && voiceLang(saved) === voiceLang(narrator)) return saved;
    return defaultDialogueVoice(narrator);
}

export function saveDialogueVoice(bookId, voice, storage = globalThis.localStorage) {
    if (bookId && isVoice(voice)) write(storage, `sr_tts_book_dialogue_${bookId}`, voice);
}

const SAMPLES = {
    es: 'Hola. Así sonará este libro con esta voz.',
    en: 'Hello. This is how this book will sound with this voice.',
    fr: 'Bonjour. Voici comment ce livre sonnera avec cette voix.',
    de: 'Hallo. So wird dieses Buch mit dieser Stimme klingen.',
    it: 'Ciao. Ecco come suonerà questo libro con questa voce.',
    pt: 'Olá. É assim que este livro vai soar com esta voz.',
};
export const sampleText = (voice) => SAMPLES[voiceLang(voice)] || SAMPLES.es;

export default { detectTextLanguage, pickBookVoice, saveBookVoice, defaultDialogueVoice, pickDialogueVoice, saveDialogueVoice, sampleText };
