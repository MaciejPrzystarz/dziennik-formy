/* Dziennik formy: opens the app without internet (a gym basement). The network always goes first, so
   a new version shows up right away; the copy steps in when there is no answer. Diary data isn't
   here: the app keeps its own copy (web/js/store.js), and api.github.com isn't touched. */
const CACHE = 'dziennik-formy-v1';
const WAIT = 5000; // ms for the network before the copy is used

// The page and everything it links to.
async function precache() {
  const cache = await caches.open(CACHE);
  const page = await fetch('./', { cache: 'no-cache' });
  if (!page.ok) return;
  const html = await page.clone().text();
  await cache.put('./', page);
  const urls = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]);
  await Promise.all([...new Set(urls)].map((u) => cache.add(new Request(u, { cache: 'no-cache' })).catch(() => {})));
}

self.addEventListener('install', (ev) => {
  ev.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil((async () => {
    const mine = (await caches.keys()).filter((k) => k.startsWith('dziennik-formy-v') && k !== CACHE);
    await Promise.all(mine.map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (ev) => {
  const { request } = ev;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  const key = request.mode === 'navigate' ? './' : request;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(key, { ignoreSearch: true });
    const network = fetch(request.mode === 'navigate' ? request : new Request(request, { cache: 'no-cache' })).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    if (!saved) return network;
    network.catch(() => {}); // a late failure after the copy was used is fine
    const late = new Promise((resolve) => setTimeout(() => resolve(saved), WAIT));
    return Promise.race([network.catch(() => saved), late]);
  })());
});
