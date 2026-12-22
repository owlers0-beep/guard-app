// حساب التكلفة الفعلية للمنتجات (Landed cost): سعر الفاتورة × سعر الصرف + نصيب كل صنف من المصاريف الجانبية.
// المصاريف تتوزع حسب قيمة كل سطر (الأغلى ياخذ نصيب أكبر)، ولو ما فيه أسعار تتوزع حسب الكمية.
export function landedCosts(lines, rate, extras) {
  const r = rate > 0 ? rate : 1;
  const extrasTotal = (extras || []).reduce((a, x) => a + (Number(x.amount) || 0), 0);
  const rows = lines.map((l) => ({ ...l, lineSar: (Number(l.price) || 0) * (Number(l.need) || 0) * r }));
  const goods = rows.reduce((a, x) => a + x.lineSar, 0);
  const qty = rows.reduce((a, x) => a + (Number(x.need) || 0), 0);
  for (const x of rows) {
    const weight = goods > 0 ? x.lineSar / goods : qty > 0 ? (Number(x.need) || 0) / qty : 0;
    x.share = extrasTotal * weight;
    x.total = x.lineSar + x.share;
    x.unit = x.need > 0 ? x.total / x.need : 0;
  }
  return { rows, goods, extrasTotal, total: goods + extrasTotal, byValue: goods > 0 };
}
