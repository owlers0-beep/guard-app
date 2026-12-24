// المصروفات: كل مصروف له نوع وتاريخ ومبلغ، وتنعرض مقسومة على الأشهر
export const EXP_CATS = {
  purchases: 'المشتريات',
  blueflame: 'Blueflame',
  losses: 'الخسائر',
  used: 'منتجات استخدمها المحل',
};

// صورة الفاتورة إجبارية لـ Blueflame وللمشتريات المفوترة
export const needsImage = (e) => e.cat === 'blueflame' || (e.cat === 'purchases' && !!e.invoiced);

export function groupByMonth(list) {
  const months = new Map();
  for (const e of list) {
    const k = String(e.date || '').slice(0, 7);
    if (!months.has(k)) months.set(k, { month: k, total: 0, byCat: {}, items: [] });
    const g = months.get(k), a = Number(e.amount) || 0;
    g.total += a;
    g.byCat[e.cat] = (g.byCat[e.cat] || 0) + a;
    g.items.push(e);
  }
  const out = [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
  for (const g of out) g.items.sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  return out;
}
