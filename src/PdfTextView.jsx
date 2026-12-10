import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { reflujo, lineasDe } from './pdfReflow.js';

/**
 * El PDF leído como texto corrido, con la letra, el tamaño y el tema del lector.
 *
 * El texto de cada página sale de pdf.js (o del OCR de Windows si es un
 * escaneado), se convierte en párrafos con `pdfReflow.js` y se pinta en una
 * columna que se desplaza. Se carga por tramos de unas pocas páginas: al
 * acercarse al final se añade el siguiente y al acercarse al principio, el
 * anterior.
 *
 * La posición sigue siendo la página del PDF: al desplazarse se avisa de la
 * página que está arriba (`onPage`) y, si la página cambia desde fuera (índice,
 * búsqueda, «ir a»), se salta a ella.
 */

export const PAGINAS_POR_TRAMO = 8;
export const tramoDe = (pagina) => Math.max(0, Math.floor((pagina - 1) / PAGINAS_POR_TRAMO));

const FONT_STACKS = {
    Georgia: 'Georgia,"Times New Roman",serif',
    Lora: '"Lora",Georgia,serif',
    Merriweather: '"Merriweather",Georgia,serif',
    'Crimson Text': '"Crimson Text",Georgia,serif',
    'Roboto Slab': '"Roboto Slab",Georgia,serif',
    OpenDyslexic: '"OpenDyslexic",Arial,sans-serif',
};
export const fontStackFor = (id) => FONT_STACKS[id] || 'Inter,"Helvetica Neue",Arial,sans-serif';

const mediana = (valores) => {
    const lista = valores.filter(Number.isFinite).sort((a, b) => a - b);
    return lista.length ? lista[Math.floor(lista.length / 2)] : 0;
};

/** Una página casi sin texto (portada, lámina, gráfico) se enseña como imagen. */
function PdfPageImage({ pdf, pagina, ancho }) {
    const ref = useRef(null);
    useEffect(() => {
        let vivo = true;
        let tarea = null;
        const lienzo = ref.current;
        if (!pdf || !lienzo) return undefined;
        const observador = new IntersectionObserver(async ([entrada]) => {
            if (!entrada.isIntersecting) return;
            observador.disconnect();
            try {
                const page = await pdf.getPage(pagina);
                if (!vivo) return;
                const base = page.getViewport({ scale: 1 });
                const vista = page.getViewport({ scale: Math.min(2, ancho / base.width) });
                lienzo.width = Math.round(vista.width);
                lienzo.height = Math.round(vista.height);
                tarea = page.render({ canvasContext: lienzo.getContext('2d'), viewport: vista });
                await tarea.promise;
            } catch (_) { /* cancelada o sin poder pintar */ }
        }, { rootMargin: '600px' });
        observador.observe(lienzo);
        return () => { vivo = false; observador.disconnect(); try { tarea?.cancel(); } catch (_) {} };
    }, [pdf, pagina, ancho]);
    return (
        <figure className="pdf-text-figure">
            <canvas ref={ref} style={{ maxWidth: '100%', borderRadius: 4, boxShadow: '0 4px 20px rgba(0,0,0,0.18)' }} aria-label={`Página ${pagina}`} />
            <figcaption>pág. {pagina}</figcaption>
        </figure>
    );
}

