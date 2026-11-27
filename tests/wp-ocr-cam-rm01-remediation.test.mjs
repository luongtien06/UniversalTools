/**
 * Universal Tools - WP-OCR-CAM-RM-01 Focused Regression Suite
 * Verifies:
 *   Workstream A: Device-image selection UI (no duplicate empty upload frame, replace/clear/stale-async guard)
 *   Workstream B: Excel OCR text grouping & cell reconstruction (real ExcelJS XLSX readback)
 *   Workstream C: Searchable PDF text layer (real pdfjs-dist readback, image XObject + 3 Tr invisible text + Vietnamese NFC)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

import {
  reconstructOcrLayoutForExcel,
  buildReconstructedXlsxWorkbook
} from '../src/modules/camera/cameraExcelReconstructor.js';
import { CameraSessionService } from '../src/modules/camera/cameraSessionService.js';
import { buildOcrPdf } from '../src/modules/ocr/workflows/ocrPdfExporter.js';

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

function makeWord(text, x0, y0, x1, y1, confidence = 94) {
  return { text, confidence, bbox: { x0, y0, x1, y1 } };
}

function makeLineFromWords(words) {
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

// Valid 1x1 PNG bytes for Searchable PDF test
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
  0x44, 0xAE, 0x42, 0x60, 0x82
]);

console.log('======================================================================');
console.log('  WP-OCR-CAM-RM-01: CAMERA UI, EXCEL RECONSTRUCTION & PDF TEXT LAYER');
console.log('======================================================================');

// --- WORKSTREAM A: DEVICE-IMAGE SELECTION UI ---
await test('A.1 CameraScanPanel hides empty capture card when image is selected and provides Replace action', () => {
  const src = fs.readFileSync(path.resolve('src/modules/camera/CameraScanPanel.js'), 'utf8');
  assert.ok(src.includes('id="cam-capture-card"'));
  assert.ok(src.includes('if (captureCard) captureCard.hidden = hasCapture && !uiState.cameraActive;'));
  assert.ok(src.includes('id="cam-btn-replace-photo"'));
  assert.ok(src.includes('let fileSelectionSeq = 0;'));
  assert.ok(src.includes('if (seq !== fileSelectionSeq) return;'));
});

await test('A.2 OcrImagePanel hides dropzone when file is selected and keeps file input accessible for Replace', () => {
  const src = fs.readFileSync(path.resolve('src/modules/ocr/ui/OcrImagePanel.js'), 'utf8');
  assert.ok(src.includes('if (dropzone) {'));
  assert.ok(src.includes('dropzone.hidden = hasFile;'));
  assert.ok(src.includes('id="ocr-img-replace-btn"'));
});

// --- WORKSTREAM B: EXCEL OCR CELL RECONSTRUCTION ---
await test('B.1 High-res Vietnamese prose & numbered list (20px inter-word spaces) stays coherent in 1 column (zero word scattering)', async () => {
  // Simulate a 1600px wide high-res photo where normal spaces between words are 18-22px (> old 14pt bug!)
  const lines = [
    makeLineFromWords([
      makeWord('THÔNG', 80, 60, 200, 96),
      makeWord('BÁO', 220, 60, 300, 96),
      makeWord('KẾ', 320, 60, 380, 96),
      makeWord('HOẠCH', 400, 60, 520, 96),
      makeWord('HỌC', 540, 60, 630, 96),
      makeWord('TẬP', 650, 60, 730, 96)
    ]),
    makeLineFromWords([
      makeWord('1.', 80, 150, 115, 182),
      makeWord('Sinh', 135, 150, 215, 182),
      makeWord('viên', 235, 150, 315, 182),
      makeWord('đăng', 335, 150, 425, 182),
      makeWord('ký', 445, 150, 495, 182),
      makeWord('học', 515, 150, 585, 182),
      makeWord('phần', 605, 150, 700, 182),
      makeWord('đúng', 720, 150, 810, 182),
      makeWord('hạn.', 830, 150, 910, 182)
    ]),
    makeLineFromWords([
      makeWord('2.', 80, 210, 115, 242),
      makeWord('Kiểm', 135, 210, 225, 242),
      makeWord('tra', 245, 210, 300, 242),
      makeWord('lịch', 320, 210, 390, 242),
      makeWord('thi', 410, 210, 460, 242),
      makeWord('cuối', 480, 210, 555, 242),
      makeWord('kỳ', 575, 210, 625, 242),
      makeWord('trên', 645, 210, 725, 242),
      makeWord('cổng', 745, 210, 835, 242),
      makeWord('thông', 855, 210, 960, 242),
      makeWord('tin.', 980, 210, 1040, 242)
    ])
  ];

  const blocks = [{ paragraphs: [{ lines }] }];
  const layout = reconstructOcrLayoutForExcel({ blocks });
  assert.equal(layout.maxCols, 1, `Expected 1 coherent column for prose/list, got ${layout.maxCols}`);
  assert.equal(layout.rows.length, 3, `Expected 3 coherent rows (title + 2 list items), got ${layout.rows.length}`);
  assert.equal(layout.rows[0][0], 'THÔNG BÁO KẾ HOẠCH HỌC TẬP');
  assert.equal(layout.rows[1][0], '1. Sinh viên đăng ký học phần đúng hạn.');
  assert.equal(layout.rows[2][0], '2. Kiểm tra lịch thi cuối kỳ trên cổng thông tin.');
});

await test('B.2 Mixed layout (title + Vietnamese course table with codes & credits + formula neutralization) reconstructs accurately in real XLSX', async () => {
  const titleLine = makeLineFromWords([
    makeWord('DANH', 60, 40, 160, 72),
    makeWord('SÁCH', 176, 40, 266, 72),
    makeWord('HỌC', 282, 40, 360, 72),
    makeWord('PHẦN', 376, 40, 470, 72)
  ]);

  // Aligned 4-column table (wide column gaps >= 80px vs 12px word spacing)
  const tblHeader = makeLineFromWords([
    makeWord('STT', 60, 140, 115, 168),
    makeWord('Mã', 200, 140, 245, 168),
    makeWord('HP', 257, 140, 300, 168),
    makeWord('Tên', 420, 140, 475, 168),
    makeWord('học', 487, 140, 540, 168),
    makeWord('phần', 552, 140, 625, 168),
    makeWord('Số', 900, 140, 938, 168),
    makeWord('TC', 950, 140, 990, 168)
  ]);
  const tblRow1 = makeLineFromWords([
    makeWord('1', 60, 190, 82, 218),
    makeWord('IT001', 200, 190, 290, 218),
    makeWord('Nhập', 420, 190, 495, 218),
    makeWord('môn', 507, 190, 570, 218),
    makeWord('lập', 582, 190, 625, 218),
    makeWord('trình', 637, 190, 710, 218),
    makeWord('4', 900, 190, 922, 218)
  ]);
  const tblRow2 = makeLineFromWords([
    makeWord('2', 60, 240, 82, 268),
    makeWord('IT002', 200, 240, 290, 268),
    makeWord('Cấu', 420, 240, 478, 268),
    makeWord('trúc', 490, 240, 550, 268),
    makeWord('dữ', 562, 240, 600, 268),
    makeWord('liệu', 612, 240, 665, 268),
    makeWord('3', 900, 240, 922, 268)
  ]);
  const tblRow3 = makeLineFromWords([
    makeWord('3', 60, 290, 82, 318),
    makeWord('=SUM(D2:D3)', 200, 290, 340, 318),
    makeWord('Cơ', 420, 290, 460, 318),
    makeWord('sở', 472, 290, 510, 318),
    makeWord('dữ', 522, 290, 560, 318),
    makeWord('liệu', 572, 290, 625, 318),
    makeWord('3', 900, 290, 922, 318)
  ]);

  const blocks = [{ paragraphs: [{ lines: [titleLine, tblHeader, tblRow1, tblRow2, tblRow3] }] }];
  const built = await buildReconstructedXlsxWorkbook([{
    pageNumber: 1,
    blocks,
    words: [],
    text: ''
  }], 'chuong_trinh_dao_tao');

  assert.equal(built.maxCols, 4, `Expected 4 table columns, got ${built.maxCols}`);

  // Real XLSX readback via ExcelJS
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(built.xlsxBytes);
  const sheet = wb.getWorksheet('Camera Scan OCR');
  assert.ok(sheet, 'Worksheet Camera Scan OCR must exist');

  const matrix = [];
  sheet.eachRow((row) => {
    matrix.push(row.values.slice(1).map((v) => String(v ?? '')));
  });

  // Row 1: Title in column A
  assert.equal(matrix[0][0], 'DANH SÁCH HỌC PHẦN');
  // Table header & rows aligned cleanly across 4 columns
  const headerRow = matrix.find((r) => r[0] === 'STT');
  assert.deepEqual(headerRow, ['STT', 'Mã HP', 'Tên học phần', 'Số TC']);

  const it001Row = matrix.find((r) => r[1] === 'IT001');
  assert.deepEqual(it001Row, ['1', 'IT001', 'Nhập môn lập trình', '4']);

  const it002Row = matrix.find((r) => r[1] === 'IT002');
  assert.deepEqual(it002Row, ['2', 'IT002', 'Cấu trúc dữ liệu', '3']);

  // Formula-injection neutralization check
  const formulaRow = matrix.find((r) => r[0] === '3');
  assert.equal(formulaRow[1], "'=SUM(D2:D3)", 'Formula injection must be neutralized with leading quote');
});

// --- WORKSTREAM C: SEARCHABLE PDF TEXT LAYER ---
await test('C.1 Searchable PDF embeds image XObject, 3 Tr invisible text rendering mode, and searchable Vietnamese NFC text', async () => {
  const pngBlob = new Blob([TINY_PNG], { type: 'image/png' });
  const mockEngine = {
    async recognize() {
      return {
        text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nMã học phần: IT001 - Nhập môn lập trình (4 tín chỉ)',
        rawText: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nMã học phần: IT001 - Nhập môn lập trình (4 tín chỉ)',
        confidence: 95,
        durationMs: 42,
        blocks: [{
          paragraphs: [{
            lines: [
              { text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', bbox: { x0: 40, y0: 40, x1: 760, y1: 80 } },
              { text: 'Mã học phần: IT001 - Nhập môn lập trình (4 tín chỉ)', bbox: { x0: 40, y0: 110, x1: 760, y1: 150 } }
            ]
          }]
        }]
      };
    }
  };

  const session = new CameraSessionService({
    ocrEngineService: mockEngine,
    preprocessImageForOcr: async (blob) => ({ workerInput: blob, preprocessed: false, scale: 1, pad: 0, operations: [] })
  });
  session.addPage({ blob: pngBlob, width: 800, height: 600, mimeType: 'image/png', sizeBytes: TINY_PNG.byteLength });
  await session.recognizeAllPages({ language: 'vie' });

  const pdfRes = await session.exportToPdf({ fileName: 'test_searchable', autoDownload: false });
  assert.equal(pdfRes.mode, 'searchable');
  assert.ok(pdfRes.pdfBytes.byteLength > 1000);

  // Read back generated PDF with pdfjs-dist
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: pdfRes.pdfBytes, useSystemFonts: true }).promise;
  try {
    assert.equal(doc.numPages, 1);
    const page = await doc.getPage(1);

    // 1. Verify extracted searchable text contains intact Vietnamese Unicode NFC
    const tc = await page.getTextContent();
    const extracted = tc.items.map((it) => it.str).join(' ').normalize('NFC');
    assert.ok(extracted.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'), `Missing Vietnamese header in PDF text layer: ${extracted}`);
    assert.ok(extracted.includes('IT001'), `Missing course code in PDF text layer: ${extracted}`);
    assert.ok(extracted.includes('Nhập môn lập trình'), `Missing Vietnamese course name in PDF text layer: ${extracted}`);
    assert.ok(extracted.includes('4 tín chỉ'), `Missing Vietnamese credit text in PDF text layer: ${extracted}`);

    // 2. Verify PDF contains BOTH image XObject AND standard invisible text rendering mode (3 Tr)
    const opList = await page.getOperatorList();
    const hasImageOp = opList.fnArray.includes(pdfjs.OPS.paintImageXObject);
    const trIdx = opList.fnArray.indexOf(pdfjs.OPS.setTextRenderingMode);
    assert.equal(hasImageOp, true, 'Searchable PDF must retain original background image XObject');
    assert.ok(trIdx !== -1, 'Searchable PDF must set PDF Text Rendering Mode operator');
    assert.equal(opList.argsArray[trIdx][0], 3, 'Text rendering mode must be 3 (Invisible) for standards-compliant searchable PDF');
  } finally {
    await doc.destroy();
  }
});

console.log('\n======================================================================');
console.log(`  WP-OCR-CAM-RM-01 SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
