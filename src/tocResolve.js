/**
 * Resolución robusta de enlaces del índice (TOC) y notas en EPUB.
 *
 * En muchos EPUBs el `href` del TOC no coincide literalmente con `spineItem.href`:
 * trae rutas relativas (`../Text/cap1.xhtml`), le falta el prefijo `OEBPS/`,
 * lleva espacios codificados (`%20`) o apunta a un `#ancla` inexistente.
 * Pasar ese `href` crudo a `rendition.display(href)` falla en silencio.
 */

const safeDecodeUri = (value) => {
    try { return decodeURIComponent(value); } catch { return value; }
};

export const normalizeHrefPath = (href) => {
    const raw = String(href || '').split('#')[0].trim();
    if (!raw) return '';
    const decoded = safeDecodeUri(raw).replace(/\\/g, '/');
    const segments = [];
    for (const part of decoded.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (segments.length) segments.pop();
            continue;
        }
        segments.push(part);
    }
    return segments.join('/');
};

export const hrefMatches = (tocHref, spineHref) => {
    const a = normalizeHrefPath(tocHref).toLowerCase();
    const b = normalizeHrefPath(spineHref).toLowerCase();
    if (!a || !b) return false;
    if (a === b) return true;
    return a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
};

export const findSpineItem = (book, href) => {
    const raw = String(href || '').trim();
    if (!raw || !book?.spine) return null;
    const rawPath = raw.split('#')[0];
    const decodedPath = safeDecodeUri(rawPath);
    const canonicalPath = typeof book?.canonical === 'function'
        ? (() => { try { return book.canonical(rawPath); } catch { return null; } })()
        : null;

    return book.spine.get?.(raw)
        || book.spine.get?.(rawPath)
        || (decodedPath !== rawPath ? book.spine.get?.(decodedPath) : null)
        || (canonicalPath ? book.spine.get?.(canonicalPath) : null)
        || (book.spine.spineItems || []).find((item) => hrefMatches(rawPath, item?.href))
        || null;
};

export const resolveTocTarget = (book, target, { preferStart = false } = {}) => {
    const raw = String(target || '').trim();
    if (!raw || raw.startsWith('epubcfi(')) {
        return { primary: raw, fallback: null, spineItem: null, hasAnchor: false };
    }

    const hashIndex = raw.indexOf('#');
    const rawPath = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
    const hash = hashIndex >= 0 ? raw.slice(hashIndex + 1) : '';
    const spineItem = findSpineItem(book, raw);
    const keepHash = Boolean(hash) && !preferStart;

    if (spineItem?.href) {
        return {
            primary: keepHash ? `${spineItem.href}#${hash}` : spineItem.href,
            fallback: keepHash ? spineItem.href : null,
            spineItem,
            hasAnchor: keepHash,
        };
    }

    return {
        primary: keepHash ? raw : rawPath,
        fallback: keepHash ? rawPath : null,
        spineItem: null,
        hasAnchor: keepHash,
    };
};

/**
 * Alinea la tira de `ContinuousViewManager` al borde exacto de inicio del
 * capítulo (`offsetLeft` en paginado, `offsetTop` en scroll).
 *
 * En `epub.js` con `manager: "continuous"`, tras `display(href)` el gestor
 * monta el capítulo anterior (`prepend`) y re-inyecta estilos/fuentes, lo que
 * suele desplazar el `scrollLeft`/`scrollTop` varias páginas dentro del
 * capítulo destino.
 */
export const alignToSectionStart = (rendition, spineItem) => {
    if (!rendition || !spineItem) return false;
    const manager = rendition.manager;
    const container = manager?.container;
    const views = manager?.views?._views;
    if (!container || !Array.isArray(views)) return false;

    const view = views.find((v) =>
        (v?.section?.index !== undefined && spineItem.index !== undefined && v.section.index === spineItem.index)
        || (v?.section?.href && spineItem.href && hrefMatches(v.section.href, spineItem.href))
    );
    if (!view?.element) return false;

    const isHorizontal = manager.settings?.axis !== 'vertical'
        && manager.settings?.flow !== 'scrolled'
        && manager.settings?.flow !== 'scrolled-doc';

    if (isHorizontal) {
        const targetLeft = view.element.offsetLeft || 0;
        if (Math.abs((container.scrollLeft || 0) - targetLeft) > 2) {
            if (typeof manager.scrollTo === 'function') manager.scrollTo(targetLeft, 0, true);
            else container.scrollLeft = targetLeft;
            manager.scrollLeft = container.scrollLeft;
            manager.ignore = false;
            try { rendition.reportLocation?.(); } catch (_) {}
            return true;
        }
    } else {
        const targetTop = view.element.offsetTop || 0;
        if (Math.abs((container.scrollTop || 0) - targetTop) > 2) {
            if (typeof manager.scrollTo === 'function') manager.scrollTo(0, targetTop, true);
            else container.scrollTop = targetTop;
            manager.scrollTop = container.scrollTop;
            manager.ignore = false;
            try { rendition.reportLocation?.(); } catch (_) {}
            return true;
        }
    }
    manager.ignore = false;
    return false;
};

