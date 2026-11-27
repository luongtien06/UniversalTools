/**
 * Universal Tools - WP-3.0 Isolated Tests: Workstream B (PWA Precache, OCR Cache Ownership, ResourceManager, App Lifecycle)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  resourceManager,
  resolveCatalogIdForUrl,
  ENGINES_CACHE_NAME
} from '../src/core/ResourceManager.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

console.log('======================================================================');
console.log('  WP-3.0 WORKSTREAM B: PWA, CACHE OWNERSHIP, RESOURCE MAPPING & LIFECYCLE');
console.log('======================================================================');

await test('B1.1 public/sw.js precaches via precache-manifest.json and routes /assets/ocr/ strictly to engines cache', () => {
  const sw = fs.readFileSync(path.resolve('public/sw.js'), 'utf8');
  assert.ok(sw.includes('./precache-manifest.json'));
  assert.ok(sw.includes("const ENGINES_CACHE_NAME = 'universal-tools-engines-v1'"));
  assert.ok(sw.includes("urlObj.pathname.includes('/assets/ocr/')"));
  assert.ok(sw.includes('if (isOcrEngineAsset(url))'));
  assert.ok(sw.includes('if (name === ENGINES_CACHE_NAME || name === activeShellCacheName)'));
});

await test('B3.1 ResourceManager resolveCatalogIdForUrl deterministically maps actual OCR asset filenames', () => {
  assert.equal(resolveCatalogIdForUrl('http://127.0.0.1:4173/assets/ocr/tessdata/vie.traineddata.gz'), 'tesseract-vie');
  assert.equal(resolveCatalogIdForUrl('http://127.0.0.1:4173/assets/ocr/tessdata/eng.traineddata.gz'), 'tesseract-eng');
  assert.equal(resolveCatalogIdForUrl('http://127.0.0.1:4173/assets/ocr/core/tesseract-core-simd.wasm.js'), 'tesseract-core');
  assert.equal(resolveCatalogIdForUrl('http://127.0.0.1:4173/assets/ocr/worker.min.js'), 'tesseract-core');
  assert.equal(resolveCatalogIdForUrl('http://127.0.0.1:4173/assets/main-abc123.js'), null);
  assert.equal(resolveCatalogIdForUrl(''), null);
});

await test('B3.2 ResourceManager.scanCache detects real cached OCR models, handles duplicates & clearEngineCache', async () => {
  const storedKeys = [
    { url: 'http://localhost/assets/ocr/tessdata/vie.traineddata.gz' },
    { url: 'http://localhost/assets/ocr/tessdata/vie.traineddata.gz' }, // duplicate
    { url: 'http://localhost/assets/ocr/core/tesseract-core-simd.wasm.js' },
    { url: 'http://localhost/assets/unknown-junk.bin' }
  ];
  let deletedName = null;
  const mockCaches = {
    async open(name) {
      assert.equal(name, ENGINES_CACHE_NAME);
      return { async keys() { return storedKeys; } };
    },
    async delete(name) { deletedName = name; return true; }
  };

  await resourceManager.scanCache(mockCaches);
  assert.equal(resourceManager.cachedResources.has('tesseract-vie'), true);
  assert.equal(resourceManager.cachedResources.has('tesseract-core'), true);
  assert.equal(resourceManager.cachedResources.has('tesseract-eng'), false);
  assert.equal(resourceManager.cachedResources.size, 2);

  await resourceManager.clearEngineCache(mockCaches);
  assert.equal(deletedName, ENGINES_CACHE_NAME);
  assert.equal(resourceManager.cachedResources.size, 0);
});

await test('B1.2 dist/precache-manifest.json includes hashed JS/CSS bundles and strictly excludes /assets/ocr/*', () => {
  const manifestPath = path.resolve('dist/precache-manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'dist/precache-manifest.json must exist after build');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(m.shellCacheName.startsWith('universal-tools-shell-'));
  assert.equal(m.enginesCacheName, 'universal-tools-engines-v1');
  assert.ok(m.shellAssets.some((a) => /^\.\/assets\/main-[A-Za-z0-9_-]+\.js$/.test(a)));
  assert.ok(m.shellAssets.some((a) => /^\.\/assets\/main-[A-Za-z0-9_-]+\.css$/.test(a)));
  assert.ok(m.shellAssets.every((a) => !a.includes('/assets/ocr/')));
});

await test('B4.1 App.js wires unmountOcrView & unmountDocumentView, cleans up outgoing route, and guards stale async renders', () => {
  const appSrc = fs.readFileSync(path.resolve('src/app/App.js'), 'utf8');
  assert.ok(appSrc.includes('unmountOcrView'));
  assert.ok(appSrc.includes('unmountDocumentView'));
  assert.ok(appSrc.includes('unmountActiveRoute()'));
  assert.ok(appSrc.includes('this.renderGeneration += 1'));
  assert.ok(appSrc.includes('if (token !== this.renderGeneration'));
  assert.ok(appSrc.includes('this.unmountActiveRoute();'));
});

console.log('\n======================================================================');
console.log(`  WP-3.0 WORKSTREAM B SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
