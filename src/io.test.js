import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { readSheet } from './io.js';

const header = 'رقم الفاتورة,Sku,الإجمالي\nINV-1,003085,1٬250.50\n';

test('reads Arabic CSV in UTF-8 (with and without BOM)', () => {
  for (const csv of [header, '\uFEFF' + header]) {
    const [row] = readSheet(new TextEncoder().encode(csv).buffer);
    assert.equal(row['رقم الفاتورة'], 'INV-1');
    assert.equal(row.Sku, '003085'); // leading zeros kept
  }
});

test('reads Arabic CSV saved by Excel as Windows-1256', () => {
  // "رقم" in Windows-1256
  const bytes = new Uint8Array([0xd1, 0xde, 0xe3, 0x2c, 0x41, 0x0a, 0x31, 0x2c, 0x32, 0x0a]);
  assert.deepEqual(readSheet(bytes.buffer), [{ 'رقم': '1', A: '2' }]);
});

test('still reads xlsx', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ 'رقم الفاتورة': 'INV-2' }]), 'S');
  assert.equal(readSheet(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))[0]['رقم الفاتورة'], 'INV-2');
});
