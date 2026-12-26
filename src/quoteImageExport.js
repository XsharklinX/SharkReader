// Canvas exporters for highlights and single quotes

export function exportAllQuotesAsImage(books, { onEmpty, onExported } = {}) {
    const allQuotes = books.flatMap(b =>
        (b.bookmarks || [])
            .filter(bm => bm.note && bm.note.includes('[Subrayado]'))
            .map(bm => ({
                text: bm.note.replace('[Subrayado] ', '').replace(/^"(.*?)"\.\.\.$/, '$1').replace(/^"(.*?)"$/, '$1'),
                book: b.name,
                author: b.author || '',
                date: bm.date || '',
            }))
    );
    if (!allQuotes.length) {
        onEmpty?.();
        return;
    }

    const W = 820;
    const PAD = 32;
    const GAP = 14;
    const ctx2 = document.createElement('canvas').getContext('2d');
    ctx2.font = '14px system-ui, sans-serif';

    const measured = allQuotes.map(q => {
        const words = q.text.split(' ');
        const maxW = W - PAD * 2 - 56;
        let line = '';
        let lines = 0;
        for (const w of words) {
            const test = line + w + ' ';
            if (ctx2.measureText(test).width > maxW && line) {
                lines++;
                line = w + ' ';
            } else {
                line = test;
            }
        }
        if (line.trim()) lines++;
        const textH = Math.min(lines, 4) * 22;
        return Math.max(90, textH + 56);
    });

    const totalH = PAD * 2 + measured.reduce((s, h) => s + h + GAP, 0) - GAP + 48;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, totalH);

    ctx.fillStyle = '#3b82f6';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('🦈 Shark Reader — Mis Subrayados', PAD, 28);
    ctx.fillStyle = '#334155';
    ctx.fillRect(PAD, 36, W - PAD * 2, 1);

    let y = PAD + 36;
    allQuotes.forEach((q, i) => {
        const cardH = measured[i];
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.roundRect(PAD, y, W - PAD * 2, cardH, 12);
        ctx.fill();

        ctx.fillStyle = '#3b82f6';
        ctx.fillRect(PAD, y, 4, cardH);

        ctx.font = 'bold 34px Georgia, serif';
        ctx.fillStyle = '#3b82f680';
        ctx.fillText('“', PAD + 14, y + 34);

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '14px system-ui, sans-serif';
        const words = q.text.split(' ');
        const maxW = W - PAD * 2 - 56;
        let line = '';
        let lineY = y + 24;
        let lineCount = 0;
        for (const word of words) {
            const test = line + word + ' ';
            if (ctx.measureText(test).width > maxW && line) {
                if (lineCount < 3) {
                    ctx.fillText(line.trim(), PAD + 48, lineY);
                } else {
                    ctx.fillText(line.trim().slice(0, -3) + '…', PAD + 48, lineY);
                    break;
                }
                line = word + ' ';
                lineY += 22;
                lineCount++;
            } else {
                line = test;
            }
        }
        if (line.trim() && lineCount < 4) ctx.fillText(line.trim(), PAD + 48, lineY);

        ctx.fillStyle = '#64748b';
        ctx.font = 'italic 11px system-ui, sans-serif';
        ctx.fillText(`— ${q.book}${q.author ? ' · ' + q.author : ''}  ${q.date}`, PAD + 14, y + cardH - 12);

        y += cardH + GAP;
    });

    canvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Mis_Subrayados.png';
        a.click();
        URL.revokeObjectURL(url);
    }, 'image/png');
    onExported?.();
}

export function exportSingleQuoteAsImage({ text, bookName, author, theme, onExported }) {
    const W = 640;
    const H = 360;
    const PAD = 40;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const isDark = theme === 'dark' || theme === 'sepia';
    const bg = theme === 'sepia' ? '#f5f0e8' : theme === 'dark' ? '#0f172a' : '#ffffff';
    const accent = '#3b82f6';
    const textColor = isDark ? '#e2e8f0' : '#1e293b';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 5, H);

    ctx.font = 'bold 80px Georgia, serif';
    ctx.fillStyle = accent + '33';
    ctx.fillText('"', PAD, PAD + 50);

    ctx.font = '18px system-ui, sans-serif';
    ctx.fillStyle = textColor;
    const maxW = W - PAD * 2 - 20;
    const words = text.split(' ');
    let line = '';
    let y = PAD + 70;
    let lineCount = 0;
    for (const word of words) {
        const test = line + word + ' ';
        if (ctx.measureText(test).width > maxW && line) {
            if (lineCount < 6) {
                ctx.fillText(line.trim(), PAD + 20, y);
                y += 28;
                lineCount++;
            } else {
                break;
            }
            line = word + ' ';
        } else {
            line = test;
        }
    }
    if (line.trim() && lineCount < 7) ctx.fillText(line.trim(), PAD + 20, y);

    ctx.fillStyle = isDark ? '#64748b' : '#94a3b8';
    ctx.font = 'italic 13px system-ui, sans-serif';
    ctx.fillText(`— ${bookName}${author ? ' · ' + author : ''}`, PAD, H - 20);

    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillStyle = accent;
    ctx.textAlign = 'right';
    ctx.fillText('🦈 Shark Reader', W - PAD, H - 20);

    canvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Quote_${bookName.replace(/\s+/g, '_').slice(0, 20)}.png`;
        a.click();
        URL.revokeObjectURL(url);
    }, 'image/png');
    onExported?.();
}
