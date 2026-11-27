/**
 * WP-OCR-RM-02 — OCR Recognition Accuracy, Preview Integrity, Non-Text Detection
 * & PDF Export Fidelity Regression Suite
 *
 * Covers:
 *  8.1 Preprocessing (non-destructive traits analysis, bbox remapping, passthrough)
 *  8.2 Recognition & Semantic Classification (OCR_SUCCESS, OCR_PARTIAL, LOW_CONFIDENCE, NO_TEXT_DETECTED, OCR_FAILED)
 *  8.3 Preview Integrity (rawText preservation, toggle raw uncertain text, no silent truncation, stale suppression)
 *  8.4 Searchable & Text PDF Export (real pdf-lib + fontkit + Be Vietnam Pro + pdfjs-dist text-layer verification,
 *      zero line/column truncation, Camera PDF export non-truncation, multi-page PDF OCR export)
 */

import assert from 'node:assert/strict';
import { register } from 'node:module';

// Register JSON import hook for Node 24 ESM compatibility (matching repo convention)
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

const {
  analyzeImageCharacteristics,
  mapBboxToOriginal,
  preprocessImageForOcr
} = await import('../src/modules/ocr/engine/ocrImagePreprocessor.js');
const {
  classifyOcrResult,
  OCR_RESULT_CLASSIFICATION
} = await import('../src/modules/ocr/engine/ocrResultClassifier.js');
const { normalizeOcrResult } = await import('../src/modules/ocr/engine/OcrEngineService.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { OcrPdfWorkflowService } = await import('../src/modules/ocr/workflows/ocrPdfWorkflowService.js');
const { buildOcrPdf, sanitizePdfTextForFont, wrapLineToWidth } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { CameraSessionService } = await import('../src/modules/camera/cameraSessionService.js');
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

async function extractPdfText(pdfBytes) {
  const doc = await pdfjs.getDocument({ data: pdfBytes }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    pages.push(tc.items.map((it) => it.str).join(' '));
  }
  await doc.destroy();
  return { numPages: pages.length, pages, fullText: pages.join('\n') };
}

// Minimal valid 1x1 white PNG bytes for searchable PDF embedding tests
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x32,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x89, 0x10, 0x46, 0x34, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59, 0xe7, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
]);

console.log('\n======================================================================');
console.log('  WP-OCR-RM-02 — RECOGNITION, PREVIEW, NON-TEXT & PDF EXPORT SUITE');
console.log('======================================================================\n');

// --- 8.1 Preprocessing Tests ---

await test('1.1 High-res opaque high-contrast image requires zero destructive preprocessing', async () => {
  const w = 1200, h = 400;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = i % 10 === 0 ? 10 : 250;
    rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
  }
  const traits = analyzeImageCharacteristics(rgba, w, h);
  assert.equal(traits.hasTransparency, false);
  assert.equal(traits.isSmallOrLowRes, false);
  assert.equal(traits.isLowContrast, false);
});

await test('1.2 Transparent PNG is flagged for solid white background compositing', async () => {
  const w = 200, h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4); // alpha=0 everywhere
  const traits = analyzeImageCharacteristics(rgba, w, h);
  assert.equal(traits.hasTransparency, true);
});

await test('1.3 Small low-res image is flagged for gentle 2x upscale + quiet border', async () => {
  const w = 280, h = 44;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const traits = analyzeImageCharacteristics(rgba, w, h);
  assert.equal(traits.isSmallOrLowRes, true);
});

await test('1.4 Low-contrast faint text image is flagged for gentle contrast stretch', async () => {
  const w = 1000, h = 200;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = i % 15 === 0 ? 180 : 235; // spread ~55 < 85
    rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
  }
  const traits = analyzeImageCharacteristics(rgba, w, h);
  assert.equal(traits.isLowContrast, true);
});

