/**
 * Universal Tools - WP-3.0 Isolated Tests: Workstream C (Mobile BottomNav, i18n Parity, Clear Local Data)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { clearAllLocalApplicationData } from '../src/modules/settings/localDataCleaner.js';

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

function flattenKeys(obj, prefix = '') {
  let keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) keys = keys.concat(flattenKeys(v, full));
    else keys.push(full);
  }
  return keys;
}

console.log('======================================================================');
console.log('  WP-3.0 WORKSTREAM C: MOBILE NAV, VI/EN PARITY & CLEAR LOCAL DATA');
console.log('======================================================================');

await test('C1.1 Mobile BottomNav includes PDF, OCR, Document, Workspace & Settings and excludes placeholder Image', () => {
  const src = fs.readFileSync(path.resolve('src/components/BottomNav.js'), 'utf8');
  assert.ok(src.includes("id: 'pdf'"));
  assert.ok(src.includes("id: 'ocr'"));
  assert.ok(src.includes("id: 'document'"));
  assert.ok(src.includes("id: 'workspace'"));
  assert.ok(src.includes("id: 'settings'"));
  assert.ok(!src.includes("id: 'image'"));
  assert.ok(src.includes('aria-current="page"'));
});

await test('C2.1 vi.json and en.json have 100% key symmetry and preserve >= 243 baseline keys', () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  const viKeys = new Set(flattenKeys(vi));
  const enKeys = new Set(flattenKeys(en));
  const onlyVi = [...viKeys].filter((k) => !enKeys.has(k));
  const onlyEn = [...enKeys].filter((k) => !viKeys.has(k));
  assert.ok(viKeys.size >= 243);
  assert.deepEqual(onlyVi, []);
  assert.deepEqual(onlyEn, []);
});

await test('C3.1 clearAllLocalApplicationData cancels active tasks, deletes ONLY app-owned caches/storage, and preserves external keys', async () => {
  const cancelledIds = [];
  let filesCleared = false;
  let urlsRevoked = false;
  let historyCleared = false;
  const resetSettings = {};

  const fakeStorageMap = new Map([
    ['ut_setting_theme', '"light"'],
    ['ut_setting_language', '"en"'],
    ['other_app_key', 'KEEP_ME']
  ]);
  const mockLocalStorage = {
    get length() { return fakeStorageMap.size; },
    key(i) { return Array.from(fakeStorageMap.keys())[i]; },
    removeItem(k) { fakeStorageMap.delete(k); }
  };

  const cacheBuckets = new Set([
    'universal-tools-shell-abc123',
    'universal-tools-engines-v1',
    'unrelated-other-site-cache'
  ]);
  const mockCaches = {
    async keys() { return Array.from(cacheBuckets); },
    async delete(name) { return cacheBuckets.delete(name); }
  };

  const summary = await clearAllLocalApplicationData({
    taskManager: {
      getActiveTasks: () => [{ id: 'task_1' }],
      cancelTask: (id) => cancelledIds.push(id)
    },
    fileManager: {
      getAllFiles: () => [{ id: 'f1' }, { id: 'f2' }],
      clearAllFiles: () => { filesCleared = true; }
    },
    downloadManager: {
      revokeAll: () => { urlsRevoked = true; }
    },
    storageManager: {
      init: async () => {},
      clearTaskHistory: async () => { historyCleared = true; },
      memoryFallback: new Map([['k', 'v']])
    },
    resourceManager: {
      scanCache: async () => {}
    },
    settingsManager: {
      set: async (k, v) => { resetSettings[k] = v; }
    },
    cachesApi: mockCaches,
    localStorageApi: mockLocalStorage
  });

  assert.deepEqual(cancelledIds, ['task_1']);
  assert.equal(summary.cancelledTasks, 1);
  assert.equal(summary.clearedSessionFiles, 2);
  assert.equal(filesCleared, true);
  assert.equal(urlsRevoked, true);
  assert.equal(historyCleared, true);
  assert.equal(summary.requiresOcrRedownload, true);
  assert.equal(summary.settingsResetToDefaults, true);
  assert.deepEqual(resetSettings, { theme: 'dark', language: 'vi' });

  // App-owned keys/caches removed; unrelated keys/caches untouched!
  assert.equal(fakeStorageMap.has('ut_setting_theme'), false);
  assert.equal(fakeStorageMap.has('other_app_key'), true);
  assert.equal(cacheBuckets.has('universal-tools-shell-abc123'), false);
  assert.equal(cacheBuckets.has('universal-tools-engines-v1'), false);
  assert.equal(cacheBuckets.has('unrelated-other-site-cache'), true);
});

console.log('\n======================================================================');
console.log(`  WP-3.0 WORKSTREAM C SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
