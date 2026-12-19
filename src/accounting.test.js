import test from 'node:test';
import assert from 'node:assert/strict';
import { combineSources, recalculateAccountingRecord } from './accounting.js';

const catalog = [{ sku: 'd000001', name: 'قلم', aliases: [], cost: 10 }];
const rec = (r) => recalculateAccountingRecord({ shippingAmount: 0, baseFlags: [], ...r }, catalog);

test('one order in Roaa and Salla becomes one row with Salla payment', () => {
  const roaa = rec({ id: 'roaa:1', orderNo: '#123456', source: 'رواء CSV', paymentMethod: '', revenue: 100, items: [{ sku: 'd000001', name: 'قلم', quantity: 2 }] });
  const salla = rec({ id: 'salla:123456', orderNo: '123456', source: 'سلة PDF', paymentMethod: 'Mada', revenue: 100, items: [{ sku: '', name: 'قلم', quantity: 2 }] });
  const other = rec({ id: 'salla:999999', orderNo: '999999', source: 'سلة PDF', paymentMethod: 'Cash', revenue: 50, items: [{ sku: '', name: 'قلم', quantity: 1 }] });
  assert.equal(roaa.profit, null); // no payment method yet

  const out = combineSources([roaa, salla, other], catalog);
  assert.deepEqual(out.map((o) => o.id), ['roaa:1', 'salla:999999']);
  assert.equal(out[0].paymentMethod, 'Mada');
  assert.equal(out[0].profit, 100 - 20 - 1.15); // 1% Mada fee + 15% VAT
});

test('a manual payment method on a Roaa invoice is kept', () => {
  const roaa = rec({ id: 'roaa:1', orderNo: '5', source: 'رواء CSV', paymentMethod: 'Cash', revenue: 10, items: [] });
  const salla = rec({ id: 'salla:5', orderNo: '5', source: 'سلة PDF', paymentMethod: 'Mada', revenue: 10, items: [] });
  assert.equal(combineSources([roaa, salla], catalog)[0].paymentMethod, 'Cash');
});

test('a product with cost 0 uses its buy price', async () => {
  const { parseCostCatalogRows } = await import('./accounting.js');
  const [p] = parseCostCatalogRows([{ 'Product Name': 'دبة', 'Product SKU': 'b000189', Cost: 0, 'DEF Buy Price': 538 }]);
  assert.equal(p.cost, 538);
});
