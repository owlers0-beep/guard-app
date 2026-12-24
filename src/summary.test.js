import test from 'node:test';
import assert from 'node:assert/strict';
import { monthKey, monthlySummary } from './summary.js';

test('month key from different date formats', () => {
  assert.equal(monthKey('2026-12-24'), '2026-12');
  assert.equal(monthKey('2026/3/5 14:00'), '2026-03');
  assert.equal(monthKey('24/11/2026'), '2026-11');
  assert.equal(monthKey(''), '');
});

test('net profit per month = sales profit - all expenses', () => {
  const s = monthlySummary(
    [
      { date: '2026-12-02', revenue: 1000, profit: 300 },
      { date: '2026-12-09', revenue: 500, profit: null }, // بدون تكلفة
      { date: '05/11/2026', revenue: 200, profit: 80 },
    ],
    [
      { date: '2026-12-10', cat: 'losses', amount: 50 },
      { date: '2026-12-11', cat: 'blueflame', amount: '70.5' },
    ],
  );
  assert.deepEqual(s.map((g) => g.month), ['2026-12', '2026-11']);
  assert.deepEqual([s[0].revenue, s[0].profit, s[0].expenses, s[0].net, s[0].noCost], [1500, 300, 120.5, 179.5, 1]);
  assert.deepEqual(s[0].byCat, { losses: 50, blueflame: 70.5 });
  assert.equal(s[1].net, 80);
});
