// منطق المزامنة الصافي (بدون شبكة ولا تخزين) — كل سجل يندمج لوحده
//
// الحالة تتقسّم إلى «دلاء» (buckets)، وكل دلو مستند واحد في Firestore فيه عدة سجلات،
// عشان نبقى داخل الحصة المجانية بدل مستند لكل صنف.
// عدد الدلاء ثابت: تغييره يخلّي نفس السجل في مكانين، فلا تغيّره بدون ترحيل.
const COLLS = {
  items: { n: 32, key: 'sku', get: (S) => S.items, set: (S, a) => { S.items = a; } },
  docs: { n: 32, key: 'id', get: (S) => S.docs, set: (S, a) => { S.docs = a; }, sort: (a, b) => (b.created || 0) - (a.created || 0) },
  orders: { n: 32, key: 'id', get: (S) => S.accounting.orders, set: (S, a) => { S.accounting.orders = a; }, sort: (a, b) => String(b.date || '').localeCompare(String(a.date || '')) },
  catalog: { n: 32, key: 'sku', get: (S) => S.accounting.catalog, set: (S, a) => { S.accounting.catalog = a; } },
  debts: { n: 8, key: 'id', get: (S) => S.debts, set: (S, a) => { S.debts = a; }, sort: (a, b) => (b.created || 0) - (a.created || 0) },
  expenses: { n: 8, key: 'id', get: (S) => S.expenses, set: (S, a) => { S.expenses = a; }, sort: (a, b) => (a.created || 0) - (b.created || 0) },
  sessions: { n: 32, key: 'id', get: (S) => S.sessions || (S.sessions = []), set: (S, a) => { S.sessions = a; }, sort: (a, b) => (b.created || 0) - (a.created || 0) },
  queue: { n: 1, key: 'sku', get: (S) => S.queue, set: (S, a) => { S.queue = a; } },
  meta: { n: 1, get: (S) => S.meta },
  sources: { n: 1, get: (S) => S.accounting.sources || (S.accounting.sources = {}) },
};
// عدّادات: لو جهازين زادوا نفس الرقم نجمع الزيادتين
const COUNTERS = new Set(['counted', 'got', 'expected', 'copies']);

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const bucketOf = (coll, key) => `${coll}-${hash(key) % COLLS[coll].n}`;
const collOf = (bucket) => bucket.slice(0, bucket.lastIndexOf('-'));
export const knownBucket = (bucket) => Object.hasOwn(COLLS, collOf(bucket));

