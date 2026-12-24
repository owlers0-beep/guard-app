// فواتير الديون: منتجات انأخذت وتنسدد لاحقاً
export const debtTotal = (d) => d.lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);

// paid = تم السداد، open = مفتوحة بدون موعد، overdue = فات موعدها، due = لها موعد ما جا
export function debtStatus(d, today = new Date().toISOString().slice(0, 10)) {
  if (d.done) return 'paid';
  if (!d.due) return 'open';
  return d.due < today ? 'overdue' : 'due';
}

export const DEBT_LABEL = { paid: 'تم السداد ✓', open: 'مفتوحة', overdue: 'متأخرة', due: 'مستحقة' };
