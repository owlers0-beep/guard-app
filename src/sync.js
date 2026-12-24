// محرّك المزامنة: يقارن الحالة بآخر نسخة متزامنة (base)، يرفع الفرق ويدمج الجاي من السحابة.
// transport: { listen(onDoc, onReady, onError) → stop , update(bucket, fn(doc|null) → doc|null) }
import { flatten, flattenBucket, encode, decode, mergeRecs, sameRecs, applyBucket, knownBucket } from './sync-core.js';

const EMPTY = new Map();

export function createSync({ state, base, transport, persist, onRemote, onStatus, delay = 1500, retry = 20000, online = () => true }) {
  let timer, stopListen, running = false, again = false, stopped = false, ready = false;
  let busyBucket = null;
  const held = new Map(); // تحديثات وصلت لدلو نرفعه الحين
  const baseOf = (b) => base.buckets.get(b) || { n: 0, recs: EMPTY };
  const localOf = (b) => flattenBucket(state, b);

  function receive(bucket, doc) {
    if (stopped || !knownBucket(bucket)) return;
    if (bucket === busyBucket) { held.set(bucket, doc); return; }
    const b = baseOf(bucket);
    if (doc.n <= b.n) return; // نسخة قديمة أو نفس اللي رفعناه
    const local = localOf(bucket), remote = decode(doc.json);
    const merged = mergeRecs(b.recs, local, remote);
    const changed = applyBucket(state, bucket, local, merged);
    base.buckets.set(bucket, { n: doc.n, recs: remote });
    persist();
    if (changed) onRemote();
    if (ready && !sameRecs(merged, remote)) schedule();
  }

  async function pushBucket(bucket, sent) {
    busyBucket = bucket;
    try {
      const b = baseOf(bucket);
      let result;
      await transport.update(bucket, (doc) => {
        // مستند محذوف من السحابة = نعيد بناءه، مو نحذف بيانات الجهاز
        const remote = doc ? decode(doc.json) : b.recs;
        const merged = mergeRecs(b.recs, sent, remote);
        if (doc && sameRecs(merged, remote)) { result = { n: doc.n, recs: remote }; return null; }
        result = { n: Math.max(b.n, doc ? doc.n : 0) + 1, recs: merged };
        return { n: result.n, json: encode(merged) };
      });
      // ممكن المستخدم عدّل وقت الرفع: ندمج تعديله فوق النتيجة
      const now = localOf(bucket);
      const changed = applyBucket(state, bucket, now, mergeRecs(sent, now, result.recs));
      base.buckets.set(bucket, result);
      persist();
      if (changed) onRemote();
    } finally {
      busyBucket = null;
      const h = held.get(bucket);
      held.delete(bucket);
      if (h) receive(bucket, h);
    }
  }

  async function push() {
    clearTimeout(timer);
    if (stopped || !ready) return;
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const local = flatten(state);
        const dirty = [...new Set([...local.keys(), ...base.buckets.keys()])].filter((b) => !sameRecs(local.get(b) || EMPTY, baseOf(b).recs));
        if (!dirty.length) break;
        if (!online()) { onStatus('offline'); again = false; timer = setTimeout(push, retry); return; }
        onStatus('syncing');
        for (const b of dirty) {
          if (stopped) return;
          await pushBucket(b, localOf(b));
        }
      } while (again);
      if (!stopped) onStatus(online() ? 'synced' : 'offline');
    } catch (e) {
      if (stopped) return;
      onStatus(online() && e.code !== 'unavailable' ? 'error' : 'offline', e);
      timer = setTimeout(push, retry);
    } finally { running = false; }
  }

  function schedule(ms = delay) {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(push, ms);
  }

  return {
    start() {
      onStatus(online() ? 'syncing' : 'offline');
      stopListen = transport.listen(receive, () => { ready = true; push(); }, (e) => { if (!stopped) onStatus('error', e); });
    },
    changed: () => { if (ready) schedule(); },
    push,
    stop() { stopped = true; clearTimeout(timer); if (stopListen) stopListen(); },
  };
}