await test('1.5 mapBboxToOriginal accurately reverses 2x upscale + 16px quiet border', async () => {
  const mapped = mapBboxToOriginal(
    { x0: 36, y0: 26, x1: 216, y1: 76 },
    { scale: 2, pad: 16, originalWidth: 280, originalHeight: 44 }
  );
  assert.deepEqual(mapped, { x0: 10, y0: 5, x1: 100, y1: 30 });
});

await test('1.6 preprocessImageForOcr preserves original input untouched in Node passthrough', async () => {
  const prep = await preprocessImageForOcr(TINY_PNG);
  assert.equal(prep.workerInput, TINY_PNG);
  assert.equal(prep.preprocessed, false);
});

// --- 8.2 Recognition & Semantic Classification Tests ---

await test('2.1 Clear Vietnamese text with full diacritics classifies as OCR_SUCCESS', async () => {
  const res = classifyOcrResult({
    text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐại học Thủ Dầu Một — Học kỳ 1 năm 2026\nMã học phần: LING215 • Điểm: 8,5',
    confidence: 94,
    blocks: []
  });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.OCR_SUCCESS);
  assert.equal(res.isReliable, true);
  assert.equal(res.warnings.length, 0);
});

await test('2.2 Clear English text with invoice numbers classifies as OCR_SUCCESS', async () => {
  const res = classifyOcrResult({
    text: 'Universal Tools OCR Quality Benchmark 2026\nInvoice #INV-2026-0042 — Total: $1,250.00',
    confidence: 95,
    blocks: []
  });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.OCR_SUCCESS);
  assert.equal(res.isReliable, true);
});

await test('2.3 Non-text illustration garbage output classifies as NO_TEXT_DETECTED (not OCR_SUCCESS)', async () => {
  // Exact reproduced Tesseract output from Gate 0 Case 6 non-text illustration
  const garbage = "m=”z: Z Ì . 1 ' ' I ì j\nx2 SH L ta l\nNT ' ' '\n' =—Š ' tụ '\nZ I\nI ZÈ I tụ :\n: ' 7 L ñ I I\n' CỒN : rà\n' TA tụ :\nlý ñ 1 “2À ' Ủn";
  const res = classifyOcrResult({
    text: garbage,
    confidence: 45,
    blocks: []
  });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(res.isReliable, false);
  assert.equal(res.displayText, '');
  assert.equal(res.hasUncertainText, true);
  assert.ok(res.rawText.includes('CỒN'), 'rawText must be preserved for optional user inspection');
  assert.ok(res.warnings.length > 0);
});

await test('2.4 Empty OCR output classifies as NO_TEXT_DETECTED', async () => {
  const res = classifyOcrResult({ text: '   \n\t  ', confidence: 0, blocks: [] });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(res.displayText, '');
  assert.equal(res.hasUncertainText, false);
});

await test('2.5 Low-confidence text classifies as LOW_CONFIDENCE and remains inspectable', async () => {
  const res = classifyOcrResult({
    text: 'Báo cáo tài chính quý 2 năm 2026',
    confidence: 42,
    blocks: []
  });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.LOW_CONFIDENCE);
  assert.equal(res.isReliable, false);
  assert.equal(res.hasUncertainText, true);
  assert.equal(res.displayText, 'Báo cáo tài chính quý 2 năm 2026');
  assert.ok(res.warnings.length > 0);
});

await test('2.6 Mixed confident/uncertain words classify as OCR_PARTIAL', async () => {
  const words = [
    { text: 'Chương', confidence: 90 },
    { text: 'trình', confidence: 88 },
    { text: 'đào', confidence: 40 },
    { text: 'tạo', confidence: 35 },
    { text: 'năm', confidence: 42 },
    { text: '2026', confidence: 89 }
  ];
  const res = classifyOcrResult({
    text: words.map((w) => w.text).join(' '),
    confidence: 64,
    blocks: [{ paragraphs: [{ lines: [{ words }] }] }]
  });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.OCR_PARTIAL);
  assert.equal(res.isReliable, true);
  assert.equal(res.hasUncertainText, true);
});

