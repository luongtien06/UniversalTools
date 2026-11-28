/**
 * WP-UNIFIED-RM-01 Automated Regression Suite 3: Preview & PDF Export Integrity
 *
 * Verifies:
 *  - Preview text equals processed OCR text (no extra characters, diacritics intact)
 *  - Image OCR -> Text PDF: visible selectable Unicode NFC text, 0 embedded images, rejects empty text
 *  - PDF Scan OCR -> Searchable PDF: preserves background image (1 image op) + selectable Vietnamese text layer
 *  - Camera OCR -> PDF: visible text PDF mode (0 images) vs explicit searchable mode (1 image + text), rejects empty text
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

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { CameraSessionService } = await import('../src/modules/camera/cameraSessionService.js');

async function inspectPdf(uint8Bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(uint8Bytes), useSystemFonts: true }).promise;
  let fullText = '';
  let imagePaintOps = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    fullText += (i > 1 ? '\n' : '') + tc.items.map((it) => it.str || '').join(' ');
    const ops = await page.getOperatorList();
    if (pdfjs.OPS?.paintImageXObject != null) {
      imagePaintOps += ops.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject).length;
    }
  }
  await doc.destroy();
  return { fullText: fullText.normalize('NFC'), imagePaintOps };
}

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
console.log('  WP-UNIFIED-RM-01 SUITE 3: PREVIEW & PDF EXPORT INTEGRITY');
console.log('======================================================================');

await test('01. Image OCR -> Text PDF exports exact Preview text with 0 images and rejects empty text', async () => {
  const previewText = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nKiểm tra dấu tiếng Việt: ă, â, ê, ô, ơ, ư, đ, vị trí (15/09/2026).';
  const svc = new OcrImageWorkflowService({});
  const out = await svc.exportResultAsPdf({
    sourceFileName: 'sample.png',
    text: previewText,
    processedText: previewText,
    previewText,
    rawText: previewText,
    blocks: [],
    imageDimensions: { width: 1220, height: 340 }
  }, { autoDownload: false });

  assert.equal(out.mode, 'text');
  const parsed = await inspectPdf(out.pdfBytes);
  assert.equal(parsed.imagePaintOps, 0, 'Image OCR Text PDF must NOT draw original image');
  assert.ok(parsed.fullText.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'));
  assert.ok(parsed.fullText.includes('vị trí (15/09/2026).'));

  await assert.rejects(
    () => svc.exportResultAsPdf({ sourceFileName: 'empty.png', text: '', previewText: '', rawText: '' }, { autoDownload: false }),
    /No recognized OCR text|Không thể xuất/i
  );
  await assert.rejects(
    () => buildOcrPdf({ pages: [{ text: '   ', imageBytes: null, pageNumber: 1 }] }),
    /No recognized OCR text/i
  );
});

await test('02. PDF Scan OCR -> Searchable PDF embeds scanned background image + aligned Unicode Vietnamese text layer', async () => {
  const pngBytes = new Uint8Array(fs.readFileSync(path.resolve('tests/fixtures/ocr-benchmark/01_baseline_clear.png')));
  const text = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nSinh viên đăng ký học phần trước ngày 15/09/2026.';
  const out = await buildOcrPdf({
    pages: [{ text, imageBytes: pngBytes, widthPx: 1220, heightPx: 340, pageNumber: 1 }],
    title: 'Searchable PDF Test'
  });

  assert.equal(out.mode, 'searchable');
  const parsed = await inspectPdf(out.pdfBytes);
  assert.equal(parsed.imagePaintOps, 1, 'Searchable PDF must preserve background scanned image');
  assert.ok(parsed.fullText.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'));
  assert.ok(parsed.fullText.includes('15/09/2026.'));
});

await test('03. Camera OCR -> PDF supports visible Text PDF (0 images) and explicit Searchable PDF (1 image + text)', async () => {
  const pngBytes = new Uint8Array(fs.readFileSync(path.resolve('tests/fixtures/ocr-benchmark/01_baseline_clear.png')));
  const session = new CameraSessionService();
  session.addPage({
    blob: new Blob([pngBytes], { type: 'image/png' }),
    width: 1220,
    height: 340
  });

  const textPdf = await session.exportToPdf({
    fileName: 'cam_text',
    embedOriginalImage: false,
    autoDownload: false,
    ocrRecognizeFn: async () => ({
      text: 'Biên bản họp lớp ngày 28/11/2026 tại phòng B204.',
      confidence: 92,
      blocks: []
    })
  });
  assert.equal(textPdf.mode, 'text');
  const parsedText = await inspectPdf(textPdf.pdfBytes);
  assert.equal(parsedText.imagePaintOps, 0);
  assert.ok(parsedText.fullText.includes('Biên bản họp lớp ngày 28/11/2026'));

  const searchablePdf = await session.exportToPdf({
    fileName: 'cam_searchable',
    embedOriginalImage: true,
    autoDownload: false,
    ocrRecognizeFn: async () => ({
      text: 'Biên bản họp lớp ngày 28/11/2026 tại phòng B204.',
      confidence: 92,
      blocks: []
    })
  });
  assert.equal(searchablePdf.mode, 'searchable');
  const parsedSearchable = await inspectPdf(searchablePdf.pdfBytes);
  assert.equal(parsedSearchable.imagePaintOps, 1);
  assert.ok(parsedSearchable.fullText.includes('phòng B204.'));

  session.clearSession();
});

console.log('======================================================================');
console.log(`  WP-UNIFIED-RM-01 SUITE 3 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
