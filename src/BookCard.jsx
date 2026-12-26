import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icons } from './icons';

// Cache de URLs remotas ya cargadas para que al hacer scroll en la cuadrícula
// virtualizada las portadas no vuelvan a mostrar el skeleton al remontarse.
const loadedCoverUrls = new Set();

const isInstantCover = (url) =>
    typeof url === 'string' && (url.startsWith('data:') || url.startsWith('blob:') || loadedCoverUrls.has(url));

const BookCard = React.memo(({
    book, isOpen, onOpen, onContextMenu,
    isSelecting = false, isSelected = false, onSelect,
    onQuickEdit,
    isDynamic = false,
}) => {
    const imgRef = useRef(null);
    const [imageFailed, setImageFailed] = useState(false);
    const [imgLoaded, setImgLoaded] = useState(() => isInstantCover(book.coverUrl));

    useEffect(() => {
        setImageFailed(false);
        setImgLoaded(isInstantCover(book.coverUrl));
    }, [book.coverUrl]);

    useLayoutEffect(() => {
        const el = imgRef.current;
        if (el && el.complete && el.naturalWidth > 0) {
            if (book.coverUrl) loadedCoverUrls.add(book.coverUrl);
            setImgLoaded(true);
        }
    }, [book.coverUrl]);

    const showCover = Boolean(book.coverUrl && !imageFailed);
    const instant = isInstantCover(book.coverUrl);
    const coverVisible = instant || imgLoaded;

    const handleClick = (e) => {
        if (isSelecting) { onSelect?.(book.id); return; }
        onOpen(book.id);
    };

    const dynamicClass = isDynamic ? [
        book.isFav ? 'book-dynamic-fav' : '',
        book.lastReadDate > 0 && !book.isFinished ? 'book-dynamic-reading' : '',
        book.isFinished ? 'book-dynamic-done' : '',
    ].filter(Boolean).join(' ') : '';

    const cardLabel = [
        book.name || 'Libro',
        book.author,
        isSelecting ? (isSelected ? '(seleccionado)' : '(sin seleccionar)') : (book.progress > 0 ? `${book.progress}% leído` : null),
    ].filter(Boolean).join(', ');

    return (
        <div
            role="button"
            tabIndex={0}
            aria-label={cardLabel}
            aria-pressed={isSelecting ? isSelected : undefined}
            className={`book-container ${isOpen && !isSelecting ? 'ring-2 ring-[var(--highlight)] ring-offset-2 ring-offset-[var(--bg-color)] rounded-lg' : ''} ${isSelected ? 'book-select-ring' : ''} ${dynamicClass}`}
            onClick={handleClick}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClick(e); } }}
            onContextMenu={(e) => !isSelecting && onContextMenu(e, book)}>

            {/* Selection checkbox */}
            {isSelecting && (
                <div className="absolute top-1.5 right-1.5 z-10 w-5 h-5 rounded-full flex items-center justify-center pointer-events-none"
                    style={{ background: isSelected ? 'var(--highlight)' : 'rgba(0,0,0,0.5)', border: '2px solid rgba(255,255,255,0.8)' }}>
                    {isSelected && <span className="text-white font-black leading-none" style={{ fontSize: 10 }}>✓</span>}
                </div>
            )}

            {book.isFav && !isSelecting && (
                <div className="favorite-badge"><Icons.Heart fill="white" className="w-3 h-3" /></div>
            )}

            <div className={`book-cover ${showCover ? 'has-image' : ''} ${book.loading || (showCover && !coverVisible) ? 'skeleton-loader' : ''}`}
                style={{ backgroundColor: showCover ? 'transparent' : book.color }}>
                {showCover && (
                    <img
                        ref={imgRef}
                        src={book.coverUrl}
                        alt={book.name || 'Portada'}
                        className={`absolute inset-0 h-full w-full object-cover ${instant ? '' : 'transition-opacity duration-200'}`}
                        style={{ opacity: coverVisible ? 1 : 0 }}
                        loading={instant ? 'eager' : 'lazy'}
                        decoding="async"
                        onLoad={() => {
                            if (book.coverUrl) loadedCoverUrls.add(book.coverUrl);
                            setImgLoaded(true);
                        }}
                        onError={() => setImageFailed(true)}
                    />
                )}
                {!showCover && !book.loading && (
                    <div className="absolute inset-0 flex flex-col justify-between p-3"
                        style={{ background: `linear-gradient(160deg, ${book.color || '#334155'} 0%, color-mix(in srgb, ${book.color || '#334155'} 50%, #000) 100%)` }}>
                        <div className="text-[9px] font-black uppercase tracking-widest opacity-40 text-white">{book.type === 'pdf' ? 'PDF' : book.type === 'comic' ? 'Cómic' : 'EPUB'}</div>
                        <div className="flex-1 flex items-center justify-center px-1 py-2">
                            <span className="text-white font-black text-center leading-tight"
                                style={{ fontSize: 'clamp(9px, 14%, 15px)', textShadow: '0 1px 4px rgba(0,0,0,0.5)', display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                {book.name}
                            </span>
                        </div>
                        {book.author && (
                            <div className="text-white opacity-60 text-center font-semibold truncate"
                                style={{ fontSize: 'clamp(7px, 10%, 11px)', textShadow: '0 1px 3px rgba(0,0,0,0.5)' }}>
                                {book.author}
                            </div>
                        )}
                    </div>
                )}
                {book.series && book.seriesIndex && (
                    <div className="absolute top-1.5 left-1.5 bg-black/70 backdrop-blur-sm text-white font-black rounded-md px-1.5 py-0.5 leading-none" style={{ fontSize: '9px', letterSpacing: '0.02em' }}>
                        #{book.seriesIndex}
                    </div>
                )}
                {book.missing && !book.loading && (
                    <div className="absolute inset-x-1.5 top-1/2 z-[2] -translate-y-1/2 rounded-md bg-black/75 px-1.5 py-1 text-center font-bold leading-tight text-amber-300 backdrop-blur-sm" style={{ fontSize: '9px' }}
                        title={book.sourcePath || undefined}>
                        No está en tu carpeta
                    </div>
                )}
                {!book.loading && (book.progress > 0 || book.lastReadDate > 0) && (
                    <div className="cover-progress-wrapper">
                        <div className="cover-progress-fill" style={{ width: `${book.progress || 0}%` }}></div>
                        <div className="cover-progress-text">{book.progress || 0}%</div>
                    </div>
                )}
            </div>

            <div className="book-info-under group/info">
                <div className="title" title={book.name}>{book.name}</div>
                <div className="author" title={book.author}>{book.author}</div>
                {book.series && <div className="text-[10px] opacity-45 mt-0.5 truncate italic">{book.series}{book.seriesIndex ? ` #${book.seriesIndex}` : ''}</div>}
                {book.rating > 0 && <div className="text-xs mt-1" style={{ color: '#f59e0b', letterSpacing: '-1px' }}>{'★'.repeat(book.rating)}{'☆'.repeat(5 - book.rating)}</div>}
                {!isSelecting && onQuickEdit && (
                    <button
                        className="absolute bottom-1 right-1 opacity-0 group-hover/info:opacity-60 hover:!opacity-100 p-1 rounded-lg transition bg-black/10 dark:bg-white/10 text-[10px] leading-none"
                        onClick={e => { e.stopPropagation(); onQuickEdit(book.id); }}
                        title="Edición rápida">
                        ✏️
                    </button>
                )}
            </div>
        </div>
    );
});

export default BookCard;
