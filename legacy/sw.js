// Service worker Reza — "réseau d'abord, cache en secours"
// (les ressources restent toujours à jour ; le cache sert de repli hors-ligne)
const CACHE = 'reza-v12';
const ASSETS = [
  '/', '/app.css', '/dashboard.js', '/book.js', '/onboarding.js', '/verify.js',
  '/manifest.webmanifest', '/icon.svg', '/icon-maskable.svg'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  // API et requêtes non-GET : toujours réseau, jamais de cache
  if (req.method !== 'GET' || url.pathname.startsWith('/api/')) return;

  // Réseau d'abord ; si hors-ligne, on sert la version en cache
  e.respondWith(
    fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(req).then(c => c || caches.match('/')))
  );
});
