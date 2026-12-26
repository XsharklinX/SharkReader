# PROGRESS — tanda «16 ideas» (2ª) · irá en la 3.6.2

Elegidas el 11 dic: **E2 E3 E4 R4 B1 B2**. Rechazadas (no volver a proponer): E1 R1 R2 R3 R5 B3 B4 N1 N2 D1.
Catálogo: https://claude.ai/artifact/AL544JqThMyAFddjAWtbjm

## Hecho y comprobado en el navegador (sin commit ni build)
- Arreglos previos: voz neuronal (msedge-tts 2.1.1, 403 de Edge), tiempo límite + reintento, paso a voz del sistema con aviso, «Leer desde esta página» salta portadas, píldora del capítulo, diccionario con el idioma del libro, `&`/`<` escapados en el SSML (dejaban sin audio).
- **E2** palabra iluminada: main.js pide marcas de palabra (`wordBoundaryEnabled`) y devuelve `{ audio, words }`; `src/ttsWords.js`; EPUB con CSS Custom Highlight (`::highlight(shark-tts-word)`), PDF con `TtsWordLayer` y `lines` en la cola (`pdfTts.js`). También con la voz del sistema (`onboundary`). Visto: Alice palabra a palabra; PDF 28 posiciones.
- **E3** voz por libro: `src/ttsVoicePrefs.js` + `hooks/useNeuralVoicePrefs.js` + `NeuralVoiceControls.jsx` (Probar). Idioma deducido del texto (manda sobre los metadatos). 9 voces nuevas. Visto: Alice → Aria, Marianela y PDF → Elvira.
- **E4** diálogos: `src/ttsDialogue.js` (raya y comillas, `splitDialogueWithin` para párrafos cortados por la página); EPUB trocea por bloque, PDF con `splitPdfQueueByDialogue`. Visto con Marianela: Álvaro en diálogos, Elvira en «dijo el doctor riendo».
- **R4** búsqueda: resultados con capítulo y posición (`searchGroups.js`), lista por capítulos plegable, marcas en la barra (EPUB y PDF, solo con la búsqueda abierta), límite 300. Visto: 57 resultados en 8 capítulos, salto con la marca.
- **B1** `build.fileAssociations` (epub pdf mobi azw3 azw fb2 cbz cbr), `getFileFromArgs` con esos formatos; al abrir: se añade si no estaba (aviso «se añadió») y se abre en pestaña; la 2ª vez reutiliza la pestaña.
- **B2** `bookFinish.js` + `BookFinishedCard.jsx`; los lectores lanzan `sr-book-end` en la última página; App marca terminado y enseña la tarjeta. Visto con Alice.
- Arreglos que salieron al probar: la zona de pasar página tapaba la barra de abajo (barra con zIndex 25); caja de búsqueda que no encogía y echaba fuera ↓ y cerrar (EPUB y PDF); panel de voz y de búsqueda se pisaban (ahora se cierran entre sí); bordes de página del EPUB medidos por lo que se ve (epub.js perdía o repetía la primera palabra de la página); avisos: cabecera según el tono (ya no «Importación» en todo), color de error, el recordatorio de backup no pisa otro aviso y ya no se cancela si cambia la biblioteca.

## Sin arreglo
- PDF con títulos de letras espaciadas («T E M A 3»): pdf.js ya da un espacio igual entre letras que entre palabras; no hay forma fiable de juntarlas. Se leen letra a letra.

## Estado 3.6.2
1. ✅ Versión actualizada a `3.6.2` en `package.json` y notas ES/EN listas en `CHANGELOG.md`.
2. ✅ Modularización Fase 1, buscador en Ajustes Fase 2, fix de onboarding, 412 tests unitarios + 3 pruebas E2E Playwright sobre Electron + CI y Pages en verde en GitHub.
3. Pendiente cuando David lo indique: generar build final (`pnpm build`) y probar en Windows real la asociación de archivos tras instalar (doble clic en un `.epub`).
