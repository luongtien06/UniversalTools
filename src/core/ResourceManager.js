/**
 * Universal Tools - Resource Manager (WP-3.0 B3 Cache-Key Aligned)
 * Manages on-demand heavy engines (WASM, Traineddata),
 * verifies readiness using deterministic asset-path mapping (not fragile substring matching),
 * and maintains ONLINE, OFFLINE READY, LIMITED OFFLINE state.
 */

export const ENGINE_CATALOG = {
  'tesseract-core': {
    id: 'tesseract-core',
    name: 'Tesseract.js OCR Core (WASM)',
    sizeBytes: 2600000,
    sizeDisplay: '~2.5 MB',
    requiredFor: ['ocr', 'pdf-ocr'],
    assetMatchers: ['/assets/ocr/core/tesseract-core', '/assets/ocr/worker.min.js', 'tesseract-core']
  },
  'tesseract-vie': {
    id: 'tesseract-vie',
    name: 'Gói ngôn ngữ OCR Tiếng Việt',
    sizeBytes: 422083,
    sizeDisplay: '~0.4 MB',
    requiredFor: ['ocr-vie', 'pdf-ocr'],
    assetMatchers: ['/assets/ocr/tessdata/vie.traineddata.gz', 'tesseract-vie']
  },
  'tesseract-eng': {
    id: 'tesseract-eng',
    name: 'Gói ngôn ngữ OCR Tiếng Anh',
    sizeBytes: 1962155,
    sizeDisplay: '~1.9 MB',
    requiredFor: ['ocr-eng'],
    assetMatchers: ['/assets/ocr/tessdata/eng.traineddata.gz', 'tesseract-eng']
  },
  'ffmpeg-core': {
    id: 'ffmpeg-core',
    name: 'FFmpeg Core Single-Thread (WASM)',
    sizeBytes: 32600000,
    sizeDisplay: '~31 MB',
    requiredFor: ['video', 'audio'],
    assetMatchers: ['/assets/ffmpeg/', 'ffmpeg-core']
  }
};

export const ENGINES_CACHE_NAME = 'universal-tools-engines-v1';

/**
 * Deterministically maps a CacheStorage request URL to a catalog resource ID.
 * Prefers exact pathname suffix matching before legacy ID fallback.
 */
export function resolveCatalogIdForUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let pathname = rawUrl;
  try {
    pathname = new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    pathname = rawUrl;
  }
  const normalized = pathname.toLowerCase();

  for (const [id, entry] of Object.entries(ENGINE_CATALOG)) {
    const matchers = Array.isArray(entry.assetMatchers) ? entry.assetMatchers : [id];
    for (const matcher of matchers) {
      const m = matcher.toLowerCase();
      if (m.startsWith('/')) {
        if (normalized.endsWith(m) || normalized.includes(m)) {
          return id;
        }
      } else if (normalized === `/${m}` || normalized.endsWith(`/${m}`) || normalized.includes(`/${m}.`)) {
        return id;
      }
    }
  }
  return null;
}

class ResourceManager {
  constructor() {
    this.cachedResources = new Set();
    this.listeners = new Set();
    this.isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleNetworkChange(true));
      window.addEventListener('offline', () => this.handleNetworkChange(false));
    }
  }

  handleNetworkChange(online) {
    this.isOnline = online;
    this.notify('networkChange', { isOnline: online, appState: this.getOverallState() });
  }

  async init() {
    await this.scanCache();
  }

  async scanCache(cachesApi = typeof caches !== 'undefined' ? caches : null) {
    this.cachedResources.clear();
    if (!cachesApi) return;

    try {
      const cache = await cachesApi.open(ENGINES_CACHE_NAME);
      const keys = await cache.keys();
      for (const req of keys) {
        const matchedId = resolveCatalogIdForUrl(req?.url || String(req));
        if (matchedId) {
          this.cachedResources.add(matchedId);
        }
      }
    } catch (err) {
      console.warn('[ResourceManager] Cache scan warning:', err);
    }
    this.notify('cacheUpdated');
  }

  /**
   * Checks whether a specific module or tool has all required resources ready
   * @param {string} toolId e.g. 'pdf', 'ocr-vie', 'video'
   * @returns {Promise<{ ready: boolean, missingResources: Array, offlineStatus: string }>}
   */
  async checkReadiness(toolId) {
    await this.scanCache();

    const required = [];
    for (const [id, res] of Object.entries(ENGINE_CATALOG)) {
      if (res.requiredFor.includes(toolId)) {
        required.push(id);
      }
    }

    const missing = required.filter((id) => !this.cachedResources.has(id));
    const ready = missing.length === 0;

    let offlineStatus = 'ONLINE';
    if (!this.isOnline) {
      offlineStatus = ready ? 'OFFLINE READY' : 'LIMITED OFFLINE';
    }

    return {
      ready,
      missingResources: missing.map((id) => ENGINE_CATALOG[id]),
      offlineStatus,
      isOnline: this.isOnline
    };
  }

  /**
   * Computes the overall application offline readiness state
   * @returns {'ONLINE' | 'OFFLINE READY' | 'LIMITED OFFLINE'}
   */
  getOverallState() {
    if (this.isOnline) return 'ONLINE';
    const hasCoreOcr = this.cachedResources.has('tesseract-core');
    return hasCoreOcr ? 'OFFLINE READY' : 'LIMITED OFFLINE';
  }

  getCachedResourcesList() {
    return Array.from(this.cachedResources).map((id) => ENGINE_CATALOG[id]).filter(Boolean);
  }

  async clearEngineCache(cachesApi = typeof caches !== 'undefined' ? caches : null) {
    if (!cachesApi) return;
    try {
      await cachesApi.delete(ENGINES_CACHE_NAME);
      this.cachedResources.clear();
      this.notify('cacheUpdated');
    } catch (err) {
      console.warn('[ResourceManager] Clear cache error:', err);
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(event, data = {}) {
    for (const listener of this.listeners) {
      try {
        listener(event, data);
      } catch (err) {
        console.error('[ResourceManager] Listener error:', err);
      }
    }
  }
}

export const resourceManager = new ResourceManager();
