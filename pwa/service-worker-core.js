/* STUDING offline shell. API responses and user data are deliberately never cached. */
'use strict';

const CACHE_NAME = 'studing-pwa-shell-v2';
const APP_SCOPE = new URL('./', self.registration.scope);
const SHELL_FILES = [
  './',
  'index.html',
  'styles.css?v=13',
  'app.js?v=13',
  'pwa/pwa-install-guide.css?v=1',
  'pwa/manifest.webmanifest',
  'pwa/icons/studing-192.png',
  'pwa/icons/studing-512.png',
  'pwa/icons/studing-maskable-512.png',
  'pwa/icons/apple-touch-icon.png',
  'pwa/icons/favicon-32.png',
  'assets/logo.png',
  'assets/footer-logo.png',
  'assets/splash-chick.png',
  'assets/characters/blue.png',
  'assets/characters/green.png',
  'assets/characters/orange.png',
  'assets/characters/pink.png',
  'assets/characters/yellow.png',
  'assets/fonts/Fredoka-var.woff2',
  'assets/fonts/SUITE-Bold.woff2',
  'assets/fonts/SUITE-ExtraBold.woff2',
  'assets/fonts/SUITE-Light.woff2',
  'assets/fonts/SUITE-Medium.woff2',
  'assets/fonts/SUITE-Regular.woff2',
  'assets/fonts/SUITE-SemiBold.woff2'
].map(function (path) { return new URL(path, APP_SCOPE).href; });

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) { return cache.addAll(SHELL_FILES); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (key) {
          return key.indexOf('studing-pwa-shell-') === 0 && key !== CACHE_NAME;
        }).map(function (key) { return caches.delete(key); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== APP_SCOPE.origin || url.pathname.indexOf(APP_SCOPE.pathname) !== 0) return;
  if (/\/(?:rest|auth)\/v1\//.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(function () {
        return caches.match(new URL('index.html', APP_SCOPE).href)
          .then(function (cached) { return cached || caches.match(APP_SCOPE.href); });
      })
    );
    return;
  }

  // Cache only files included in the reviewed app shell; never persist arbitrary
  // same-origin responses that may contain account-specific or API data.
  if (SHELL_FILES.indexOf(request.url) === -1) return;
  event.respondWith(
    fetch(request).then(function (response) {
      if (!response || !response.ok || response.type !== 'basic') return response;
      return caches.open(CACHE_NAME)
        .then(function (cache) { return cache.put(request, response.clone()); })
        .then(function () { return response; })
        .catch(function () { return response; });
    }).catch(function () {
      return caches.match(request);
    })
  );
});
