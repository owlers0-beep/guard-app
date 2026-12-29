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

test('editing a product updates the catalog and every order with it', async () => {
  const { applyProductEdit, orderProducts, productKey } = await import('./accounting.js');
  const cat = [{ sku: 'd000001', name: 'قلم', aliases: [], cost: 10 }];
  const r = (id, items) => recalculateAccountingRecord({ id, orderNo: id, shippingAmount: 0, paymentMethod: 'Cash', revenue: 100, baseFlags: [], items }, cat);
  // منتج مو في الكتالوج، في طلبين؛ وفي الطلب الثاني تكلفة يدوية قديمة
  const orders = [
    r('1', [{ sku: 'b000777', name: 'دفتر', quantity: 2 }, { sku: 'd000001', name: 'قلم', quantity: 1 }]),
    r('2', [{ sku: '', name: 'دفتر', quantity: 3, manualUnitCost: 4 }]),
    r('3', [{ sku: 'd000001', name: 'قلم', quantity: 5 }]),
  ];
  assert.equal(orders[0].cost, null);
  const key = productKey(orders[0].items[0]);
  // طلب 2 بدون SKU فمفتاحه الاسم: نعدّل مجموعة SKU أول
  const out = applyProductEdit(cat, orders, key, { sku: 'B000777', name: 'دفتر كبير', barcode: '6281', cost: 7 });
  const p = out.catalog.find((x) => x.sku === 'b000777');
  assert.equal(p.cost, 7);
  assert.equal(p.barcode, '6281');
  assert.ok(p.aliases.includes('دفتر'));
  assert.equal(out.count, 1);
  assert.equal(out.orders[0].cost, 24); // 2×7 + 1×10
  assert.equal(out.orders[0].profit, 76); // كاش بدون رسوم دفع
  // الاسم صار اسم بديل للمنتج، فطلب 2 يطابقه بالاسم بعد ما تنمسح التكلفة اليدوية لما نعدّل مجموعته
  const key2 = productKey(out.orders[1].items[0]);
  const out2 = applyProductEdit(out.catalog, out.orders, key2, { sku: 'b000777', name: 'دفتر كبير', barcode: '6281', cost: 8 });
  assert.equal(out2.orders[1].cost, 24); // 3×8، والتكلفة اليدوية 4 انمسحت
  assert.equal(out2.orders[0].cost, 26); // 2×8 + 10: الطلب الأول تحدّث بعد
  assert.equal(out2.orders[2].cost, 50); // منتج ثاني ما تغيّر
  assert.equal(orderProducts(out2.orders).find((g) => g.sku === 'b000777').orders, 2);
  assert.throws(() => applyProductEdit(cat, orders, key, { sku: ' ' }));
});

test('changing a product SKU keeps its orders linked to it', async () => {
  const { applyProductEdit, productKey } = await import('./accounting.js');
  const cat = [{ sku: 'd000001', name: 'قلم', aliases: [], cost: 10 }];
  const o = recalculateAccountingRecord({ id: '1', orderNo: '1', shippingAmount: 0, paymentMethod: 'Cash', revenue: 50, baseFlags: [], items: [{ sku: 'd000001', name: 'قلم', quantity: 2 }] }, cat);
  const out = applyProductEdit(cat, [o], productKey(o.items[0]), { sku: 'd000009', name: 'قلم', barcode: '', cost: 12 });
  assert.deepEqual(out.catalog.map((p) => p.sku), ['d000009']);
  assert.equal(out.orders[0].cost, 24);
  assert.equal(out.orders[0].items[0].resolvedSku, 'd000009');
});
