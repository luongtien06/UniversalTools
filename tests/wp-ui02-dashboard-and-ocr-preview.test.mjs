/**
 * Universal Tools - WP-UI-02 Automated Test Suite
 * Verifies Minimal Dashboard (intro + 4 primary F1-F4 functions) and
 * OCR Studio Real-Image Preview Correction (empty state, CSS [hidden] enforcement,
 * stale-async guard, src cleanup, and VI/EN symmetry).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
console.log('  WP-UI-02: DASHBOARD MINIMAL REDESIGN & OCR REAL-IMAGE PREVIEW SUITE');
console.log('======================================================================');

await test('1. DashboardView renders only concise intro and exact 4 primary F1-F4 functions', () => {
  const src = fs.readFileSync(path.resolve('src/modules/dashboard/DashboardView.js'), 'utf8');
  assert.ok(src.includes("id: 'f1'") && src.includes("href: '#/pdf?tool=to-word'"));
  assert.ok(src.includes("id: 'f2'") && src.includes("href: '#/document'"));
  assert.ok(src.includes("id: 'f3'") && src.includes("href: '#/pdf?tool=to-excel'"));
  assert.ok(src.includes("id: 'f4'") && src.includes("href: '#/ocr?tab=camera'"));

  // No metrics counters, no dashboard dropzone, no workspace shortcut card
  assert.equal(src.includes('metrics-strip'), false);
  assert.equal(src.includes('dashboard-dropzone'), false);
  assert.equal(src.includes('metricFiles'), false);
  assert.equal(src.includes('metricTasks'), false);
  assert.equal(src.includes('metricStorage'), false);
  assert.equal(src.includes("id: 'workspace'"), false);
});

await test('2. PdfView and OcrView support deep-link query params for Dashboard F1/F3/F4 navigation', () => {
  const pdfSrc = fs.readFileSync(path.resolve('src/modules/pdf/PdfView.js'), 'utf8');
  const ocrSrc = fs.readFileSync(path.resolve('src/modules/ocr/OcrView.js'), 'utf8');
  assert.ok(pdfSrc.includes('syncToolFromHash'));
  assert.ok(pdfSrc.includes("params.get('tool')"));
  assert.ok(ocrSrc.includes('syncTabFromHash'));
  assert.ok(ocrSrc.includes("params.get('tab')"));
});

await test('3. ocr-studio.css enforces [hidden] display:none !important and aspect-ratio preview stage', () => {
  const css = fs.readFileSync(path.resolve('src/styles/ocr-studio.css'), 'utf8');
  assert.ok(css.includes('.ocr-studio [hidden]'));
  assert.ok(css.includes('.ocr-preview-row[hidden]'));
  assert.ok(css.includes('.ocr-btn[hidden]'));
  assert.ok(css.includes('display: none !important;'));
  assert.ok(css.includes('.ocr-preview-stage'));
  assert.ok(css.includes('overflow: auto'));
  assert.ok(css.includes('object-fit: contain'));
});

await test('4. OcrImagePanel hides preview img initially, removes src when empty, and guards stale async loads', () => {
  const src = fs.readFileSync(path.resolve('src/modules/ocr/ui/OcrImagePanel.js'), 'utf8');
  assert.ok(src.includes('id="ocr-img-preview" class="ocr-preview-img" alt="${t(\'modules.ocr.image.previewAlt\')}" hidden'));
  assert.ok(src.includes("previewImg.removeAttribute?.('src')"));
  assert.ok(src.includes('let selectionSeq = 0'));
  assert.ok(src.includes('if (seq !== selectionSeq || mountToken !== activeMountToken) return'));
});

await test('5. VI and EN dictionaries have 100% key symmetry including dashboard.functions.*', () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  const viKeys = new Set(flattenKeys(vi));
  const enKeys = new Set(flattenKeys(en));
  assert.deepEqual([...viKeys].filter((k) => !enKeys.has(k)), []);
  assert.deepEqual([...enKeys].filter((k) => !viKeys.has(k)), []);
  for (const k of ['f1Title', 'f1Desc', 'f2Title', 'f2Desc', 'f3Title', 'f3Desc', 'f4Title', 'f4Desc']) {
    assert.ok(vi.dashboard.functions[k]);
    assert.ok(en.dashboard.functions[k]);
  }
});

console.log('\n======================================================================');
console.log(`  WP-UI-02 SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
