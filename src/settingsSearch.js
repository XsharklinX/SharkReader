// Searchable catalog for SettingsPanel — accent-insensitive matching across all 6 tabs

export const SETTINGS_SEARCH_ITEMS = [
    // Lectura
    { id: 'theme', section: 'lectura', sectionLabel: 'Lectura', title: 'Tema de lectura', keywords: 'tema claro oscuro sepia dark light apariencia colores' },
    { id: 'autoDarkMode', section: 'lectura', sectionLabel: 'Lectura', title: 'Dark mode automático', keywords: 'oscuro automatico hora dia noche' },
    { id: 'warmMode', section: 'lectura', sectionLabel: 'Lectura', title: 'Modo nocturno cálido', keywords: 'calido luz azul fatiga visual noche filtro' },
    { id: 'highContrast', section: 'lectura', sectionLabel: 'Lectura', title: 'Alto contraste', keywords: 'accesibilidad contraste bordes lectura' },
    { id: 'uiScale', section: 'lectura', sectionLabel: 'Lectura', title: 'Tamaño de la interfaz', keywords: 'escala zoom interfaz grande pequeño texto ui' },
    { id: 'readFlow', section: 'lectura', sectionLabel: 'Lectura', title: 'Flujo de lectura (Paginado / Scroll)', keywords: 'paginado scroll continuo desplazamiento epub' },
    { id: 'readLayout', section: 'lectura', sectionLabel: 'Lectura', title: 'Disposición de página (Simple / Doble)', keywords: 'doble pagina columna spread layout' },
    { id: 'pageTransition', section: 'lectura', sectionLabel: 'Lectura', title: 'Animación de página', keywords: 'transicion fade deslizar voltear zoom curl animacion' },

    // Biblioteca
    { id: 'accentColor', section: 'biblioteca', sectionLabel: 'Biblioteca', title: 'Color de acento', keywords: 'acento color cielo violeta verde rosa naranja tema' },
    { id: 'language', section: 'biblioteca', sectionLabel: 'Biblioteca', title: 'Idioma de la interfaz', keywords: 'idioma lenguaje español ingles es en traduccion' },
    { id: 'tutorial', section: 'biblioteca', sectionLabel: 'Biblioteca', title: 'Tutorial y ayuda', keywords: 'tutorial onboarding guia ayuda reiniciar' },

    // Datos
    { id: 'libraryFolder', section: 'datos', sectionLabel: 'Datos', title: 'Carpeta de biblioteca', keywords: 'carpeta local libros vinculados biblioteca disco' },
    { id: 'lanSync', section: 'datos', sectionLabel: 'Datos', title: 'Sincronización LAN / Móvil', keywords: 'lan sync wifi movil telefono red local emparejar' },
    { id: 'localSync', section: 'datos', sectionLabel: 'Datos', title: 'Sync de progreso local', keywords: 'onedrive dropbox carpeta compartida sincronizacion progreso' },
    { id: 'webdav', section: 'datos', sectionLabel: 'Datos', title: 'Sync WebDAV', keywords: 'webdav nextcloud owncloud servidor nube sincronizar' },
    { id: 'backups', section: 'datos', sectionLabel: 'Datos', title: 'Backups (JSON / ZIP)', keywords: 'backup copia seguridad exportar importar zip json restaurar' },
    { id: 'importHistory', section: 'datos', sectionLabel: 'Datos', title: 'Historial de importaciones', keywords: 'historial importaciones registro backups' },
    { id: 'libraryRepair', section: 'datos', sectionLabel: 'Datos', title: 'Reparador de biblioteca', keywords: 'reparar duplicados portadas huerfanos escanear mantenimiento' },
    { id: 'deleteAccount', section: 'datos', sectionLabel: 'Datos', title: 'Eliminar cuenta y datos', keywords: 'borrar eliminar reset cuenta datos fabrica' },

    // Workshop
    { id: 'workshopAddons', section: 'workshop', sectionLabel: 'Workshop', title: 'Funciones extra y Addons', keywords: 'workshop addons modulos dislexia pomodoro ruleta foco sonido xp opds' },

    // Sharky
    { id: 'sharkyMascot', section: 'sharky', sectionLabel: 'Sharky', title: 'Sharky — compañero de lectura', keywords: 'sharky mascota tiburon personalidad posicion consejos hitos resumen' },

    // Avanzado
    { id: 'aiAssistant', section: 'avanzado', sectionLabel: 'Avanzado', title: 'AI Assistant (Proveedor y API Key)', keywords: 'ia ai gemini openai claude api key asistente inteligencia artificial' },
    { id: 'fileAssoc', section: 'avanzado', sectionLabel: 'Avanzado', title: 'Asociación de archivos', keywords: 'asociar abrir con epub pdf mobi azw3 cbz cbr windows predeterminado' },
    { id: 'shortcuts', section: 'avanzado', sectionLabel: 'Avanzado', title: 'Atajos de teclado', keywords: 'atajos teclado ctrl k shortcuts navegar' },
    { id: 'diagnostics', section: 'avanzado', sectionLabel: 'Avanzado', title: 'Diagnóstico y logs', keywords: 'diagnostico logs errores soporte exportar' },
    { id: 'aboutUpdate', section: 'avanzado', sectionLabel: 'Avanzado', title: 'Acerca de y actualizaciones', keywords: 'version actualizar update github releases acerca' },
];

function normalizeQuery(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

export function searchSettings(query) {
    const q = normalizeQuery(query);
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return SETTINGS_SEARCH_ITEMS.filter(item => {
        const haystack = normalizeQuery(`${item.title} ${item.sectionLabel} ${item.keywords}`);
        return tokens.every(tok => haystack.includes(tok));
    });
}
