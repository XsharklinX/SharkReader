# Changelog — SharkReader

## v4.0.0 (2026-12-26)

### Español

#### Motor nativo Tauri v2 + Rust
- **Migración completa de Electron a Tauri v2 (Rust + WebView2):** instalador de **~4.5 MB** (24× más ligero que v3.6.2) y arranque instantáneo con mucho menor consumo de memoria.
- **Puente de plataforma desacoplado (`platformBridge.js`):** detección automática entre Tauri y Electron sin acoplar los componentes de React.
- **Paridad nativa en Rust:** lectura de libros, escaneo de carpeta de biblioteca (incluyendo Calibre), sincronización local y WebDAV, OCR nativo de Windows (WinRT) con caché en disco, voces neuronales **Edge TTS (Sec-MS-GEC v2)** con marcas de palabra en milisegundos, bandeja del sistema, instancia única y asociación de los 8 formatos en Windows.
- **Asistente de migración desde Electron:** detecta automáticamente bibliotecas previas en `AppData\Roaming\SharkReader` para importar tu respaldo en un clic.
- **Carpeta `release/` unificada:** `pnpm release` exporta automáticamente `SharkReader-Setup-4.0.0.exe` y `SharkReader-Portable-4.0.0.exe` a `release/`.

#### Mejoras y Correcciones
- **Modo continuo EPUB:** corregido el salto hacia atrás al navegar desde el índice o el Smart TOC.
- **Importación masiva por carpeta:** lotes ligeros desde Rust y procesamiento paralelo de 4 archivos, más tarjetas de progreso sin desbordamiento.
- **Portadas en bibliotecas grandes:** eliminados los bloqueos en *skeleton* y las recargas al hacer scroll en la cuadrícula virtualizada.
- **Arranque limpio:** el *preloader* espera a la hidratación real de IndexedDB y tu sesión, eliminando el destello de «biblioteca vacía».
- **Lectura sin distracciones:** eliminada la píldora flotante de cambio de capítulo en el lector EPUB.

---

### English

#### Native Tauri v2 + Rust Engine
- **Full migration from Electron to Tauri v2 (Rust + WebView2):** **~4.5 MB** Windows installer (24× smaller than v3.6.2), instant startup, and drastically lower memory footprint.
- **Decoupled platform bridge (`platformBridge.js`):** automatic Tauri/Electron environment detection.
- **Full native parity in Rust:** book I/O, library folder & Calibre scanning, local/WebDAV sync, Windows WinRT OCR with disk cache, **Edge Neural TTS (Sec-MS-GEC v2)** with millisecond word boundaries, system tray, single-instance lock, and Windows file associations for all 8 supported formats.
- **Electron migration banner:** detects legacy `AppData\Roaming\SharkReader` installations for one-click backup import.
- **Unified `release/` output:** `pnpm release` automatically exports `SharkReader-Setup-4.0.0.exe` and `SharkReader-Portable-4.0.0.exe` into `release/`.

#### Improvements & Fixes
- Fixed continuous-scroll EPUB TOC/Smart TOC jump snap-back bug.
- Accelerated bulk folder import with lightweight Rust stubs, 4-way parallel ingestion, and fixed stat-card text overflow.
- Fixed virtualized `BookCard` covers sticking on skeleton or reloading on scroll.
- Waited for full IndexedDB + session hydration before hiding the startup preloader to eliminate empty-state flashes.
- Removed the intrusive floating chapter-change pill in the EPUB reader.

---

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
