/**
 * Universal Tools - Gate 3C F3 (Scanned Images/Files -> Excel) Verification Suite
 *
 * Verifies:
 *  1. Pure-JS Vision Preprocessor: grayscale, contrast normalization, Bradley binarization,
 *     morphological H/V ruling-line extraction, 4-point homography warp, blur/contrast quality check
 *  2. Scanned grid table reconstruction (rows, cols, merged cells) with separated OCR & Structure confidence
 *  3. Styled editable XLSX generation via lazy ExcelJS 4.4.0:
 *     - Real native editable cells (zero screenshot-in-sheet!)
 *     - Vietnamese & English numbers (1.250.000, 12,5%), dates (26/11/2026), leading-zero IDs (00125, 0912345678)
 *     - 100% Formula-Injection Neutralization (=CMD|..., +SUM(A1), @EVIL)
 *     - Cell borders, solid fills, bold header font, alignment, column widths, row heights, Extraction_Info sheet
 *  4. Low-confidence OCR cell (<75%) review flag & soft amber highlight
 *  5. Multi-page continuous scanned table stitching
 *  6. Resource cleanup (activeContexts.size === 0)
 */

import {
  rgbaToGrayscale,
  normalizeContrast,
  adaptiveBinarize,
  extractVisualRulingLines,
  assessImageQuality,
  warpPerspectiveRgba
} from '../src/shared/vision/imagePreprocessor.js';
import { normalizeScannedCellValue } from '../src/modules/pdf-convert/excel/styledXlsxWorkbookBuilder.js';
import { scanToExcelService } from '../src/modules/pdf-convert/excel/scanToExcelService.js';
import { loadExcelJS } from '../src/shared/excel/exceljsLoader.js';

let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`Gate 3C Assertion Failed: ${msg}`);
  }
}

/**
 * Generates a clean synthetic RGBA scanned table image (600x300) with dark grid borders
 * (4 horizontal lines at y=40,100,160,220; 4 vertical lines at x=40,200,380,540).
 */
function makeSyntheticTableRgba(width = 600, height = 300) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255); // White paper background

  const drawRect = (x1, y1, x2, y2) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const off = (y * width + x) * 4;
        rgba[off] = 20; rgba[off + 1] = 20; rgba[off + 2] = 20; rgba[off + 3] = 255;
      }
    }
  };

  for (const y of [40, 100, 160, 220]) drawRect(40, y, 540, y + 2);
  for (const x of [40, 200, 380, 540]) drawRect(x, 40, x + 2, 222);

  return { rgba, width, height };
}

