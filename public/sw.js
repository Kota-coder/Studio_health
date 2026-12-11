// Seva service worker.
// - With no internet, a page that is not available shows a friendly offline page.
// - The quick visit screen is the exception: its page and the app's own scripts and styles
//   (the same for everyone, no patient details) are kept on the device, so staff can record
//   visits at a camp without a signal. Visits are saved by the page itself, encrypted
//   (src/lib/offline/queue.ts). Patient records and API responses are never cached here.
const CACHE = 'seva-offline-v2';
const ASSETS = 'seva-assets-v1';
const PAGES = 'seva-pages-v1';
const OFFLINE_URL = '/offline.html';
const OFFLINE_PAGES = ['/quick-visits/form'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([OFFLINE_URL, '/icons/icon-192.png'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = [CACHE, ASSETS, PAGES];
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Built scripts, styles and fonts have a hash in their name, so a saved copy is always right.
  if (url.origin === self.location.origin && url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  if (request.mode !== 'navigate') return;
  const offlinePage = url.origin === self.location.origin && OFFLINE_PAGES.includes(url.pathname);
  event.respondWith(
    fetch(request).then((response) => {
      // Keep the latest copy of the quick visit page (never a redirect to the login page).
      if (offlinePage && response.ok && !response.redirected) {
        const copy = response.clone();
        caches.open(PAGES).then((cache) => cache.put(url.pathname, copy));
      }
      return response;
    }).catch(async () => {
      if (offlinePage) {
        const page = await caches.open(PAGES).then((cache) => cache.match(url.pathname));
        if (page) return page;
      }
      return caches.match(OFFLINE_URL);
    }),
  );
});
