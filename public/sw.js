// 화면 파일만 보관한다. 대화 내용(/api)은 기기에 저장하지 않는다.
const CACHE = 'ezongai-v46';
const SHELL = ['/', '/app.js', '/style.css', '/manifest.webmanifest', '/icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // 저장해 둔 화면을 바로 보여 주고, 새 버전은 뒤에서 받아 둔다 (호주 서버까지 기다리지 않게).
  const fresh = fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fresh.catch(() => (e.request.mode === 'navigate' ? caches.match('/') : Response.error()))));
});

// 폰 알림: 답이 오면 띄우고, 누르면 그 대화방을 연다.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: '이종AI', body: e.data?.text() || '새 답이 왔어요.' }; }
  e.waitUntil(self.registration.showNotification(d.title || '이종AI', { body: d.body || '', tag: d.tag, renotify: true, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { room: d.room || '' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const room = e.notification.data?.room || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const c = list[0];
    if (c) { c.postMessage({ open: room }); return c.focus(); }
    return self.clients.openWindow(room ? '/?room=' + encodeURIComponent(room) : '/');
  }));
});
