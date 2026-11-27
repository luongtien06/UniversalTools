/**
 * Universal Tools - Local Offline Font Asset Manager (Gate 2E)
 * Lazily loads locally bundled SIL OFL static TTF fonts, verifies SHA-256 integrity,
 * and caches them in `universal-tools-engines-v1` CacheStorage in browser environments.
 */

import { FONT_ASSET_MANIFEST } from './fontAssetManifest.js';

const ENGINES_CACHE_NAME = 'universal-tools-engines-v1';
const memoryFontCache = new Map(); // localPath -> Uint8Array

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

/**
 * Pure-JS FIPS 180-4 SHA-256 fallback for non-secure browser contexts (e.g. LAN HTTP)
 * where Web Crypto `crypto.subtle` is unavailable. Preserves full integrity verification.
 * @param {Uint8Array} uint8
 * @returns {string}
 */
export function sha256PureJsHex(uint8) {
  const len = uint8.byteLength;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) & ~63);
  const msg = new Uint8Array(paddedLen);
  msg.set(uint8);
  msg[len] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('')
    .toUpperCase();
}

export async function computeSha256Hex(uint8) {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const hashBuf = await crypto.subtle.digest('SHA-256', uint8);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  if (typeof process !== 'undefined' && process.versions?.node) {
    const nodeCrypto = await import('node:crypto');
    if (typeof nodeCrypto.createHash === 'function') {
      return nodeCrypto.createHash('sha256').update(uint8).digest('hex').toUpperCase();
    }
  }
  return sha256PureJsHex(uint8);
}

async function fetchFontBytes(styleEntry) {
  // 1. Browser runtime: CacheStorage -> local fetch()
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(ENGINES_CACHE_NAME);
        const cached = await cache.match(styleEntry.localPath);
        if (cached && cached.ok) {
          return new Uint8Array(await cached.arrayBuffer());
        }
      } catch {}
    }

    const res = await fetch(styleEntry.localPath);
    if (!res || !res.ok) {
      throw new Error(`Font asset unavailable offline: ${styleEntry.file} (HTTP ${res?.status || 'ERR'})`);
    }
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(ENGINES_CACHE_NAME);
        await cache.put(styleEntry.localPath, res.clone());
      } catch {}
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  // 2. Node.js test runtime fallback (reads from public/assets/fonts/)
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const diskPath = path.resolve(dir, '../../../public/assets/fonts', styleEntry.file);
  const buf = fs.readFileSync(diskPath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Loads and SHA-256-verifies a single static TTF font style.
 * @param {'be-vietnam-pro'|'ibm-plex-serif'} familyId
 * @param {'regular'|'italic'|'bold'|'boldItalic'} styleKey
 * @returns {Promise<Uint8Array>}
 */
export async function loadVerifiedFontStyle(familyId = 'be-vietnam-pro', styleKey = 'regular') {
  const family = FONT_ASSET_MANIFEST.families[familyId] || FONT_ASSET_MANIFEST.families['be-vietnam-pro'];
  const entry = family.styles[styleKey] || family.styles.regular;

  if (memoryFontCache.has(entry.localPath)) {
    return memoryFontCache.get(entry.localPath);
  }

  const bytes = await fetchFontBytes(entry);
  if (bytes.byteLength !== entry.expectedSize) {
    throw new Error(`Font size mismatch for ${entry.file}: got ${bytes.byteLength}, expected ${entry.expectedSize}`);
  }
  const actualHash = await computeSha256Hex(bytes);
  if (actualHash !== entry.expectedSha256) {
    throw new Error(`Font SHA-256 integrity mismatch for ${entry.file}`);
  }

  memoryFontCache.set(entry.localPath, bytes);
  return bytes;
}

/**
 * Loads all 4 styles (regular, italic, bold, boldItalic) for a verified OFL family.
 */
export async function loadVerifiedFontFamily(familyId = 'be-vietnam-pro') {
  const [regular, italic, bold, boldItalic] = await Promise.all([
    loadVerifiedFontStyle(familyId, 'regular'),
    loadVerifiedFontStyle(familyId, 'italic'),
    loadVerifiedFontStyle(familyId, 'bold'),
    loadVerifiedFontStyle(familyId, 'boldItalic')
  ]);
  return { regular, italic, bold, boldItalic };
}

/**
 * Maps any requested DOCX/document font family name to a bundled Vietnamese-complete OFL family.
 */
export function resolveBundledFontFamily(requestedFont = '') {
  const lower = String(requestedFont || '').toLowerCase();
  if (/(times|serif|cambria|georgia|garamond|palatino|caladea|plex\s*serif|gentium|book)/i.test(lower)) {
    return {
      familyId: 'ibm-plex-serif',
      displayName: 'IBM Plex Serif',
      substituted: !/ibm\s*plex\s*serif/i.test(lower),
      requested: requestedFont || 'default'
    };
  }
  return {
    familyId: 'be-vietnam-pro',
    displayName: 'Be Vietnam Pro',
    substituted: !/be\s*vietnam\s*pro/i.test(lower),
    requested: requestedFont || 'default'
  };
}
