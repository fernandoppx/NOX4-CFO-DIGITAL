// Service worker do NOX4 (app instalável / APK).
// Regra: dados financeiros NUNCA vêm do cache. Só guardamos a "casca" do app
// para abrir uma tela de aviso quando o celular estiver sem internet.
const CACHE = 'nox4-shell-v1';
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll([OFFLINE_URL, '/icons/icon-192.png']))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Só as navegações (abrir o app/trocar de página) têm tratamento: rede primeiro,
  // aviso de "sem internet" se falhar. Todo o resto (Supabase, IA, arquivos) vai direto à rede.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL)));
  }
});
