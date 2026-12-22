import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInvoiceOcr } from './ocr.js';

// أسطر حقيقية من قراءة OCR لعروض أسعار مصوّرة، بأخطائها (فواصل ضايعة، | و ] زيادة)
test('reads noisy OCR quotation lines by checking qty × price = total', () => {
  const r = parseInvoiceOcr([
    'Quotation # S111256',
    '003740 |SupraMan Double Friction Disc Toyota 1FZ 2.00 Units| 500.00 1.000.00 AED| S%| 5000AED 1,050.00 AED',
    '007217 | Oil Drain Pan 16L, HDPE Black 1.00 Units 44.00 44 00 AED | 5% 2.20 AED 46.20 AED',
    '| 005968 | OE-Style Exhaust Headers Nissan Patrol TB48 3 500]1.400.00 7.000.00 AED | 5% 350.00 AED | 7.350.00 AED',
    '006870 | SMF Clutch Double Toyota 1FZ 7.25" 5.00 Units 900.00 450000 AED | 5%| 22500 AED 4.725 00 AED',
    '001736 |SupraMan Clutch Double Nissan TB48 2.00 Units | 1.14000 2280.00 AED| S%| 14.00 AED 2.394 00 AED',
    '007368 |SupraMan Clutch Double Plate TB48 10° 10.00] 1400.00 14,000.00 AED | 5% | 700.00 AED 14,700 00 AED',
    'Untaxed Amount 28.824.00 AED',
  ].join('\n'));
  assert.equal(r.title, 'S111256');
  assert.deepEqual(r.lines.map((l) => [l.code, l.need]), [['003740', 2], ['007217', 1], ['005968', 5], ['006870', 5], ['001736', 2], ['007368', 10]]);
  assert.equal(r.lines[1].name, 'Oil Drain Pan 16L, HDPE Black');
  assert.deepEqual(r.lines.map((l) => l.price), [500, 44, 1400, 900, 1140, 1400]);
  assert.equal(r.complete, true);
});

test('flags a quotation whose lines do not add up to the subtotal', () => {
  const r = parseInvoiceOcr('007217 | Oil Drain Pan 1.00 Units 44.00 44.00 AED\nUntaxed Amount 6,099.00 AED');
  assert.equal(r.lines.length, 1);
  assert.equal(r.complete, false);
});
