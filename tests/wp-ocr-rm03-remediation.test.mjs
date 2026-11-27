/**
 * Universal Tools - WP-OCR-RM-03 Focused Remediation & Regression Suite
 * Verifies:
 *   A. PDF Scan (PDF OCR): Word (.docx) export with real JSZip XML readback &
 *      Text PDF (.pdf) export with real pdfjs-dist readback (selectable, searchable, no image-only wallpaper),
 *      plus strict rejection of 0-char / empty OCR output.
 *   B. Camera Scan (F4): Text PDF export (embedOriginalImage: false) with real pdfjs-dist readback,
 *      removal of Excel export UI controls from CameraScanPanel, and preservation of F3 Image/File -> Excel.
 *   C. OCR Recognition Accuracy & Preprocessing: dark-background inversion detection,
 *      low-contrast stretch detection, decorative-border suppression, and PDF OCR preprocessing integration.
 *   D. Camera Image Preview & i18n Symmetry: explicit pane visibility sync, lazy ObjectURL recovery,
 *      scrollable .cam-image-stage, and VI/EN localization key parity.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

import { OcrImageWorkflowService } from '../src/modules/ocr/workflows/ocrImageWorkflowService.js';
import { OcrPdfWorkflowService } from '../src/modules/ocr/workflows/ocrPdfWorkflowService.js';
import { CameraSessionService, CAMERA_OCR_STATUS } from '../src/modules/camera/cameraSessionService.js';
import {
  analyzeImageCharacteristics,
  suppressDecorativeBorders
} from '../src/modules/ocr/engine/ocrImagePreprocessor.js';
import {
  normalizeVietnameseOcrUnicode,
  inspectUnicodeFidelity,
  formatImageOcrText
} from '../src/modules/ocr/workflows/ocrTextExporter.js';
import { normalizeOcrResult } from '../src/modules/ocr/engine/OcrEngineService.js';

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

async function readPdfWithPdfJs(uint8Bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({ data: uint8Bytes, useSystemFonts: true });
  const doc = await loadingTask.promise;
  let fullText = '';
  let imagePaintOps = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const pageStr = tc.items.map((it) => it.str || '').join(' ');
    fullText += (i > 1 ? '\n' : '') + pageStr;
    const ops = await page.getOperatorList();
    const paintImg = pdfjs.OPS?.paintImageXObject;
    if (paintImg != null) {
      imagePaintOps += ops.fnArray.filter((fn) => fn === paintImg).length;
    }
  }
  const numPages = doc.numPages;
  await doc.destroy();
  return { numPages, fullText: fullText.normalize('NFC'), imagePaintOps };
}

function makeWord(text, x0, y0, x1, y1, confidence = 94) {
  return { text, confidence, bbox: { x0, y0, x1, y1 } };
}

function makeLine(words) {
  return {
    text: words.map((w) => w.text).join(' '),
    bbox: {
      x0: Math.min(...words.map((w) => w.bbox.x0)),
      y0: Math.min(...words.map((w) => w.bbox.y0)),
      x1: Math.max(...words.map((w) => w.bbox.x1)),
      y1: Math.max(...words.map((w) => w.bbox.y1))
    },
    words
  };
}

function makeSamplePdfOcrResult() {
  const p1Lines = [
    makeLine([
      makeWord('THÔNG', 60, 50, 140, 76),
      makeWord('BÁO', 150, 50, 210, 76),
      makeWord('KẾ', 220, 50, 260, 76),
      makeWord('HOẠCH', 270, 50, 360, 76),
      makeWord('HỌC', 370, 50, 430, 76),
      makeWord('TẬP', 440, 50, 500, 76)
    ]),
    makeLine([
      makeWord('1.', 60, 120, 82, 142),
      makeWord('Sinh', 92, 120, 148, 142),
      makeWord('viên', 158, 120, 212, 142),
      makeWord('đăng', 222, 120, 286, 142),
      makeWord('ký', 296, 120, 326, 142),
      makeWord('học', 336, 120, 384, 142),
      makeWord('phần', 394, 120, 456, 142),
      makeWord('trước', 466, 120, 530, 142),
      makeWord('ngày', 540, 120, 598, 142),
      makeWord('15/09/2026.', 608, 120, 740, 142)
    ])
  ];
  const p2Lines = [
    makeLine([
      makeWord('2.', 60, 60, 82, 82),
      makeWord('Kiểm', 92, 60, 152, 82),
      makeWord('tra', 162, 60, 200, 82),
      makeWord('lịch', 210, 60, 254, 82),
      makeWord('thi', 264, 60, 298, 82),
      makeWord('cuối', 308, 60, 358, 82),
      makeWord('kỳ', 368, 60, 398, 82),
      makeWord('tại', 408, 60, 444, 82),
      makeWord('Phòng', 454, 60, 526, 82),
      makeWord('Đào', 536, 60, 586, 82),
      makeWord('tạo.', 596, 60, 646, 82)
    ])
  ];

  return {
    sourceFileName: 'ke-hoach-hoc-tap.pdf',
    totalPages: 2,
    pages: [
      {
        pageNumber: 1,
        status: 'completed',
        text: 'THÔNG BÁO KẾ HOẠCH HỌC TẬP\n\n1. Sinh viên đăng ký học phần trước ngày 15/09/2026.',
        rawText: 'THÔNG BÁO KẾ HOẠCH HỌC TẬP\n\n1. Sinh viên đăng ký học phần trước ngày 15/09/2026.',
        confidence: 94,
        renderedDimensions: { width: 1200, height: 1600 },
        blocks: [{ paragraphs: [{ lines: p1Lines }] }],
        lines: p1Lines,
        words: p1Lines.flatMap((l) => l.words)
      },
      {
        pageNumber: 2,
        status: 'completed',
        text: '2. Kiểm tra lịch thi cuối kỳ tại Phòng Đào tạo.',
        rawText: '2. Kiểm tra lịch thi cuối kỳ tại Phòng Đào tạo.',
        confidence: 92,
        renderedDimensions: { width: 1200, height: 1600 },
        blocks: [{ paragraphs: [{ lines: p2Lines }] }],
        lines: p2Lines,
        words: p2Lines.flatMap((l) => l.words)
      }
    ]
  };
}

function makeRgbaFromGray(w, h, fn) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      const p = (y * w + x) * 4;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

console.log('======================================================================');
console.log('  WP-OCR-RM-03: PDF OCR, CAMERA OCR, TEXT EXPORT & ACCURACY SUITE');
console.log('======================================================================');

// --- SECTION A: PDF SCAN (PDF OCR) EXPORT ---
await test('A.1 PDF Scan -> Word (.docx) preserves Vietnamese NFC, paragraphs, and page breaks (JSZip XML readback)', async () => {
  const svc = new OcrPdfWorkflowService();
  const sample = makeSamplePdfOcrResult();
  const res = await svc.exportResultAsDocx(sample, { autoDownload: false });

  assert.ok(res.filename.endsWith('.docx'));
  assert.ok(res.docxBlob instanceof Blob && res.docxBlob.size > 1000);
  assert.equal(res.pageCount, 2);

  const ab = await res.docxBlob.arrayBuffer();
  const zip = await JSZip.loadAsync(ab);
  const docXml = await zip.file('word/document.xml').async('string');
  const normalizedXml = docXml.normalize('NFC');

  assert.ok(normalizedXml.includes('THÔNG BÁO KẾ HOẠCH HỌC TẬP'), 'Page 1 heading preserved in DOCX XML');
  assert.ok(normalizedXml.includes('Sinh viên đăng ký học phần trước ngày 15/09/2026.'), 'Page 1 body preserved in DOCX XML');
  assert.ok(normalizedXml.includes('Kiểm tra lịch thi cuối kỳ tại Phòng Đào tạo.'), 'Page 2 body preserved in DOCX XML');
});

await test('A.2 PDF Scan -> Word (.docx) rejects empty / 0-char OCR result', async () => {
  const svc = new OcrPdfWorkflowService();
  const emptyResult = {
    sourceFileName: 'blank.pdf',
    totalPages: 1,
    pages: [{ pageNumber: 1, status: 'completed', text: '   \n  ', lines: [], words: [] }]
  };
  await assert.rejects(
    () => svc.exportResultAsDocx(emptyResult, { autoDownload: false }),
    /OCR|text|không có|văn bản|empty/i
  );
});

await test('A.3 PDF Scan -> Text PDF defaults to visible selectable Text PDF (no image-only wallpaper, pdfjs-dist readback)', async () => {
  const svc = new OcrPdfWorkflowService();
  const sample = makeSamplePdfOcrResult();
  const res = await svc.exportResultAsPdf(sample, { autoDownload: false });

  assert.equal(res.mode, 'text', 'Default PDF Scan export mode must be visible Text PDF');
  assert.ok(res.pdfBlob instanceof Blob && res.pdfBlob.size > 1000);

  const bytes = new Uint8Array(await res.pdfBlob.arrayBuffer());
  const parsed = await readPdfWithPdfJs(bytes);

  assert.equal(parsed.numPages, 2, 'Text PDF has 2 pages');
  assert.equal(parsed.imagePaintOps, 0, 'Text PDF must NOT embed scanned page images as wallpaper');
  assert.ok(parsed.fullText.includes('THÔNG BÁO KẾ HOẠCH HỌC TẬP'), 'Vietnamese heading searchable in PDF');
  assert.ok(parsed.fullText.includes('Sinh viên đăng ký học phần trước ngày 15/09/2026.'), 'Vietnamese diacritics & numbers searchable in PDF');
  assert.ok(parsed.fullText.includes('Phòng Đào tạo.'), 'Page 2 Vietnamese text searchable in PDF');
});

await test('A.4 PDF Scan -> Text PDF rejects empty / 0-char OCR result', async () => {
  const svc = new OcrPdfWorkflowService();
  const emptyResult = {
    sourceFileName: 'blank.pdf',
    totalPages: 1,
    pages: [{ pageNumber: 1, status: 'completed', text: '', lines: [], words: [] }]
  };
  await assert.rejects(
    () => svc.exportResultAsPdf(emptyResult, { autoDownload: false }),
    /OCR|text|không có|văn bản|empty/i
  );
});

// --- SECTION B: CAMERA SCAN (F4) TEXT PDF, EXCEL REMOVAL & F3 PRESERVATION ---
await test('B.1 Camera Scan -> Text PDF (embedOriginalImage: false) outputs real selectable Vietnamese Text PDF', async () => {
  const session = new CameraSessionService();
  const p = session.addPage({
    blob: new Blob([new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])], { type: 'image/png' }),
    width: 1200,
    height: 1600
  });
  const text = 'Biên bản họp lớp Đại học Công nghệ\nNgày 27/11/2026 - Đủ 45/45 sinh viên.';
  p.ocrStatus = CAMERA_OCR_STATUS.READY;
  p.rawText = text;
  p.processedText = text;
  p.previewText = text;
  p.ocrConfidence = 93;
  p.isReliable = true;

  const res = await session.exportToPdf({ embedOriginalImage: false, autoDownload: false });
  assert.equal(res.mode, 'text');
  assert.ok(res.pdfBlob instanceof Blob && res.pdfBlob.size > 1000);

  const bytes = new Uint8Array(await res.pdfBlob.arrayBuffer());
  const parsed = await readPdfWithPdfJs(bytes);

  assert.equal(parsed.numPages, 1);
  assert.equal(parsed.imagePaintOps, 0, 'Camera Text PDF must not be an image-only wrapper');
  assert.ok(parsed.fullText.includes('Biên bản họp lớp Đại học Công nghệ'));
  assert.ok(parsed.fullText.includes('27/11/2026'));
  assert.ok(parsed.fullText.includes('45/45 sinh viên.'));
});

await test('B.2 CameraScanPanel removes Excel export UI, retains Word & Text PDF, and wires embedOriginalImage: false', () => {
  const src = fs.readFileSync(path.resolve('src/modules/camera/CameraScanPanel.js'), 'utf8');
  assert.equal(src.includes('cam-export-excel'), false, 'Excel export button must be removed from Camera Scan (F4)');
  assert.equal(src.includes("format === 'excel'"), false, 'Excel export branch must be removed from Camera Scan (F4)');
  assert.ok(src.includes('id="cam-export-word"'), 'Word export button retained');
  assert.ok(src.includes('id="cam-export-pdf"'), 'Text PDF export button retained');
  assert.ok(src.includes('embedOriginalImage: false'), 'Camera Scan PDF export uses visible Text PDF mode');
});

await test('B.3 Separate F3 Image/File -> Excel capability remains intact in PdfView & scanToExcelService', () => {
  const pdfViewSrc = fs.readFileSync(path.resolve('src/modules/pdf/PdfView.js'), 'utf8');
  const f3ServiceSrc = fs.readFileSync(path.resolve('src/modules/pdf-convert/excel/scanToExcelService.js'), 'utf8');
  assert.ok(pdfViewSrc.includes('to-excel'), 'F3 to-excel tool route remains in PdfView');
  assert.ok(f3ServiceSrc.includes('export'), 'scanToExcelService remains intact');
});

// --- SECTION C: OCR RECOGNITION ACCURACY & PREPROCESSING ---
await test('C.1 analyzeImageCharacteristics detects low-contrast scans and dark-background screenshots (RGBA)', () => {
  const w = 60;
  const h = 60;
  // 1) Low-contrast gray document (luminance 120..180, spread = 60 < 135)
  const lowRgba = makeRgbaFromGray(w, h, (x, y) => ((x + y) % 10 === 0 ? 120 : 180));
  const lowStats = analyzeImageCharacteristics(lowRgba, w, h);
  assert.equal(lowStats.isLowContrast, true, 'Low-contrast gray scan must be detected');
  assert.equal(lowStats.isDarkBackground, false, 'Light gray background must not trigger dark inversion');

  // 2) Dark-mode screenshot (dark bg 24 on borders + body, bright text 235 in interior)
  const darkRgba = makeRgbaFromGray(w, h, (x, y) => (y >= 10 && y <= 50 && x >= 10 && x <= 50 && (x % 5 === 0) ? 235 : 24));
  const darkStats = analyzeImageCharacteristics(darkRgba, w, h);
  assert.equal(darkStats.isDarkBackground, true, 'Dark-background UI/scan must be detected for inversion');
});

await test('C.2 suppressDecorativeBorders removes continuous frame lines without erasing interior text (RGBA)', () => {
  const w = 240;
  const h = 160;
  const rgba = makeRgbaFromGray(w, h, (x, y) => {
    // 2px dark decorative border box around perimeter (x=8..231, y=8..151)
    if ((y === 8 || y === 9 || y === 150 || y === 151) && x >= 8 && x <= 231) return 20;
    if ((x === 8 || x === 9 || x === 230 || x === 231) && y >= 8 && y <= 151) return 20;
    // Interior text glyph block at center (110..130, 70..90)
    if (x >= 110 && x <= 130 && y >= 70 && y <= 90) return 20;
    return 250;
  });

  const res = suppressDecorativeBorders(rgba, w, h);
  assert.equal(res.applied, true, 'Decorative border must be detected and suppressed');
  assert.ok(res.maskedPixels > 200, 'Border pixels must be masked');
  // Top border center pixel erased toward background
  const topBorderIdx = (8 * w + 120) * 4;
  assert.ok(res.rgba[topBorderIdx] > 200, 'Top decorative border erased to background');
  // Interior text pixel preserved intact
  const interiorIdx = (80 * w + 120) * 4;
  assert.equal(res.rgba[interiorIdx], 20, 'Interior text pixel preserved intact');
});

await test('C.3 OcrPdfWorkflowService integrates preprocessImageForOcr & mapBboxToOriginal in runPdfOcr', () => {
  const src = fs.readFileSync(path.resolve('src/modules/ocr/workflows/ocrPdfWorkflowService.js'), 'utf8');
  assert.ok(src.includes("import { preprocessImageForOcr, mapBboxToOriginal } from '../engine/ocrImagePreprocessor.js'"));
  assert.ok(src.includes('await preprocessImageForOcr(pageBlob'));
  assert.ok(src.includes('mapBboxToOriginal('));
});

// --- SECTION D: CAMERA PREVIEW & I18N SYMMETRY ---
await test('D.1 CameraScanPanel explicitly syncs image/text pane visibility & recovers missing ObjectURL', () => {
  const src = fs.readFileSync(path.resolve('src/modules/camera/CameraScanPanel.js'), 'utf8');
  const css = fs.readFileSync(path.resolve('src/styles/ocr-studio.css'), 'utf8');
  assert.ok(src.includes("imagePane.hidden = uiState.previewMode === 'text'"));
  assert.ok(src.includes("textPane.hidden = uiState.previewMode === 'image'"));
  assert.ok(src.includes('activePage.previewUrl = URL.createObjectURL(activePage.blob)'));
  assert.ok(css.includes('.cam-image-stage') && css.includes('overflow: auto;'), '.cam-image-stage must allow scrolling');
});

await test('D.2 VI and EN localization files are symmetric and reflect Word/Text PDF for PDF OCR & Camera F4', () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));

  assert.ok(vi.modules.ocr.common.exportDocxBtn, 'vi exportDocxBtn exists');
  assert.ok(en.modules.ocr.common.exportDocxBtn, 'en exportDocxBtn exists');
  assert.ok(vi.modules.ocr.common.exportPdfBtn, 'vi exportPdfBtn exists');
  assert.ok(en.modules.ocr.common.exportPdfBtn, 'en exportPdfBtn exists');
  assert.ok(vi.modules.ocr.camera.exportPdfBtn, 'vi camera exportPdfBtn exists');
  assert.ok(en.modules.ocr.camera.exportPdfBtn, 'en camera exportPdfBtn exists');

  // F4 Camera labels must no longer advertise Excel
  assert.equal(/excel/i.test(vi.dashboard.functions.f4Title), false);
  assert.equal(/excel/i.test(vi.dashboard.functions.f4Desc), false);
  assert.equal(/excel/i.test(en.dashboard.functions.f4Title), false);
  assert.equal(/excel/i.test(en.dashboard.functions.f4Desc), false);
  assert.equal(/excel/i.test(vi.modules.ocr.camera.desc), false);
  assert.equal(/excel/i.test(en.modules.ocr.camera.desc), false);

  // F3 labels still advertise Excel
  assert.equal(/excel/i.test(vi.dashboard.functions.f3Title), true);
  assert.equal(/excel/i.test(en.dashboard.functions.f3Title), true);
});

// --- SECTION E: VIETNAMESE DIACRITIC & UNICODE FIDELITY PIPELINE ---
const FULL_VI_DIACRITIC_CORPUS = [
  'Bảng kiểm tra dấu tiếng Việt đầy đủ (6 thanh: ngang, sắc, huyền, hỏi, ngã, nặng):',
  'ă ắ ằ ẳ ẵ ặ | Ă Ắ Ằ Ẳ Ẵ Ặ',
  'â ấ ầ ẩ ẫ ậ | Â Ấ Ầ Ẩ Ẫ Ậ',
  'ê ế ề ể ễ ệ | Ê Ế Ề Ể Ễ Ệ',
  'ô ố ồ ổ ỗ ộ | Ô Ố Ồ Ổ Ỗ Ộ',
  'ơ ớ ờ ở ỡ ợ | Ơ Ớ Ờ Ở Ỡ Ợ',
  'ư ứ ừ ử ữ ự | Ư Ứ Ừ Ử Ữ Ự',
  'đ Đ | à á ả ã ạ | è é ẻ ẽ ẹ | ì í ỉ ĩ ị | ò ó ỏ õ ọ | ù ú ủũụ | ỳ ý ỷ ỹ ỵ'
].join('\n').normalize('NFC');

function computeCharAccuracy(reference, hypothesis) {
  const ref = Array.from(String(reference).normalize('NFC').replace(/\s+/g, ' ').trim());
  const hyp = Array.from(String(hypothesis).normalize('NFC').replace(/\s+/g, ' ').trim());
  const m = ref.length;
  const n = hyp.length;
  const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  const edits = dp[m][n];
  const cer = m > 0 ? edits / m : 0;
  return { edits, totalRefChars: m, cer };
}

await test('E.1 Full Vietnamese diacritic inventory (ă, â, ê, ô, ơ, ư, đ + 6 tones) survives NFD -> NFC, zero-width & duplicate-mark normalization', () => {
  // Simulate decomposed NFD output + zero-width splitter + accidental duplicate combining mark
  const nfdInput = FULL_VI_DIACRITIC_CORPUS.normalize('NFD');
  const normalized = formatImageOcrText(nfdInput);
  assert.equal(normalized, FULL_VI_DIACRITIC_CORPUS, 'NFD -> NFC must be 100% lossless');
  const fidelity = inspectUnicodeFidelity(normalized);
  assert.equal(fidelity.isNfc, true);
  assert.equal(fidelity.replacementCharCount, 0);
  assert.equal(fidelity.duplicateCombiningCount, 0);
  assert.equal(fidelity.orphanedCombiningCount, 0);

  // Zero-width char between vowel & combining mark + duplicate acute accent must heal safely
  const corruptedSeq = 'a\u200B\u0306\u0301\u0301 \uFEFFe\u0302\u0323\u0323 đĐ';
  assert.equal(normalizeVietnameseOcrUnicode(corruptedSeq), 'ắ ệ đĐ');

  // Unresolved replacement char (\uFFFD) must be explicitly flagged, not silently hidden as fake words
  const withReplacement = inspectUnicodeFidelity('Văn bản lỗi \uFFFD kiểm tra');
  assert.equal(withReplacement.replacementCharCount, 1);
  assert.equal(withReplacement.hasIssues, true);
});

await test('E.2 End-to-end Vietnamese pipeline (Engine -> Preview -> DOCX -> Text PDF) has 0.00% Unicode pipeline CER across all 6 tones & 7 special letters', async () => {
  // 1) Engine normalization from NFD raw Tesseract output
  const engineOut = normalizeOcrResult('task-vi-fidelity', {
    data: { text: FULL_VI_DIACRITIC_CORPUS.normalize('NFD'), confidence: 96, blocks: [] }
  }, ['vie'], 120);
  const previewText = formatImageOcrText(engineOut.text);
  assert.equal(previewText, FULL_VI_DIACRITIC_CORPUS, 'Preview text matches full Vietnamese NFC corpus 1:1');

  // 2) Export to DOCX and read back via JSZip XML
  const svc = new OcrPdfWorkflowService();
  const pdfOcrRes = {
    sourceFileName: 'vietnamese-diacritics.pdf',
    totalPages: 1,
    pages: [{
      pageNumber: 1,
      status: 'completed',
      text: previewText,
      rawText: engineOut.rawText,
      confidence: 96,
      renderedDimensions: { width: 1200, height: 1600 },
      blocks: [],
      lines: [],
      words: []
    }]
  };

  const docxRes = await svc.exportResultAsDocx(pdfOcrRes, { autoDownload: false });
  const zip = await JSZip.loadAsync(await docxRes.docxBlob.arrayBuffer());
  const docXml = (await zip.file('word/document.xml').async('string')).normalize('NFC');
  const docxPlainText = docXml.replace(/<w:p[^>]*>/g, '\n').replace(/<[^>]+>/g, '').trim();
  const docxMetrics = computeCharAccuracy(FULL_VI_DIACRITIC_CORPUS, docxPlainText);
  assert.equal(docxMetrics.cer, 0, `DOCX Unicode pipeline CER must be 0.00% (got ${(docxMetrics.cer * 100).toFixed(2)}%)`);

  // 3) Export to Text PDF and read back via pdfjs-dist
  const pdfRes = await svc.exportResultAsPdf(pdfOcrRes, { autoDownload: false });
  const parsedPdf = await readPdfWithPdfJs(new Uint8Array(await pdfRes.pdfBlob.arrayBuffer()));
  const pdfMetrics = computeCharAccuracy(FULL_VI_DIACRITIC_CORPUS, parsedPdf.fullText);
  assert.equal(pdfMetrics.cer, 0, `Text PDF Unicode pipeline CER must be 0.00% (got ${(pdfMetrics.cer * 100).toFixed(2)}%)`);
  assert.equal(inspectUnicodeFidelity(parsedPdf.fullText).replacementCharCount, 0);
});

await test('E.3 OCR Preview textarea uses Vietnamese-capable Unicode sans-serif font stack (no monospace diacritic clipping)', () => {
  const css = fs.readFileSync(path.resolve('src/styles/ocr-studio.css'), 'utf8');
  const textareaBlock = css.match(/\.ocr-textarea\s*\{[^}]+\}/)?.[0] || '';
  assert.ok(textareaBlock.includes('font-family: var(--font-family);'), '.ocr-textarea must use var(--font-family)');
  assert.equal(/monospace/i.test(textareaBlock), false, '.ocr-textarea must not use monospace fonts that clip Vietnamese diacritics');
  assert.ok(textareaBlock.includes('text-rendering: optimizeLegibility;'));
});

await test('E.4 Owner 8-phrase UI fixture preserves 0.00% CER across Preview -> Image/Camera/PDF Text PDF & DOCX exports', async () => {
  const ownerFixture = [
    'OCR Studio',
    'Nhận diện văn bản từ ảnh và PDF scan hoàn toàn trực tiếp trên trình duyệt (100% Client-Side)',
    'Nhận diện Ảnh (Image OCR)',
    'Nhận diện PDF Scan (PDF OCR)',
    'Quét Camera (F4)',
    'Xem song song',
    'Ảnh đã chụp',
    'Văn bản nhận diện'
  ].join('\n').normalize('NFC');

  // 1) Image OCR -> Text PDF
  const imgSvc = new OcrImageWorkflowService();
  const imgPdf = await imgSvc.exportResultAsPdf({
    sourceFileName: 'owner-fixture.png',
    text: ownerFixture,
    previewText: ownerFixture,
    processedText: ownerFixture,
    rawText: ownerFixture,
    blocks: [],
    imageDimensions: { width: 664, height: 200 }
  }, { autoDownload: false });
  const parsedImgPdf = await readPdfWithPdfJs(new Uint8Array(await imgPdf.pdfBlob.arrayBuffer()));
  assert.equal(computeCharAccuracy(ownerFixture, parsedImgPdf.fullText).cer, 0, 'Image OCR Text PDF must match Preview with 0.00% CER');

  // 2) Camera Scan (F4) -> Text PDF
  const camSvc = new CameraSessionService();
  const p = camSvc.addPage({
    blob: new Blob([new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])], { type: 'image/png' }),
    width: 664,
    height: 200
  });
  p.ocrStatus = CAMERA_OCR_STATUS.READY;
  p.rawText = ownerFixture;
  p.processedText = ownerFixture;
  p.previewText = ownerFixture;
  p.ocrConfidence = 93;
  p.isReliable = true;
  const camPdf = await camSvc.exportToPdf({ embedOriginalImage: false, autoDownload: false });
  const parsedCamPdf = await readPdfWithPdfJs(new Uint8Array(await camPdf.pdfBlob.arrayBuffer()));
  assert.equal(computeCharAccuracy(ownerFixture, parsedCamPdf.fullText).cer, 0, 'Camera Scan Text PDF must match Preview with 0.00% CER');

  // 3) PDF Scan OCR -> Text PDF + DOCX
  const pdfSvc = new OcrPdfWorkflowService();
  const pdfResObj = {
    sourceFileName: 'owner-fixture.pdf',
    totalPages: 1,
    pages: [{
      pageNumber: 1,
      status: 'completed',
      text: ownerFixture,
      rawText: ownerFixture,
      confidence: 93,
      renderedDimensions: { width: 664, height: 200 },
      blocks: [],
      lines: [],
      words: []
    }]
  };
  const pdfOut = await pdfSvc.exportResultAsPdf(pdfResObj, { autoDownload: false });
  const parsedPdfOut = await readPdfWithPdfJs(new Uint8Array(await pdfOut.pdfBlob.arrayBuffer()));
  assert.equal(computeCharAccuracy(ownerFixture, parsedPdfOut.fullText).cer, 0, 'PDF Scan Text PDF must match Preview with 0.00% CER');

  const docxOut = await pdfSvc.exportResultAsDocx(pdfResObj, { autoDownload: false });
  const zip = await JSZip.loadAsync(await docxOut.docxBlob.arrayBuffer());
  const docxXml = (await zip.file('word/document.xml').async('string')).normalize('NFC');
  const docxPlain = docxXml.replace(/<w:p[^>]*>/g, '\n').replace(/<[^>]+>/g, '').trim();
  assert.equal(computeCharAccuracy(ownerFixture, docxPlain).cer, 0, 'PDF Scan DOCX must match Preview with 0.00% CER');
});

await test('E.5 Closing parentheses & punctuation regression (3 exact UI strings + 1px white PDF margin dark-bg immunity)', async () => {
  const exactCases = [
    'Nhận diện Ảnh (Image OCR)',
    'Nhận diện PDF Scan (PDF OCR)',
    'Quét Camera (F4)'
  ];
  const punctuationSample = [
    ...exactCases,
    'Ghi chú: "Kiểm tra dấu câu", [mục 1], (100% Client-Side).'
  ].join('\n').normalize('NFC');

  // 1) Normalization & Unicode fidelity must preserve every '(' and ')' 1:1
  const formatted = formatImageOcrText(punctuationSample);
  for (const exact of exactCases) {
    assert.ok(formatted.includes(exact), `Missing exact string with closing ')': ${exact}`);
  }
  assert.equal((formatted.match(/\(/g) || []).length, 4, 'All 4 opening parentheses preserved');
  assert.equal((formatted.match(/\)/g) || []).length, 4, 'All 4 closing parentheses preserved');

  // 2) Exported Text PDF & DOCX must preserve all 3 exact strings with closing ')'
  const pdfSvc = new OcrPdfWorkflowService();
  const resObj = {
    sourceFileName: 'punctuation-regression.pdf',
    totalPages: 1,
    pages: [{
      pageNumber: 1,
      status: 'completed',
      text: formatted,
      rawText: formatted,
      confidence: 95,
      renderedDimensions: { width: 664, height: 200 },
      blocks: [],
      lines: [],
      words: []
    }]
  };
  const pdfOut = await pdfSvc.exportResultAsPdf(resObj, { autoDownload: false });
  const parsedPdf = await readPdfWithPdfJs(new Uint8Array(await pdfOut.pdfBlob.arrayBuffer()));
  for (const exact of exactCases) {
    assert.ok(parsedPdf.fullText.includes(exact), `PDF export dropped closing ')' in: ${exact}`);
  }
  assert.equal((parsedPdf.fullText.match(/\(/g) || []).length, 4, 'PDF preserves all 4 opening parentheses');
  assert.equal((parsedPdf.fullText.match(/\)/g) || []).length, 4, 'PDF preserves all 4 closing parentheses');

  // 3) Dark-background PDF page with 1px white render border at y=0 and y=h-1 must STILL detect isDarkBackground=true
  const w = 60, h = 60;
  const darkWithWhiteEdge = makeRgbaFromGray(w, h, (x, y) => {
    if (y === 0 || y === h - 1) return 255; // 1px white PDF fillWhiteBackground edge
    if (y >= 15 && y <= 45 && x >= 10 && x <= 50 && x % 6 === 0) return 240; // bright text
    return 21; // dark background
  });
  const stats = analyzeImageCharacteristics(darkWithWhiteEdge, w, h);
  assert.equal(stats.isDarkBackground, true, '1px white PDF render margin must not disable dark-background detection');
});

console.log('======================================================================');
console.log(`  WP-OCR-RM-03 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');

if (failed > 0) {
  process.exit(1);
}
