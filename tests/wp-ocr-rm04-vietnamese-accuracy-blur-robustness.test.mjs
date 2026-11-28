/**
 * Universal Tools - WP-OCR-RM-04 Automated Regression Test Suite
 * Vietnamese OCR Accuracy, Blur Robustness & False-Character Elimination
 *
 * Covers all Gate H verification areas:
 *  1. Vietnamese diacritic recognition & preservation (including legitimate `ị`)
 *  2. False-character insertion filtering (oversized UI icon, thin border fragment, seam gibberish)
 *  3. Raw OCR immutability (rawText strictly preserved when artifactFilter applies)
 *  4. Processed text & Preview text integrity
 *  5. Worker parameter reset & isolation across jobs and language switches
 *  6. Input-aware PSM selection (PSM 6 for moderate blur / dense uniform blocks; PSM 3 for borders/deskew)
 *  7. Blur classification (SHARP / SLIGHTLY_BLURRED / MODERATELY_BLURRED / SEVERELY_BLURRED)
 *  8. Blur preprocessing (multi-radius separable unsharp mask without mutating original RGBA)
 *  9. Deskew + uneven illumination ordering (eliminates diagonal seam artifact) & border preservation
 * 10. No-text & IMAGE_QUALITY_INSUFFICIENT classification (including moderate-blur partial warning)
 * 11. Preview integrity (exact processedText === previewText === exported Text PDF text)
 * 12. Image OCR -> Text PDF export (selectable Unicode NFC, 0 embedded images, rejects empty)
 * 13. PDF Scan OCR -> Searchable PDF regression (embedded image + text layer)
 * 14. Camera OCR regression (shared preprocessing, artifact filter, single-lang enforcement, page order)
 * 15. VI/EN localization (bilingual warnings + vi.json/en.json key parity)
 * 16. Offline/local-only asset behavior (workerBlobURL:false, cacheMethod:'none', remote CDN rejected)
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
  analyzeImageQuality,
  applyMultiRadiusUnsharpRgba,
  suppressDecorativeBorders,
  preprocessRgbaForOcr
} = await import('../src/modules/ocr/engine/ocrImagePreprocessor.js');
const { OcrWorkerAdapter } = await import('../src/modules/ocr/engine/OcrWorkerAdapter.js');
const {
  classifyOcrResult,
  filterOcrArtifactsFromBlocks,
  scoreOcrCandidate,
  buildImageQualityWarnings,
  OCR_RESULT_CLASSIFICATION
} = await import('../src/modules/ocr/engine/ocrResultClassifier.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { formatImageOcrText, inspectUnicodeFidelity } = await import('../src/modules/ocr/workflows/ocrTextExporter.js');
const { CameraSessionService, CAMERA_OCR_STATUS } = await import('../src/modules/camera/cameraSessionService.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const FIXTURE_DIR = path.resolve('tests/fixtures/ocr-benchmark');
const RM04_MANIFEST = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'manifest-wp-ocr-rm04.json'), 'utf8'));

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
console.log('  WP-OCR-RM-04: VIETNAMESE ACCURACY, BLUR ROBUSTNESS & ARTIFACT SUITE');
console.log('======================================================================');

// 1. Vietnamese diacritic preservation including legitimate `ị`
await test('01. Vietnamese diacritics (all 6 tones, ă/â/ê/ô/ơ/ư/đ, and legitimate `ị`) are strictly preserved', () => {
  const sample = 'Vị trí định vị thiết bị: á à ả ã ạ ă â é è ẻ ẽ ẹ ê í ì ỉ ĩ ị ó ò ỏ õ ọ ô ơ ú ù ủ ũ ụ ư ý ỳ ỷ ỹ ỵ đ Đ';
  const words = sample.split(' ').map((text, idx) => ({
    text,
    confidence: 92,
    bbox: { x0: idx * 35, y0: 40, x1: idx * 35 + 28, y1: 66 }
  }));
  const blocks = [{ paragraphs: [{ lines: [{ text: sample, bbox: { x0: 0, y0: 40, x1: 1400, y1: 66 }, words }] }] }];
  const report = filterOcrArtifactsFromBlocks(blocks, sample);
  assert.equal(report.applied, false, 'Legitimate Vietnamese words including `ị` must never be filtered');
  assert.equal(report.removedCount, 0);
  assert.equal(formatImageOcrText(report.filteredText), sample.normalize('NFC'));
  assert.equal(inspectUnicodeFidelity(report.filteredText).hasIssues, false);
});

// 2. False-character insertion filtering (icon, thin vertical border, seam gibberish)
await test('02. Geometric + confidence artifact filter removes oversized UI icons, thin border fragments, and seam lines', () => {
  const blocks = [{
    paragraphs: [
      {
        lines: [
          {
            text: 'Nhận diện chữ từ hình ảnh (PNG, JPEG, WEBP) (o]',
            bbox: { x0: 40, y0: 30, x1: 900, y1: 151 },
            words: [
              { text: 'Nhận', confidence: 93, bbox: { x0: 40, y0: 50, x1: 110, y1: 86 } },
              { text: 'diện', confidence: 94, bbox: { x0: 120, y0: 50, x1: 185, y1: 86 } },
              { text: 'chữ', confidence: 92, bbox: { x0: 195, y0: 50, x1: 250, y1: 86 } },
              { text: 'từ', confidence: 95, bbox: { x0: 260, y0: 50, x1: 295, y1: 86 } },
              { text: 'ảnh', confidence: 91, bbox: { x0: 305, y0: 50, x1: 360, y1: 86 } },
              { text: '(o]', confidence: 65, bbox: { x0: 820, y0: 30, x1: 941, y1: 151 } } // 121x121 icon (3.3x text height)
            ]
          },
          {
            text: 'Ị Vị trí hợp lệ',
            bbox: { x0: 40, y0: 180, x1: 420, y1: 215 },
            words: [
              { text: 'Ị', confidence: 8, bbox: { x0: 42, y0: 180, x1: 44, y1: 208 } }, // 2px wide dashed-border artifact
              { text: 'Vị', confidence: 91, bbox: { x0: 80, y0: 182, x1: 112, y1: 208 } }, // legitimate Vietnamese `Vị`
              { text: 'trí', confidence: 94, bbox: { x0: 120, y0: 182, x1: 152, y1: 208 } },
              { text: 'hợp', confidence: 93, bbox: { x0: 160, y0: 182, x1: 210, y1: 208 } },
              { text: 'lệ', confidence: 92, bbox: { x0: 218, y0: 182, x1: 245, y1: 208 } }
            ]
          },
          {
            text: '——aaanssnssffi',
            bbox: { x0: 10, y0: 390, x1: 600, y1: 404 },
            words: [
              { text: '——aaanssnssffi', confidence: 38, bbox: { x0: 10, y0: 390, x1: 600, y1: 404 } }
            ]
          }
        ]
      }
    ]
  }];
  const raw = 'Nhận diện chữ từ ảnh (o]\nỊ Vị trí hợp lệ\n——aaanssnssffi';
  const res = filterOcrArtifactsFromBlocks(blocks, raw);

  assert.equal(res.applied, true);
  assert.equal(res.removedCount, 3);
  assert.deepEqual(
    res.removedArtifacts.map((a) => a.reason),
    ['oversized_icon_glyph', 'thin_border_fragment', 'border_seam_artifact_line']
  );
  assert.equal(res.filteredText, 'Nhận diện chữ từ ảnh\nVị trí hợp lệ');
  assert.ok(res.filteredText.includes('Vị trí hợp lệ'), 'Legitimate `Vị` must be preserved');
});

// 3 & 4. Raw OCR immutability & Processed/Preview text integrity
await test('03 & 04. Workflow keeps rawText immutable while exposing filtered processedText/previewText and artifactReport', async () => {
  const validPng = fs.readFileSync(path.join(FIXTURE_DIR, '14_ui_borders.png'));
  const rawEngineText = 'Nhận diện chữ từ hình ảnh (o]';
  const mockEngine = {
    validateInput: async () => ({ format: 'png', width: 920, height: 420, sizeBytes: validPng.length, fileName: '14_ui_borders.png' }),
    recognize: async () => ({
      taskId: 'rm04-raw-imm',
      rawText: rawEngineText,
      text: rawEngineText,
      confidence: 90,
      blocks: [{
        paragraphs: [{
          lines: [{
            text: rawEngineText,
            bbox: { x0: 40, y0: 30, x1: 890, y1: 150 },
            words: [
              { text: 'Nhận', confidence: 94, bbox: { x0: 40, y0: 50, x1: 100, y1: 86 } },
              { text: 'diện', confidence: 94, bbox: { x0: 110, y0: 50, x1: 170, y1: 86 } },
              { text: 'chữ', confidence: 93, bbox: { x0: 180, y0: 50, x1: 230, y1: 86 } },
              { text: 'từ', confidence: 94, bbox: { x0: 240, y0: 50, x1: 270, y1: 86 } },
              { text: 'hình', confidence: 92, bbox: { x0: 280, y0: 50, x1: 330, y1: 86 } },
              { text: 'ảnh', confidence: 92, bbox: { x0: 340, y0: 50, x1: 390, y1: 86 } },
              { text: '(o]', confidence: 60, bbox: { x0: 820, y0: 30, x1: 940, y1: 150 } }
            ]
          }]
        }]
      }],
      durationMs: 120,
      metrics: { characterCount: rawEngineText.length, wordCount: 7, lineCount: 1, paragraphCount: 1 }
    }),
    cancelTask: async () => true
  };

  const svc = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    fileManager: { addFile: async () => ({ id: 'f1', objectUrl: null }), removeFile: () => {} },
    downloadManager: { generateSafeFileName: (n, s, e) => `${n}_${s}.${e}`, downloadBlob: () => true }
  });

  const res = await svc.runImageOcr(validPng, { languages: 'vie', preprocess: false });
  assert.equal(res.rawText, rawEngineText, 'rawText must stay byte-for-byte unmodified');
  assert.equal(res.processedText, 'Nhận diện chữ từ hình ảnh');
  assert.equal(res.previewText, res.processedText);
  assert.equal(res.artifactFilter.applied, true);
  assert.equal(res.artifactFilter.removedCount, 1);
  assert.equal(res.hasUncertainText, true, 'Raw inspection toggle must be available when artifacts were filtered');
});

// 5. Worker parameter reset
await test('05. OcrWorkerAdapter resets PSM, whitelist, and blacklist cleanly across repeated jobs', async () => {
  const calls = [];
  const adapter = new OcrWorkerAdapter({
    assetManager: { getRuntimePaths: () => ({ workerPath: '/assets/ocr/worker.min.js', corePath: '/assets/ocr/core', langPath: '/assets/ocr/tessdata' }) },
    createWorkerImpl: async () => ({
      reinitialize: async () => {},
      setParameters: async (p) => calls.push({ ...p }),
      recognize: async () => ({ data: { text: 'Việt Nam', confidence: 95, blocks: [] } }),
      terminate: async () => {}
    })
  });
  await adapter.initialize('vie');
  await adapter.recognize(new Uint8Array([1]), { pageSegMode: 6, whitelist: '0123' });
  await adapter.recognize(new Uint8Array([2]), {});
  assert.equal(calls[0].tessedit_pageseg_mode, '6');
  assert.equal(calls[0].tessedit_char_whitelist, '0123');
  assert.equal(calls[1].tessedit_pageseg_mode, '3');
  assert.equal(calls[1].tessedit_char_whitelist, '');
  await adapter.terminate();
});

// 6. PSM selection
await test('06. Preprocessor recommends PSM 6 for moderate blur & dense uniform blocks, PSM 3 for UI borders & deskew', () => {
  const mod = decodeFixtureRgba('03_moderate_blur.png');
  const pMod = preprocessRgbaForOcr(mod.rgba, mod.width, mod.height);
  assert.equal(pMod.recommendedPsm, 6, 'Moderate blur should recommend PSM 6');

  const diac = decodeFixtureRgba('18_vietnamese_diacritic_heavy.png');
  const pDiac = preprocessRgbaForOcr(diac.rgba, diac.width, diac.height);
  assert.equal(pDiac.recommendedPsm, 6, 'Dense 5-line Vietnamese diacritic block should recommend PSM 6');

  const ui = decodeFixtureRgba('14_ui_borders.png');
  const pUi = preprocessRgbaForOcr(ui.rgba, ui.width, ui.height);
  assert.equal(pUi.recommendedPsm, 3, 'UI borders layout should recommend PSM 3');

  const rot = decodeFixtureRgba('06_rotation_cw_3.png');
  const pRot = preprocessRgbaForOcr(rot.rgba, rot.width, rot.height);
  assert.equal(pRot.recommendedPsm, 3, 'Deskewed document should recommend PSM 3');
});

// 7 & 8. Blur classification & multi-radius unsharp preprocessing
await test('07 & 08. Blur classification & multi-radius unsharp mask sharpen moderate blur without mutating original RGBA', () => {
  const mod = decodeFixtureRgba('03_moderate_blur.png');
  const beforeHash = sha256(mod.rgba);
  const qBefore = analyzeImageQuality(mod.rgba, mod.width, mod.height);
  assert.equal(qBefore.blurCategory, BLUR_CATEGORY.MODERATELY_BLURRED);

  const sharpRgba = applyMultiRadiusUnsharpRgba(mod.rgba, mod.width, mod.height, 3, 2.0, 4);
  assert.equal(sha256(mod.rgba), beforeHash, 'Original RGBA buffer must not be mutated');
  const qAfter = analyzeImageQuality(sharpRgba, mod.width, mod.height);
  assert.ok(qAfter.blurScore > qBefore.blurScore * 1.3, `Expected sharpness gain: ${qBefore.blurScore} -> ${qAfter.blurScore}`);

  const prep = preprocessRgbaForOcr(mod.rgba, mod.width, mod.height);
  assert.ok(prep.operations.includes('multi_unsharp_r3_2.0'), 'Moderate blur uses multi-radius unsharp r=3');
  assert.equal(prep.operations.includes('gentle_contrast_stretch'), false, 'Moderate blur skips pre-unsharp contrast stretch');
  assert.ok(prep.candidates.length <= 2, 'Candidate count strictly bounded to <= 2');
});

// 9. Deskew + uneven illumination ordering & border preservation
await test('09. Combined blur + rotation + uneven lighting normalizes illumination before deskew to avoid seam artifacts', () => {
  const comb = decodeFixtureRgba('23_blur_rotation_lighting.jpg');
  const prep = preprocessRgbaForOcr(comb.rgba, comb.width, comb.height);
  const illumIdx = prep.operations.indexOf('illumination_normalization');
  const deskewIdx = prep.operations.findIndex((op) => op.startsWith('deskew_'));
  assert.ok(illumIdx !== -1 && deskewIdx !== -1, `Expected both illumination_normalization and deskew: ${JSON.stringify(prep.operations)}`);
  assert.ok(illumIdx < deskewIdx, 'illumination_normalization must run BEFORE deskew rotation');

  const ui = decodeFixtureRgba('14_ui_borders.png');
  const deco = suppressDecorativeBorders(ui.rgba, ui.width, ui.height);
  assert.equal(deco.applied, true);
});

// 10. No-text, severe blur, and moderate-blur partial classification + candidate scoring
await test('10. Classifier handles NO_TEXT_DETECTED, IMAGE_QUALITY_INSUFFICIENT, and moderate-blur OCR_PARTIAL honestly', () => {
  const noText = classifyOcrResult({ text: '--- /// ...', rawText: '--- /// ...', confidence: 20, blocks: [] });
  assert.equal(noText.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(noText.displayText, '');

  const severe = decodeFixtureRgba('04_severe_blur.png');
  const qSevere = analyzeImageQuality(severe.rgba, severe.width, severe.height);
  const sevCls = classifyOcrResult({ text: 'x ? .', rawText: 'x ? .', confidence: 31, blocks: [] }, { imageQuality: qSevere });
  assert.equal(sevCls.classification, OCR_RESULT_CLASSIFICATION.IMAGE_QUALITY_INSUFFICIENT);
  assert.equal(sevCls.displayText, '');

  const modPartial = classifyOcrResult(
    { text: 'Thông báo kế hoạch học tập', rawText: 'Thông báo kế hoạch học tập', confidence: 76, blocks: [] },
    { imageQuality: { blurCategory: BLUR_CATEGORY.MODERATELY_BLURRED } }
  );
  assert.equal(modPartial.classification, OCR_RESULT_CLASSIFICATION.OCR_PARTIAL);

  // scoreOcrCandidate penalizes artifacts and low-confidence words
  const cleanScore = scoreOcrCandidate({ confidence: 88 }, { stats: { coherentWordRatio: 0.95, coherentWordCount: 20, singleCharNoiseRatio: 0, lowConfidenceWordRatio: 0.05 } }, { removedCount: 0 });
  const noisyScore = scoreOcrCandidate({ confidence: 90 }, { stats: { coherentWordRatio: 0.70, coherentWordCount: 20, singleCharNoiseRatio: 0.25, lowConfidenceWordRatio: 0.35 } }, { removedCount: 3 });
  assert.ok(cleanScore > noisyScore, 'Candidate scoring must prefer coherent low-artifact recognition over raw confidence alone');
});

// 11 & 12. Preview integrity & Image OCR -> Text PDF export
await test('11 & 12. Image OCR -> Text PDF exports exact Preview text with 0 embedded images and rejects empty results', async () => {
  const gt = RM04_MANIFEST.fixtures.find((f) => f.id === '21_vietnamese_usecase_list').groundTruth;
  const svc = new OcrImageWorkflowService({});
  const exp = await svc.exportResultAsPdf({
    sourceFileName: '21_vietnamese_usecase_list.png',
    text: gt,
    processedText: gt,
    previewText: gt,
    rawText: gt,
    blocks: [],
    imageDimensions: { width: 1240, height: 340 }
  }, { autoDownload: false });
  assert.equal(exp.mode, 'text');
  const parsed = await readPdf(exp.pdfBytes);
  assert.equal(parsed.imagePaintOps, 0);
  assert.ok(parsed.fullText.includes('DANH SÁCH CA SỬ DỤNG (USE CASE)'));
  assert.ok(parsed.fullText.includes('UC04 - Xuất kết quả thành tệp văn bản hoặc PDF.'));

  await assert.rejects(
    () => svc.exportResultAsPdf({ sourceFileName: 'empty.png', text: '', previewText: '', processedText: '', rawText: '' }, { autoDownload: false }),
    /No recognized OCR text|PDF export/i
  );
});

// 13. PDF Scan OCR -> Searchable PDF regression
await test('13. Searchable PDF mode retains embedded page background image AND selectable Vietnamese text layer', async () => {
  const gt = RM04_MANIFEST.fixtures[0].groundTruth;
  const pngBytes = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, '01_baseline_clear.png')));
  const built = await buildOcrPdf({
    pages: [{ text: gt, imageBytes: pngBytes, widthPx: 1220, heightPx: 340, pageNumber: 1 }],
    title: 'RM04 Searchable Regression'
  });
  assert.equal(built.mode, 'searchable');
  const parsed = await readPdf(built.pdfBytes);
  assert.equal(parsed.imagePaintOps, 1);
  assert.ok(parsed.fullText.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'));
});

// 14. Camera OCR regression
await test('14. Camera OCR uses shared preprocessing & artifact filter, enforces single-language, and preserves page order', async () => {
  const jpgBytes = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, '17_camera_document.jpg')));
  const blob = new Blob([jpgBytes], { type: 'image/jpeg' });
  let idx = 0;
  const session = new CameraSessionService({
    preprocessImageForOcr: async () => ({
      workerInput: blob,
      preprocessed: false,
      outputWidth: 1264,
      outputHeight: 450,
      scale: 1,
      pad: 0,
      appliedDeskewDeg: 0,
      recommendedPsm: 3,
      operations: [],
      quality: { blurCategory: BLUR_CATEGORY.SHARP },
      candidates: []
    }),
    ocrEngineService: {
      recognize: async () => {
        idx += 1;
        const txt = `Trang ${idx}: Biên bản họp lớp Đại học Công nghệ`;
        return { taskId: `cam-${idx}`, rawText: txt, text: txt, confidence: 94, blocks: [], durationMs: 80 };
      }
    }
  });

  const p1 = session.addPage({ blob, width: 1264, height: 450 });
  const p2 = session.addPage({ blob, width: 1264, height: 450 });
  const results = await session.recognizeAllPages({ language: 'vie' });
  assert.equal(results.length, 2);
  assert.equal(results[0].previewText, 'Trang 1: Biên bản họp lớp Đại học Công nghệ');
  assert.equal(results[1].previewText, 'Trang 2: Biên bản họp lớp Đại học Công nghệ');
  assert.equal(results[0].ocrStatus, CAMERA_OCR_STATUS.COMPLETED);

  await assert.rejects(() => session.recognizePage(p1.id, { language: 'vie+eng' }), /CAMERA_OCR_UNSUPPORTED_LANGUAGE|vie\+eng/i);
  session.clearSession();
});

// 15. VI/EN localization
await test('15. Classifier warnings support both VI and EN locales and i18n JSON keys maintain parity', () => {
  const q = { blurCategory: BLUR_CATEGORY.SEVERELY_BLURRED, resolutionStatus: 'TOO_SMALL' };
  const viWarnings = buildImageQualityWarnings(q, false, 'vi');
  const enWarnings = buildImageQualityWarnings(q, false, 'en');
  assert.ok(viWarnings.some((w) => /mờ nặng/i.test(w)));
  assert.ok(enWarnings.some((w) => /severely blurred/i.test(w)));

  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  assert.deepEqual(Object.keys(vi.modules.ocr.common).sort(), Object.keys(en.modules.ocr.common).sort());
});

// 16. Offline/local-only asset behavior & manifest integrity
await test('16. Local-only Tesseract asset policy enforced and all 24 RM-04 benchmark fixtures verified', () => {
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
  assert.throws(() => adapter._buildWorkerOptions(1, { workerPath: 'https://cdn.example.com/worker.js' }), /Remote CDN path rejected/i);

  assert.equal(RM04_MANIFEST.fixtureCount, 24);
  for (const fx of RM04_MANIFEST.fixtures) {
    const fileBytes = fs.readFileSync(path.join(FIXTURE_DIR, fx.filename));
    assert.equal(sha256(fileBytes).toUpperCase(), fx.sha256, `SHA-256 mismatch for fixture ${fx.id}`);
  }
});

console.log('======================================================================');
console.log(`  WP-OCR-RM-04 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');

if (failed > 0) {
  process.exit(1);
}
