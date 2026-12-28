'use strict';

// Service worker: يخزّن ملفات التطبيق ليفتح بسرعة وحتى مع ضعف الإنترنت.
// طلبات Supabase (البيانات وتسجيل الدخول) لا تُخزَّن أبداً وتمر دائماً عبر الشبكة.
// عند تعديل ملفات التطبيق: غيّر VERSION ليُحدَّث التخزين المؤقت.
const VERSION = 'v15';
const CACHE = `network-dashboard-${VERSION}`;
const CORE = [
  './',
  'index.html',
  'styles.css',
  'ui.css',
  'pages.css',
  'app.js',
  'routers.html',
  'routers.js',
  'tasks.html',
  'tasks.js',
  'nav.js',
  'auth-guard.js',
  'refresh.js',
  'alerts.html',
  'alerts.js',
  'hotspot.html',
  'hotspot.js',
  'pppoe.html',
  'pppoe.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png'
];
const SUPABASE_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE);
    await cache.add(SUPABASE_LIB).catch(() => { /* لا نفشل التثبيت إن تعذر الوصول للـ CDN */ });
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('network-dashboard-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// من الكاش فوراً إن وُجد، وتحديثه في الخلفية للمرة القادمة
async function staleWhileRevalidate(event, fallbackKey) {
  const cache = await caches.open(CACHE);
  const req = event.request;
  const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });

  const network = fetch(req)
    .then((res) => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  const res = await network;
  if (res) return res;
  return (fallbackKey && (await cache.match(fallbackKey))) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isLib = req.url === SUPABASE_LIB;
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!sameOrigin && !isLib && !isFont) return; // Supabase وغيره: شبكة فقط

  event.respondWith(staleWhileRevalidate(event, req.mode === 'navigate' ? 'index.html' : null));
});
