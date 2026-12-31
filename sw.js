// Registered by account.js, only for connected hosts and admins.
var CACHE_PREFIX = 'quizgame-shell-';
var CACHE = CACHE_PREFIX + 'v14';
var SHELL = [
  './',
  './index.html',
  './play.html',
  './load.html',
  './admin.html',
  './feedback.html',
  './manifest.json',
  './assets/css/phone.css',
  './assets/css/brief-message.css',
  './assets/css/feedback-report.css',
  './assets/css/confirm-dialog.css',
  './assets/css/jp-logo.css',
  './assets/css/working-indicator.css',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/jpLogo-animated.svg',
  './assets/icons/jpLogo-white-rotated-2000.png',
  './assets/js/config/app-config.js',
  './assets/js/config/feedback-config.js',
  './assets/js/utils/dom.js',
  './assets/js/utils/api.js',
  './assets/js/utils/brief-message.js',
  './assets/js/utils/confirm-dialog.js',
  './assets/js/utils/working-indicator.js',
  './assets/js/utils/live-channel.js',
  './assets/js/utils/room-sync.js',
  './assets/js/components/account.js',
  './assets/js/components/brand.js',
  './assets/js/components/feedback-report.js',
  './assets/js/components/invites.js',
  './assets/js/components/jp-logo.js',
  './assets/js/components/picture.js',
  './assets/js/components/sound-clip.js',
  './assets/js/components/voice.js',
  './assets/js/components/answer-sheet.js',
  './assets/js/components/quizmaster.js',
  './assets/js/pages/index-page.js',
  './assets/js/pages/play-page.js',
  './assets/js/pages/load-page.js',
  './assets/js/pages/admin-page.js',
  './assets/js/pages/reports-page.js',
  './assets/js/vendor/modern-screenshot.js'
];
var FILES = SHELL.map(function (path) { return new URL(path, self.location.href).href; });

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    // Straight from the server, not the browser's own stored copies.
    return cache.addAll(SHELL.map(function (path) { return new Request(path, { cache: 'reload' }); }));
  }));
  self.skipWaiting();
});

// Other CursorSites apps share this origin (zarleyltd.github.io), so only
// delete this app's own old caches.
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) {
      return key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE;
    }).map(function (key) {
      return caches.delete(key);
    }));
  }));
  self.clients.claim();
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  // Kept without the part after "?", which may hold a version, a room or an invite code.
  var file = url.origin + url.pathname;
  // The TV pages, the music and anything else outside the list go straight to the server.
  if (event.request.method !== 'GET' || FILES.indexOf(file) < 0) return;
  // no-cache: ask the server whether each file has changed (usually a cheap 304).
  event.respondWith(fetch(event.request, { cache: 'no-cache' }).then(function (response) {
    if (response.ok) {
      var copy = response.clone();
      event.waitUntil(caches.open(CACHE).then(function (cache) { return cache.put(file, copy); }));
    }
    return response;
  }).catch(function () {
    return caches.match(file);
  }));
});
