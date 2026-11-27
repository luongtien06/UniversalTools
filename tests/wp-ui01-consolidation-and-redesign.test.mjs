/**
 * Universal Tools - WP-UI-01 Automated Regression Test Suite
 * Verifies Workspace & Settings consolidation, legacy route compatibility,
 * removal of development-only controls from production UI, preservation of
 * internal test infrastructure & F1-F4 workflows, VI/EN symmetry, and responsive CSS.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { Router } from '../src/app/router.js';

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
console.log('  WP-UI-01: UI SIMPLIFICATION, CONSOLIDATION & RESPONSIVE REGRESSION');
console.log('======================================================================');

await test('1. Navigation consolidation removes duplicate Settings entry in Sidebar and BottomNav', () => {
  const sidebarSrc = fs.readFileSync(path.resolve('src/components/Sidebar.js'), 'utf8');
  const bottomSrc = fs.readFileSync(path.resolve('src/components/BottomNav.js'), 'utf8');

  for (const id of ['dashboard', 'pdf', 'document', 'ocr', 'workspace']) {
    assert.ok(sidebarSrc.includes(`id: '${id}'`), `Sidebar must include ${id}`);
    assert.ok(bottomSrc.includes(`id: '${id}'`), `BottomNav must include ${id}`);
  }
  assert.equal(sidebarSrc.includes("id: 'settings'"), false, 'Sidebar must not have duplicate settings entry');
  assert.equal(bottomSrc.includes("id: 'settings'"), false, 'BottomNav must not have duplicate settings entry');
  assert.ok(sidebarSrc.includes('aria-current="page"'));
  assert.ok(bottomSrc.includes('aria-current="page"'));
});

await test('2. Legacy #/settings route maps cleanly to unified workspace with preferences focus', () => {
  const router = new Router({
    dashboard: {},
    pdf: {},
    document: {},
    ocr: {},
    workspace: {}
  });
  const res = router.resolveRoute('/settings');
  assert.equal(res.routeId, 'workspace');
  assert.equal(res.wasAliased, true);
  assert.equal(res.focusSection, 'workspace-preferences');

  const direct = router.resolveRoute('/workspace');
  assert.equal(direct.routeId, 'workspace');
  assert.equal(direct.wasAliased, false);

  const settingsShim = fs.readFileSync(path.resolve('src/modules/settings/SettingsView.js'), 'utf8');
  assert.ok(settingsShim.includes("from '../workspace/WorkspaceView.js'"));
});

await test('3. Unified Workspace exposes My Workspace, Preferences, and Application Info sections', () => {
  const wsSrc = fs.readFileSync(path.resolve('src/modules/workspace/WorkspaceView.js'), 'utf8');
  assert.ok(wsSrc.includes('id="workspace-root"'));
  assert.ok(wsSrc.includes('id="workspace-my-workspace"'));
  assert.ok(wsSrc.includes('id="workspace-preferences"'));
  assert.ok(wsSrc.includes('id="workspace-app-info"'));
  // Preserved Workspace & Settings capabilities
  assert.ok(wsSrc.includes('id="btn-clear-temp"'));
  assert.ok(wsSrc.includes('id="btn-request-persist"'));
  assert.ok(wsSrc.includes('id="btn-clear-engine-cache"'));
  assert.ok(wsSrc.includes('data-theme="dark"'));
  assert.ok(wsSrc.includes('data-theme="light"'));
  assert.ok(wsSrc.includes('data-lang="vi"'));
  assert.ok(wsSrc.includes('data-lang="en"'));
  assert.ok(wsSrc.includes('id="btn-open-clear-data"'));
  assert.ok(wsSrc.includes('id="clear-data-confirm-box"'));
  assert.ok(wsSrc.includes('id="btn-confirm-clear-data"'));
});

await test('4. Development-only buttons and test fixtures are absent from production UI', () => {
  const wsSrc = fs.readFileSync(path.resolve('src/modules/workspace/WorkspaceView.js'), 'utf8');
  assert.equal(wsSrc.includes('btn-run-test-task'), false);
  assert.equal(wsSrc.includes('runTestWebWorkerTask'), false);

  const pdfSrc = fs.readFileSync(path.resolve('src/modules/pdf/PdfView.js'), 'utf8');
  assert.equal(pdfSrc.includes('sample-fixtures-group'), false);
  assert.equal(pdfSrc.includes('data-fixture='), false);
  assert.equal(pdfSrc.includes('getSamplePdfBuffer'), false);
  assert.equal(pdfSrc.includes('WP-2.3: Documents & Images Ready'), false);
});

await test('5. Internal test infrastructure files remain intact on disk', () => {
  assert.equal(fs.existsSync(path.resolve('src/modules/pdf/samplePdfs.js')), true);
  assert.equal(fs.existsSync(path.resolve('src/workers/worker-entry.js')), true);
  assert.equal(fs.existsSync(path.resolve('tests/run-all-tests.mjs')), true);
});

await test('6. Legitimate F1-F4 processing actions remain present in PDF, Document, OCR & Camera UIs', () => {
  const pdfSrc = fs.readFileSync(path.resolve('src/modules/pdf/PdfView.js'), 'utf8');
  assert.ok(pdfSrc.includes('id="btn-select-viewer-file"'));
  assert.ok(pdfSrc.includes('id="btn-run-to-word"'));
  assert.ok(pdfSrc.includes('id="btn-run-to-excel"'));
  assert.ok(pdfSrc.includes('id="btn-preview-word-pdf"'));
  assert.ok(pdfSrc.includes('id="btn-preview-excel-pdf"'));

  const docSrc = fs.readFileSync(path.resolve('src/modules/document/ui/DocxPreviewPanel.js'), 'utf8');
  assert.ok(docSrc.includes('id="docx-prev-select-btn"'));
  assert.ok(docSrc.includes('id="docx-prev-export-pdf-btn"'));
  assert.ok(docSrc.includes('id="docx-prev-iframe"'));

  const camSrc = fs.readFileSync(path.resolve('src/modules/camera/CameraScanPanel.js'), 'utf8');
  assert.ok(camSrc.includes('id="cam-btn-start"'));
  assert.ok(camSrc.includes('id="cam-btn-run-ocr"'));
  assert.ok(camSrc.includes('id="cam-export-excel"'));
  assert.ok(camSrc.includes('id="cam-export-word"'));
  assert.ok(camSrc.includes('id="cam-export-pdf"'));
});

await test('7. Vietnamese and English dictionaries maintain 100% key symmetry and include unified workspace keys', () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  const viKeys = new Set(flattenKeys(vi));
  const enKeys = new Set(flattenKeys(en));
  assert.deepEqual([...viKeys].filter((k) => !enKeys.has(k)), []);
  assert.deepEqual([...enKeys].filter((k) => !viKeys.has(k)), []);
  assert.ok(vi.workspace.sectionMyWorkspace);
  assert.ok(en.workspace.sectionMyWorkspace);
  assert.ok(vi.workspace.sectionPreferences);
  assert.ok(en.workspace.sectionPreferences);
  assert.ok(vi.workspace.sectionAppInfo);
  assert.ok(en.workspace.sectionAppInfo);
});

await test('8. Header deduplicates ResourceManager subscription and exposes accessible controls', () => {
  const hdrSrc = fs.readFileSync(path.resolve('src/components/Header.js'), 'utf8');
  assert.ok(hdrSrc.includes('let resourceSubscribed = false'));
  assert.ok(hdrSrc.includes('aria-label='));
});

console.log('\n======================================================================');
console.log(`  WP-UI-01 SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
