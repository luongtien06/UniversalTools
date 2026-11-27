/**
 * WP-OCR-RM-02-R2 — Accuracy, Preview Fidelity & Text/Searchable PDF Export Suite
 *
 * Tests the mandatory Owner Ground Truth (clearly labelled synthetic diagnostic),
 * excessive whitespace suppression, Unicode NFC + bullet preservation,
 * Image OCR -> actual Text PDF (zero embedded original image, real PDF text operators),
 * PDF Scan OCR -> Searchable PDF, and empty/failed export rejection.
 */

import assert from 'node:assert/strict';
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

const { formatImageOcrText } = await import('../src/modules/ocr/workflows/ocrTextExporter.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { PDFDocument, PDFName } = await import('pdf-lib');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`✘ [FAIL] ${name}`);
    console.error('  ', err?.stack || err);
  }
}

const OWNER_GROUND_TRUTH = [
  'Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP)',
  '',
  'Chọn hoặc kéo thả ảnh chụp tài liệu để trích xuất văn bản tiếng Việt hoặc tiếng Anh.',
  '',
  'Chọn hoặc kéo thả ảnh (PNG, JPEG, WEBP) vào đây',
  '',
  'Hỗ trợ PNG, JPEG, WEBP • Tối đa 8.000 px mỗi cạnh',
  '',
  'Chọn tệp ảnh'
].join('\n');

const VALID_1X1_PNG = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64'
));

async function extractPdfTextAndImages(pdfBytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    pages.push(tc.items.map((it) => it.str).join(' '));
  }
  await doc.destroy();

  // Inspect PDF XObject images via pdf-lib
  const pdfLibDoc = await PDFDocument.load(pdfBytes);
  let imageXObjectCount = 0;
  for (const page of pdfLibDoc.getPages()) {
    const res = page.node.Resources();
    const xobjs = res?.lookupMaybe(PDFName.of('XObject'), Object);
    if (xobjs && typeof xobjs.entries === 'function') {
      imageXObjectCount += xobjs.entries().length;
    }
  }
  return { numPages: pages.length, pages, fullText: pages.join('\n'), imageXObjectCount };
}

console.log('\n======================================================================');
console.log('  WP-OCR-RM-02-R2 — ACCURACY, PREVIEW & TEXT/SEARCHABLE PDF SUITE');
console.log('======================================================================\n');

await test('1.1 formatImageOcrText collapses excessive centered-text spaces while preserving NFC, bullets (•) & paragraphs', async () => {
  const padded = [
    'Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP)',
    '',
    'Chọn hoặc kéo thả ảnh chụp tài liệu để trích xuất văn bản tiếng Việt hoặc tiếng Anh.',
    '',
    '          Chọn hoặc kéo thả ảnh (PNG, JPEG, WEBP) vào đây          ',
    '',
    '            Hỗ trợ PNG, JPEG, WEBP   •   Tối đa 8.000 px mỗi cạnh            ',
    '',
    '                                 Chọn tệp ảnh                                 '
  ].join('\n');

  const normalized = formatImageOcrText(padded);
  assert.equal(normalized, OWNER_GROUND_TRUTH);
  assert.ok(normalized.includes('•'), 'Must preserve bullet character •');
  assert.ok(normalized.includes('8.000 px'), 'Must preserve 8.000 px');
  assert.equal((normalized.match(/ {2,}/g) || []).length, 0, 'Zero excessive horizontal space runs');
});

await test('2.1 Image OCR exportResultAsPdf produces a genuine TEXT PDF (0 embedded images, 100% selectable Vietnamese text)', async () => {
  const mockEngine = {
    validateInput: async () => ({ format: 'png', width: 760, height: 340, sizeBytes: VALID_1X1_PNG.length, fileName: 'ocr-ui.png' }),
    recognize: async () => ({
      taskId: 't-owner-gt',
      rawText: OWNER_GROUND_TRUTH,
      text: OWNER_GROUND_TRUTH,
      confidence: 95,
      blocks: [],
      durationMs: 120,
      metrics: { characterCount: OWNER_GROUND_TRUTH.length, wordCount: 52, lineCount: 5, paragraphCount: 5 }
    }),
    cancelTask: async () => true
  };
  const mockDownload = {
    generateSafeFileName: (n, s, ext) => `${n}_${s}.${ext}`,
    downloadBlob: () => true
  };
  const svc = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    downloadManager: mockDownload,
    fileManager: { addFile: async () => ({ id: 'f1', objectUrl: null }), removeFile: () => {} }
  });

  const ocrRes = await svc.runImageOcr(VALID_1X1_PNG, { languages: 'vie', preprocess: false });
  assert.equal(ocrRes.previewText, OWNER_GROUND_TRUTH);

  const exp = await svc.exportResultAsPdf(ocrRes, { autoDownload: false });
  assert.equal(exp.mode, 'text', 'Image OCR PDF export must default to Text PDF mode (not image-embedded)');

  const inspected = await extractPdfTextAndImages(exp.pdfBytes);
  assert.equal(inspected.numPages, 1);
  assert.equal(inspected.imageXObjectCount, 0, 'Image OCR Text PDF must NOT embed the original image');
  assert.ok(inspected.fullText.includes('Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP)'));
  assert.ok(inspected.fullText.includes('Hỗ trợ PNG, JPEG, WEBP • Tối đa 8.000 px mỗi cạnh'));
  assert.ok(inspected.fullText.includes('Chọn tệp ảnh'));
});

await test('2.2 Image OCR exportResultAsPdf rejects empty OCR text instead of exporting an empty PDF', async () => {
  const svc = new OcrImageWorkflowService({});
  await assert.rejects(
    () => svc.exportResultAsPdf({ text: '   ', previewText: '', rawText: '', sourceFileName: 'blank.png' }, { autoDownload: false }),
    /No recognized OCR text/i
  );
});

await test('2.3 Searchable PDF mode preserves BOTH embedded page image AND selectable Unicode NFC Vietnamese text layer', async () => {
  const built = await buildOcrPdf({
    pages: [{
      text: OWNER_GROUND_TRUTH,
      imageBytes: VALID_1X1_PNG,
      widthPx: 760,
      heightPx: 340,
      pageNumber: 1
    }],
    title: 'Searchable PDF Test'
  });
  assert.equal(built.mode, 'searchable');
  const inspected = await extractPdfTextAndImages(built.pdfBytes);
  assert.equal(inspected.numPages, 1);
  assert.ok(inspected.imageXObjectCount >= 1, 'Searchable PDF must retain original page image');
  assert.ok(inspected.fullText.includes('Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP)'));
  assert.ok(inspected.fullText.includes('Chọn tệp ảnh'));
});

console.log('\n======================================================================');
if (failed === 0) {
  console.log(`  WP-OCR-RM-02-R2 ACCURACY/PREVIEW/PDF SUITE: ALL ${passed}/${passed} TESTS PASSED!`);
  console.log('======================================================================\n');
  process.exit(0);
} else {
  console.error(`  WP-OCR-RM-02-R2 ACCURACY/PREVIEW/PDF SUITE: ${failed} FAILED, ${passed} PASSED`);
  console.log('======================================================================\n');
  process.exit(1);
}
