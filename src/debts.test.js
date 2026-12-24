import test from 'node:test';
import assert from 'node:assert/strict';
import { debtTotal, debtStatus } from './debts.js';

test('debt total and status', () => {
  const d = { lines: [{ qty: 2, price: 150.5 }, { qty: '3', price: '10' }, { qty: '', price: 99 }], due: '', done: false };
  assert.equal(debtTotal(d), 331);
  assert.equal(debtStatus(d, '2026-12-24'), 'open');
  assert.equal(debtStatus({ ...d, due: '2026-12-20' }, '2026-12-24'), 'overdue');
  assert.equal(debtStatus({ ...d, due: '2026-12-24' }, '2026-12-24'), 'due');
  assert.equal(debtStatus({ ...d, due: '2026-12-20', done: true }, '2026-12-24'), 'paid');
});