export const displayResolvedTarget = async (rendition, book, target, options = {}) => {
    if (!rendition) return false;
    if (!target) {
        try { await rendition.display(); return true; } catch { return false; }
    }

    const { primary, fallback, spineItem, hasAnchor } = resolveTocTarget(book, target, options);
    const candidates = [primary, fallback, target]
        .filter((value, idx, arr) => Boolean(value) && arr.indexOf(value) === idx);

    // En ContinuousViewManager de epub.js, si el capítulo destino ya estaba
    // pre-cargado en `views` (p. ej. cap. 6 montado debajo del cap. 5), display()
    // usa un atajo con `scrollTo(..., true)` que deja `manager.ignore = true`,
    // mantiene el capítulo anterior en el DOM y al girar la rueda o ejecutar
    // trim()/prepend() devuelve la vista al capítulo anterior. Limpiar las vistas
    // cuando saltamos a otra sección fuerza un montaje limpio en el destino.
    const manager = rendition.manager;
    const currentLoc = rendition.currentLocation?.();
    const currentIndex = currentLoc?.start?.index;
    const currentHref = currentLoc?.start?.href;
    const changingSection = Boolean(spineItem) && (
        (spineItem.index !== undefined && currentIndex !== undefined && spineItem.index !== currentIndex)
        || (Boolean(currentHref) && Boolean(spineItem.href) && !hrefMatches(currentHref, spineItem.href))
    );
    if (changingSection && typeof manager?.clear === 'function') {
        try {
            manager.clear();
            if (manager.container) {
                manager.container.scrollTop = 0;
                manager.container.scrollLeft = 0;
                manager.scrollTop = 0;
                manager.scrollLeft = 0;
            }
            manager.ignore = false;
        } catch (_) {}
    }

    let navigated = false;
    for (const candidate of candidates) {
        try {
            const shown = await rendition.display(candidate);
            if (shown !== undefined || rendition.currentLocation?.()?.start?.cfi) {
                navigated = true;
                break;
            }
        } catch {
            // Siguiente candidato (p. ej. sin #ancla)
        }
    }

    if (manager) {
        if (manager.container) {
            manager.scrollTop = manager.container.scrollTop;
            manager.scrollLeft = manager.container.scrollLeft;
        }
        manager.ignore = false;
    }

    if (navigated && spineItem && !hasAnchor) {
        const realign = async () => {
            const aligned = alignToSectionStart(rendition, spineItem);
            const loc = rendition.currentLocation?.();
            const landedSection = loc?.start?.index;
            const landedPage = loc?.start?.displayed?.page || 0;
            const wrongSection = spineItem.index !== undefined
                && landedSection !== undefined
                && landedSection !== spineItem.index;
            if (!aligned && (wrongSection || landedPage > 1)) {
                try { await rendition.display(spineItem.href); } catch (_) {}
                alignToSectionStart(rendition, spineItem);
            }
        };
        await realign();
        // Tras terminar el prepend del capítulo anterior y la inyección de estilos,
        // volvemos a verificar que seguimos exactamente en el inicio del capítulo,
        // pero cancelamos si el usuario ya empezó a desplazarse.
        if (options.settleMs !== 0) {
            const container = manager?.container;
            let userInteracted = false;
            const onInteract = () => { userInteracted = true; };
            container?.addEventListener?.('wheel', onInteract, { once: true, passive: true });
            container?.addEventListener?.('pointerdown', onInteract, { once: true, passive: true });
            setTimeout(() => {
                container?.removeEventListener?.('wheel', onInteract);
                container?.removeEventListener?.('pointerdown', onInteract);
                if (!userInteracted) realign().catch(() => {});
            }, options.settleMs ?? 180);
        }
    }

    return navigated;
};
