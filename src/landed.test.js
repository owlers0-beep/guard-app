import test from 'node:test';
import assert from 'node:assert/strict';
import { landedCosts } from './landed.js';

test('splits extra costs by line value and converts currency', () => {
  const r = landedCosts(
    [{ code: 'a', need: 10, price: 100 }, { code: 'b', need: 5, price: 20 }], // 1000 + 100 = 1100 AED
    1.02,
    [{ name: 'شحن', amount: 330 }, { name: 'جمارك', amount: '110' }],
  );
  assert.equal(r.goods.toFixed(2), '1122.00');
  assert.equal(r.extrasTotal, 440);
  assert.equal(r.rows[0].share.toFixed(2), '400.00'); // 1000/1100 من 440
  assert.equal(r.rows[0].unit.toFixed(2), '142.00'); // (1020 + 400) / 10
  assert.equal(r.rows[1].unit.toFixed(2), '28.40'); // (102 + 40) / 5
  assert.equal((r.rows[0].total + r.rows[1].total).toFixed(2), r.total.toFixed(2));
});

test('falls back to quantity when there are no prices', () => {
  const r = landedCosts([{ need: 3 }, { need: 1 }], 0, [{ amount: 40 }]);
  assert.equal(r.byValue, false);
  assert.deepEqual(r.rows.map((x) => x.unit), [10, 10]);
});
