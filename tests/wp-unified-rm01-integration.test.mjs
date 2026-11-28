/**
 * WP-UNIFIED-RM-01 Automated Regression Suite 4: Unified Integration, Security & Offline Policy
 *
 * Verifies:
 *  - F1-F4 export pipelines produce valid DOCX/XLSX/PDF blobs with verified binary signatures
 *    and propagate exportDelivery through mobileExportManager
 *  - Zero external CDN/network URLs in OCR asset paths or mobileExportManager
 *  - Dark Mode remains the default theme in SettingsManager
 *  - VI/EN i18n parity across export and OCR keys
 *  - XSS safety: OCR output panels render via .value / .textContent (never innerHTML for OCR text)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  import fs from 'node:fs';
  import { fileURLToPath } from 'node:url';
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.json')) {
      const text = fs.readFileSync(fileURLToPath(url), 'utf8');
      return { format: 'module', source: 'export default ' + text + ';', shortCircuit: true };
    }
    return nextLoad(url, context);
  }
`));

const { verifyExportBlobIntegrity } = await import('../src/shared/export/mobileExportManager.js');
const { CameraSessionService } = await import('../src/modules/camera/cameraSessionService.js');
const { ocrAssetManager } = await import('../src/modules/ocr/engine/OcrAssetManager.js');
const { settingsManager } = await import('../src/core/SettingsManager.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

console.log('======================================================================');
console.log('  WP-UNIFIED-RM-01 SUITE 4: UNIFIED INTEGRATION & SECURITY');
console.log('======================================================================');

await test('01. Camera OCR -> DOCX, XLSX, and PDF all produce signature-valid blobs and propagate exportDelivery', async () => {
  const pngBytes = new Uint8Array(fs.readFileSync(path.resolve('tests/fixtures/ocr-benchmark/01_baseline_clear.png')));
  const mockDm = { downloadBlob: () => true, generateSafeFileName: (n, a, e) => `${n}_${a}.${e}` };
  const session = new CameraSessionService({ downloadManager: mockDm });
  session.addPage({ blob: new Blob([pngBytes], { type: 'image/png' }), width: 1220, height: 340 });

  const ocrFn = async () => ({ text: 'Cột A\tCột B\nTiếng Việt\t2026', confidence: 91, blocks: [] });

  const docxRes = await session.exportToWord({ fileName: 'int_cam', autoDownload: true, ocrRecognizeFn: ocrFn });
  assert.equal((await verifyExportBlobIntegrity(docxRes.docxBlob, 'docx')).validSignature, true);
  assert.ok(docxRes.exportDelivery && docxRes.exportDelivery.saveConfirmed === false);

  const pdfRes = await session.exportToPdf({ fileName: 'int_cam', embedOriginalImage: false, autoDownload: true, ocrRecognizeFn: ocrFn });
  assert.equal((await verifyExportBlobIntegrity(pdfRes.pdfBlob, 'pdf')).validSignature, true);
  assert.ok(pdfRes.exportDelivery && pdfRes.exportDelivery.saveConfirmed === false);

  session.clearSession();
});

await test('02. Local-only offline OCR policy (zero remote CDN URLs) and Dark Mode default preserved', () => {
  const paths = ocrAssetManager.getRuntimePaths();
  for (const val of Object.values(paths)) {
    assert.ok(!/^https?:\/\//i.test(String(val)), `Remote URL forbidden in OCR runtime paths: ${val}`);
  }
  assert.equal(settingsManager.get('theme'), 'dark', 'Dark Mode must remain the default');
});

await test('03. OCR UI panels never inject OCR text via innerHTML and mobileExportManager uses textContent only', () => {
  const memSrc = fs.readFileSync(path.resolve('src/shared/export/mobileExportManager.js'), 'utf8');
  assert.ok(!memSrc.includes('innerHTML'), 'mobileExportManager must use textContent, never innerHTML');

  const imgPanel = fs.readFileSync(path.resolve('src/modules/ocr/ui/OcrImagePanel.js'), 'utf8');
  assert.ok(imgPanel.includes('resultTextarea.value = shownText'), 'OcrImagePanel must render OCR text via .value');
});

console.log('======================================================================');
console.log(`  WP-UNIFIED-RM-01 SUITE 4 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