await test('2.7 Failed OCR result classifies as OCR_FAILED', async () => {
  const res = classifyOcrResult(null, { failed: true });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.OCR_FAILED);
  assert.equal(res.isReliable, false);
});

// --- 8.3 Preview & Workflow Integrity Tests ---

await test('3.1 normalizeOcrResult preserves rawText separately from NFC-normalized text', async () => {
  const nfdInput = 'Tiếng Việt'.normalize('NFD') + '  \n';
  const norm = normalizeOcrResult('t1', { data: { text: nfdInput, confidence: 91, blocks: [] } }, ['vie'], 50);
  assert.equal(norm.rawText, nfdInput);
  assert.equal(norm.text, 'Tiếng Việt'.normalize('NFC'));
});

await test('3.2 OcrImageWorkflowService preserves blocks, rawText, and NO_TEXT_DETECTED state', async () => {
  const mockEngine = {
    validateInput: async () => ({ format: 'png', width: 640, height: 420, sizeBytes: 1000, fileName: 'photo.png' }),
    recognize: async () => ({
      taskId: 't-nontext',
      rawText: "' : . = ; ! # $ % ^ & * ?",
      text: "' : . = ; ! # $ % ^ & * ?",
      confidence: 22,
      blocks: [],
      durationMs: 120,
      metrics: { characterCount: 25, wordCount: 12, lineCount: 1, paragraphCount: 1 }
    }),
    cancelTask: async () => true
  };
  const svc = new OcrImageWorkflowService({ ocrEngineService: mockEngine, fileManager: { addFile: async () => ({ id: 'f1', objectUrl: null }), removeFile: () => {} } });
  const res = await svc.runImageOcr(TINY_PNG, { languages: 'vie', preprocess: false });
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(res.text, '');
  assert.ok(res.rawText.length > 0);
  assert.equal(svc.getState().state, 'completed_with_warnings');
});

// --- 8.4 Searchable & Text PDF Export Tests ---

await test('4.1 buildOcrPdf (text mode) preserves 100% of 80-line Vietnamese text across multiple pages', async () => {
  const lines = [];
  for (let i = 1; i <= 80; i++) {
    lines.push(`Dòng ${i}: Đại học Thủ Dầu Một — Tiếng Việt có dấu đầy đủ Ắ Ặ Ể Ồ Ử Ỹ — Mã LING${100 + i}`);
  }
  const fullInput = lines.join('\n');
  const built = await buildOcrPdf({
    pages: [{ text: fullInput, pageNumber: 1 }],
    title: 'Vietnamese 80-line Test'
  });
  assert.equal(built.mode, 'text');
  assert.ok(built.pageCount >= 2, `Expected multi-page flow (>=2), got ${built.pageCount}`);

  const extracted = await extractPdfText(built.pdfBytes);
  assert.equal(extracted.numPages, built.pageCount);
  assert.ok(extracted.fullText.includes('Dòng 1:'), 'Must include line 1');
  assert.ok(extracted.fullText.includes('Dòng 80:'), 'Must include line 80 (zero truncation)');
  assert.ok(extracted.fullText.includes('Ắ Ặ Ể Ồ Ử Ỹ'), 'Must preserve Vietnamese diacritics');
});

await test('4.2 buildOcrPdf (searchable mode) retains original PNG image + bbox-aligned Vietnamese text layer', async () => {
  // Generate a real minimal valid PNG using Canvas-less valid PNG? TINY_PNG has 100x50 header; let's use pdf-lib's valid embedPng check
  const sampleText = 'Học kỳ 1 năm học 2025-2026\nMã học phần: CNTT101';
  const blocks = [{
    paragraphs: [{
      lines: [
        { text: 'Học kỳ 1 năm học 2025-2026', bbox: { x0: 10, y0: 5, x1: 90, y1: 20 } },
        { text: 'Mã học phần: CNTT101', bbox: { x0: 10, y0: 25, x1: 85, y1: 40 } }
      ]
    }]
  }];
  // Test searchable mode with valid PNG from existing workspace? Or valid 1x1 PNG!
  const VALID_1X1_PNG = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
    'base64'
  ));
  const built = await buildOcrPdf({
    pages: [{
      text: sampleText,
      blocks,
      imageBytes: VALID_1X1_PNG,
      widthPx: 100,
      heightPx: 50,
      pageNumber: 1
    }],
    title: 'Searchable Image OCR'
  });
  assert.equal(built.mode, 'searchable');
  assert.equal(built.pageCount, 1);

  const extracted = await extractPdfText(built.pdfBytes);
  assert.equal(extracted.numPages, 1);
  assert.ok(extracted.fullText.includes('Học kỳ 1 năm học 2025-2026'));
  assert.ok(extracted.fullText.includes('CNTT101'));
});

