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
    const buyPrice = amount(pick(row, ['DEF Buy Price', 'Buy Price', 'سعر الشراء']));
    let n = headerHasCost ? amount(pick(row, ['Cost', 'التكلفة'])) : buyPrice;
    if (!(n > 0)) n = buyPrice; // التكلفة صفر أو فاضية: نأخذ سعر الشراء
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
  const sku = new Map(), barcode = new Map(), aliases = new Map(), letters = new Map();
  const add = (map, k, item) => {
    if (!k) return;
    const list = map.get(k) || [];
    if (!list.some((p) => p.sku === item.sku)) list.push(item);
    map.set(k, list);
  };
  for (const p of catalog || []) {
    add(sku, normSku(p.sku), p);
    add(barcode, normSku(p.barcode), p);
    for (const a of [p.name, ...(p.aliases || [])]) { add(aliases, nameKey(a), p); add(letters, letterKey(a), p); }
  }
  return { sku, barcode, aliases, letters };
}

function resolveProduct(line, index) {
  // منتج عدّله المستخدم من "منتجات الطلبات": السطر مربوط فيه مباشرة
  const pinned = (index.sku.get(normSku(line.catalogSku)) || []);
  if (pinned.length === 1 && !pinned[0].skuConflict) return { product: pinned[0], method: 'pinned' };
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
    // نفس الاسم لأكثر من خيار: ما فيه تضارب لو كلها بنفس التكلفة
    const sameCost = (list) => list.length > 1 && list.every((p) => !p.skuConflict && p.cost != null && p.cost === list[0].cost);
    let named = line.options?.length ? index.letters.get(letterKey(line.name + line.options.join(''))) || [] : [];
    if (!named.length) named = index.aliases.get(nk) || [];
    if (!named.length) named = index.letters.get(letterKey(line.name)) || [];
    if (!named.length && line.nameLine2) named = index.letters.get(letterKey(line.name + line.nameLine2)) || [];
    if ((named.length === 1 && !named[0].skuConflict) || sameCost(named)) return { product: named[0], method: code ? 'name-mismatch' : 'name' };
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

/* ---------- فواتير سلة PDF ---------- */
const compactArabic = (value) => text(value).normalize('NFKC').toLowerCase()
  .replace(/[\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي')
  .replace(/[^ء-ي\p{L}\p{N}]+/gu, '');
// ترتيب حروف النص العربي في PDF سلة مو مضمون (والمسافات تضيع)، فنقارن الأسماء بالحروف نفسها بغض النظر عن ترتيبها
const letterKey = (value) => [...mapDigits(compactArabic(value)).replace(/ة/g, 'ه')].sort().join('');
const isNumber = (s) => /^[\d٠-٩][\d٠-٩,.٬٫]*$/.test(text(s));
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function rebuildPdfName(items) {
  const groups = [];
  for (const it of items.slice().sort((a, b) => a.x - b.x)) {
    const part = text(it.str).normalize('NFKC');
    if (!part) continue;
    const type = /\p{Script=Arabic}/u.test(part) ? 'ar' : 'other';
    const last = groups[groups.length - 1];
    if (last && last.type === type) last.text += part;
    else groups.push({ type, text: part });
  }
  return groups.reverse().map((g) => g.type === 'ar' ? [...g.text].reverse().join('') : g.text).join(' ').trim();
}

export function sallaPaymentMethod(value) {
  const k = compactArabic(value);
  if (/tamara|تمارا/.test(k)) return 'Tamara';
  if (/tabby|تابي|تايب/.test(k)) return 'Tabby';
  if (/emkan|امكان/.test(k)) return 'Emkan';
  if (/applepay|ابلباي/.test(k)) return 'Apple Pay';
  if (/mada|مدى|مدي/.test(k)) return 'Mada';
  if (/creditcard|بطاقة|card/.test(k)) return 'Credit Card';
  // shortcut: "مصرف الراجحي" محسوب تحويل بنكي (0%)، غيّره لو الراجحي يأخذ رسوم
  if (/banktransfer|تحويل|مصرف|مرصف|الراجحي/.test(k)) return 'Bank Transfer';
  if (/cash|كاش|نقد/.test(k)) return 'Cash';
  return '';
}

function sallaDate(raw) {
  // في بعض الفواتير ينكتب عنوان عربي بين الشهر والسنة، فناخذ أول سنة بعد الشهر
  const m = raw.match(/(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(\d{1,2})\s+([A-Za-z]+)[^]{0,160}?\b(20\d\d)\b/i);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
}

// الفاتورة تبدأ بصفحة فيها "رقم الطلب"، وممكن تكمل في الصفحة اللي بعدها.
// أعمدة جدول المنتجات تتحرك من فاتورة لفاتورة، فنحدد مكانها من سطر العناوين.
export function parseSallaInvoicePages(pages, catalog) {
  const invoices = [];
  for (const page of pages || []) {
    const rows = groupRows(page.items || [], 4).map((r) => ({ r, key: compactArabic(r.items.slice().reverse().map((i) => i.str).join(' ')) }));
    if (!invoices.length || rows.some((x) => x.key.includes('رقمالطلب'))) invoices.push({ rows: [], raw: '' });
    const inv = invoices[invoices.length - 1];
    inv.rows.push(...rows);
    inv.raw += ' ' + (page.items || []).map((i) => text(i.str)).join(' ');
  }
  const records = [];
  invoices.forEach((inv, n) => {
    const rec = parseSallaInvoice(inv.rows, inv.raw, n + 1);
    if (rec) records.push(recalculateAccountingRecord(rec, catalog));
  });
  return records;
}

function tableColumns(row) {
  const words = [];
  for (const it of row.items.slice().sort((a, b) => a.x - b.x)) {
    const last = words[words.length - 1];
    if (last && it.x - last.maxX < 15) { last.items.push(it); last.maxX = it.x; }
    else words.push({ items: [it], minX: it.x, maxX: it.x });
  }
  const find = (label) => {
    const w = words.find((x) => letterKey(x.items.map((i) => i.str).join('')) === letterKey(label));
    return w ? (w.minX + w.maxX) / 2 : null;
  };
  return { qty: find('الكمية'), price: find('السعر'), total: find('المجموع') };
}

// سطر خيار: اسم الخيار يمين وقيمته يسار، وبينهم فراغ كبير
function optionValue(items) {
  const sorted = items.slice().sort((a, b) => a.x - b.x);
  let cut = -1, gap = 40;
  for (let i = 1; i < sorted.length; i++) if (sorted[i].x - sorted[i - 1].x > gap) { gap = sorted[i].x - sorted[i - 1].x; cut = i; }
  return cut > 0 ? rebuildPdfName(sorted.slice(0, cut)) : '';
}

function parseSallaInvoice(rows, raw, n) {
  const rowNumbers = (r) => r.items.filter((i) => isNumber(i.str));
  const lastAmount = (x) => { const a = rowNumbers(x.r).map((i) => amount(i.str)).filter((v) => v != null); return a.length ? a[a.length - 1] : null; };
  const numberNear = (r, x, tol) => x == null ? null : rowNumbers(r).find((i) => Math.abs(i.x - x) <= tol) || null;

  const orderRow = rows.find((x) => x.key.includes('رقمالطلب'));
  const orderItem = orderRow && orderRow.r.items.find((i) => /^\d{5,}$/.test(text(i.str)));
  const invoiceNo = raw.match(/#\s*(\d{3,})/);
  const orderNo = orderItem ? text(orderItem.str) : invoiceNo ? invoiceNo[1] : 'PDF-' + n;

  const items = [];
  let cols = null, line = null, inOptions = false, inTable = false, cartTotal = null;
  for (const x of rows) {
    if (x.key.includes('المنتج') && x.key.includes('الكمية')) { cols = tableColumns(x.r); inTable = true; continue; }
    if (!inTable) continue;
    if (x.key.includes('مجموعالسلة')) { cartTotal = lastAmount(x); inTable = false; continue; }
    const qty = numberNear(x.r, cols.qty, 30);
    const price = numberNear(x.r, cols.price, 40);
    const total = numberNear(x.r, cols.total, 40);
    const nameItems = x.r.items.filter((i) => cols.qty != null && i.x > cols.qty + 35);
    if (qty && (price || total)) {
      const quantity = amount(qty.str) || 0;
      line = {
        sku: '', name: rebuildPdfName(nameItems), quantity,
        lineAmount: total ? amount(total.str) : round2(amount(price.str) * quantity),
        baseIssue: total ? '' : 'مجموع سطر المنتج غير ظاهر في الفاتورة',
      };
      items.push(line);
      inOptions = false;
    } else if (x.key.includes('خياراتالمنتج')) {
      inOptions = true;
    } else if (line && inOptions && nameItems.length) {
      const value = optionValue(nameItems); // "المقاس: ٣ انش" → "٣ انش"
      if (value) (line.options = line.options || []).push(value);
    } else if (line && !inOptions && nameItems.length && !(x.key.includes('المنتج') && x.key.includes('السعر'))) {
      line.nameLine2 = ((line.nameLine2 || '') + ' ' + rebuildPdfName(nameItems)).trim(); // تكملة الاسم أو وصف تحته
    }
  }
  // منتج "شحن" بسعر صفر: رسوم شحن مو منتج
  const products = items.filter((i) => !(letterKey(i.name) === letterKey('شحن') && !i.lineAmount));
  if (!items.length) return null;

  const findRow = (re) => rows.find((x) => re.test(x.key));
  const shipRow = findRow(/تكلفةالشحن|رسومالشحن|shippingfee/);
  let shippingAmount = shipRow ? (shipRow.key.includes('مجانا') ? 0 : lastAmount(shipRow)) : null;
  const totalRow = findRow(/اجماليالطلب|اجمايلالطلب/);
  const discountRow = findRow(/اجماليالخصم|اجمايلالخصم/);
  const discount = discountRow ? Math.abs(lastAmount(discountRow) || 0) : 0;
  const productTotal = cartTotal != null ? cartTotal : items.reduce((sum, i) => sum + (i.lineAmount || 0), 0);
  const revenue = totalRow ? lastAmount(totalRow) : shippingAmount == null ? null : round2(productTotal - discount + shippingAmount);
  if (shippingAmount == null && revenue != null && Math.abs(revenue - productTotal + discount) <= 0.05) shippingAmount = 0;

  const baseFlags = [];
  if (shippingAmount == null) baseFlags.push('رسوم الشحن غير واضحة');
  if (!totalRow) baseFlags.push('إجمالي الفاتورة غير ظاهر؛ تم استخدام مجموع البنود');
  if (totalRow && shippingAmount != null && Math.abs(revenue - productTotal + discount - shippingAmount) > 0.05) baseFlags.push('إجمالي الفاتورة لا يطابق البنود ورسوم الشحن');
  if (products.some((i) => i.baseIssue)) baseFlags.push('بيانات أحد أسطر المنتجات غير مكتملة');
  const payRow = rows.find((x) => x.key.includes('طريقةالدفع'));
  return {
    id: 'salla:' + orderNo, orderNo, source: 'سلة PDF', date: sallaDate(raw),
    paymentMethod: payRow ? sallaPaymentMethod(payRow.key.split('طريقةالدفع')[1]) : '',
    paymentConflict: false, revenue, shippingAmount, items: products, baseFlags,
  };
}

// مفتاح المنتج لسطر في طلب: المنتج المطابق من الكتالوج، وإلا SKU الفاتورة، وإلا الاسم
export const productKey = (item) => normSku(item.resolvedSku || item.sku) || 'name:' + nameKey(item.name);

// كل منتجات الطلبات مجمّعة: كم طلب فيه، الكمية، التكلفة، والمشاكل
export function orderProducts(orders) {
  const map = new Map();
  for (const o of orders || []) for (const i of o.items || []) {
    const k = productKey(i);
    const g = map.get(k) || { key: k, name: i.name, sku: i.resolvedSku || i.sku || '', orders: new Set(), qty: 0, unitCost: null, issues: new Set() };
    g.orders.add(o.id);
    g.qty += Number(i.quantity) || 0;
    if (g.unitCost == null && i.unitCost != null) g.unitCost = i.unitCost;
    if (i.issue) for (const t of i.issue.split('؛ ')) g.issues.add(t.trim());
    map.set(k, g);
  }
  return [...map.values()].map((g) => ({ ...g, orders: g.orders.size, issues: [...g.issues] }));
}

// تعديل منتج من الطلبات: يتحفظ في الكتالوج، وكل سطر لهذا المنتج في كل الطلبات ينربط فيه ويتحسب من جديد
export function applyProductEdit(catalog, orders, key, edit) {
  const sku = normSku(edit.sku);
  if (!sku) throw new Error('اكتب رمز SKU للمنتج');
  const lines = (orders || []).flatMap((o) => o.items || []).filter((i) => productKey(i) === key);
  const oldSku = normSku(lines.find((i) => i.resolvedSku)?.resolvedSku);
  const list = (catalog || []).map((p) => ({ ...p }));
  // لو الـ SKU الجديد لمنتج موجود نعدّله هو، وإلا نعدّل المنتج المطابق حالياً، وإلا منتج جديد
  let target = list.find((p) => normSku(p.sku) === sku) || (oldSku && list.find((p) => normSku(p.sku) === oldSku));
  if (!target) { target = { sku, name: '', baseName: '', aliases: [], source: 'manual' }; list.push(target); }
  const name = text(edit.name) || target.name || lines[0]?.name || '';
  const aliases = [...new Set([...(target.aliases || []), target.name, name, ...lines.map((i) => i.name)].map(text).filter(Boolean))];
  Object.assign(target, { sku, name, aliases, barcode: normSku(edit.barcode), cost: edit.cost == null ? null : Number(edit.cost), skuConflict: false, conflictCosts: undefined });
  const updated = (orders || []).map((o) => {
    if (!(o.items || []).some((i) => productKey(i) === key)) return recalculateAccountingRecord(o, list);
    const items = o.items.map((i) => (productKey(i) === key ? { ...i, catalogSku: sku, manualUnitCost: null } : i));
    return recalculateAccountingRecord({ ...o, items }, list);
  });
  return { catalog: list, orders: updated, count: new Set((orders || []).filter((o) => (o.items || []).some((i) => productKey(i) === key)).map((o) => o.id)).size };
}
