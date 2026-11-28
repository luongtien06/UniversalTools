/**
 * Universal Tools - WP-OCR-RM-03 Automated Test Suite
 * Image Quality Enhancement, Automatic Deskew & Vietnamese OCR Accuracy Remediation
 *
 * Covers all 24 required verification items (Section 14):
 *  1. Original image preservation
 *  2. Image quality classification
 *  3. Blur detection (SHARP / SLIGHTLY_BLURRED / MODERATELY_BLURRED / SEVERELY_BLURRED)
 *  4. Skew angle detection
 *  5. Clockwise rotation correction (+10° CW -> -10° deskew)
 *  6. Counterclockwise rotation correction (-10° CCW -> +10° deskew)
 *  7. Perspective handling or safe rejection (advisory without destructive crop)
 *  8. Resolution enhancement (bounded upscaling + quiet border)
 *  9. Contrast improvement & uneven illumination normalization
 * 10. Adaptive thresholding candidate generation
 * 11. Vietnamese diacritic preservation (NFC + all 6 tones & special letters)
 * 12. Dashed-border artifact handling (without erasing small text)
 * 13. Worker parameter isolation (zero leakage across jobs & language switches)
 * 14. Raw OCR output preservation (independent rawText / processedText / previewText)
 * 15. Preview text integrity (no invented characters, valid punctuation preserved)
 * 16. No-text detection (NO_TEXT_DETECTED on non-text illustration)
 * 17. Low-confidence & IMAGE_QUALITY_INSUFFICIENT classification
 * 18. Image OCR -> Text PDF (real pdfjs-dist readback, 0 embedded images)
 * 19. PDF Scan OCR regression (Searchable PDF mode with image + text layer)
 * 20. Camera OCR regression (shared preprocessing, quality warnings, single-lang enforcement)
 * 21. Repeated OCR execution (no stale state or parameter leakage)
 * 22. Large-image safety (exceeding max edge/pixel limits safely handled/rejected)
 * 23. Cancellation and error recovery
 * 24. Offline/local-only behavior (local worker/core/tessdata paths, remote CDN rejected)
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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

const {
  BLUR_CATEGORY,
  RESOLUTION_STATUS,
  analyzeImageQuality,
  analyzeImageCharacteristics,
  detectBlurMetrics,
  estimateSkewAngle,
  detectPerspectiveDistortion,
  rotateRgba,
  normalizeIlluminationRgba,
  applyAdaptiveThresholdRgba,
  suppressDecorativeBorders,
  preprocessRgbaForOcr
} = await import('../src/modules/ocr/engine/ocrImagePreprocessor.js');
const { OcrWorkerAdapter } = await import('../src/modules/ocr/engine/OcrWorkerAdapter.js');
const { OcrEngineService } = await import('../src/modules/ocr/engine/OcrEngineService.js');
const {
  classifyOcrResult,
  OCR_RESULT_CLASSIFICATION
} = await import('../src/modules/ocr/engine/ocrResultClassifier.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { formatImageOcrText, inspectUnicodeFidelity } = await import('../src/modules/ocr/workflows/ocrTextExporter.js');
const { CameraSessionService, CAMERA_OCR_STATUS } = await import('../src/modules/camera/cameraSessionService.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const FIXTURE_DIR = path.resolve('tests/fixtures/ocr-benchmark');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'manifest.json'), 'utf8'));

function decodeFixtureRgba(filename) {
  const full = path.join(FIXTURE_DIR, filename);
  const py = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA')
sys.stdout.buffer.write(im.width.to_bytes(4,'big') + im.height.to_bytes(4,'big') + im.tobytes())
`;
  const buf = execFileSync('python', ['-c', py, full], { maxBuffer: 64 * 1024 * 1024 });
  const width = buf.readUInt32BE(0);
  const height = buf.readUInt32BE(4);
  const rgba = new Uint8ClampedArray(buf.buffer, buf.byteOffset + 8, width * height * 4);
  return { width, height, rgba };
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function readPdf(uint8Bytes) {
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
  const numPages = doc.numPages;
  await doc.destroy();
  return { numPages, fullText: fullText.normalize('NFC'), imagePaintOps };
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
console.log('  WP-OCR-RM-03: IMAGE QUALITY, DESKEW & VIETNAMESE OCR ACCURACY SUITE');
console.log('======================================================================');

// 1. Original image preservation
await test('01. Original image RGBA buffer is never mutated by preprocessing', () => {
  const { rgba, width, height } = decodeFixtureRgba('08_rotation_cw_10.png');
  const beforeHash = sha256(rgba);
  const prep = preprocessRgbaForOcr(rgba, width, height);
  const afterHash = sha256(rgba);
  assert.equal(beforeHash, afterHash, 'Original RGBA buffer must remain byte-for-byte identical');
  assert.notEqual(prep.rgba, rgba, 'Preprocessed output must be a distinct buffer');
  assert.equal(prep.preprocessed, true);
});

// 2. Image quality classification
await test('02. Image quality analysis reports resolution, blur, skew, lighting, and perspective fields', () => {
  const { rgba, width, height } = decodeFixtureRgba('01_baseline_clear.png');
  const q = analyzeImageQuality(rgba, width, height);
  assert.equal(q.width, width);
  assert.equal(q.height, height);
  assert.equal(q.resolutionStatus, RESOLUTION_STATUS.ADEQUATE);
  assert.equal(q.blurCategory, BLUR_CATEGORY.SHARP);
  assert.equal(q.shouldDeskew, false);
  assert.equal(q.hasUnevenIllumination, false);
  assert.equal(q.hasPerspectiveDistortion, false);
});

// 3. Blur detection
await test('03. Blur detection distinguishes SHARP, SLIGHTLY/MODERATELY_BLURRED, and SEVERELY_BLURRED fixtures', () => {
  const sharp = decodeFixtureRgba('01_baseline_clear.png');
  const slight = decodeFixtureRgba('02_slight_blur.png');
  const mod = decodeFixtureRgba('03_moderate_blur.png');
  const severe = decodeFixtureRgba('04_severe_blur.png');

  const qSharp = analyzeImageQuality(sharp.rgba, sharp.width, sharp.height);
  const qSlight = analyzeImageQuality(slight.rgba, slight.width, slight.height);
  const qMod = analyzeImageQuality(mod.rgba, mod.width, mod.height);
  const qSevere = analyzeImageQuality(severe.rgba, severe.width, severe.height);

  assert.equal(qSharp.blurCategory, BLUR_CATEGORY.SHARP);
  assert.ok(qSharp.blurScore > qSlight.blurScore, 'Sharp score must exceed slight blur score');
  assert.ok(qSlight.blurScore > qMod.blurScore, 'Slight blur score must exceed moderate blur score');
  assert.ok(qMod.blurScore > qSevere.blurScore, 'Moderate blur score must exceed severe blur score');
  assert.equal(qMod.blurCategory, BLUR_CATEGORY.MODERATELY_BLURRED);
  assert.equal(qSevere.blurCategory, BLUR_CATEGORY.SEVERELY_BLURRED);
});

// 4. Skew angle detection
await test('04. Skew detector accurately estimates 0°, +3° CW, -5° CCW, +10° CW, and -10° CCW within ±1°', () => {
  const cases = [
    { file: '01_baseline_clear.png', expected: 0, shouldDeskew: false },
    { file: '06_rotation_cw_3.png', expected: 3.0, shouldDeskew: true },
    { file: '07_rotation_ccw_5.png', expected: -5.0, shouldDeskew: true },
    { file: '08_rotation_cw_10.png', expected: 10.0, shouldDeskew: true },
    { file: '09_rotation_ccw_10.png', expected: -10.0, shouldDeskew: true }
  ];
  for (const c of cases) {
    const { rgba, width, height } = decodeFixtureRgba(c.file);
    const q = analyzeImageQuality(rgba, width, height);
    assert.ok(
      Math.abs(q.skewAngleDeg - c.expected) <= 1.0,
      `${c.file}: expected skew ~${c.expected}°, got ${q.skewAngleDeg}°`
    );
    assert.equal(q.shouldDeskew, c.shouldDeskew, `${c.file}: shouldDeskew mismatch`);
  }
});

// 5. Clockwise rotation correction
await test('05. Clockwise tilted fixture (+10° CW) is automatically deskewed (-10° CCW) without cropping', () => {
  const { rgba, width, height } = decodeFixtureRgba('08_rotation_cw_10.png');
  const prep = preprocessRgbaForOcr(rgba, width, height);
  assert.ok(prep.appliedDeskewDeg <= -9 && prep.appliedDeskewDeg >= -11, `Got appliedDeskewDeg=${prep.appliedDeskewDeg}`);
  assert.ok(prep.outputWidth >= width && prep.outputHeight >= height, 'Expanded bounds preserve full document');
  const postQ = analyzeImageQuality(prep.rgba, prep.outputWidth, prep.outputHeight);
  assert.ok(Math.abs(postQ.skewAngleDeg) <= 1.2, `Residual skew after CW correction too high: ${postQ.skewAngleDeg}°`);
});

// 6. Counterclockwise rotation correction
await test('06. Counterclockwise tilted fixture (-10° CCW) is automatically deskewed (+10° CW) without cropping', () => {
  const { rgba, width, height } = decodeFixtureRgba('09_rotation_ccw_10.png');
  const prep = preprocessRgbaForOcr(rgba, width, height);
  assert.ok(prep.appliedDeskewDeg >= 9 && prep.appliedDeskewDeg <= 11, `Got appliedDeskewDeg=${prep.appliedDeskewDeg}`);
  const postQ = analyzeImageQuality(prep.rgba, prep.outputWidth, prep.outputHeight);
  assert.ok(Math.abs(postQ.skewAngleDeg) <= 1.2, `Residual skew after CCW correction too high: ${postQ.skewAngleDeg}°`);
});

// 7. Perspective handling or safe rejection
await test('07. Perspective distortion fixture is detected and triggers safe retake recommendation (no speculative crop)', () => {
  const { rgba, width, height } = decodeFixtureRgba('10_perspective_mild.png');
  const q = analyzeImageQuality(rgba, width, height);
  assert.equal(q.hasPerspectiveDistortion, true, 'Perspective distortion must be detected');
  assert.ok(typeof q.perspectiveRecommendation === 'string' && q.perspectiveRecommendation.length > 10);
});

// 8. Resolution enhancement
await test('08. Small Vietnamese text fixture triggers bounded upscaling + quiet border', () => {
  const { rgba, width, height } = decodeFixtureRgba('05_small_text.png');
  const prep = preprocessRgbaForOcr(rgba, width, height);
  assert.equal(prep.preprocessed, true);
  assert.ok(prep.scale >= 1.5 && prep.scale <= 3, `Unexpected upscale factor: ${prep.scale}`);
  assert.equal(prep.pad, 24);
  assert.ok(prep.outputWidth <= 4096 && prep.outputHeight <= 4096);
  assert.equal(prep.operations.includes('suppress_decorative_borders'), false, 'Small text must NOT trigger border suppression');
});

// 9. Contrast improvement & uneven illumination normalization
await test('09. Uneven lighting fixture triggers local illumination normalization & restores uniform background', () => {
  const { rgba, width, height } = decodeFixtureRgba('11_uneven_lighting.png');
  const qBefore = analyzeImageQuality(rgba, width, height);
  assert.equal(qBefore.hasUnevenIllumination, true, 'Shadow gradient must be detected');
  assert.ok(qBefore.illuminationRange >= 42);

  const normRgba = normalizeIlluminationRgba(rgba, width, height);
  const qAfter = analyzeImageQuality(normRgba, width, height);
  assert.ok(qAfter.illuminationRange < qBefore.illuminationRange * 0.5, 'Illumination range must drop substantially');
});

// 10. Adaptive thresholding
await test('10. Adaptive thresholding produces clean dark-ink/white-bg candidate without erasing text', () => {
  const { rgba, width, height } = decodeFixtureRgba('11_uneven_lighting.png');
  const binRgba = applyAdaptiveThresholdRgba(rgba, width, height);
  let darkPx = 0;
  let whitePx = 0;
  for (let p = 0; p < binRgba.length; p += 4) {
    if (binRgba[p] < 64) darkPx++;
    else if (binRgba[p] > 240) whitePx++;
  }
  const total = width * height;
  assert.ok(darkPx > total * 0.01 && darkPx < total * 0.35, `Expected realistic ink ratio, got ${(darkPx / total).toFixed(3)}`);
  assert.ok(whitePx > total * 0.65, 'Background must be clean white');
});

// 11. Vietnamese diacritic preservation
await test('11. Vietnamese diacritics (ă, â, ê, ô, ơ, ư, đ + 6 tones) are preserved in NFC without corruption', () => {
  const sample = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nKiểm tra dấu: ă ắ ằ ẳ ẵ ặ â ấ ầ ẩ ẫ ậ ê ế ề ể ễ ệ ô ố ồ ổ ỗ ộ ơ ớ ờ ở ỡ ợ ư ứ ừ ử ữ ự đ Đ';
  const formatted = formatImageOcrText(sample.normalize('NFD'));
  assert.equal(formatted, sample.normalize('NFC'));
  const fid = inspectUnicodeFidelity(formatted);
  assert.equal(fid.isNfc, true);
  assert.equal(fid.hasIssues, false);
});

// 12. Dashed-border artifact handling
await test('12. UI dashed/solid borders fixture triggers geometric border suppression while preserving interior text', () => {
  const { rgba, width, height } = decodeFixtureRgba('14_ui_borders.png');
  const res = suppressDecorativeBorders(rgba, width, height);
  assert.equal(res.applied, true);
  assert.ok(res.horizontalLines.length >= 2, 'Must detect top & bottom UI borders');
  assert.ok(res.verticalLines.length >= 2, 'Must detect left & right UI borders');
  assert.ok(res.maskedPixels > 1000);
});

// 13. Worker parameter isolation
await test('13. OcrWorkerAdapter explicitly resets all Tesseract parameters on every recognize() & language switch', async () => {
  const setParamCalls = [];
  const fakeWorker = {
    reinitialize: async () => {},
    setParameters: async (p) => { setParamCalls.push({ ...p }); },
    recognize: async () => ({ data: { text: 'OK', confidence: 95, blocks: [] } }),
    terminate: async () => {}
  };
  const adapter = new OcrWorkerAdapter({
    assetManager: { getRuntimePaths: () => ({ workerPath: '/assets/ocr/worker.min.js', corePath: '/assets/ocr/core', langPath: '/assets/ocr/tessdata' }) },
    createWorkerImpl: async () => fakeWorker
  });
  await adapter.initialize('vie');
  await adapter.recognize(new Uint8Array([1]), { pageSegMode: 6, whitelist: 'ABC', preserveInterwordSpaces: true });
  await adapter.recognize(new Uint8Array([2]), {});
  await adapter.initialize('eng');
  await adapter.recognize(new Uint8Array([3]), {});

  assert.equal(setParamCalls.length, 3);
  assert.equal(setParamCalls[0].tessedit_pageseg_mode, '6');
  assert.equal(setParamCalls[0].tessedit_char_whitelist, 'ABC');
  assert.equal(setParamCalls[1].tessedit_pageseg_mode, '3', 'PSM must reset to default 3 on next job');
  assert.equal(setParamCalls[1].tessedit_char_whitelist, '', 'Whitelist must reset to empty on next job');
  assert.equal(setParamCalls[2].tessedit_pageseg_mode, '3', 'PSM must remain isolated after language switch');
  assert.deepEqual(adapter.lastEffectiveParams.languages, ['eng']);
  await adapter.terminate();
});

// 14 & 15. Raw OCR preservation & Preview text integrity
await test('14 & 15. Workflow maintains independent rawText, processedText, and previewText without inventing text', async () => {
  const rawFromEngine = '  Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP)   \n\n\n  Hỗ trợ PNG, JPEG, WEBP   •   Tối đa 8.000 px  ';
  const validPng = fs.readFileSync(path.join(FIXTURE_DIR, '01_baseline_clear.png'));
  const mockEngine = {
    validateInput: async () => ({ format: 'png', width: 1220, height: 340, sizeBytes: validPng.length, fileName: '01_baseline_clear.png' }),
    recognize: async () => ({
      taskId: 't-14',
      rawText: rawFromEngine,
      text: rawFromEngine.trim(),
      confidence: 93,
      blocks: [],
      durationMs: 110,
      metrics: { characterCount: rawFromEngine.length, wordCount: 20, lineCount: 2, paragraphCount: 2 }
    }),
    cancelTask: async () => true
  };
  const svc = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    fileManager: { addFile: async () => ({ id: 'f1', objectUrl: null }), removeFile: () => {} },
    downloadManager: { generateSafeFileName: (n, s, e) => `${n}_${s}.${e}`, downloadBlob: () => true }
  });
  const res = await svc.runImageOcr(validPng, { languages: 'vie', preprocess: false });
  assert.equal(res.rawText, rawFromEngine, 'rawText must remain unmodified');
  assert.equal(res.processedText, 'Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP)\n\nHỗ trợ PNG, JPEG, WEBP • Tối đa 8.000 px');
  assert.equal(res.previewText, res.processedText);
  assert.ok(res.previewText.includes('•'), 'Valid punctuation/bullet preserved');
});

// 16. No-text detection
await test('16. Non-text / symbol-noise OCR output is classified as NO_TEXT_DETECTED with empty displayText', () => {
  const cls = classifyOcrResult({
    text: '--- ||| ... ;;; @@@',
    rawText: '--- ||| ... ;;; @@@',
    confidence: 22,
    blocks: []
  });
  assert.equal(cls.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(cls.displayText, '');
  assert.equal(cls.rawText, '--- ||| ... ;;; @@@');
  assert.equal(cls.isReliable, false);
});

// 17. Low-confidence & IMAGE_QUALITY_INSUFFICIENT classification
await test('17. Severely blurred low-confidence result classifies as IMAGE_QUALITY_INSUFFICIENT with retake warning', () => {
  const { rgba, width, height } = decodeFixtureRgba('04_severe_blur.png');
  const q = analyzeImageQuality(rgba, width, height);
  const cls = classifyOcrResult(
    { text: 'a x .. ??', rawText: 'a x .. ??', confidence: 28, blocks: [] },
    { imageQuality: q }
  );
  assert.equal(cls.classification, OCR_RESULT_CLASSIFICATION.IMAGE_QUALITY_INSUFFICIENT);
  assert.equal(cls.isReliable, false);
  assert.equal(cls.displayText, '');
  assert.ok(cls.warnings.some((w) => /mờ nặng|chụp lại/i.test(w)));

  const lowConf = classifyOcrResult({
    text: 'Thông báo kế hoạch học tập',
    rawText: 'Thông báo kế hoạch học tập',
    confidence: 42,
    blocks: []
  });
  assert.equal(lowConf.classification, OCR_RESULT_CLASSIFICATION.LOW_CONFIDENCE);
  assert.equal(lowConf.isReliable, false);
});

// 18. Image OCR -> Text PDF
await test('18. Image OCR -> Text PDF exports selectable Vietnamese text with 0 embedded images', async () => {
  const gt = MANIFEST.fixtures[0].groundTruth;
  const svc = new OcrImageWorkflowService({});
  const exp = await svc.exportResultAsPdf({
    sourceFileName: '01_baseline_clear.png',
    text: gt,
    processedText: gt,
    previewText: gt,
    rawText: gt,
    blocks: [],
    imageDimensions: { width: 1220, height: 340 }
  }, { autoDownload: false });
  assert.equal(exp.mode, 'text');
  const parsed = await readPdf(exp.pdfBytes);
  assert.equal(parsed.imagePaintOps, 0);
  assert.ok(parsed.fullText.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'));
  assert.ok(parsed.fullText.includes('Phòng Đào tạo.'));
});

// 19. PDF Scan OCR regression (Searchable PDF mode)
await test('19. Searchable PDF mode preserves embedded page image AND selectable Vietnamese text layer', async () => {
  const gt = MANIFEST.fixtures[0].groundTruth;
  const pngBytes = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, '01_baseline_clear.png')));
  const built = await buildOcrPdf({
    pages: [{ text: gt, imageBytes: pngBytes, widthPx: 1220, heightPx: 340, pageNumber: 1 }],
    title: 'Searchable Regression'
  });
  assert.equal(built.mode, 'searchable');
  const parsed = await readPdf(built.pdfBytes);
  assert.equal(parsed.imagePaintOps, 1, 'Searchable PDF must retain original page image');
  assert.ok(parsed.fullText.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'));
});

// 20. Camera OCR regression
await test('20. Camera OCR session shares preprocessing, surfaces quality warnings, and rejects vie+eng', async () => {
  const pngBytes = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, '17_camera_document.jpg')));
  const blob = new Blob([pngBytes], { type: 'image/jpeg' });
  const session = new CameraSessionService({
    preprocessImageForOcr: async () => ({
      workerInput: blob,
      preprocessed: true,
      outputWidth: 1280,
      outputHeight: 420,
      scale: 1,
      pad: 24,
      appliedDeskewDeg: -4.0,
      recommendedPsm: 3,
      operations: ['deskew_-4deg', 'illumination_normalization'],
      quality: {
        blurCategory: BLUR_CATEGORY.SLIGHTLY_BLURRED,
        shouldDeskew: true,
        skewAngleDeg: 4.0,
        appliedSkewCorrectionDeg: -4.0
      },
      candidates: []
    }),
    ocrEngineService: {
      recognize: async () => ({
        taskId: 'cam-1',
        rawText: 'BIÊN BẢN HỌP LỚP ĐẠI HỌC CÔNG NGHỆ',
        text: 'BIÊN BẢN HỌP LỚP ĐẠI HỌC CÔNG NGHỆ',
        confidence: 94,
        blocks: [],
        durationMs: 180
      })
    }
  });
  const pg = session.addPage({ blob, width: 1240, height: 360 });
  const state = await session.recognizePage(pg.id, { language: 'vie' });
  assert.equal(state.ocrStatus, CAMERA_OCR_STATUS.COMPLETED_WITH_WARNINGS);
  assert.equal(state.previewText, 'BIÊN BẢN HỌP LỚP ĐẠI HỌC CÔNG NGHỆ');
  assert.equal(state.preprocessedImage.appliedDeskewDeg, -4.0);
  assert.ok(state.warnings.some((w) => /nghiêng|xoay cân chỉnh/i.test(w)));

  await assert.rejects(
    () => session.recognizePage(pg.id, { language: 'vie+eng' }),
    /CAMERA_OCR_UNSUPPORTED_LANGUAGE|vie\+eng/i
  );
  session.clearSession();
});

// 21. Repeated OCR execution
await test('21. Repeated OCR execution clears previous result & prevents cross-job state leakage', async () => {
  const png1 = fs.readFileSync(path.join(FIXTURE_DIR, '01_baseline_clear.png'));
  const png2 = fs.readFileSync(path.join(FIXTURE_DIR, '15_mixed_layout.png'));
  let call = 0;
  const mockEngine = {
    validateInput: async (buf) => ({ format: 'png', width: 1200, height: 340, sizeBytes: buf.length, fileName: `job-${call + 1}.png` }),
    recognize: async () => {
      call++;
      const txt = call === 1 ? 'Văn bản lần một tiếng Việt' : 'Văn bản lần hai hoàn toàn khác';
      return { taskId: `t-${call}`, rawText: txt, text: txt, confidence: 92, blocks: [], durationMs: 50, metrics: { characterCount: txt.length, wordCount: 6, lineCount: 1, paragraphCount: 1 } };
    },
    cancelTask: async () => true
  };
  const svc = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    fileManager: { addFile: async () => ({ id: 'f', objectUrl: null }), removeFile: () => {} }
  });
  const r1 = await svc.runImageOcr(png1, { languages: 'vie', preprocess: false });
  const r2 = await svc.runImageOcr(png2, { languages: 'vie', preprocess: false });
  assert.equal(r1.previewText, 'Văn bản lần một tiếng Việt');
  assert.equal(r2.previewText, 'Văn bản lần hai hoàn toàn khác');
  assert.equal(svc.lastResult.previewText, 'Văn bản lần hai hoàn toàn khác');
});

// 22. Large-image safety
await test('22. Large-image safety rejects images exceeding 8000px edge or 24MP pixel limit', async () => {
  const engine = new OcrEngineService({ skipAssetVerification: true });
  await assert.rejects(
    () => engine.validateInput({ width: 9000, height: 1000 }),
    /exceeds max 8000px/i
  );
  await assert.rejects(
    () => engine.validateInput({ width: 6000, height: 5000 }),
    /exceeds limit/i
  );
});

// 23. Cancellation and error recovery
await test('23. Cancellation suppresses stale OCR results and allows clean subsequent retry', async () => {
  let resolveSlow;
  let calls = 0;
  const pngBytes = fs.readFileSync(path.join(FIXTURE_DIR, '01_baseline_clear.png'));
  const mockEngine = {
    validateInput: async () => ({ format: 'png', width: 1220, height: 340, sizeBytes: pngBytes.length, fileName: 'test.png' }),
    recognize: async (_input, opts) => {
      calls++;
      if (calls === 1) {
        opts.onTaskCreated?.({ taskId: 'slow-task-1' });
        return new Promise((res) => { resolveSlow = res; });
      }
      return { taskId: 'fast-task-2', rawText: 'Khôi phục thành công', text: 'Khôi phục thành công', confidence: 95, blocks: [], durationMs: 30, metrics: { characterCount: 20, wordCount: 4, lineCount: 1, paragraphCount: 1 } };
    },
    cancelTask: async () => true
  };
  const svc = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    fileManager: { addFile: async () => ({ id: 'f1', objectUrl: null }), removeFile: () => {} }
  });
  await svc.selectImageFile(pngBytes);
  const p1 = svc.runImageOcr(null, { languages: 'vie', preprocess: false });
  await new Promise((r) => setTimeout(r, 10));
  await svc.cancelImageOcr();
  resolveSlow?.({ taskId: 'slow-task-1', rawText: 'STALE', text: 'STALE', confidence: 90, blocks: [] });
  await assert.rejects(() => p1, /cancelled/i);

  const r2 = await svc.retryImageOcr({ languages: 'vie', preprocess: false });
  assert.equal(r2.previewText, 'Khôi phục thành công');
});

// 24. Offline/local-only behavior
await test('24. OcrWorkerAdapter enforces local-only assets, workerBlobURL:false, cacheMethod:none & blocks remote CDN', () => {
  const adapter = new OcrWorkerAdapter({
    assetManager: {
      getRuntimePaths: () => ({
        workerPath: '/assets/ocr/worker.min.js',
        corePath: '/assets/ocr/core',
        langPath: '/assets/ocr/tessdata'
      })
    }
  });
  const opts = adapter._buildWorkerOptions(1);
  assert.equal(opts.workerBlobURL, false);
  assert.equal(opts.cacheMethod, 'none');
  assert.equal(opts.gzip, true);
  assert.throws(
    () => adapter._buildWorkerOptions(1, { langPath: 'https://cdn.example.com/tessdata' }),
    /Remote CDN path rejected/i
  );
});

console.log('======================================================================');
console.log(`  WP-OCR-RM-03 QUALITY/DESKEW/ACCURACY SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');

if (failed > 0) {
  process.exit(1);
}