await test('4.3 CameraSessionService.exportToPdf preserves all 75 lines (no 60-line / 120-char truncation)', async () => {
  const svc = new CameraSessionService();
  const longLine = 'Dòng 1 dài hơn 120 ký tự: ' + 'Tiếng Việt chuẩn xác Ắ Ặ Ể Ồ Ử Ỹ '.repeat(5);
  const lines = [longLine];
  for (let i = 2; i <= 75; i++) lines.push(`Dòng thứ ${i} của tài liệu kiểm thử PDF.`);
  const fullText = lines.join('\n');

  svc.addPage({ blob: null, rgba: new Uint8ClampedArray(40 * 40 * 4).fill(255), width: 40, height: 40 });
  const res = await svc.exportToPdf({
    fileName: 'cam_no_trunc',
    searchable: true,
    autoDownload: false,
    ocrRecognizeFn: async () => ({ text: fullText, words: [], confidence: 95 })
  });

  const extracted = await extractPdfText(res.pdfBytes);
  assert.ok(extracted.fullText.includes('Dòng thứ 75'), 'Line 75 must be present in exported PDF');
  assert.ok(extracted.fullText.includes('Ắ Ặ Ể Ồ Ử Ỹ'), 'Vietnamese diacritics preserved');
});

await test('4.4 OcrPdfWorkflowService.exportResultAsPdf exports all completed pages without loss', async () => {
  const mockDownload = {
    generateSafeFileName: (n, s, ext) => `${n}_${s}.${ext}`,
    downloadBlob: () => true
  };
  const svc = new OcrPdfWorkflowService({ downloadManager: mockDownload });
  const docResult = {
    sourceFileName: 'scan-2p.pdf',
    completedPages: 2,
    pages: [
      { pageNumber: 1, status: 'completed', text: 'Trang 1: Mở đầu báo cáo Tiếng Việt', blocks: [] },
      { pageNumber: 2, status: 'completed', text: 'Trang 2: Kết luận tổng hợp 2026', blocks: [] }
    ]
  };
  const exp = await svc.exportResultAsPdf(docResult, { autoDownload: false });
  assert.equal(exp.pageCount, 2);
  const extracted = await extractPdfText(exp.pdfBytes);
  assert.equal(extracted.numPages, 2);
  assert.ok(extracted.pages[0].includes('Trang 1: Mở đầu báo cáo Tiếng Việt'));
  assert.ok(extracted.pages[1].includes('Trang 2: Kết luận tổng hợp 2026'));
});

await test('4.5 sanitizePdfTextForFont strips control chars safely and wrapLineToWidth never drops chars', async () => {
  const s = sanitizePdfTextForFont('Hello\u0000\u0007Việt\r\nNam', null);
  assert.equal(s, 'Hello  Việt\nNam');
  const wrapped = wrapLineToWidth('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', null, 10, 60);
  assert.equal(wrapped.join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
});

console.log('\n======================================================================');
if (failed === 0) {
  console.log(`  WP-OCR-RM-02 SUITE: ALL ${passed}/${passed} TESTS PASSED!`);
  console.log('======================================================================\n');
  process.exit(0);
} else {
  console.error(`  WP-OCR-RM-02 SUITE: ${failed} FAILED, ${passed} PASSED`);
  console.log('======================================================================\n');
  process.exit(1);
}
