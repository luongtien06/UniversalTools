/**
 * Universal Tools - Service Worker (WP-3.0 B1/B2 Hardened)
 * Version: 2.0.0
 * Features:
 *   - Deterministic build-manifest precaching (./precache-manifest.json) for cold-start offline
 *   - Strict two-tier cache ownership:
 *       * Application shell & hashed Vite bundles -> universal-tools-shell-*
 *       * OCR WASM & traineddata (/assets/ocr/*)  -> universal-tools-engines-v1 (ZERO duplication in shell cache)
 *   - Safe cache versioning: old shell caches purged on activate; universal-tools-engines-v1 always preserved
 *   - Offline SPA navigation fallback
 */

const DEFAULT_SHELL_CACHE_NAME = 'universal-tools-shell-v2';
const ENGINES_CACHE_NAME = 'universal-tools-engines-v1';
const SHELL_CACHE_PREFIX = 'universal-tools-shell-';

const FALLBACK_PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.svg',
  './icons/icon-512.svg'
];

let activeShellCacheName = DEFAULT_SHELL_CACHE_NAME;

function isOcrEngineAsset(urlObj) {
  return urlObj.pathname.includes('/assets/ocr/');
}

async function resolvePrecachePlan() {
  try {
    const res = await fetch('./precache-manifest.json', { cache: 'no-store' });
    if (res && res.ok) {
      const manifest = await res.json();
      if (manifest && Array.isArray(manifest.shellAssets) && manifest.shellAssets.length > 0) {
        const cacheName = typeof manifest.shellCacheName === 'string' && manifest.shellCacheName.startsWith(SHELL_CACHE_PREFIX)
          ? manifest.shellCacheName
          : DEFAULT_SHELL_CACHE_NAME;
        return { cacheName, urls: manifest.shellAssets };
      }
    }
  } catch {
    // Fallback to static shell URLs in dev mode or offline install
  }
  return { cacheName: DEFAULT_SHELL_CACHE_NAME, urls: FALLBACK_PRECACHE_URLS };
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const { cacheName, urls } = await resolvePrecachePlan();
      activeShellCacheName = cacheName;
      const cache = await caches.open(cacheName);
      // Cache each asset individually so one optional failure doesn't abort the entire precache
      await Promise.all(
        urls.map(async (assetUrl) => {
          try {
            const req = new Request(assetUrl, { cache: 'reload' });
            const res = await fetch(req);
            if (res && res.ok) {
              await cache.put(assetUrl, res);
            }
          } catch (err) {
            console.warn('[SW] Pre-cache skipped:', assetUrl, err);
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const { cacheName } = await resolvePrecachePlan();
      activeShellCacheName = cacheName;
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames.map((name) => {
          // Always preserve OCR engines cache; remove obsolete shell caches
          if (name === ENGINES_CACHE_NAME || name === activeShellCacheName) {
            return Promise.resolve();
          }
          if (name.startsWith(SHELL_CACHE_PREFIX)) {
            console.log('[SW] Deleting obsolete shell cache:', name);
            return caches.delete(name);
          }
          return Promise.resolve();
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!url.protocol.startsWith('http')) return;
  if (url.origin !== self.location.origin) return;

  // Never cache precache-manifest.json stale; always go to network when online
  if (url.pathname.endsWith('/precache-manifest.json')) {
    return;
  }

  // SPA navigation fallback: network-first, falling back to precached ./index.html for cold-start offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedIndex =
          (await caches.match('./index.html')) ||
          (await caches.match('index.html')) ||
          (await caches.match('./'));
        if (cachedIndex) return cachedIndex;
        return new Response(
          '<h1>Universal Tools - Chế độ ngoại tuyến</h1><p>Vui lòng kết nối Internet một lần để hoàn tất bộ nhớ đệm ứng dụng.</p>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      })
    );
    return;
  }

  // Strict OCR Engine Asset Routing -> universal-tools-engines-v1 ONLY (never duplicate in shell cache)
  if (isOcrEngineAsset(url)) {
    event.respondWith(
      (async () => {
        const engineCache = await caches.open(ENGINES_CACHE_NAME);
        const cached = await engineCache.match(request);
        if (cached) return cached;

        const networkResponse = await fetch(request);
        if (networkResponse && networkResponse.status === 200) {
          engineCache.put(request, networkResponse.clone());
        }
        return networkResponse;
      })()
    );
    return;
  }

  // Application Shell & Hashed Assets -> active shell cache (cache-first with network fallback)
  event.respondWith(
    (async () => {
      const shellCache = await caches.open(activeShellCacheName);
      const cachedResponse = (await shellCache.match(request)) || (await caches.match(request));
      if (cachedResponse) {
        return cachedResponse;
      }

      const networkResponse = await fetch(request);
      if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
        shellCache.put(request, networkResponse.clone());
      }
      return networkResponse;
    })()
  );
});
