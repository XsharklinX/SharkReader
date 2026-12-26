import { describe, it, expect, vi } from 'vitest';
import {
    normalizeHrefPath,
    hrefMatches,
    findSpineItem,
    resolveTocTarget,
    alignToSectionStart,
    displayResolvedTarget,
} from './tocResolve';

describe('tocResolve (PC)', () => {
    const fakeBook = {
        spine: {
            spineItems: [
                { index: 0, href: 'OEBPS/Text/cap1.xhtml' },
                { index: 1, href: 'OEBPS/Text/Capítulo 2.xhtml' },
            ],
            get(target) {
                return this.spineItems.find((item) => item.href === target) || null;
            },
        },
    };

    it('normaliza rutas relativas y codificadas', () => {
        expect(normalizeHrefPath('../Text/cap1.xhtml#sec1')).toBe('Text/cap1.xhtml');
        expect(normalizeHrefPath('Text/Cap%C3%ADtulo%202.xhtml')).toBe('Text/Capítulo 2.xhtml');
    });

    it('empareja rutas sin prefijo OEBPS y evita falsos positivos', () => {
        expect(hrefMatches('Text/cap1.xhtml', 'OEBPS/Text/cap1.xhtml')).toBe(true);
        expect(hrefMatches('cap1.xhtml', 'OEBPS/Text/cap11.xhtml')).toBe(false);
    });

    it('encuentra el spineItem desde rutas relativas o codificadas', () => {
        expect(findSpineItem(fakeBook, '../Text/cap1.xhtml#p3')?.index).toBe(0);
        expect(findSpineItem(fakeBook, 'Text/Cap%C3%ADtulo%202.xhtml')?.index).toBe(1);
    });

    it('resuelve destino con ancla y fallback sin ancla', () => {
        expect(resolveTocTarget(fakeBook, '../Text/cap1.xhtml#sigil_1')).toMatchObject({
            primary: 'OEBPS/Text/cap1.xhtml#sigil_1',
            fallback: 'OEBPS/Text/cap1.xhtml',
            hasAnchor: true,
        });
    });

    it('con preferStart ignora #ancla de contenedor para aterrizar al inicio del capítulo', () => {
        expect(resolveTocTarget(fakeBook, '../Text/cap1.xhtml#section-1', { preferStart: true })).toMatchObject({
            primary: 'OEBPS/Text/cap1.xhtml',
            fallback: null,
            hasAnchor: false,
        });
    });

    it('alignToSectionStart corrige scrollLeft cuando ContinuousViewManager queda desplazado dentro del capítulo', () => {
        const scrollTo = vi.fn();
        const reportLocation = vi.fn();
        const rendition = {
            reportLocation,
            manager: {
                settings: { axis: 'horizontal', flow: 'paginated' },
                container: { scrollLeft: 3200, scrollTop: 0 },
                scrollTo,
                views: {
                    _views: [
                        { section: { index: 0, href: 'OEBPS/Text/cap1.xhtml' }, element: { offsetLeft: 1200, offsetTop: 0 } },
                    ],
                },
            },
        };
        const moved = alignToSectionStart(rendition, { index: 0, href: 'OEBPS/Text/cap1.xhtml' });
        expect(moved).toBe(true);
        expect(scrollTo).toHaveBeenCalledWith(1200, 0, true);
        expect(reportLocation).toHaveBeenCalled();
    });

    it('displayResolvedTarget cae al capítulo sin ancla si el #hash falla', async () => {
        const display = vi.fn(async (target) => {
            if (target.includes('#')) throw new Error('anchor not found');
            return { displayed: true };
        });
        const ok = await displayResolvedTarget({ display }, fakeBook, '../Text/cap1.xhtml#broken', { settleMs: 0 });
        expect(ok).toBe(true);
        expect(display).toHaveBeenNthCalledWith(1, 'OEBPS/Text/cap1.xhtml#broken');
        expect(display).toHaveBeenNthCalledWith(2, 'OEBPS/Text/cap1.xhtml');
    });

    it('displayResolvedTarget limpia ContinuousViewManager y resetea ignore al saltar de sección', async () => {
        const clear = vi.fn();
        const container = { scrollTop: 1800, scrollLeft: 0 };
        const manager = {
            clear,
            container,
            scrollTop: 1800,
            scrollLeft: 0,
            ignore: true,
            settings: { flow: 'scrolled-doc', axis: 'vertical' },
            views: { _views: [{ section: { index: 1, href: 'OEBPS/Text/Capítulo 2.xhtml' }, element: { offsetTop: 0 } }] },
        };
        const display = vi.fn(async () => ({ displayed: true }));
        const rendition = {
            manager,
            display,
            currentLocation: () => ({ start: { index: 0, href: 'OEBPS/Text/cap1.xhtml', cfi: 'epubcfi(/6/2!)' } }),
            reportLocation: vi.fn(),
        };
        const ok = await displayResolvedTarget(rendition, fakeBook, 'Capítulo 2.xhtml', { preferStart: true, settleMs: 0 });
        expect(ok).toBe(true);
        expect(clear).toHaveBeenCalledTimes(1);
        expect(manager.ignore).toBe(false);
        expect(container.scrollTop).toBe(0);
    });
});
