// Версия кэша повышена → при активации старый (v41) кэш стирается,
// вместе с «отравленными» закэшированными ответами Supabase.
const CACHE = 'slovomatch-v42';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon192.png',
  './icon512.png',
  './icon512maskable.png'
];

// Кэшируем оболочку по одному, чтобы отсутствие любого файла (напр. иконки)
// не ломало установку service worker.
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.all(SHELL.map(url => c.add(url).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;            // POST/PATCH (запись в Supabase) не трогаем

  const url = new URL(req.url);

  // ── ГЛАВНОЕ ИСПРАВЛЕНИЕ ──────────────────────────────────────────────
  // Любой запрос на ДРУГОЙ домен (Supabase REST/Auth, CDN с библиотекой и
  // шрифтами) уходит напрямую в сеть, минуя кэш воркера. Иначе ответ
  // рейтинга/статистики кэшировался «cache-first» и навсегда залипал на
  // старых данных, хотя на сервере уже свежие. Браузер сам сходит в сеть.
  if (url.origin !== self.location.origin) return;
  // ─────────────────────────────────────────────────────────────────────

  const isHTML = req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html');

  // HTML — «сначала сеть» (всегда свежая страница), офлайн — из кэша.
  if (isHTML) {
    e.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
    );
    return;
  }

  // Свои статические ресурсы (dictionary/*.js, ./fonts/*, иконки) —
  // «stale-while-revalidate»: мгновенно отдаём из кэша, а в фоне тянем
  // свежую версию в кэш. Так обновлённые наборы подхватываются при
  // следующем открытии без ручного поднятия версии кэша.
  e.respondWith(
    caches.match(req).then(hit => {
      const network = fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit || caches.match('./index.html'));
      return hit || network;
    })
  );
});