export default function PdfTextView({ pdf, fuente, page, onPage, prefs, bgColor, ocrPage, noText, viewRef }) {
    const total = fuente?.total || 0;
    const scrollRef = useRef(null);
    const [tramos, setTramos] = useState([]); // [{ n, bloques }]
    const [cargando, setCargando] = useState(false);
    const cargandoRef = useRef(false);
    const cuerpoRef = useRef(0);
    const lastReportedRef = useRef(page);
    const pendingScrollRef = useRef(page);
    const prependRef = useRef(null);
    const ultimoTramo = tramoDe(total);

    const leerTramo = useCallback(async (n) => {
        const desde = n * PAGINAS_POR_TRAMO + 1;
        const hasta = Math.min(total, desde + PAGINAS_POR_TRAMO - 1);
        const paginas = await fuente.paginas(desde, hasta);
        if (!cuerpoRef.current) {
            cuerpoRef.current = mediana(paginas.flatMap((p) => lineasDe(p.trozos).map((l) => l.cuerpo)));
        }
        return { n, bloques: reflujo(paginas, cuerpoRef.current ? { cuerpoTexto: cuerpoRef.current } : {}) };
    }, [fuente, total]);

    // Abre el tramo de una página (al entrar o al saltar lejos).
    const abrirEn = useCallback(async (pagina) => {
        if (!fuente || !total) return;
        cargandoRef.current = true;
        setCargando(true);
        try {
            const tramo = await leerTramo(tramoDe(pagina));
            pendingScrollRef.current = pagina;
            setTramos([tramo]);
        } catch (_) {
            setTramos([]);
        } finally {
            cargandoRef.current = false;
            setCargando(false);
        }
    }, [fuente, leerTramo, total]);

    useEffect(() => {
        cuerpoRef.current = 0;
        lastReportedRef.current = page;
        abrirEn(page);
        // Solo al montar o si cambia el documento: los saltos van por el efecto de abajo.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fuente]);

    // La página cambió desde fuera (índice, búsqueda, flechas de la barra).
    useEffect(() => {
        if (page === lastReportedRef.current) return;
        lastReportedRef.current = page;
        if (tramos.some((t) => t.n === tramoDe(page))) {
            pendingScrollRef.current = page;
            setTramos((prev) => [...prev]);
        } else {
            abrirEn(page);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page]);

    useLayoutEffect(() => {
        const marco = scrollRef.current;
        if (!marco) return;
        if (prependRef.current != null) {
            marco.scrollTop += marco.scrollHeight - prependRef.current;
            prependRef.current = null;
        }
        const destino = pendingScrollRef.current;
        if (destino == null) return;
        const bloques = marco.querySelectorAll('[data-page]');
        if (!bloques.length) return;
        let elegido = null;
        for (const el of bloques) {
            if (Number(el.dataset.page) >= destino) { elegido = el; break; }
        }
        pendingScrollRef.current = null;
        if (!elegido) return;
        const top = elegido.getBoundingClientRect().top - marco.getBoundingClientRect().top + marco.scrollTop;
        marco.scrollTop = Math.max(0, top - 24);
    }, [tramos]);

    const cargarVecino = useCallback(async (direccion) => {
        if (cargandoRef.current || !tramos.length) return;
        const n = direccion > 0 ? tramos[tramos.length - 1].n + 1 : tramos[0].n - 1;
        if (n < 0 || n > ultimoTramo) return;
        cargandoRef.current = true;
        setCargando(true);
        try {
            const tramo = await leerTramo(n);
            if (direccion < 0) prependRef.current = scrollRef.current?.scrollHeight ?? null;
            setTramos((prev) => {
                if (prev.some((t) => t.n === n)) return prev;
                return direccion > 0 ? [...prev, tramo] : [tramo, ...prev];
            });
        } catch (_) { /* se reintenta al volver a desplazarse */ } finally {
            cargandoRef.current = false;
            setCargando(false);
        }
    }, [leerTramo, tramos, ultimoTramo]);

    const frameRef = useRef(0);
    const onScroll = useCallback(() => {
        if (frameRef.current) return;
        frameRef.current = requestAnimationFrame(() => {
            frameRef.current = 0;
            const marco = scrollRef.current;
            if (!marco) return;
            const arriba = marco.getBoundingClientRect().top + 8;
            for (const el of marco.querySelectorAll('[data-page]')) {
                if (el.getBoundingClientRect().bottom > arriba) {
                    const p = Number(el.dataset.page);
                    if (p && p !== lastReportedRef.current) {
                        lastReportedRef.current = p;
                        onPage?.(p);
                    }
                    break;
                }
            }
            if (marco.scrollHeight - marco.scrollTop - marco.clientHeight < 1200) cargarVecino(1);
            else if (marco.scrollTop < 300) cargarVecino(-1);
        });
    }, [cargarVecino, onPage]);
    useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

    // Un tramo corto (pocas páginas con texto) puede no llenar la pantalla: se
    // sigue cargando hasta que haya algo que desplazar.
    useEffect(() => {
        const marco = scrollRef.current;
        if (!marco || cargando || !tramos.length) return;
        if (marco.scrollHeight <= marco.clientHeight + 200) cargarVecino(1);
    }, [tramos, cargando, cargarVecino]);

    const ancho = Math.min(760, (scrollRef.current?.clientWidth || 800) - 48);
    const estilo = {
        fontFamily: fontStackFor(prefs.fontFamily),
        fontSize: `${(16 * (prefs.fontSize || 110)) / 100}px`,
        lineHeight: prefs.lineHeight || 1.6,
    };
    let paginaAnterior = 0;

    return (
        <div ref={(el) => { scrollRef.current = el; if (viewRef) viewRef.current = el; }} onScroll={onScroll} tabIndex={-1}
            className="pdf-text-view flex-1 overflow-y-auto outline-none"
            style={{ backgroundColor: bgColor, color: 'var(--text-color)' }}
            data-testid="pdf-text-view">
            <article className="pdf-text-column" style={estilo} lang="">
                {noText && (
                    <p className="pdf-text-note">
                        Este PDF es un escaneado: sus páginas son fotos sin texto. El reconocimiento de texto necesita el OCR de Windows, que no está disponible aquí, así que se enseñan como imágenes.
                    </p>
                )}
                {tramos.flatMap((t) => t.bloques.map((b, i) => {
                    const marca = b.pagina !== paginaAnterior && b.tipo !== 'imagen';
                    paginaAnterior = b.pagina;
                    const key = `${t.n}-${i}`;
                    if (b.tipo === 'imagen') {
                        return <div key={key} data-page={b.pagina}><PdfPageImage pdf={pdf} pagina={b.pagina} ancho={ancho} /></div>;
                    }
                    const Tag = b.tipo === 'h' ? 'h2' : 'p';
                    return (
                        <Tag key={key} data-page={b.pagina} className={b.tipo === 'h' ? 'pdf-text-h' : 'pdf-text-p'}>
                            {marca && <span className="pdf-text-pg" aria-hidden="true">{b.pagina}</span>}
                            {b.texto}
                        </Tag>
                    );
                }))}
                {!tramos.length && !cargando && (
                    <p className="pdf-text-note">No se pudo sacar el texto de estas páginas.</p>
                )}
            </article>
            {(cargando || ocrPage) && (
                <div className="pdf-text-status" role="status">
                    {ocrPage ? `Reconociendo el texto de la página ${ocrPage}…` : 'Cargando…'}
                </div>
            )}
        </div>
    );
}