// JSON بترتيب مفاتيح ثابت، عشان نقارن السجلات كنص
export function stable(v) {
  if (v && typeof v === 'object') {
    if (Array.isArray(v)) return '[' + v.map((x) => stable(x) ?? 'null').join(',') + ']';
    return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

// الحالة ← Map(bucket → Map(key → نص السجل))
export function flatten(S) {
  const out = new Map();
  const put = (coll, key, v) => {
    const s = stable(v);
    if (s === undefined) return;
    const b = bucketOf(coll, key);
    if (!out.has(b)) out.set(b, new Map());
    out.get(b).set(key, s);
  };
  for (const [coll, c] of Object.entries(COLLS)) {
    if (c.key) for (const r of c.get(S) || []) put(coll, String(r[c.key]), r);
    else for (const [k, v] of Object.entries(c.get(S))) put(coll, k, v);
  }
  return out;
}

// دلو واحد فقط، بدون تحويل الحالة كلها
export function flattenBucket(S, bucket) {
  const coll = collOf(bucket), c = COLLS[coll], out = new Map();
  const rows = c.key ? (c.get(S) || []).map((r) => [String(r[c.key]), r]) : Object.entries(c.get(S));
  for (const [k, v] of rows) {
    if (bucketOf(coll, k) !== bucket) continue;
    const s = stable(v);
    if (s !== undefined) out.set(k, s);
  }
  return out;
}

export const encode = (recs) => '{' + [...recs.keys()].sort().map((k) => JSON.stringify(k) + ':' + recs.get(k)).join(',') + '}';
export const decode = (json) => new Map(Object.entries(JSON.parse(json)).map(([k, v]) => [k, stable(v)]));

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => stable(a) === stable(b);

// دمج ثلاثي: base آخر نسخة متفق عليها. undefined = غير موجود.
function mergeValue(base, local, remote, name) {
  if (same(local, remote) || same(base, remote)) return local;
  if (same(base, local)) return remote;
  // الاثنين تغيّروا: التعديل يغلب الحذف
  if (local === undefined) return remote;
  if (remote === undefined) return local;
  if (isObj(local) && isObj(remote)) {
    const b = isObj(base) ? base : {}, out = {};
    for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const v = mergeValue(b[k], local[k], remote[k], k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(local) && Array.isArray(remote) && Array.isArray(base) && local.length === remote.length && base.length === local.length)
    return local.map((v, i) => mergeValue(base[i], v, remote[i]));
  if (name === 'debtSeq') return Math.max(local, remote);
  if (COUNTERS.has(name) && [base, local, remote].every((v) => typeof v === 'number')) {
    const v = remote + local - base;
    return name === 'expected' ? v : Math.max(0, v);
  }
  // بدون نسخة سابقة (أول ربط للجهاز) السحابة هي المرجع، وبعدها آخر تعديل من هذا الجهاز
  return base === undefined ? remote : local;
}

export function mergeRecs(base, local, remote) {
  const out = new Map();
  const val = (m, k) => (m.has(k) ? JSON.parse(m.get(k)) : undefined);
  for (const k of new Set([...remote.keys(), ...local.keys()])) {
    const b = base.get(k), l = local.get(k), r = remote.get(k);
    let s;
    if (l === r || b === r) s = l;
    else if (b === l) s = r;
    // المفتاح نفسه اسم الحقل في meta (مثل debtSeq)
    else s = stable(mergeValue(val(base, k), val(local, k), val(remote, k), k));
    if (s !== undefined) out.set(k, s);
  }
  return out;
}

export function sameRecs(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

// نعدّل الكائن نفسه لأن النوافذ المفتوحة والمسح الشغّال ماسكين مرجعه
function patch(target, src) {
  if (Array.isArray(target)) target.length = src.length;
  else for (const k of Object.keys(target)) if (!Object.hasOwn(src, k)) delete target[k];
  for (const k of Object.keys(src)) {
    const t = target[k], v = src[k];
    if (t && v && typeof t === 'object' && typeof v === 'object' && Array.isArray(t) === Array.isArray(v)) patch(t, v);
    else target[k] = v;
  }
}

// يطبّق الفرق بين from و to (لدلو واحد) على الحالة. يرجّع true لو تغيّر شيء
export function applyBucket(S, bucket, from, to) {
  if (sameRecs(from, to)) return false;
  const coll = collOf(bucket), c = COLLS[coll];
  const changed = [...to].filter(([k, v]) => from.get(k) !== v);
  const removed = new Set([...from.keys()].filter((k) => !to.has(k)));
  if (!c.key) {
    const o = c.get(S);
    for (const k of removed) delete o[k];
    for (const [k, v] of changed) o[k] = JSON.parse(v);
    return true;
  }
  let list = (c.get(S) || []).filter((r) => !removed.has(String(r[c.key])));
  const byKey = new Map(list.map((r) => [String(r[c.key]), r]));
  let added = false;
  for (const [k, v] of changed) {
    const rec = JSON.parse(v);
    if (byKey.has(k)) patch(byKey.get(k), rec);
    else { list.push(rec); added = true; }
  }
  if (added && c.sort) list = list.sort(c.sort);
  c.set(S, list);
  // المحاسبة تعيد حساب الملخص فقط لما تتبدّل مصفوفة الطلبات
  if (coll === 'catalog') S.accounting.orders = [...(S.accounting.orders || [])];
  return true;
}
