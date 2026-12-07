// Terrain CVC : fonctionnement hors ligne
const SHELL = 'tcvc-shell-v17';
const DATA = 'tcvc-data';
const FILES = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('tcvc-shell') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const strip = url => { const u = new URL(url); u.search = ''; return u.href; };
function marked(resp) {
  const h = new Headers(resp.headers); h.set('x-tcvc-cache', '1');
  return resp.blob().then(b => new Response(b, {status: resp.status, headers: h}));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const path = url.pathname;

  // Données (k.json, d.bin) : réseau d'abord, copie gardée pour le hors ligne
  if (/\/(k\.json|d\.bin)$/.test(path)) {
    e.respondWith((async () => {
      const c = await caches.open(DATA);
      try {
        const r = await fetch(req, {cache: 'no-store'});
        if (r.ok) { await c.put(strip(req.url), r.clone()); return r; }
        throw new Error();
      } catch {
        const m = await c.match(strip(req.url));
        return m ? marked(m) : Response.error();
      }
    })());
    return;
  }
  // Photos chiffrées : cache d'abord (clé = nom + empreinte)
  if (/\/p\/[^/]+\.bin$/.test(path)) {
    e.respondWith((async () => {
      const c = await caches.open(DATA);
      const m = await c.match(req.url);
      if (m) return m;
      const r = await fetch(req);
      if (r.ok) c.put(req.url, r.clone());
      return r;
    })());
    return;
  }
  // Appli : cache d'abord, mise à jour en arrière-plan
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const m = await c.match(req, {ignoreSearch: true}) || (req.mode === 'navigate' ? await c.match('index.html') : null);
    const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
    return m || (await net) || Response.error();
  })());
});
