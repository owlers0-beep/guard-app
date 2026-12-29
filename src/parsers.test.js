import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeInvoiceLines } from './parsers.js';

test('the same product on two invoice pages becomes one line', () => {
  const out = mergeInvoiceLines([
    { code: '100200', name: 'Oil  Filter', need: 2, price: 10, got: 0 },
    { code: '100300', name: 'Belt', need: 1, price: 5, got: 0 },
    { code: '100200', name: 'oil filter', need: 3, price: 12, got: 0 },
    { code: '100200', name: 'Spark Plug Wire Kit', need: 1, price: 20, got: 0 }, // باركود منقري غلط واسم ثاني: يبقى لحاله
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].need, 5);
  assert.equal(out[0].price, 11.2); // (2×10 + 3×12) / 5
  assert.equal(out.reduce((a, l) => a + l.need, 0), 7);
});

test('OCR spelling differences of the same product still merge', () => {
  // أسطر حقيقية من فاتورة مصوّرة: نفس الباركود والاسم يختلف شوي
  const out = mergeInvoiceLines([
    { code: '000033', name: 'NGK SP BKRGEIX, Each', need: 60, price: 20.5, got: 0 },
    { code: '000037', name: 'NGK SP LFRGAIX, Each', need: 60, price: 20.5, got: 0 },
    { code: '006869', name: 'SMF Clutch Double Nissan TB48 7 25°', need: 5, price: 900, got: 2 },
    { code: '003058', name: 'Release Bearing Nissan 7.25', need: 5, price: 130, got: 0 },
    { code: '001736', name: 'SupraMan Clutch Double Nissan TB48', need: 2, price: 1140, got: 0 },
    { code: '006869', name: 'SMF Clutch Double Nissan TB48 7.25"', need: 3, price: 900, got: 1 },
    { code: '003058', name: 'Release Bearing Nissan 7.25°', need: 3, price: 130, got: 0 },
    { code: '001736', name: 'SupraMan Clutch Double Nissan TB48 8°', need: 1, price: 1140, got: 0 },
    { code: '000037', name: 'NGK SP LFR6AIX, Each', need: 60, price: 20.5, got: 0 },
    { code: '000033', name: 'NGK SP BKRGEIX. Each', need: 60, price: 20.5, got: 0 },
    { code: '', name: 'Hose', need: 1, price: 5, got: 0 },
    { code: '', name: 'Hose Clamp', need: 1, price: 5, got: 0 },
  ]);
  assert.deepEqual(out.map((l) => [l.code, l.need, l.got]), [
    ['000033', 120, 0], ['000037', 120, 0], ['006869', 8, 3], ['003058', 8, 0], ['001736', 3, 0], ['', 1, 0], ['', 1, 0],
  ]);
});
