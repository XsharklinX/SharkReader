// Pure utilities and CSS builder for EpubReader

// Posición en el spine de un CFI («epubcfi(/6/14!…)» → 6). -1 si no se puede leer.
export function spineIndexFromCfi(cfi) {
    const m = /^epubcfi\(\/6\/(\d+)/.exec(String(cfi || ''));
    return m ? Number(m[1]) / 2 - 1 : -1;
}

export function buildSharkCss({
    fontFamily,
    fontSize,
    lineHeight,
    pageMargins,
    customBg,
    customText,
    textJustify,
    firstLineIndent,
    letterSpacing,
    hyphenation,
    paragraphSpacing,
    theme,
}) {
    const fontStack =
        fontFamily === 'Georgia' ? 'Georgia,"Times New Roman",serif' :
        fontFamily === 'Lora' ? '"Lora",Georgia,serif' :
        fontFamily === 'Merriweather' ? '"Merriweather",Georgia,serif' :
        fontFamily === 'Crimson Text' ? '"Crimson Text",Georgia,serif' :
        fontFamily === 'Roboto Slab' ? '"Roboto Slab",Georgia,serif' :
        fontFamily === 'OpenDyslexic' ? '"OpenDyslexic",Arial,sans-serif' :
        'Inter,"Helvetica Neue",Arial,sans-serif';
    const bgRule = customBg ? `background-color:${customBg} !important;` : '';
    const marginPx = pageMargins != null ? pageMargins : 20;
    const pExtras = [];
    if (textJustify) pExtras.push('text-align:justify !important');
    if (firstLineIndent) pExtras.push('text-indent:1.5em !important');
    if (letterSpacing !== 0) pExtras.push(`letter-spacing:${letterSpacing}em !important`);
    if (hyphenation) pExtras.push('hyphens:auto !important;-webkit-hyphens:auto !important');
    if (paragraphSpacing > 0) pExtras.push(`margin-bottom:${paragraphSpacing}em !important`);
    const lines = [
        `@font-face { font-family:"OpenDyslexic"; src:url("https://cdn.jsdelivr.net/npm/opendyslexic@1.0.3/OpenDyslexic-Regular.otf") format("opentype"); font-weight:400; font-style:normal; font-display:swap; }`,
        `html { font-size:${fontSize}% !important; }`,
        `html,body { box-sizing:border-box !important; }`,
        `*,*::before,*::after { box-sizing:inherit !important; }`,
        `body { font-size:1rem !important; margin:0 !important; padding-left:${marginPx}px !important; padding-right:${marginPx}px !important; ${bgRule} }`,
        `html,body,p,span,div,li,blockquote,td,th,a,em,strong,h1,h2,h3,h4,h5,h6,cite,q,small { font-family:${fontStack} !important; }`,
        `p,li,blockquote,div { line-height:${lineHeight} !important; font-kerning:normal !important; font-feature-settings:"kern" 1,"liga" 1,"calt" 1 !important; ${pExtras.join(' ')} }`,
    ];
    if (fontFamily === 'OpenDyslexic') {
        lines.push(
            `body { word-spacing:0.12em !important; }`,
            `p,li,blockquote { text-align:left !important; letter-spacing:${Math.max(letterSpacing || 0, 0.055)}em !important; margin-bottom:${Math.max(paragraphSpacing || 0, 0.45)}em !important; }`,
            `p,li,blockquote,div,span { text-rendering:optimizeLegibility !important; }`,
        );
    }
    // Override hardcoded EPUB backgrounds/colors that break dark and sepia themes
    if (theme === 'dark') {
        lines.push(
            `div,section,aside,article,blockquote,figure,table,thead,tbody,tr,td,th,header,footer,nav,main,dl,dt,dd,form,fieldset,caption,label { background-color:transparent !important; border-color:rgba(255,255,255,0.1) !important; }`,
            `p,span,li,cite,q,figcaption,small,h1,h2,h3,h4,h5,h6,strong,b,em,i,u,s,sub,sup { color:#cbd5e1 !important; }`,
            `a { color:#93c5fd !important; }`,
            // Portadas y viñetas «tinta negra sobre transparente» (Standard Ebooks y
            // otros): sin esto, en tema oscuro quedan negro sobre fondo oscuro.
            `img[class*="black-on-transparent"],image[class*="black-on-transparent"],svg[class*="black-on-transparent"] { filter:invert(1) !important; }`,
        );
    } else if (theme === 'sepia') {
        lines.push(
            `div,section,aside,article,blockquote,figure,table,thead,tbody,tr,td,th,header,footer,nav,main,dl,dt,dd { background-color:transparent !important; border-color:rgba(69,26,3,0.2) !important; }`,
            `p,span,li,cite,q,figcaption,small,h1,h2,h3,h4,h5,h6,strong,b,em,i { color:#451a03 !important; }`,
        );
    }
    // Color de texto personalizado — va al final para ganar a las reglas del tema
    if (customText) {
        lines.push(`p,span,li,cite,q,figcaption,small,h1,h2,h3,h4,h5,h6,strong,b,em,i,u,s,sub,sup,div,td,th,dt,dd,blockquote { color:${customText} !important; }`);
    }
    return lines.join('\n');
}

export const HIGHLIGHT_PRESETS = {
    yellow: { label: 'Importante', fill: 'rgba(250, 204, 21, 0.62)' },
    green:  { label: 'Idea',       fill: 'rgba(34, 197, 94, 0.55)'  },
    blue:   { label: 'Duda',       fill: 'rgba(99, 179, 237, 0.58)' },
    pink:   { label: 'Cita',       fill: 'rgba(244, 114, 182, 0.58)'},
};

export function formatRemainingText(minutes, lang) {
    if (!minutes || minutes < 1) return '';
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (lang === 'en') {
        if (hours > 0) return `${hours}h ${mins}m left`;
        return `${mins}m left`;
    }
    if (hours > 0) return `${hours}h ${mins}min para terminar`;
    return `${mins}min para terminar`;
}
