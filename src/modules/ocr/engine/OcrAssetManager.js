/**
 * Universal Tools - OCR Asset Manager (WP-2.3.4 Gate 2B)
 * Manages local OCR runtime asset resolution, cryptographic SHA-256 verification
 * (supporting both raw gzipped and transparently HTTP-decompressed responses),
 * and scoped CacheStorage + IndexedDB metadata coordination.
 */

import { resourceManager } from '../../../core/ResourceManager.js';
import { storageManager } from '../../../core/StorageManager.js';
import { OCR_ASSET_MANIFEST } from './ocrAssetManifest.js';
import {
  OCR_ASSET_STATUS,
  OCR_ENGINES_CACHE_NAME,
  OCR_SUPPORTED_LANGUAGES
} from './ocrConfig.js';
import { OCR_ERROR_CODES, OcrError } from './ocrErrors.js';

/**
 * Computes lowercase hex SHA-256 of a Uint8Array using Web Crypto (or Node subtle crypto).
 * @param {Uint8Array} bytes
 * @returns {Promise<string>}
 */
export async function computeSha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_CORRUPTED, 'Web Crypto SHA-256 unavailable');
  }
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Checks whether a byte array starts with standard GZIP magic bytes (0x1F 0x8B).
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function hasGzipMagic(bytes) {
  return bytes instanceof Uint8Array && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Decompresses gzip bytes using native DecompressionStream (browser & Node 18+).
 * @param {Uint8Array} compressedBytes
 * @returns {Promise<Uint8Array>}
 */
export async function gunzipBytes(compressedBytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_CORRUPTED, 'Gzip DecompressionStream unavailable');
}

/**
 * Rejects any remote or external URL to enforce zero-CDN local-only policy.
 * @param {string} urlOrPath
 */
function assertLocalAssetPath(urlOrPath) {
  if (!urlOrPath || typeof urlOrPath !== 'string') {
    throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_MISSING, 'Invalid local asset path');
  }
  if (/^https?:\/\//i.test(urlOrPath) || urlOrPath.startsWith('//')) {
    throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_MISSING, 'External CDN URLs are strictly prohibited');
  }
}

export class OcrAssetManager {
  /**
   * @param {Object} [deps] - Injectable dependencies for deterministic testing
   */
  constructor(deps = {}) {
    this.manifest = deps.manifest || OCR_ASSET_MANIFEST;
    this.fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
    this.cachesImpl = deps.cachesImpl !== undefined ? deps.cachesImpl : (typeof caches !== 'undefined' ? caches : null);
    this.storage = deps.storageManager || storageManager;
    this.resources = deps.resourceManager || resourceManager;
    this.gunzipImpl = deps.gunzipImpl || gunzipBytes;
    this.isOnlineFn = deps.isOnlineFn || (() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
    this.cacheName = deps.cacheName || OCR_ENGINES_CACHE_NAME;
  }

  /**
   * Returns local runtime path configuration for OcrWorkerAdapter.
   */
  getRuntimePaths() {
    assertLocalAssetPath(this.manifest.worker.localPath);
    assertLocalAssetPath(this.manifest.coreDirectory);
    assertLocalAssetPath(this.manifest.tessdataDirectory);

    return {
      workerPath: this.manifest.worker.localPath,
      corePath: this.manifest.coreDirectory,
      langPath: this.manifest.tessdataDirectory,
      manifestVersion: this.manifest.version
    };
  }

  /**
   * Returns the manifest descriptor for a supported language model.
   * @param {string} lang
   */
  getModelDescriptor(lang) {
    if (!OCR_SUPPORTED_LANGUAGES.includes(lang) || !this.manifest.models[lang]) {
      throw new OcrError(OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED, `Unsupported language: ${lang}`);
    }
    return this.manifest.models[lang];
  }

  /**
   * Builds a deterministic same-origin CacheStorage key URL for an OCR asset.
   * Includes asset id tag so ResourceManager.scanCache() can detect cached OCR assets.
   * @param {Object} asset
   * @returns {string}
   */
  buildCacheKey(asset) {
    assertLocalAssetPath(asset.localPath);
    return asset.localPath;
  }

  /**
   * Verifies fetched or cached bytes for a language model.
   * Handles BOTH compressed (.gz with 0x1F 0x8B magic) and transparently
   * HTTP-decompressed responses without ever comparing mismatched representations.
   *
   * @param {Object} modelDesc
   * @param {Uint8Array} bytes
   * @returns {Promise<{ representation: 'compressed'|'decompressed', verifiedSha256: string, rawSha256: string, sizeBytes: number }>}
   */
  async verifyModelBytes(modelDesc, bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
      throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_CORRUPTED, `Empty asset payload for ${modelDesc.id}`);
    }

