import test from 'node:test';
import assert from 'node:assert/strict';
import { flatten, encode, decode, mergeRecs, stable } from './sync-core.js';
import { createSync } from './sync.js';

const blank = () => ({ items: [], docs: [], meta: {}, queue: [], debts: [], expenses: [], accounting: { catalog: [], orders: [], sources: {} } });
const item = (sku, counted = 0) => ({ sku, name: 'صنف ' + sku, expected: 5, counted, note: '' });
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

function cloud() {
  const docs = new Map(), subs = new Set();
  return {
    docs, writes: 0, beforeCommit: null,
    transport() {
      const c = this;
      return {
        listen(onDoc, onReady) { subs.add(onDoc); for (const [k, d] of docs) onDoc(k, d); onReady(); return () => subs.delete(onDoc); },
        async update(b, fn) {
          const next = fn(docs.get(b) || null);
          if (c.beforeCommit) await c.beforeCommit();
          if (next) { docs.set(b, next); c.writes++; for (const s of subs) s(b, next); }
          await tick(0);
        },
      };
    },
  };
}
function device(c, state = blank(), base = { buckets: new Map() }) {
  const d = { state, base, net: true, status: null, remote: 0 };
  d.connect = () => { d.sync = createSync({ state, base, transport: c.transport(), persist() {}, onRemote() { d.remote++; }, onStatus(s) { d.status = s; }, delay: 0, retry: 1e6, online: () => d.net }); d.sync.start(); };
  d.connect();
  return d;
}

test('الحالة ترجع نفسها بعد التحويل', () => {
  const s = blank(); s.items = [item('d1', 3)];
  for (const recs of flatten(s).values()) assert.deepEqual(decode(encode(recs)), recs);
  assert.equal(stable({ b: 1, a: undefined, c: [NaN, { z: 1, y: 2 }] }), '{"b":1,"c":[null,{"y":2,"z":1}]}');
});

test('أول جهاز يرفع بياناته والثاني ينزّلها', async () => {
  const c = cloud();
  const a = blank();
  a.items = [item('d1', 2), item('b2')]; a.docs = [{ id: 'x2', created: 2, lines: [] }, { id: 'x1', created: 1, lines: [] }];
  a.meta.orgName = 'BHP'; a.accounting.sources.csv = { count: 1 };
  const A = device(c, a); await tick();
  assert.equal(A.status, 'synced');
  const B = device(c); await tick();
  assert.deepEqual(B.state.items.map((i) => i.sku).sort(), ['b2', 'd1']);
  assert.deepEqual(B.state.docs.map((d) => d.id), ['x2', 'x1']);
  assert.equal(B.state.meta.orgName, 'BHP');
  assert.equal(B.state.accounting.sources.csv.count, 1);
  A.sync.stop(); B.sync.stop();
});

test('أول ربط لجهاز فيه بيانات: ما ينحذف شيء، والسحابة مرجع المختلف', async () => {
  const c = cloud();
  const a = blank(); a.items = [item('d1', 7)];
  const b = blank(); b.items = [item('d1', 1), item('d9', 4)];
  const A = device(c, a); await tick();
  const B = device(c, b); await tick();
  for (const d of [A, B]) assert.deepEqual(Object.fromEntries(d.state.items.map((i) => [i.sku, i.counted])), { d1: 7, d9: 4 });
  A.sync.stop(); B.sync.stop();
});

test('عدّ نفس الصنف من جهازين بدون نت ينجمع', async () => {
  const c = cloud();
  const a = blank(); a.items = [item('d1', 10)];
  const A = device(c, a), B = device(c); await tick();
  A.net = B.net = false;
  A.state.items[0].counted += 3; B.state.items[0].counted += 2; B.state.items[0].note = 'تالف';
  A.sync.changed(); B.sync.changed(); await tick();
  assert.equal(A.status, 'offline');
  A.net = B.net = true;
  await A.sync.push(); await B.sync.push(); await tick();
  for (const d of [A, B]) { assert.equal(d.state.items[0].counted, 15); assert.equal(d.state.items[0].note, 'تالف'); }
  A.sync.stop(); B.sync.stop();
});

