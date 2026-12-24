import test from 'node:test';
import assert from 'node:assert/strict';
import { groupByMonth, needsImage } from './expenses.js';

test('expenses group by month, newest first, with totals per type', () => {
  const g = groupByMonth([
    { cat: 'purchases', date: '2026-11-30', amount: 100, created: 1 },
    { cat: 'losses', date: '2026-12-02', amount: '40.5', created: 2 },
    { cat: 'purchases', date: '2026-12-20', amount: 60, created: 3 },
  ]);
  assert.deepEqual(g.map((m) => [m.month, m.total]), [['2026-12', 100.5], ['2026-11', 100]]);
  assert.deepEqual(g[0].byCat, { losses: 40.5, purchases: 60 });
  assert.equal(g[0].items[0].date, '2026-12-20');
});

test('invoice photo is required for Blueflame and invoiced purchases only', () => {
  assert.equal(needsImage({ cat: 'blueflame' }), true);
  assert.equal(needsImage({ cat: 'purchases', invoiced: true }), true);
  assert.equal(needsImage({ cat: 'purchases', invoiced: false }), false);
  assert.equal(needsImage({ cat: 'losses' }), false);
  assert.equal(needsImage({ cat: 'used' }), false);
});
