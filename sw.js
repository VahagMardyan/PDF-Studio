// Offline cache + Android share target handler.
const CACHE = 'pdf-studio-v7';
const ASSETS = [
  './', 'index.html', 'style.css', 'app.js', 'docs.js', 'manifest.webmanifest',
  'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/pdf-lib.min.js',
  'vendor/codemirror.min.mjs', 'vendor/mammoth.browser.min.js', 'vendor/jszip.min.js', 'vendor/marked.min.js', 'vendor/purify.min.js',
  'vendor/fontkit.umd.min.js', 'vendor/text-font.ttf', 'vendor/text-font-bold.ttf', 'vendor/text-font-mono.ttf', 'topdf.js', 'books.js',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k !== CACHE && k !== 'shared-files').map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const file = form.getAll('file').find((f) => f && f.size);
      if (file) {
        const c = await caches.open('shared-files');
        await c.put('shared-file', new Response(file, {
          headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name || 'shared.pdf') },
        }));
      }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // cache-first, then network (and keep the cache fresh)
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => {
    const net = fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
