import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseSallaInvoicePages } from './accounting.js';

// 5 real Salla invoices (9 pages), customer details removed
const pages = JSON.parse(fs.readFileSync(new URL('./fixtures/salla-invoices.json', import.meta.url)));
const catalog = [
  { sku: 'd864941', name: 'كت انتيك كامل للفتك من شركة AFE', aliases: [], cost: 1500 },
  { sku: 'd881933', name: 'طرمبة بنزين رياضية AEM340', aliases: [], cost: 300 },
];
const recs = parseSallaInvoicePages(pages, catalog);
const byNo = Object.fromEntries(recs.map((r) => [r.orderNo, r]));

test('reads every invoice with the right order number, date and payment', () => {
  assert.deepEqual(recs.map((r) => [r.orderNo, r.date, r.paymentMethod]), [
    ['297235553', '2026-11-01', 'Tamara'],
    ['297517240', '2026-11-02', 'Bank Transfer'],
    ['297629313', '2026-11-02', 'Emkan'],
    ['298502718', '2026-11-06', 'Mada'],
    ['298514550', '2026-11-06', 'Credit Card'],
  ]);
});

test('totals, shipping and discount add up', () => {
  assert.equal(byNo['297235553'].revenue, 2219);
  assert.equal(byNo['297235553'].shipping, 20);
  const multi = byNo['298502718']; // two pages, 5 products, coupon
  assert.equal(multi.revenue, 1702.12);
  assert.equal(multi.shipping, 64);
  assert.equal(multi.items.length, 5);
  assert.deepEqual(multi.items.map((i) => i.quantity), [1, 4, 1, 1, 1]);
  assert.ok(!multi.flags.some((f) => f.includes('لا يطابق')));
});

test('a shipping-only order has no products', () => {
  assert.equal(byNo['297517240'].items.length, 0);
});

test('product names match the catalog even though the PDF loses spaces', () => {
  assert.equal(byNo['297235553'].items[0].resolvedSku, 'd864941');
  assert.equal(byNo['297235553'].cost, 1500);
  assert.equal(byNo['297235553'].profit, 2219 - 1500 - 20 - Math.round(2219 * 0.0699 * 1.15 * 100) / 100);
  assert.equal(byNo['297629313'].items[0].resolvedSku, 'd881933'); // name wraps onto a second line
});

test('picks the variant from the option values printed under the product', () => {
  const variants = [
    { sku: 'v1', name: 'كت انتيك كامل للفتك من شركة AFE-٢٠١٦ وتحت', aliases: ['كت انتيك كامل للفتك من شركة AFE'], cost: 1400 },
    { sku: 'v2', name: 'كت انتيك كامل للفتك من شركة AFE-٢٠١٧ وفوق', aliases: ['كت انتيك كامل للفتك من شركة AFE'], cost: 1600 },
  ];
  const [first] = parseSallaInvoicePages(pages, variants);
  assert.equal(first.items[0].resolvedSku, 'v1'); // invoice says "موديل السيارة: ٢٠١٦ وتحت"
  assert.equal(first.cost, 1400);
});

test('reads the date when an Arabic label sits between the month and the year', () => {
  // كذا طلع النص في 24 فاتورة حقيقية
  const page = JSON.parse(JSON.stringify(pages[0]));
  for (const t of page.items.filter((i) => /Sunday 1 November 2026/.test(i.str))) t.str = t.str.replace('November 2026', 'November   : ﺐ ﻠ ﻄ ﻟ ا   ﺦ ﻳ ر ﺎ ﺗ  2026');
  assert.equal(parseSallaInvoicePages([page, ...pages.slice(1)], catalog)[0].date, '2026-11-01');
});
