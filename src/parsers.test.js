import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeInvoiceLines } from './parsers.js';

test('the same product on two invoice pages becomes one line', () => {
  const out = mergeInvoiceLines([
    { code: '100200', name: 'Oil  Filter', need: 2, price: 10, got: 0 },
    { code: '100300', name: 'Belt', need: 1, price: 5, got: 0 },
    { code: '100200', name: 'oil filter', need: 3, price: 12, got: 0 },
    { code: '100200', name: 'Oil Filter XL', need: 1, price: 20, got: 0 }, // نفس الباركود باسم مختلف: يبقى لحاله
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].need, 5);
  assert.equal(out[0].price, 11.2); // (2×10 + 3×12) / 5
  assert.equal(out.reduce((a, l) => a + l.need, 0), 7);
});
