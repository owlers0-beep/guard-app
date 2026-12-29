// جلسات الجرد: قائمة الأصناف مشتركة، وكل جلسة لها كمياتها وكمية النظام وملاحظاتها.
// الجلسة المفتوحة تعيش في الأصناف نفسها؛ الجلسات السابقة تنحفظ صفوف مختصرة:
// [sku, كمية النظام, المعدود, انعدّ؟, ملاحظة, اسم الصنف المضاف يدوياً]
export const snapshot = (items) => items.map((i) => [i.sku, i.expected, i.counted, i.t ? 1 : 0, i.note || '', i.custom ? i.name : '']);

// يرجّع كميات جلسة محفوظة للأصناف (يعدّلها في مكانها)، وأي صنف يدوي مو في القائمة ينضاف
export function restore(items, rows) {
  const by = new Map(rows.map((r) => [r[0], r]));
  for (const i of items) {
    const r = by.get(i.sku);
    if (r) { i.expected = r[1]; i.counted = r[2]; i.t = !!r[3]; i.note = r[4]; by.delete(i.sku); }
    else { i.counted = 0; i.t = false; i.note = ''; }
  }
  for (const r of by.values()) if (r[3] || r[2] > 0) items.push({ sku: r[0], name: r[5] || r[0], expected: r[1], counted: r[2], note: r[4], dup: false, custom: true, t: !!r[3] });
  return items;
}

export function clearCounts(items) {
  for (const i of items) { i.counted = 0; i.t = false; i.note = ''; }
}

export const touchedCount = (items) => items.filter((i) => i.t || i.counted > 0).length;

export function summary(rows) {
  const done = rows.filter((r) => r[3] || r[2] > 0);
  return { items: done.length, pieces: done.reduce((a, r) => a + r[2], 0), diffs: done.filter((r) => r[2] !== r[1]).length };
}
