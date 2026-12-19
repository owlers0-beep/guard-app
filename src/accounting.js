import { normSku } from './util.js';
import { groupRows } from './parsers.js';

const text = (v) => String(v == null ? '' : v).trim();
const key = (v) => text(v).toLowerCase().replace(/\s+/g, ' ');
const mapDigits = (s) => String(s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const amount = (v) => {
  const s = mapDigits(text(v)).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/[^\d.+-]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const nameKey = (v) => mapDigits(text(v).normalize('NFKC').toLowerCase())
  .replace(/[\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي')
  .match(/[\p{L}\p{N}]+/gu)?.sort().join(' ') || '';

function pick(row, names) {
  const keys = Object.keys(row || {});
  for (const name of names) {
    const found = keys.find((k) => key(k) === key(name));
    if (found && row[found] != null && text(row[found]) !== '') return row[found];
  }
  return '';
}

function optionsFrom(row) {
  const values = [];
  for (let i = 1; i <= 10; i++) {
    const v = pick(row, ['Option ' + i + ' value', '[' + i + '] القيمة']);
    if (text(v)) values.push(text(v));
  }
  return values;
}

export function parseCostCatalogRows(rows) {
  const products = [];
  for (const raw of rows || []) {
    const row = {};
    for (const k in raw) row[text(k)] = raw[k];
    const sku = normSku(pick(row, ['Product SKU', 'Variant SKU', 'SKU', 'رمز المنتج sku', 'رمز المنتج']));
    if (!sku) continue;
    const baseName = text(pick(row, ['Product Name', 'أسم المنتج', 'اسم المنتج']));
    const variantName = text(pick(row, ['Variant Name', 'اسم الخيار', 'اسم المتغير']));
    const optionValues = optionsFrom(row);
    const name = variantName || [baseName, ...optionValues].filter(Boolean).join(' - ') || 'بدون اسم';
    const aliases = [...new Set([name, variantName, [baseName, ...optionValues].filter(Boolean).join(' - '), baseName].map(text).filter(Boolean))];
    const headerHasCost = Object.keys(row).some((h) => key(h) === 'cost' || key(h) === 'التكلفة');
    const rawCost = headerHasCost
      ? pick(row, ['Cost', 'التكلفة'])
      : pick(row, ['DEF Buy Price', 'Buy Price', 'سعر الشراء']);
    const n = amount(rawCost);
    const barcode = text(pick(row, ['BarCode', 'Variant BarCode', 'Barcode', 'الباركود']));
    products.push({
      sku, name, baseName, aliases, barcode: normSku(barcode), cost: n != null && n > 0 ? n : null,
      source: text(pick(row, ['type'])) || 'product',
    });
  }
  return products;
}

export function mergeCostCatalog(existing, incoming) {
  const bySku = new Map((existing || []).map((p) => [normSku(p.sku), { ...p }]));
  for (const item of incoming || []) {
    const sku = normSku(item.sku);
    const old = bySku.get(sku);
    if (!old) {
      bySku.set(sku, { ...item, sku });
      continue;
    }
    const aliases = [...new Set([...(old.aliases || []), ...(item.aliases || []), old.name, item.name].map(text).filter(Boolean))];
    const conflict = old.skuConflict || (old.cost != null && item.cost != null && Math.abs(old.cost - item.cost) > 0.01);
    bySku.set(sku, {
      ...old,
      name: old.name || item.name,
      aliases,
      barcode: old.barcode || item.barcode,
      cost: old.cost == null ? item.cost : old.cost,
      skuConflict: Boolean(conflict),
      conflictCosts: conflict ? [...new Set([old.cost, item.cost].filter((n) => n != null))] : old.conflictCosts,
    });
  }
  return [...bySku.values()];
}

function indexCatalog(catalog) {
  const sku = new Map(), barcode = new Map(), aliases = new Map();
  const add = (map, k, item) => {
    if (!k) return;
    const list = map.get(k) || [];
    if (!list.some((p) => p.sku === item.sku)) list.push(item);
    map.set(k, list);
  };
  for (const p of catalog || []) {
    add(sku, normSku(p.sku), p);
    add(barcode, normSku(p.barcode), p);
    for (const a of [p.name, ...(p.aliases || [])]) add(aliases, nameKey(a), p);
  }
  return { sku, barcode, aliases };
}

function resolveProduct(line, index) {
  const code = normSku(line.sku);
  if (code) {
    const direct = index.sku.get(code) || [];
    if (direct.length === 1 && !direct[0].skuConflict) return { product: direct[0], method: 'sku' };
    if (direct.length > 1 || direct[0]?.skuConflict) return { conflict: true, method: 'sku' };
    const byBarcode = index.barcode.get(code) || [];
    if (byBarcode.length === 1 && !byBarcode[0].skuConflict) return { product: byBarcode[0], method: 'barcode' };
    if (byBarcode.length > 1 || byBarcode[0]?.skuConflict) return { conflict: true, method: 'barcode' };
  }
  const nk = nameKey(line.name);
  if (nk) {
    const named = index.aliases.get(nk) || [];
    if (named.length === 1 && !named[0].skuConflict) return { product: named[0], method: code ? 'name-mismatch' : 'name' };
    if (named.length > 1 || named[0]?.skuConflict) return { conflict: true, method: 'name' };
    const tokens = (s) => nameKey(s).split(' ').filter((t) => t.length > 1);
    const a = new Set(tokens(line.name));
    const candidates = [];
    for (const p of new Set([...index.sku.values()].flat())) {
      const names = [p.name, ...(p.aliases || [])];
      let score = 0;
      for (const n of names) {
        const b = new Set(tokens(n));
        const overlap = [...a].filter((t) => b.has(t)).length;
        score = Math.max(score, overlap / Math.max(1, new Set([...a, ...b]).size));
      }
      candidates.push({ product: p, score });
    }
    candidates.sort((x, y) => y.score - x.score);
    if (candidates[0]?.score >= 0.9 && candidates[0].score - (candidates[1]?.score || 0) >= 0.08 && !candidates[0].product.skuConflict)
      return { product: candidates[0].product, method: 'approximate-name' };
  }
  return { product: null, method: 'missing' };
}

export function paymentRate(method) {
  const m = text(method).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  if (/tamara|tabby|emkan|امكان|إمكان|تابي|تمارا/.test(m)) return 0.0699;
  if (/applepay|apple|creditcard|card|بطاقةائتمانية|بطاقة|فيزا|ماستركارد/.test(m)) return 0.022;
  if (/mada|مدى|مدي/.test(m)) return 0.01;
  if (/cash|banktransfer|transfer|كاش|نقد|تحويل|عندالاستلام/.test(m)) return 0;
  return null;
}

export function recalculateAccountingRecord(record, catalog) {
  const index = indexCatalog(catalog);
  const flags = [...(record.baseFlags || [])];
  let productCost = 0;
  let allCostsKnown = true;
  const items = (record.items || []).map((line) => {
    const match = resolveProduct(line, index);
    const quantity = Number(line.quantity) || 0;
    let unitCost = null;
    let issue = '';
    if (match.method === 'barcode') { issue = 'قيمة SKU طابقت باركود منتج؛ راجع الكود'; flags.push(issue); }
    else if (match.method === 'name-mismatch') { issue = 'SKU مختلف عن كتالوج المنتج؛ تمت المطابقة بالاسم'; flags.push(issue); }
    else if (match.method === 'approximate-name') { issue = 'مطابقة تقريبية لاسم المنتج؛ راجعها'; flags.push(issue); }
    const manualCost = line.manualUnitCost === '' || line.manualUnitCost == null ? null : Number(line.manualUnitCost);
    if (manualCost != null && Number.isFinite(manualCost) && manualCost >= 0) {
      unitCost = manualCost;
    } else if (match.conflict) {
      allCostsKnown = false;
      issue = 'SKU أو اسم المنتج متضارب في الكتالوج';
      flags.push(issue);
    } else if (!match.product || match.product.cost == null) {
      allCostsKnown = false;
      const costIssue = match.product ? 'تكلفة المنتج غير مسجلة' : 'لم تتم مطابقة المنتج مع الكتالوج';
      issue = issue ? issue + '؛ ' + costIssue : costIssue;
      flags.push(costIssue);
    } else {
      unitCost = match.product.cost;
    }
    if (unitCost != null) productCost += unitCost * quantity;
    return { ...line, unitCost, costTotal: unitCost == null ? null : round2(unitCost * quantity), resolvedSku: match.product?.sku || '', issue };
  });
  const cost = allCostsKnown && items.length ? round2(productCost) : null;
  const rate = record.paymentConflict ? null : paymentRate(record.paymentMethod);
  if (record.paymentConflict) flags.push('أكثر من وسيلة دفع للفاتورة');
  else if (rate == null) flags.push(record.paymentMethod ? 'وسيلة الدفع غير معروفة النسبة' : 'وسيلة الدفع غير واضحة');
  const paymentFee = rate == null || record.revenue == null ? null : round2(Math.abs(record.revenue) * rate * 1.15);
  const shipping = record.shippingAmount == null ? null : round2(record.shippingAmount);
  if (shipping == null) flags.push('رسوم الشحن غير واضحة');
  if (cost == null) flags.push('تكلفة منتج واحدة أو أكثر غير معروفة');
  if (record.isReturn) flags.push('مرتجع');
  const complete = record.revenue != null && cost != null && paymentFee != null && shipping != null;
  const profit = complete ? round2(record.revenue - cost - paymentFee - shipping) : null;
  const margin = profit != null && record.revenue ? profit / record.revenue : null;
  return { ...record, items, cost, paymentRate: rate, paymentFee, shipping, profit, margin, flags: [...new Set(flags)], needsReview: flags.length > 0 };
}

// طلب موجود في رواء وفي فواتير سلة: صف واحد، بيانات رواء + وسيلة الدفع من سلة (رواء ما نعتمد دفعه)
const orderKey = (no) => text(no).replace(/\D/g, '') || text(no);
export function combineSources(orders, catalog) {
  const roaa = new Set(), salla = new Map();
  for (const o of orders || []) {
    if (o.source === 'رواء CSV') roaa.add(orderKey(o.orderNo));
    else if (o.source === 'سلة PDF') salla.set(orderKey(o.orderNo), o);
  }
  return (orders || []).flatMap((o) => {
    const k = orderKey(o.orderNo);
    if (o.source === 'سلة PDF' && roaa.has(k)) return [];
    const s = o.source === 'رواء CSV' && !o.paymentMethod && salla.get(k);
    return s ? [recalculateAccountingRecord({ ...o, paymentMethod: s.paymentMethod }, catalog)] : [o];
  });
}

const roaaValue = (row, names) => amount(pick(row, names));
const isChargeLine = (name) => /^(shipping fee|cod fee|رسوم الشحن|تكلفة الشحن|رسوم الدفع)$/i.test(text(name));

export function parseRoaaInvoices(rows, catalog) {
  const groups = new Map();
  let rowIndex = 0;
  for (const raw of rows || []) {
    rowIndex++;
    const row = {};
    for (const k in raw) row[text(k)] = raw[k];
    const invoice = text(pick(row, ['Invoice Number', 'رقم الفاتورة']));
    const orderNo = text(pick(row, ['Order Number', 'Order No', 'Order ID', 'رقم الطلب', 'رقم الطلبية'])) || invoice;
    const id = invoice || 'row-' + rowIndex;
    const g = groups.get(id) || {
      id: 'roaa:' + id, orderNo, source: 'رواء CSV', date: text(pick(row, ['Date', 'التاريخ'])),
      saleRows: [], lineRows: [], paymentMethods: [], baseFlags: invoice ? [] : ['رقم الطلب/الفاتورة غير موجود'],
    };
    const type = text(pick(row, ['Line type', 'نوع السطر'])).toLowerCase();
    const details = text(pick(row, ['Details', 'التفاصيل', 'اسم المنتج']));
    const method = text(pick(row, ['Payment method', 'طريقة الدفع']));
    if (method && !g.paymentMethods.includes(method)) g.paymentMethods.push(method);
    if (type === 'sale') g.saleRows.push(row);
    else if (type === 'sale line' || type === 'line') g.lineRows.push({ row, details });
    else if (type === 'payment') {
      if (method && !g.paymentMethods.includes(method)) g.paymentMethods.push(method);
    }
    groups.set(id, g);
  }
  const records = [];
  for (const g of groups.values()) {
    const methods = [...new Set(g.paymentMethods)];
    const paymentConflict = methods.length > 1;
    const saleTotal = g.saleRows.reduce((sum, r) => sum + (roaaValue(r, ['Total (Tax inclusive)', 'Total', 'الإجمالي شامل الضريبة']) || 0), 0);
    const hasSaleTotal = g.saleRows.some((r) => roaaValue(r, ['Total (Tax inclusive)', 'Total', 'الإجمالي شامل الضريبة']) != null);
    const lineItems = [];
    const chargeAmounts = [];
    let lineSum = 0;
    let hasAllLineAmounts = true;
    for (const entry of g.lineRows) {
      const r = entry.row, details = entry.details;
      const lineAmount = roaaValue(r, ['Total (Tax inclusive)', 'Total', 'Subtotal (Tax exclusive)', 'Subtotal', 'الإجمالي']);
      if (lineAmount == null) hasAllLineAmounts = false;
      else lineSum += lineAmount;
      const isShipping = /^shipping fee$|رسوم الشحن|تكلفة الشحن/i.test(details);
      if (isShipping) {
        if (lineAmount != null) chargeAmounts.push(lineAmount);
        continue;
      }
      if (isChargeLine(details)) continue;
      const sku = text(pick(r, ['Sku', 'SKU', 'Product SKU', 'Variant SKU', 'رمز المنتج sku']));
      const quantityRaw = roaaValue(r, ['Quantity', 'Qty', 'الكمية']);
      const sellType = text(pick(r, ['Sell type', 'نوع البيع'])).toLowerCase();
      const sign = sellType === 'return' ? -1 : 1;
      const quantity = quantityRaw == null ? 0 : Math.abs(quantityRaw) * sign;
      if (!sku && !details) continue;
      lineItems.push({ sku, name: details, quantity, lineAmount, sellType });
    }
    const revenue = hasSaleTotal ? round2(saleTotal) : hasAllLineAmounts ? round2(lineSum) : null;
    let shippingAmount = chargeAmounts.length ? round2(chargeAmounts.reduce((a, b) => a + b, 0)) : null;
    const mismatch = revenue != null && hasAllLineAmounts && Math.abs(revenue - lineSum) > 0.05;
    const baseFlags = [...g.baseFlags];
    if (mismatch) baseFlags.push('إجمالي الفاتورة لا يطابق مجموع السطور');
    if (shippingAmount == null && revenue != null && hasAllLineAmounts && Math.abs(revenue - lineSum) <= 0.05) shippingAmount = 0;
    const isReturn = g.saleRows.some((r) => text(pick(r, ['Sell type', 'نوع البيع'])).toLowerCase() === 'return');
    records.push(recalculateAccountingRecord({
      id: g.id, orderNo: g.orderNo || g.id, source: g.source, date: g.date, paymentMethod: '',
      paymentConflict: false, revenue, shippingAmount, items: lineItems, baseFlags, isReturn,
    }, catalog));
  }
  return records;
}

function digitsInRow(row, minX, maxX) {
  return row.items.filter((it) => it.x >= minX && it.x < maxX && /^[\d٠-٩۰-۹][\d٠-٩۰-۹,.٬٫]*$/.test(text(it.str)));
}
function rebuildPdfName(row) {
  const parts = row.items.filter((it) => it.x >= 300 && text(it.str)).map((it) => text(it.str).normalize('NFKC'));
  const groups = [];
  for (const part of parts) {
    const type = /\p{Script=Arabic}/u.test(part) ? 'ar' : 'other';
    const last = groups[groups.length - 1];
    if (last && last.type === type) last.text += part;
    else groups.push({ type, text: part });
  }
  return groups.map((g) => g.type === 'ar' ? [...g.text].reverse().join('') : g.text).join(' ').trim();
}
const compactArabic = (value) => text(value).normalize('NFKC').toLowerCase()
  .replace(/[\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي')
  .replace(/[^ء-ي\p{L}\p{N}]+/gu, '');

export function parseSallaInvoicePages(pages, catalog) {
  const records = [];
  let pageNo = 0;
  for (const page of pages || []) {
    pageNo++;
    const rows = groupRows(page.items || [], 4);
    const rawText = (page.items || []).map((i) => text(i.str)).join(' ');
    const rowText = rows.map((r) => r.items.slice().reverse().map((i) => i.str).join(' '));
    const itemLines = [];
    for (const r of rows) {
      if (r.y < 200 || r.y > 520) continue;
      const qty = digitsInRow(r, 190, 300)[0];
      const unit = digitsInRow(r, 100, 190)[0];
      const lineTotal = digitsInRow(r, 0, 100)[0];
      const name = rebuildPdfName(r);
      if (!qty || !unit || !name || name.includes('@')) continue;
      const lineAmount = lineTotal ? amount(lineTotal.str) : round2(amount(unit.str) * amount(qty.str));
      itemLines.push({
        sku: '', name, quantity: amount(qty.str) || 0, lineAmount,
        baseIssue: lineTotal ? '' : 'مجموع سطر المنتج غير ظاهر في الفاتورة',
      });
    }
    if (!itemLines.length) continue;
    const full = rowText.join(' ');
    const rowKeys = rows.map((r, i) => ({ row: r, key: compactArabic(rowText[i]) }));
    let shippingAmount = null;
    for (const x of rowKeys) {
      if (!x.key.includes('تكلفةالشحن') && !x.key.includes('رسومالشحن') && !x.key.includes('shippingfee')) continue;
      if (x.key.includes('مجانا')) shippingAmount = 0;
      else {
        const nums = digitsInRow(x.row, 0, 190).map((n) => amount(n.str)).filter((n) => n != null);
        if (nums.length) shippingAmount = nums[nums.length - 1];
      }
      break;
    }
    const totalRow = rowKeys.find((x) => x.key.includes('اجماليالطلب') || x.key.includes('اجمايلالطلب') || x.key.includes('الاجمالي'));
    const totals = totalRow ? digitsInRow(totalRow.row, 0, 190).map((n) => amount(n.str)).filter((n) => n != null) : [];
    const productTotal = itemLines.reduce((sum, item) => sum + (item.lineAmount || 0), 0);
    const revenue = totals.length ? totals[totals.length - 1] : shippingAmount == null ? null : round2(productTotal + shippingAmount);
    if (shippingAmount == null && totals.length && Math.abs(revenue - productTotal) <= 0.05) shippingAmount = 0;
    const baseFlags = [];
    if (shippingAmount == null) baseFlags.push('رسوم الشحن غير واضحة');
    if (!totals.length) baseFlags.push('إجمالي الفاتورة غير ظاهر؛ تم استخدام مجموع البنود');
    if (totals.length && shippingAmount != null && Math.abs(revenue - productTotal - shippingAmount) > 0.05) baseFlags.push('إجمالي الفاتورة لا يطابق البنود ورسوم الشحن');
    if (itemLines.some((it) => it.baseIssue)) baseFlags.push('بيانات أحد أسطر المنتجات غير مكتملة');
    const arabicOrderMatch = compactArabic(full).match(/رقمالطلب(\d{4,})/);
    const numberMatch = rawText.match(/#\s*(\d{3,})/) || rawText.match(/(?:فاتورة|invoice)\s*#?\s*(\d{3,})/i);
    const orderNo = arabicOrderMatch?.[1] || (numberMatch ? numberMatch[1] : 'PDF-' + pageNo);
    const payText = compactArabic(full) + ' ' + full.normalize('NFKC').toLowerCase();
    let paymentMethod = '';
    if (/tamara|تمارا/.test(payText)) paymentMethod = 'Tamara';
    else if (/tabby|تابي/.test(payText)) paymentMethod = 'Tabby';
    else if (/emkan|امكان/.test(payText)) paymentMethod = 'Emkan';
    else if (/apple\s*pay|applepay|ابل\s*باي/.test(payText)) paymentMethod = 'Apple Pay';
    else if (/mada|مدى|مدي/.test(payText)) paymentMethod = 'Mada';
    else if (/credit\s*card|creditcard|بطاقةائتمانية|card/.test(payText)) paymentMethod = 'Credit Card';
    else if (/bank\s*transfer|تحويل/.test(payText)) paymentMethod = 'Bank Transfer';
    else if (/cash|كاش|نقد/.test(payText)) paymentMethod = 'Cash';
    const dateMatch = rawText.match(/(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+\d{1,2}\s+[A-Za-z]+\s+\d{4}(?:\s+\d{1,2}:\d{2}\s*(?:AM|PM))?/i);
    records.push(recalculateAccountingRecord({
      id: 'salla:' + orderNo, orderNo, source: 'سلة PDF', date: dateMatch ? dateMatch[0] : '',
      paymentMethod, paymentConflict: false, revenue, shippingAmount, items: itemLines, baseFlags,
    }, catalog));
  }
  return records;
}
