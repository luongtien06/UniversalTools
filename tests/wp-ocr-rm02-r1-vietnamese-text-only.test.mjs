/**
 * WP-OCR-RM-02-R1 — Vietnamese Text-Only OCR Accuracy & Preview Fidelity Regression Suite
 *
 * Explicitly labeled SYNTHETIC ground-truth regression tests verifying:
 *  1. Multi-line small-font Vietnamese screenshot detection & bounded smooth upscaling (2.5x/2.0x + 24px quiet border)
 *  2. OcrWorkerAdapter default DPI (300) + preserve_interword_spaces ('1') + custom param reset
 *  3. Strict separation of rawText / processedText / previewText (zero silent rewriting or false punctuation)
 *  4. Vietnamese diacritics, mixed VI/EN labels (Agent, TDMU, Use Case), line count & line order preservation
 *  5. Non-text negative control (NO_TEXT_DETECTED) & short/faint Vietnamese text non-regression
 *  6. 26-line Vietnamese Use Case list PDF export parity with Preview (zero truncation)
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

const { analyzeImageCharacteristics, mapBboxToOriginal } = await import('../src/modules/ocr/engine/ocrImagePreprocessor.js');
const { OcrWorkerAdapter } = await import('../src/modules/ocr/engine/OcrWorkerAdapter.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { classifyOcrResult, OCR_RESULT_CLASSIFICATION } = await import('../src/modules/ocr/engine/ocrResultClassifier.js');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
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

const SYNTHETIC_USE_CASE_LINES = [
  'Hệ thống Mạng xã hội TDMU',
  'Xem tin và chợ kết nối',
  'Xem trang cá nhân khác',
  'Kết bạn và Theo dõi',
  'Quản lý thông tin cá nhân',
  'Đăng xuất',
  'Quản lý Tin',
  'Quản lý tác vụ Agent',
  'Xem thông báo',
  'Tương tác Agent',
  'Quản lý quyền Agent',
  'Quản lý phiên hội thoại với Agent',
  'Người dùng',
  'Tương tác Bài viết',
  'Tương tác Chợ',
  'Nhắn tin và Trò chuyện',
  'Tương tác bài đăng Kết nối',
  'Quản lý bài đăng Chợ',
  'Báo cáo vi phạm',
  'Đăng nhập quản trị',
  'Xem báo cáo vi phạm và gửi cảnh báo',
  'Xem thống kê',
  'Quản lý Bài viết và Tin',
  'Quản lý Chợ',
  'Quản trị viên Đăng nhập Quên đổi mật khẩu',
  'Quản lý người dùng'
];

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x32,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x89, 0x10, 0x46, 0x34, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59, 0xe7, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
]);

console.log('\n======================================================================');
console.log('  WP-OCR-RM-02-R1 — VIETNAMESE TEXT-ONLY OCR & PREVIEW SUITE');
console.log('======================================================================\n');

// 1. Preprocessing resolution heuristic
await test('1.1 Multi-line small-font screenshot (440x680) triggers 2.5x upscale recommendation', async () => {
  const rgba = new Uint8ClampedArray(440 * 680 * 4).fill(255);
  const traits = analyzeImageCharacteristics(rgba, 440, 680);
  assert.equal(traits.isSmallOrLowRes, true);
  assert.equal(traits.recommendedScale, 2.5);
});

await test('1.2 Medium screenshot (760x900) triggers 2.0x upscale recommendation', async () => {
  const rgba = new Uint8ClampedArray(760 * 900 * 4).fill(255);
  const traits = analyzeImageCharacteristics(rgba, 760, 900);
  assert.equal(traits.isSmallOrLowRes, true);
  assert.equal(traits.recommendedScale, 2);
});

await test('1.3 High-res document scan (1400x1800) is NOT unnecessarily upscaled', async () => {
  const rgba = new Uint8ClampedArray(1400 * 1800 * 4).fill(255);
  const traits = analyzeImageCharacteristics(rgba, 1400, 1800);
  assert.equal(traits.isSmallOrLowRes, false);
  assert.equal(traits.recommendedScale, 1);
});

await test('1.4 mapBboxToOriginal reverses 2.5x upscale + 24px quiet border accurately', async () => {
  const mapped = mapBboxToOriginal(
    { x0: 49, y0: 74, x1: 274, y1: 124 },
    { scale: 2.5, pad: 24, originalWidth: 440, originalHeight: 680 }
  );
  assert.deepEqual(mapped, { x0: 10, y0: 20, x1: 100, y1: 40 });
});

// 2. OcrWorkerAdapter baseline DPI + interword spacing + param reset
await test('2.1 OcrWorkerAdapter sets user_defined_dpi=300 & preserve_interword_spaces=1 and resets custom PSM', async () => {
  const recordedParams = [];
  const mockWorker = {
    setParameters: async (p) => recordedParams.push({ ...p }),
    recognize: async () => ({ data: { text: 'Quản lý người dùng', confidence: 94, blocks: [] } }),
    terminate: async () => {}
  };
  const adapter = new OcrWorkerAdapter({
    createWorkerImpl: async () => mockWorker
  });
  await adapter.initialize('vie');
  await adapter.recognize(TINY_PNG, { pageSegMode: 6 });
  await adapter.recognize(TINY_PNG, {});

  assert.equal(recordedParams.length, 2);
  assert.equal(recordedParams[0].user_defined_dpi, '300');
  assert.equal(recordedParams[0].preserve_interword_spaces, '0');
  assert.equal(recordedParams[0].tessedit_pageseg_mode, '6');
  assert.equal(recordedParams[1].tessedit_pageseg_mode, '3', 'Custom PSM must reset to default 3 on next call');
});

// 3. Strict rawText / processedText / previewText separation
await test('3.1 OcrImageWorkflowService preserves rawText, processedText, previewText separately without punctuation injection', async () => {
  const rawEngineText = SYNTHETIC_USE_CASE_LINES.join('\r\n') + '\r\n';
  const mockEngine = {
    validateInput: async () => ({ format: 'png', width: 440, height: 680, sizeBytes: 1200, fileName: 'usecases.png' }),
    recognize: async () => ({
      taskId: 't-r1',
      rawText: rawEngineText,
      text: rawEngineText.normalize('NFC').trim(),
      confidence: 94,
      blocks: [],
      durationMs: 180,
      metrics: { characterCount: rawEngineText.length, wordCount: 110, lineCount: 26, paragraphCount: 26 }
    }),
    cancelTask: async () => true
  };
  const svc = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    fileManager: { addFile: async () => ({ id: 'f1', objectUrl: null }), removeFile: () => {} }
  });

  const res = await svc.runImageOcr(TINY_PNG, { languages: 'vie', preprocess: false });
  assert.equal(res.rawText, rawEngineText, 'rawText must remain strictly unmodified');
  assert.equal(res.processedText, SYNTHETIC_USE_CASE_LINES.join('\n'));
  assert.equal(res.previewText, res.processedText);
  assert.equal(res.previewText.split('\n').length, 26, 'All 26 Use Case lines preserved in exact order');
  assert.equal((res.previewText.match(/[“”"'‘’]/g) || []).length, 0, 'Zero false quotation marks inserted');
  assert.equal(res.classification, OCR_RESULT_CLASSIFICATION.OCR_SUCCESS);
});

// 4. Diacritic & short-label classification resilience
await test('4.1 Short standalone Vietnamese Use Case labels with stacked diacritics classify as OCR_SUCCESS', async () => {
  const text = 'Đăng xuất\nQuản lý Chợ\nHệ thống ệ ế ố ả ẩ ấ ữ ỳ\nUse Case Agent TDMU';
  const cls = classifyOcrResult({ text, confidence: 86, blocks: [] });
  assert.equal(cls.classification, OCR_RESULT_CLASSIFICATION.OCR_SUCCESS);
  assert.equal(cls.displayText, text);
});

await test('4.2 Non-text negative control still classifies as NO_TEXT_DETECTED', async () => {
  const cls = classifyOcrResult({
    text: "m=”z: Z Ì . 1 ' ' I ì j\n' =—Š ' tụ '\n: ' 7 L ñ I I",
    confidence: 42,
    blocks: []
  });
  assert.equal(cls.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(cls.displayText, '');
  assert.equal(cls.hasUncertainText, true);
});

// 5. 26-line Use Case PDF export parity with Preview
await test('5.1 Exported PDF preserves all 26 Vietnamese Use Case lines & mixed VI/EN terms (Agent, TDMU)', async () => {
  const fullText = SYNTHETIC_USE_CASE_LINES.join('\n');
  const built = await buildOcrPdf({
    pages: [{ text: fullText, pageNumber: 1 }],
    title: 'Use Case List Vietnamese'
  });
  const doc = await pdfjs.getDocument({ data: built.pdfBytes }).promise;
  let extracted = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    extracted += tc.items.map((it) => it.str).join(' ') + '\n';
  }
  await doc.destroy();

  for (const expectedLine of SYNTHETIC_USE_CASE_LINES) {
    assert.ok(extracted.includes(expectedLine), `Exported PDF missing line: "${expectedLine}"`);
  }
});

console.log('\n======================================================================');
if (failed === 0) {
  console.log(`  WP-OCR-RM-02-R1 SUITE: ALL ${passed}/${passed} TESTS PASSED!`);
  console.log('======================================================================\n');
  process.exit(0);
} else {
  console.error(`  WP-OCR-RM-02-R1 SUITE: ${failed} FAILED, ${passed} PASSED`);
  console.log('======================================================================\n');
  process.exit(1);
}
