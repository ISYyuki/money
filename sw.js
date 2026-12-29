// オンラインなら最新版を取り、つながらない・遅いときは保存した版を使う。
const CACHE = 'baito-note-v12';
const FILES = [
  './', './index.html', './style.css', './app.js', './calc.js', './db.js', './backup.js', './xlsx.js', './chart.js',
  './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // 同じ github.io の別アプリのキャッシュは消さない
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('baito-note-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request.url, { cache: 'no-cache', signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error(String(response.status));
      await cache.put(request, response.clone());
      return response;
    } catch {
      const cached = await cache.match(request, { ignoreSearch: true })
        ?? (request.mode === 'navigate' ? await cache.match('./index.html') : undefined);
      return cached ?? Response.error();
    }
  })());
});