    if (hasGzipMagic(bytes)) {
      // Path A: Compressed gzip representation received
      if (bytes.length !== modelDesc.expectedCompressedSize) {
        throw new OcrError(
          OCR_ERROR_CODES.OCR_ASSET_CORRUPTED,
          `Compressed size mismatch for ${modelDesc.id}: got ${bytes.length}, expected ${modelDesc.expectedCompressedSize}`
        );
      }
      const compressedSha = await computeSha256Hex(bytes);
      if (compressedSha !== modelDesc.expectedCompressedSha256) {
        throw new OcrError(
          OCR_ERROR_CODES.OCR_ASSET_HASH_MISMATCH,
          `Compressed SHA-256 mismatch for ${modelDesc.id}`
        );
      }

      // Also verify gzip integrity & uncompressed model hash
      let rawBytes;
      try {
        rawBytes = await this.gunzipImpl(bytes);
      } catch (err) {
        throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_CORRUPTED, `Gzip decompression failed for ${modelDesc.id}`);
      }
      if (rawBytes.length !== modelDesc.expectedRawSize) {
        throw new OcrError(
          OCR_ERROR_CODES.OCR_ASSET_CORRUPTED,
          `Decompressed size mismatch for ${modelDesc.id}`
        );
      }
      const rawSha = await computeSha256Hex(rawBytes);
      if (rawSha !== modelDesc.expectedRawSha256) {
        throw new OcrError(
          OCR_ERROR_CODES.OCR_ASSET_HASH_MISMATCH,
          `Decompressed SHA-256 mismatch for ${modelDesc.id}`
        );
      }

