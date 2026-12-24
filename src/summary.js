// ملخص كل شهر: المبيعات، وربحها، والمصروفات، وصافي الربح بعد المصروفات
export function monthKey(s) {
  const t = String(s || '');
  let m = t.match(/(\d{4})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = t.match(/\d{1,2}[-/.](\d{1,2})[-/.](\d{4})/); // يوم/شهر/سنة
  return m ? `${m[2]}-${m[1].padStart(2, '0')}` : '';
}

export function monthlySummary(orders, expenses) {
  const months = new Map();
  const get = (k) => {
    if (!months.has(k)) months.set(k, { month: k, revenue: 0, profit: 0, orders: 0, noCost: 0, expenses: 0, byCat: {} });
    return months.get(k);
  };
  for (const o of orders || []) {
    const g = get(monthKey(o.date));
    g.orders++;
    g.revenue += o.revenue || 0;
    if (o.profit == null) g.noCost++; // فاتورة بدون تكلفة ما ندخل ربحها، مثل قسم المحاسبة
    else g.profit += o.profit;
  }
  for (const e of expenses || []) {
    const g = get(monthKey(e.date)), a = Number(e.amount) || 0;
    g.expenses += a;
    g.byCat[e.cat] = (g.byCat[e.cat] || 0) + a;
  }
  const out = [...months.values()];
  for (const g of out) g.net = g.profit - g.expenses;
  return out.sort((a, b) => (b.month || '0').localeCompare(a.month || '0')); // بدون تاريخ آخر شي
}
