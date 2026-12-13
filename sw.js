/* Önce telefondaki kopya: zayıf ya da kapalı internette anında açılır.
   HER YENİ SÜRÜMDE aşağıdaki VERSION değerini değiştir, yoksa telefon eski kodu kullanır. */
const VERSION = '8.2';
const CACHE = 'belge-tara-v' + VERSION;
const ASSETS = ['./', './index.html', './styles.css', './app.js', './scan.js', './pdf.js', './manifest.webmanifest',
  './icon-180.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // Hepsi birden iner; biri bile eksikse eski sürüm çalışmaya devam eder
  await cache.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('belge-tara-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(e.request); }
    catch (err) {
      if (e.request.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