test('تعديل أثناء الرفع ما يضيع ولا ينحسب مرتين', async () => {
  const c = cloud();
  const a = blank(); a.items = [item('d1', 0)];
  const A = device(c, a); await tick();
  a.items[0].counted = 1;
  c.beforeCommit = async () => { c.beforeCommit = null; a.items[0].counted = 2; await tick(); };
  await A.sync.push(); await A.sync.push(); await tick();
  assert.equal(a.items[0].counted, 2);
  assert.equal(JSON.parse([...c.docs.values()][0].json).d1.counted, 2);
  A.sync.stop();
});

test('الحذف ينتقل، والتعديل يغلب الحذف', async () => {
  const c = cloud();
  const a = blank(); a.debts = [{ id: 'k1', customer: 'أ' }, { id: 'k2', customer: 'ب' }];
  const A = device(c, a), B = device(c); await tick();
  B.net = false;
  B.state.debts.find((d) => d.id === 'k2').customer = 'معدّل';
  a.debts = []; await A.sync.push(); await tick();
  B.net = true; await B.sync.push(); await tick();
  for (const d of [A, B]) assert.deepEqual(d.state.debts, [{ id: 'k2', customer: 'معدّل' }]);
  A.sync.stop(); B.sync.stop();
});

test('التحديث الجاي يعدّل نفس الكائن (المسح ماسك مرجعه)', async () => {
  const c = cloud();
  const a = blank(); a.docs = [{ id: 'x', lines: [{ code: 'd1', need: 3, got: 0 }] }];
  const A = device(c, a), B = device(c); await tick();
  const held = B.state.docs[0], line = held.lines[0];
  a.docs[0].lines[0].got = 2; await A.sync.push(); await tick();
  assert.equal(line.got, 2);
  assert.equal(B.state.docs[0], held);
  A.sync.stop(); B.sync.stop();
});

test('إعادة تشغيل بعد شغل بدون نت ترفع التعديل، وبدون تغيير ما تكتب شيء', async () => {
  const c = cloud();
  const a = blank(); a.items = [item('d1', 1)];
  const A = device(c, a); await tick(); A.sync.stop();
  a.items[0].counted = 4;
  A.connect(); await tick();
  assert.equal(JSON.parse([...c.docs.values()][0].json).d1.counted, 4);
  A.sync.stop();
  const w = c.writes;
  A.connect(); await tick();
  assert.equal(c.writes, w);
  A.sync.stop();
});

test('حذف المستند من السحابة ما يمسح بيانات الجهاز', async () => {
  const c = cloud();
  const a = blank(); a.items = [item('d1', 1), item('d2', 1)];
  const A = device(c, a); await tick();
  c.docs.clear(); a.items[0].counted = 2; a.items[1].counted = 2;
  await A.sync.push(); await tick();
  assert.equal(a.items.length, 2);
  assert.ok(c.docs.size > 0);
  A.sync.stop();
});

test('أسطر الفاتورة تندمج سطر بسطر، ورقم الدين ياخذ الأكبر', () => {
  const m = (o) => new Map(Object.entries(o).map(([k, v]) => [k, stable(v)]));
  const L = (...g) => ({ x: { lines: g.map((got) => ({ got })) } });
  assert.deepEqual(JSON.parse(mergeRecs(m(L(1, 1)), m(L(2, 1)), m(L(2, 3))).get('x')), L(2, 3).x);
  assert.deepEqual(JSON.parse(mergeRecs(m(L(1, 1)), m(L(3, 1)), m(L(2, 3))).get('x')), L(4, 3).x);
  assert.equal(mergeRecs(m({ debtSeq: 4 }), m({ debtSeq: 5 }), m({ debtSeq: 6 })).get('debtSeq'), '6');
});
