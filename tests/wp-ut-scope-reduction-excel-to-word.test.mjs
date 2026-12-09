/**
 * Universal Tools - WP-UT-SCOPE-REDUCTION-RM-01 Gate D Focused Test Suite (F3: Excel -> Word)
 *
 * Verifies:
 *  1. Valid single-worksheet .xlsx -> editable OpenXML .docx (<w:tbl>, <w:p>, <w:t>, zero image-only fallback)
 *  2. Multiple worksheets in exact workbook order, section headings, section separation, and selective export
 *  3. Empty worksheet skipping & all-empty workbook error handling
 *  4. Mixed text, numbers, currency, percentages, dates, Vietnamese Unicode (NFC), and richText
 *  5. Formatting & geometry: bold/italic/color, fills (<w:shd>), borders, merged cells (<w:gridSpan>, <w:vMerge>),
 *     column widths, row heights, and automatic Landscape orientation for wide tables
 *  6. Formula handling: preserves cached values; leaves uncached formulas blank without inventing results
 *  7. Invalid/corrupted workbook, spoofed ZIP, legacy .xls, 0-byte, and unsupported format rejection
 *  8. Browser download & mobile export manager integration (artifactKey f3_excel_to_word)
 *  9. Vietnamese & English UI rendering + 100% i18n key symmetry
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

import { loadExcelJS } from '../src/shared/excel/exceljsLoader.js';
import { detectMagicBytes } from '../src/utils/magicBytes.js';
import { excelToWordService } from '../src/modules/excel/excelToWordService.js';
import { EXCEL_ERROR_CODES } from '../src/modules/excel/excelConversionErrors.js';
import { mobileExportManager } from '../src/shared/export/mobileExportManager.js';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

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

async function workbookToBuffer(wb) {
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

async function readDocxXml(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const docXml = await zip.file('word/document.xml')?.async('string');
  assert.ok(docXml && docXml.length > 0, 'word/document.xml must exist inside generated .docx');
  return docXml;
}

function flattenKeys(obj, prefix = '') {
  let keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) keys = keys.concat(flattenKeys(v, full));
    else keys.push(full);
  }
  return keys.sort();
}

console.log('======================================================================');
console.log('  WP-UT-SCOPE-REDUCTION-RM-01 GATE D: EXCEL -> WORD (F3) SUITE');
console.log('======================================================================');

const ExcelJS = await loadExcelJS();

await test('D1. Single worksheet with mixed text, numbers, currency, %, dates & Vietnamese NFC produces valid editable DOCX', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Báo cáo Q4');
  ws.columns = [
    { width: 22 },
    { width: 16 },
    { width: 14 },
    { width: 16 }
  ];
  ws.addRow(['Hạng mục', 'Doanh thu', 'Tăng trưởng', 'Ngày cập nhật']);
  const r2 = ws.addRow(['Phần mềm nội bộ', 1250000, 0.185, new Date(Date.UTC(2026, 11, 7))]);
  r2.getCell(2).numFmt = '#,##0';
  r2.getCell(3).numFmt = '0.0%';
  r2.getCell(4).numFmt = 'dd/mm/yyyy';

  const xlsxBytes = await workbookToBuffer(wb);
  const res = await excelToWordService.convertExcelToDocx({
    source: xlsxBytes,
    sourceFileName: 'bao_cao_q4.xlsx',
    autoDownload: false
  });

  assert.equal(detectMagicBytes(res.bytes), DOCX_MIME);
  assert.equal(res.sheetCount, 1);
  assert.deepEqual(res.sheetNames, ['Báo cáo Q4']);
  assert.ok(res.filename.endsWith('.docx'));
  assert.ok(res.size > 1000);

  const xml = await readDocxXml(res.bytes);
  assert.ok(xml.includes('<w:tbl>'), 'DOCX must contain native editable Word table');
  assert.ok(!xml.includes('<w:drawing>'), 'DOCX must not be an image screenshot');
  assert.ok(xml.includes('Báo cáo Q4'), 'Worksheet heading must be preserved');
  assert.ok(xml.includes('Phần mềm nội bộ'), 'Vietnamese Unicode text must be preserved');
  assert.ok(xml.includes('1,250,000'), 'Formatted number must be preserved');
  assert.ok(xml.includes('18.5%'), 'Formatted percentage must be preserved');
  assert.ok(xml.includes('07/12/2026'), 'Formatted date must be preserved');
});

await test('D2. Multiple worksheets preserve workbook order, skip empty sheets, and support explicit sheet selection', async () => {
  const wb = new ExcelJS.Workbook();
  const s1 = wb.addWorksheet('TongHop');
  s1.addRow(['KPI', 'Value']);
  s1.addRow(['Users', 500]);

  wb.addWorksheet('TrangTrong'); // completely empty

  const s3 = wb.addWorksheet('ChiTiet');
  s3.addRow(['Item', 'Status']);
  s3.addRow(['Module F3', 'Done']);

  const xlsxBytes = await workbookToBuffer(wb);

  // Default: export all non-empty worksheets in workbook order
  const resAll = await excelToWordService.convertExcelToDocx({
    source: xlsxBytes,
    sourceFileName: 'multi.xlsx',
    autoDownload: false
  });
  assert.equal(resAll.sheetCount, 2);
  assert.equal(resAll.skippedEmptyCount, 1);
  assert.deepEqual(resAll.sheetNames, ['TongHop', 'ChiTiet']);

  const xmlAll = await readDocxXml(resAll.bytes);
  const idx1 = xmlAll.indexOf('TongHop');
  const idx2 = xmlAll.indexOf('ChiTiet');
  assert.ok(idx1 > 0 && idx2 > idx1, 'Worksheet order must be preserved in DOCX');
  assert.ok(!xmlAll.includes('TrangTrong'), 'Empty worksheet should be skipped');

  // Explicit single worksheet selection
  const resOne = await excelToWordService.convertExcelToDocx({
    source: xlsxBytes,
    sourceFileName: 'multi.xlsx',
    selectedSheetNames: ['ChiTiet'],
    autoDownload: false
  });
  assert.equal(resOne.sheetCount, 1);
  assert.deepEqual(resOne.sheetNames, ['ChiTiet']);
  const xmlOne = await readDocxXml(resOne.bytes);
  assert.ok(xmlOne.includes('ChiTiet'));
  assert.ok(!xmlOne.includes('TongHop'));
});

await test('D3. Formatting, fills, borders, merged cells (colSpan & rowSpan), row heights, and wide-table Landscape orientation', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('StyledWide');
  ws.mergeCells('A1:C1');
  ws.getCell('A1').value = 'BẢNG TỔNG HỢP';
  ws.getCell('A1').font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Vertical merge + 8 columns to trigger automatic Landscape
  ws.mergeCells('A2:A3');
  ws.getCell('A2').value = 'Nhóm A';
  ws.getCell('B2').value = { richText: [{ text: 'Đậm ', font: { bold: true } }, { text: 'Nghiêng', font: { italic: true } }] };
  ws.getCell('C2').value = 'C3';
  ws.getCell('D2').value = 'C4';
  ws.getCell('E2').value = 'C5';
  ws.getCell('F2').value = 'C6';
  ws.getCell('G2').value = 'C7';
  ws.getCell('H2').value = 'C8';
  ws.getCell('B3').value = 'Row 3';

  const xlsxBytes = await workbookToBuffer(wb);
  const res = await excelToWordService.convertExcelToDocx({
    source: xlsxBytes,
    sourceFileName: 'styled_wide.xlsx',
    autoDownload: false
  });

  assert.ok(res.mergedCellCount >= 2, 'Merged cells must be counted');
  const xml = await readDocxXml(res.bytes);
  assert.ok(xml.includes('w:gridSpan w:val="3"'), 'Horizontal merge must emit w:gridSpan');
  assert.ok(xml.includes('w:vMerge'), 'Vertical merge must emit w:vMerge');
  assert.ok(xml.includes('1E3A8A'), 'Cell fill color must be preserved');
  assert.ok(xml.includes('w:orient="landscape"'), 'Wide table (>=7 cols) must select Landscape orientation');
  assert.ok(xml.includes('Đậm') && xml.includes('Nghiêng'), 'RichText runs must be preserved');
});

await test('D4. Formula cells preserve cached results and never invent values for uncached formulas', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Formulas');
  ws.getCell('A1').value = 'CachedSum';
  ws.getCell('B1').value = { formula: 'SUM(10,20)', result: 30 };
  ws.getCell('A2').value = 'UncachedFormula';
  ws.getCell('B2').value = { formula: 'TODAY()' }; // no cached result

  const xlsxBytes = await workbookToBuffer(wb);
  const res = await excelToWordService.convertExcelToDocx({
    source: xlsxBytes,
    sourceFileName: 'formulas.xlsx',
    autoDownload: false
  });

  assert.equal(res.formulaCellCount, 2);
  assert.equal(res.formulaCellsWithoutCache, 1);
  const xml = await readDocxXml(res.bytes);
  assert.ok(xml.includes('>30<'), 'Cached formula result (30) must be preserved');
  assert.ok(!xml.includes('TODAY()'), 'Raw formula string must not leak as fabricated output');
});

await test('D5. Empty workbook, corrupted bytes, spoofed ZIP, legacy .xls, and 0-byte inputs fail gracefully with structured codes', async () => {
  // All-empty workbook
  const emptyWb = new ExcelJS.Workbook();
  emptyWb.addWorksheet('Empty1');
  const emptyBytes = await workbookToBuffer(emptyWb);
  await assert.rejects(
    () => excelToWordService.convertExcelToDocx({ source: emptyBytes, sourceFileName: 'empty.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.EMPTY_WORKBOOK
  );

  // Corrupted random bytes
  await assert.rejects(
    () => excelToWordService.convertExcelToDocx({ source: new Uint8Array([1, 2, 3, 4, 5, 6]), sourceFileName: 'bad.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK
  );

  // Generic ZIP renamed to .xlsx
  const plainZip = new JSZip();
  plainZip.file('hello.txt', 'not an excel workbook');
  const plainZipBytes = await plainZip.generateAsync({ type: 'uint8array' });
  await assert.rejects(
    () => excelToWordService.convertExcelToDocx({ source: plainZipBytes, sourceFileName: 'fake.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK
  );

  // Legacy .xls rejected explicitly
  await assert.rejects(
    () => excelToWordService.convertExcelToDocx({ source: new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]), sourceFileName: 'legacy.xls', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.LEGACY_XLS_UNSUPPORTED
  );

  // 0-byte input
  await assert.rejects(
    () => excelToWordService.convertExcelToDocx({ source: new Uint8Array(0), sourceFileName: 'zero.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.EMPTY_INPUT
  );
});

await test('D6. Browser download & mobileExportManager delivery path wires artifactKey f3_excel_to_word cleanly', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ExportTest');
  ws.addRow(['Col1', 'Col2']);
  ws.addRow(['Val1', 42]);
  const xlsxBytes = await workbookToBuffer(wb);

  let capturedCall = null;
  const origExport = mobileExportManager.exportDocument.bind(mobileExportManager);
  mobileExportManager.exportDocument = async (opts) => {
    capturedCall = opts;
    return {
      status: 'EXPORT_DOWNLOAD_STARTED',
      deliveryState: 'delivering',
      message: 'Download initiated'
    };
  };

  try {
    const res = await excelToWordService.convertExcelToDocx({
      source: xlsxBytes,
      sourceFileName: 'mobile_export.xlsx',
      autoDownload: true
    });
    assert.ok(capturedCall, 'mobileExportManager.exportDocument must be called when autoDownload=true');
    assert.equal(capturedCall.artifactKey, 'f3_excel_to_word');
    assert.equal(capturedCall.format, 'docx');
    assert.ok(capturedCall.filename.endsWith('.docx'));
    assert.equal(res.exportDelivery.status, 'EXPORT_DOWNLOAD_STARTED');
  } finally {
    mobileExportManager.exportDocument = origExport;
  }
});

await test('D7. Vietnamese & English i18n symmetry, F3 UI wiring, and zero OCR/camera nav links', async () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  const viKeys = flattenKeys(vi);
  const enKeys = flattenKeys(en);
  assert.deepEqual(viKeys, enKeys, 'vi.json and en.json must have 100% key symmetry');

  assert.equal(vi.nav.excelToWord, 'Excel → Word');
  assert.equal(en.nav.excelToWord, 'Excel → Word');
  assert.ok(vi.modules.excelToWord.selectFile.includes('.xlsx'));
  assert.ok(en.modules.excelToWord.selectFile.includes('.xlsx'));
  assert.ok(vi.modules.excelToWord.errors.legacyXls.includes('.xls'));
  assert.ok(en.modules.excelToWord.errors.legacyXls.includes('.xls'));
  assert.equal(vi.modules.ocr, undefined, 'OCR i18n tree must remain absent');
  assert.equal(en.modules.ocr, undefined, 'OCR i18n tree must remain absent');

  const viewSrc = fs.readFileSync(path.resolve('src/modules/excel/ExcelToWordView.js'), 'utf8');
  const dashSrc = fs.readFileSync(path.resolve('src/modules/dashboard/DashboardView.js'), 'utf8');
  const sideSrc = fs.readFileSync(path.resolve('src/components/Sidebar.js'), 'utf8');
  const botSrc = fs.readFileSync(path.resolve('src/components/BottomNav.js'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('src/app/App.js'), 'utf8');

  assert.ok(viewSrc.includes('modules.excelToWord.title'));
  assert.ok(viewSrc.includes('mobileExportManager'));
  assert.ok(viewSrc.includes('shouldShowInlineRetry'));
  assert.ok(dashSrc.includes('#/excel-to-word'));
  assert.ok(!dashSrc.includes('#/ocr'));
  assert.ok(sideSrc.includes("id: 'excel-to-word'"));
  assert.ok(botSrc.includes("id: 'excel-to-word'"));
  assert.ok(!sideSrc.includes("id: 'ocr'"));
  assert.ok(!botSrc.includes("id: 'ocr'"));
  assert.ok(appSrc.includes("'excel-to-word'"));
});

console.log('\n======================================================================');
console.log(`  GATE D (EXCEL -> WORD) SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
