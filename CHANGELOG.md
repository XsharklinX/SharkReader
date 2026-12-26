# Changelog — SharkReader

## v3.6.2 (2026-12-26)

### Español

#### Novedades
- **Lectura en voz alta (TTS) mejorada:**
  - **Palabra iluminada en vivo** tanto en EPUB (`::highlight(shark-tts-word)`) como en PDF, compatible con voces neuronales y del sistema.
  - **Voz por libro** con detección automática de idioma desde el texto y 9 voces neuronales nuevas.
  - **Otra voz para los diálogos** (raya y comillas) en EPUB y PDF, incluso cuando un párrafo se parte entre dos páginas.
  - Mayor estabilidad de la voz neuronal (tiempo límite, reintento, escape de SSML y fallback automático a voz del sistema con aviso).
- **Búsqueda en el libro mejorada:** resultados agrupados por capítulo desplegable, hasta 300 coincidencias y marcas visuales en la barra de progreso (EPUB y PDF).
- **Asociación de archivos en Windows:** abrir `.epub`, `.pdf`, `.mobi`, `.azw3`, `.azw`, `.fb2`, `.cbz` y `.cbr` directamente con SharkReader los añade (si no estaban) y reutiliza la pestaña abierta.
- **Tarjeta de libro terminado:** al llegar al final de un libro, SharkReader lo marca como completado y muestra una tarjeta de cierre.
- **Buscador interno en Ajustes:** búsqueda en tiempo real sin distinción de acentos en las 6 pestañas de Configuración.

#### Arquitectura, Calidad y Correcciones
- Modularización de los componentes principales (`EpubReader`, `PdfReader`, `App`) en hooks y paneles independientes (`useEpubTts`, `useBackupManager`, `useCollectionsAndBulk`, `EpubTocPanel`, `EpubSearchPanel`, `EpubAnnotationsPanel`, `EpubTtsPanel`, `EpubQuoteModal`, `PdfSidePanels`).
- Corregido el cierre del tutorial de bienvenida al pulsar *«Ver más tarde»* sin perfil creado.
- Corregidos cortes de borde de página en EPUB, superposición entre paneles de voz y búsqueda, y avisos de importación/backup.
- Añadida suite de pruebas E2E con **Playwright sobre Electron** (`pnpm test:e2e`), 412 tests unitarios en Vitest y flujo de **CI + GitHub Pages** en GitHub Actions.

---

### English

#### Highlights
- **Enhanced Read-Aloud (TTS):**
  - **Live word-by-word highlighting** in both EPUB and PDF for neural and system voices.
  - **Per-book voice preferences** with automatic language detection from text and 9 new neural voices.
  - **Distinct dialogue voice** across dashes and quotes in EPUB and PDF, preserved across page breaks.
  - Improved neural TTS reliability (timeout, retry, SSML escaping, and automatic fallback to system voices with notice).
- **Upgraded in-book search:** collapsible chapter grouping, up to 300 results, and visual markers on the progress bar (EPUB & PDF).
- **Windows file associations:** opening `.epub`, `.pdf`, `.mobi`, `.azw3`, `.azw`, `.fb2`, `.cbz`, or `.cbr` files with SharkReader imports them automatically and reuses open tabs.
- **Book finished card:** reaching the end of a book marks it finished and displays a completion card.
- **Real-time Settings search:** accent-insensitive search across all 6 Settings tabs.

#### Architecture, QA & Fixes
- Modularized `EpubReader`, `PdfReader`, and `App` into focused hooks and panel components.
- Fixed onboarding dismissal when clicking *"Ver más tarde"* before creating a profile.
- Fixed EPUB page-boundary clipping, TTS/search panel overlap, and toast priority issues.
- Added **Playwright Electron E2E** suite (`pnpm test:e2e`), 412 Vitest unit tests, and automated **CI + GitHub Pages** workflows.