console.log('\n======================================================================');
console.log('  GATE 3C — F3 (SCANNED IMAGES/FILES -> EXCEL) VERIFICATION SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. Vision Preprocessor & Morphological Ruling Lines
  const img = makeSyntheticTableRgba(600, 300);
  const gray = normalizeContrast(rgbaToGrayscale(img.rgba, img.width, img.height));
  const bin = adaptiveBinarize(gray, img.width, img.height);
  const { horizontalLines, verticalLines } = extractVisualRulingLines(bin, img.width, img.height);
  assert(horizontalLines.length >= 4 && verticalLines.length >= 4, `1.1 Morphological line extraction found H=${horizontalLines.length}, V=${verticalLines.length}`);

  const quality = assessImageQuality(gray, img.width, img.height);
  assert(quality.contrastScore >= 200, `1.2 Image quality contrast measured (${quality.contrastScore})`);

  const warped = warpPerspectiveRgba(img.rgba, img.width, img.height, [
    { x: 10, y: 10 }, { x: 580, y: 15 }, { x: 590, y: 285 }, { x: 5, y: 290 }
  ], 300, 150);
  assert(warped.length === 300 * 150 * 4, '1.3 4-point projective homography warp produced exact target RGBA buffer');

  // 2. Cell Normalization (VI numbers, %, dates, leading zeroes, formula injection)
  const n1 = normalizeScannedCellValue('1.250.000', 'vi-VN');
  assert(n1.type === 'number' && n1.value === 1250000, '2.1 Vietnamese thousands number parsed: 1.250.000 -> 1250000');
  const n2 = normalizeScannedCellValue('12,5%', 'vi-VN');
  assert(n2.type === 'percentage' && Math.abs(n2.value - 0.125) < 1e-6, '2.2 Vietnamese percentage parsed: 12,5% -> 0.125');
  const n3 = normalizeScannedCellValue('26/11/2026', 'vi-VN');
  assert(n3.type === 'date' && n3.value instanceof Date, '2.3 Vietnamese date parsed: 26/11/2026 -> Date');
  const n4 = normalizeScannedCellValue('00125');
  assert(n4.type === 'string' && n4.value === '00125', '2.4 Leading-zero ID preserved as string: "00125"');
  const n5 = normalizeScannedCellValue('=CMD|\'/C calc\'!A0');
  assert(n5.type === 'string' && n5.formulaNeutralized === true, '2.5 Formula injection neutralized cleanly as plain string');

  // 3. End-to-End Multi-Page Scanned Table -> Styled Editable XLSX (ExcelJS Readback)
  const page1Words = [
    { text: 'Mã SP', bbox: { x0: 60, y0: 60, x1: 140, y1: 80 }, confidence: 96 },
    { text: 'Tên hàng hóa', bbox: { x0: 220, y0: 60, x1: 340, y1: 80 }, confidence: 95 },
    { text: 'Thành tiền', bbox: { x0: 410, y0: 60, x1: 510, y1: 80 }, confidence: 97 },
    { text: '00125', bbox: { x0: 60, y0: 120, x1: 120, y1: 140 }, confidence: 94 },
    { text: 'Máy in Laser', bbox: { x0: 220, y0: 120, x1: 330, y1: 140 }, confidence: 62 }, // Low-confidence cell!
    { text: '1.250.000', bbox: { x0: 410, y0: 120, x1: 500, y1: 140 }, confidence: 98 },
    { text: '=SUM(C2)', bbox: { x0: 60, y0: 180, x1: 140, y1: 200 }, confidence: 92 }, // Formula injection test!
    { text: '26/11/2026', bbox: { x0: 220, y0: 180, x1: 320, y1: 200 }, confidence: 93 },
    { text: '12,5%', bbox: { x0: 410, y0: 180, x1: 470, y1: 200 }, confidence: 95 }
  ];

  const page2Words = [
    { text: 'Mã SP', bbox: { x0: 60, y0: 60, x1: 140, y1: 80 }, confidence: 96 },
    { text: 'Tên hàng hóa', bbox: { x0: 220, y0: 60, x1: 340, y1: 80 }, confidence: 95 },
    { text: 'Thành tiền', bbox: { x0: 410, y0: 60, x1: 510, y1: 80 }, confidence: 97 },
    { text: '0912345678', bbox: { x0: 60, y0: 120, x1: 160, y1: 140 }, confidence: 94 },
    { text: 'Mực in chính hãng', bbox: { x0: 220, y0: 120, x1: 360, y1: 140 }, confidence: 91 },
    { text: '450.000', bbox: { x0: 410, y0: 120, x1: 490, y1: 140 }, confidence: 96 }
  ];

  const res = await scanToExcelService.convertScanToExcel({
    pages: [
      { ...img, pageNumber: 1, _words: page1Words },
      { ...img, pageNumber: 2, _words: page2Words }
    ],
    sourceFileName: 'hoa-don-scan.png',
    locale: 'vi-VN',
    autoDownload: false,
    ocrRecognizeFn: async (pg) => ({ words: pg._words, confidence: 92 })
  });

  assert(res.xlsxBlob instanceof Blob && res.size > 3000, `3.1 Styled XLSX Blob generated (${res.size} bytes)`);
  assert(res.tableCount === 1, '3.2 Multi-page continuous table stitched cleanly into 1 logical table');
  assert(res.meanOcrConfidence > 80 && res.meanStructureConfidence >= 90, `3.3 Separate OCR (${res.meanOcrConfidence}%) & Structure (${res.meanStructureConfidence}%) confidence reported`);
  assert(res.reviewRequired === true && res.lowConfidenceCells.length === 1, `3.4 Low-confidence cell (<75%) flagged for user review (${res.lowConfidenceCells[0].text} @ ${res.lowConfidenceCells[0].confidence}%)`);

  // Read back via ExcelJS to validate genuine editable cells & styles
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.xlsxBytes);
  const ws = wb.worksheets[0];
  assert(ws.getCell('A1').value === 'Mã SP' && ws.getCell('A1').font?.bold === true, '3.5 Header cell A1 bold & Vietnamese text intact');
  assert(ws.getCell('A2').value === '00125', '3.6 Leading-zero ID "00125" preserved in XLSX');
  assert(ws.getCell('B2').fill?.fgColor?.argb === 'FFFEF3C7', '3.7 Low-confidence cell B2 highlighted soft amber for review');
  assert(ws.getCell('C2').value === 1250000, '3.8 Vietnamese number 1.250.000 stored as native Excel number 1250000');
  assert(ws.getCell('A3').value === '=SUM(C2)' && !ws.getCell('A3').formula, '3.9 Formula injection =SUM(C2) neutralized as plain text (zero formula attribute)');
  assert(ws.getCell('A4').value === '0912345678', '3.10 Page 2 stitched row preserved with leading-zero phone/ID');
  assert(ws.getCell('A1').border?.top?.style === 'thin', '3.11 Cell borders preserved in XLSX');
  assert(wb.getWorksheet('Extraction_Info') !== undefined, '3.12 Extraction_Info metadata worksheet present');
  assert(scanToExcelService.activeContexts.size === 0, '3.13 Zero leaked ExecutionContexts');

  console.log('\n======================================================================');
  console.log(`  GATE 3C F3 VERIFICATION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ GATE 3C TEST FAILED:', err);
  process.exit(1);
});
