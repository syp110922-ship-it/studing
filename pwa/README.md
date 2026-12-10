# STUDING PWA

Installability assets and offline-shell logic live here; `../service-worker.js` is a small root-scope bootstrap so the worker can control the whole app without special server headers.

- `manifest.webmanifest`: app identity, standalone display, scope, and icons.
- `service-worker-core.js`: network-first same-origin shell caching with offline fallback. Supabase/API responses are never cached.
- `icons/`: the supplied STUDING artwork exported as optimized standard, safe-area maskable, Apple touch, and favicon PNGs.

The app must be served over HTTPS, or from a secure local origin such as `localhost`, for service workers and install prompts to work. The first browser launch displays installation instructions; the browser's native install prompt is used where supported, otherwise the UI gives the platform's manual steps (Safari / Add to Home Screen on iOS, Chrome menu / Install on Android).

When bumping the app's `styles.css` or `app.js` cache-busting query versions, update the matching entries in `service-worker-core.js`. Bump `CACHE_NAME` when the precached shell changes.
