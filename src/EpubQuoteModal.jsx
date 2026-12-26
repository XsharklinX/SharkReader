import React, { useEffect, useRef } from 'react';
import { Icons } from './icons';

export default function EpubQuoteModal({ text, bookName, author, theme, slugName, onClose }) {
    const canvasRef = useRef(null);

    useEffect(() => {
        if (!text || !canvasRef.current) return;
        const canvas = canvasRef.current;
        const W = 1080;
        const H = 1080;
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');

        const palettes = {
            dark:  { bg1: '#0f172a', bg2: '#1e293b', text: '#f1f5f9', accent: '#38bdf8', muted: 'rgba(241,245,249,0.55)' },
            light: { bg1: '#f8fafc', bg2: '#e2e8f0', text: '#0f172a', accent: '#0284c7', muted: 'rgba(15,23,42,0.55)' },
            sepia: { bg1: '#f5f0e8', bg2: '#e8dcc8', text: '#451a03', accent: '#92400e', muted: 'rgba(69,26,3,0.55)' },
        };
        const p = palettes[theme] || palettes.dark;

        const grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, p.bg1);
        grad.addColorStop(1, p.bg2);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // Marco sutil
        ctx.strokeStyle = p.accent;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 3;
        ctx.strokeRect(48, 48, W - 96, H - 96);
        ctx.globalAlpha = 1;

        // Comilla decorativa
        ctx.fillStyle = p.accent;
        ctx.globalAlpha = 0.5;
        ctx.font = '900 190px Georgia, serif';
        ctx.textAlign = 'left';
        ctx.fillText('“', 90, 250);
        ctx.globalAlpha = 1;

        // Texto de la cita con ajuste de línea y tamaño adaptativo
        const fontSize = text.length > 320 ? 36 : text.length > 180 ? 44 : text.length > 90 ? 52 : 62;
        const lineHeightPx = fontSize * 1.45;
        ctx.font = `600 ${fontSize}px Georgia, "Times New Roman", serif`;
        ctx.fillStyle = p.text;
        ctx.textAlign = 'center';
        const maxWidth = W - 220;
        const words = text.split(/\s+/);
        const linesOut = [];
        let line = '';
        words.forEach(word => {
            const probe = line ? `${line} ${word}` : word;
            if (ctx.measureText(probe).width > maxWidth && line) {
                linesOut.push(line);
                line = word;
            } else {
                line = probe;
            }
        });
        if (line) linesOut.push(line);
        const blockHeight = linesOut.length * lineHeightPx;
        let y = (H - blockHeight) / 2 + fontSize * 0.8;
        linesOut.forEach(l => { ctx.fillText(l, W / 2, y); y += lineHeightPx; });

        // Separador + autor/libro
        ctx.strokeStyle = p.accent;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(W / 2 - 60, H - 235);
        ctx.lineTo(W / 2 + 60, H - 235);
        ctx.stroke();

        ctx.font = '700 34px Inter, "Helvetica Neue", Arial, sans-serif';
        ctx.fillStyle = p.text;
        ctx.fillText(bookName || 'Libro', W / 2, H - 175, W - 200);
        if (author) {
            ctx.font = '500 27px Inter, "Helvetica Neue", Arial, sans-serif';
            ctx.fillStyle = p.muted;
            ctx.fillText(author, W / 2, H - 128, W - 200);
        }

        ctx.font = '600 21px Inter, "Helvetica Neue", Arial, sans-serif';
        ctx.fillStyle = p.muted;
        ctx.globalAlpha = 0.7;
        ctx.fillText('🦈 SharkReader', W / 2, H - 72);
        ctx.globalAlpha = 1;
    }, [text, theme, bookName, author]);

    const downloadQuoteImage = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.toBlob(blob => {
            if (!blob) return;
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${slugName()}_cita.png`;
            link.click();
            URL.revokeObjectURL(url);
        }, 'image/png');
    };

    return (
        <div className="fixed inset-0 z-[600] flex items-center justify-center bg-black/60 backdrop-blur-sm fade-in p-6"
            onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="Imagen de cita" className="bg-[var(--surface-bg)] rounded-3xl p-5 shadow-2xl border border-[var(--border-color)] max-w-[440px] w-full"
                onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-3">
                    <h3 className="font-black text-base">Imagen de cita</h3>
                    <button onClick={onClose} aria-label="Cerrar" className="p-1.5 opacity-50 hover:opacity-100 transition">
                        <Icons.Close />
                    </button>
                </div>
                <canvas
                    ref={canvasRef}
                    className="w-full rounded-2xl border"
                    style={{ borderColor: 'var(--border-color)', aspectRatio: '1 / 1' }}
                />
                <div className="flex gap-2 mt-4">
                    <button onClick={onClose}
                        className="flex-1 py-2.5 rounded-xl font-bold text-sm bg-black/5 dark:bg-white/5 hover:opacity-80 transition">
                        Cerrar
                    </button>
                    <button onClick={downloadQuoteImage}
                        className="flex-1 py-2.5 rounded-xl font-bold text-sm text-white transition hover:opacity-80"
                        style={{ backgroundColor: 'var(--highlight)' }}>
                        ⬇ Descargar PNG
                    </button>
                </div>
            </div>
        </div>
    );
}
