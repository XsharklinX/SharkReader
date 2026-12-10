// Fecha local «AAAA-MM-DD». toISOString() da la fecha en UTC: en América, por
// la noche ya es «mañana» (un subrayado del 9 de diciembre salía con fecha 10).
export function localDateKey(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
}
