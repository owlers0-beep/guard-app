import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { buildMonthlyReport } from './io.js';

test('monthly report follows the template layout and formulas', () => {
  const wb = XLSX.read(XLSX.write(buildMonthlyReport([
    { orderNo: '275476317', payment: 'مدى', revenue: 319, cost: 136.26, shipping: 20 },
    { orderNo: '275509506', payment: 'تابي/تمارا', revenue: 139, cost: 36.7, shipping: 20 },
  ]), { type: 'array', bookType: 'xlsx' }));
  assert.deepEqual(wb.SheetNames, ['تقرير الشهر', 'لوحة التحكم']);
  const ws = wb.Sheets['تقرير الشهر'];
  assert.deepEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((c) => ws[c + '1'].v),
    ['رقم الطلب', 'طريقة الدفع', 'قيمة الطلب الإجمالية', 'تكلفة الطلب', 'رسوم الدفع', 'رسوم الشحن', 'صافي الربح بعد جميع الرسوم', 'هامش الربح %']);
  assert.equal(ws.A2.v, 275476317);
  assert.equal(ws.B7.v, 458); // total sales, cached
  assert.equal(ws.E2.f, 'IF(B2="تابي/تمارا",C2*6.99%*1.15,IF(B2="ابل باي",C2*2.2%*1.15,IF(B2="مدى",C2*1%*1.15,0)))');
  assert.equal(ws.G3.f, 'IF(C3=0,"",C3-D3-E3-F3)');
  assert.ok(Math.abs(ws.G2.v - (319 - 136.26 - 319 * 0.01 * 1.15 - 20)) < 1e-9); // cached value for phone previews
  assert.equal(ws.A6.v, 'ملخص الشهر');
  assert.equal(ws.B7.f, 'SUM(C2:C3)');
  const dash = wb.Sheets['لوحة التحكم'];
  assert.equal(dash.B3.f, "'تقرير الشهر'!B7");
  assert.equal(dash.A12.v, 'مدى');
  assert.equal(dash.B12.f, "COUNTIF('تقرير الشهر'!B2:B3,A12)");
});