      return {
        representation: 'compressed',
        verifiedSha256: compressedSha,
        rawSha256: rawSha,
        sizeBytes: bytes.length
      };
    }

    // Path B: Transparent HTTP decompression (raw uncompressed model bytes)
    if (bytes.length !== modelDesc.expectedRawSize) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_ASSET_CORRUPTED,
        `Unexpected byte length for ${modelDesc.id}: got ${bytes.length}, expected raw ${modelDesc.expectedRawSize}`
      );
    }

    const rawSha = await computeSha256Hex(bytes);
    if (rawSha !== modelDesc.expectedRawSha256) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_ASSET_HASH_MISMATCH,
        `Raw SHA-256 mismatch for ${modelDesc.id}`
      );
    }

    return {
      representation: 'decompressed',
      verifiedSha256: rawSha,
      rawSha256: rawSha,
      sizeBytes: bytes.length
    };
  }

  /**
   * Verifies a non-compressed asset (worker or WASM core).
   * @param {Object} assetDesc
   * @param {Uint8Array} bytes
   */
  async verifyPlainAssetBytes(assetDesc, bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
      throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_CORRUPTED, `Empty asset payload for ${assetDesc.id}`);
    }
    if (bytes.length !== assetDesc.expectedSize) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_ASSET_CORRUPTED,
        `Size mismatch for ${assetDesc.id}: got ${bytes.length}, expected ${assetDesc.expectedSize}`
      );
    }
    const sha = await computeSha256Hex(bytes);
    if (sha !== assetDesc.expectedSha256) {
      throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_HASH_MISMATCH, `SHA-256 mismatch for ${assetDesc.id}`);
    }
    return {
      representation: 'plain',
      verifiedSha256: sha,
      sizeBytes: bytes.length
    };
  }

  /**
   * Checks cached status and metadata version of a language model without fetching.
   * Never marks READY solely on metadata presence; verifies CacheStorage entry exists.
   * @param {string} lang
   */
  async getModelStatus(lang) {
    const desc = this.getModelDescriptor(lang);
    const meta = await this.storage.getEngineMetadata(desc.id);

    let hasCacheEntry = false;
    if (this.cachesImpl) {
      try {
        const cache = await this.cachesImpl.open(this.cacheName);
        const matched = await cache.match(this.buildCacheKey(desc));
        hasCacheEntry = Boolean(matched);
      } catch {
        hasCacheEntry = false;
      }
    }

    if (!meta || !hasCacheEntry) {
      return {
        id: desc.id,
        language: lang,
        status: this.isOnlineFn() ? OCR_ASSET_STATUS.NOT_INSTALLED : OCR_ASSET_STATUS.MISSING_OFFLINE,
        version: meta?.version || null,
        expectedVersion: desc.version,
        cached: hasCacheEntry
      };
    }

    if (meta.version !== desc.version || meta.revision !== desc.revision) {
      return {
        id: desc.id,
        language: lang,
        status: OCR_ASSET_STATUS.STALE,
        version: meta.version,
        expectedVersion: desc.version,
        cached: hasCacheEntry
      };
    }

    if (meta.status === OCR_ASSET_STATUS.CORRUPTED) {
      return {
        id: desc.id,
        language: lang,
        status: OCR_ASSET_STATUS.CORRUPTED,
        version: meta.version,
        expectedVersion: desc.version,
        cached: hasCacheEntry
      };
    }

    return {
      id: desc.id,
      language: lang,
      status: OCR_ASSET_STATUS.READY,
      version: meta.version,
      expectedVersion: desc.version,
      cached: true,
      sha256: meta.sha256
    };
  }

  /**
   * Ensures a language model is verified and stored in CacheStorage + engine_metadata.
   * Handles cache hit validation, stale version invalidation, and verified fetch.
   * @param {string} lang
   */
  async ensureLanguageModel(lang) {
    const desc = this.getModelDescriptor(lang);
    const cacheKey = this.buildCacheKey(desc);
    const statusInfo = await this.getModelStatus(lang);

    // 1. Stale or corrupted cached asset -> invalidate before refetching
    if (statusInfo.status === OCR_ASSET_STATUS.STALE || statusInfo.status === OCR_ASSET_STATUS.CORRUPTED) {
      await this.invalidateModel(lang);
    }

    // 2. Cache hit -> verify cached bytes before returning READY
    if (statusInfo.status === OCR_ASSET_STATUS.READY && this.cachesImpl) {
      const cache = await this.cachesImpl.open(this.cacheName);
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes) {
        const cachedBytes = new Uint8Array(await cachedRes.arrayBuffer());
        try {
          const verified = await this.verifyModelBytes(desc, cachedBytes);
          return {
            id: desc.id,
            language: lang,
            status: OCR_ASSET_STATUS.READY,
            fromCache: true,
            ...verified
          };
        } catch (err) {
          // Cached copy became corrupted -> purge it and fail or refetch
          await this.invalidateModel(lang);
          throw err;
        }
      }
    }

    // 3. Offline and not cached -> fail explicitly without network attempt
    if (!this.isOnlineFn()) {
      throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_OFFLINE_UNAVAILABLE, `Language model ${lang} not cached offline`);
    }

    // 4. Fetch from local origin, verify bytes BEFORE writing to CacheStorage
    let response;
    try {
      response = await this.fetchImpl(cacheKey);
    } catch (err) {
      throw new OcrError(OCR_ERROR_CODES.OCR_ASSET_MISSING, `Failed to fetch local model ${lang}`);
    }

    if (!response || !response.ok) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_ASSET_MISSING,
        `Local model ${lang} returned HTTP ${response?.status || 'error'}`
      );
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const verified = await this.verifyModelBytes(desc, bytes);

    // 5. Write ONLY after SHA-256 verification succeeds
    if (this.cachesImpl) {
      const cache = await this.cachesImpl.open(this.cacheName);
      const headers = new Headers({
        'Content-Type': verified.representation === 'compressed' ? 'application/gzip' : 'application/octet-stream',
        'X-OCR-Asset-Id': desc.id,
        'X-OCR-Asset-Version': desc.version,
        'X-OCR-Asset-Representation': verified.representation
      });
      await cache.put(cacheKey, new Response(bytes, { status: 200, headers }));
    }

    await this.storage.setEngineMetadata(desc.id, {
      version: desc.version,
      revision: desc.revision,
      language: lang,
      sha256: verified.verifiedSha256,
      rawSha256: verified.rawSha256,
      representation: verified.representation,
      sizeBytes: verified.sizeBytes,
      status: OCR_ASSET_STATUS.READY
    });

    if (typeof this.resources?.scanCache === 'function') {
      await this.resources.scanCache();
    }

    return {
      id: desc.id,
      language: lang,
      status: OCR_ASSET_STATUS.READY,
      fromCache: false,
      ...verified
    };
  }

  /**
   * Invalidates and deletes a single OCR model from CacheStorage and engine_metadata
   * without touching unrelated application caches.
   * @param {string} lang
   */
  async invalidateModel(lang) {
    const desc = this.getModelDescriptor(lang);
    const cacheKey = this.buildCacheKey(desc);

    if (this.cachesImpl) {
      try {
        const cache = await this.cachesImpl.open(this.cacheName);
        await cache.delete(cacheKey);
      } catch {
        // Ignore cache delete failure if cache doesn't exist
      }
    }

    await this.storage.setEngineMetadata(desc.id, {
      version: null,
      revision: null,
      language: lang,
      sha256: null,
      status: OCR_ASSET_STATUS.NOT_INSTALLED
    });

    if (typeof this.resources?.scanCache === 'function') {
      await this.resources.scanCache();
    }
  }

  /**
   * Checks offline readiness for a list of requested languages.
   * @param {string[]} langs
   */
  async checkOfflineReadiness(langs = ['eng']) {
    const statuses = [];
    let allReady = true;
    for (const lang of langs) {
      const s = await this.getModelStatus(lang);
      statuses.push(s);
      if (s.status !== OCR_ASSET_STATUS.READY) {
        allReady = false;
      }
    }
    return {
      ready: allReady,
      isOnline: this.isOnlineFn(),
      models: statuses
    };
  }
}

export const ocrAssetManager = new OcrAssetManager();
