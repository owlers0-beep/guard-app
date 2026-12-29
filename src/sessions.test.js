import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, restore, clearCounts, summary } from './sessions.js';

const list = () => [
  { sku: 'd000001', name: 'قلم', expected: 5, counted: 4, t: true, note: 'تالف 1', dup: false },
  { sku: 'd000002', name: 'دفتر', expected: 2, counted: 0, t: false, note: '', dup: false },
  { sku: 'x1', name: 'صنف يدوي', expected: 0, counted: 3, t: true, note: '', dup: false, custom: true },
];

test('a saved session comes back with its own counts', () => {
  const items = list();
  const rows = snapshot(items);
  assert.deepEqual(summary(rows), { items: 2, pieces: 7, diffs: 2 });
  // جلسة جديدة: الكميات تتصفّر والأصناف تبقى
  clearCounts(items);
  assert.equal(items.length, 3);
  assert.ok(items.every((i) => i.counted === 0 && !i.t && !i.note));
  items[1].counted = 9; items[1].t = true; items[0].expected = 50; // عدّ في الجلسة الجديدة وملف نظام جديد
  const second = snapshot(items);
  // الصنف اليدوي انحذف من القائمة، ويرجع مع جلسته
  const back = restore(items.filter((i) => !i.custom), rows);
  assert.deepEqual(back.map((i) => [i.sku, i.expected, i.counted, i.t, i.note]), [
    ['d000001', 5, 4, true, 'تالف 1'],
    ['d000002', 2, 0, false, ''],
    ['x1', 0, 3, true, ''],
  ]);
  assert.equal(back[2].name, 'صنف يدوي');
  assert.deepEqual(summary(second), { items: 1, pieces: 9, diffs: 1 });
});
