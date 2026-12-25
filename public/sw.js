// يخلي جارد يفتح بدون نت (خصوصاً تطبيق الشاشة الرئيسية في الآيفون):
// يجيب من الشبكة أول عشان التحديثات توصل، ولو ما فيه نت يرجع لآخر نسخة محفوظة
const CACHE = 'guard-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return; // Firebase وغيره يمر بدون تدخل
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(async () => (await caches.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && (await caches.match(self.registration.scope))) || Response.error()),
  );
});
