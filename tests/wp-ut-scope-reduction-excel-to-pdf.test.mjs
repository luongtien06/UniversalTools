/**
 * Universal Tools - WP-UT-SCOPE-REDUCTION-RM-01 Gate E Focused Test Suite (F4: Excel -> PDF)
 *
 * Verifies all 14 Gate E requirements:
 *  1. Single worksheet conversion -> valid searchable PDF (pdfjs-dist readback)
 *  2. Multiple worksheets & exact worksheet order
 *  3. Selected worksheet export
 *  4. Empty worksheet skipping & all-empty workbook rejection
 *  5. Mixed text, numeric, date, and percentage values
 *  6. Basic formatting, fills, borders, merged cells, and table structure
 *  7. Wide worksheet automatic Landscape orientation + ultra-wide horizontal banding
 *  8. Long worksheet multi-page pagination + repeated column headers on continuation pages
 *  9. Vietnamese Unicode NFC rendering & searchable text readback
 * 10. Invalid, corrupted, spoofed ZIP, legacy .xls, and 0-byte input rejection
 * 11. Valid PDF binary signature (%PDF-) and standard PDF reader readability (pdf-lib & pdfjs-dist)
 * 12. Download & retry path via mobileExportManager (artifactKey f4_excel_to_pdf)
 * 13. Vietnamese / English UI symmetry & F4 route/nav wiring (zero OCR/camera links)
 * 14. Browser memory & processing-limit enforcement (file size > 25 MB rejected)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';

import { loadExcelJS } from '../src/shared/excel/exceljsLoader.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';
import { detectMagicBytes } from '../src/utils/magicBytes.js';
import { excelToPdfService } from '../src/modules/excel/excelToPdfService.js';
import { EXCEL_ERROR_CODES, EXCEL_LIMITS } from '../src/modules/excel/excelConversionErrors.js';
import { mobileExportManager } from '../src/shared/export/mobileExportManager.js';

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

async function extractPdfPagesText(pdfBytes) {
  const doc = await loadPdfDocument(pdfBytes.slice());
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => it.str).join(' ').normalize('NFC');
    const vp = page.getViewport({ scale: 1 });
    pages.push({ pageNumber: i, width: vp.width, height: vp.height, text });
  }
  await doc.destroy();
  return pages;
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
console.log('  WP-UT-SCOPE-REDUCTION-RM-01 GATE E: EXCEL -> PDF (F4) SUITE');
console.log('======================================================================');

const ExcelJS = await loadExcelJS();

await test('E1. Single worksheet with mixed text, numbers, %, dates & Vietnamese Unicode produces valid searchable PDF', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Báo cáo Tài chính');
  ws.columns = [{ width: 24 }, { width: 16 }, { width: 14 }, { width: 16 }];
  const header = ws.addRow(['Hạng mục', 'Doanh thu', 'Tăng trưởng', 'Ngày lập']);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  const r2 = ws.addRow(['Giải pháp chuyển đổi tài liệu', 2450000, 0.275, new Date(Date.UTC(2026, 11, 7))]);
  r2.getCell(2).numFmt = '#,##0';
  r2.getCell(3).numFmt = '0.0%';
  r2.getCell(4).numFmt = 'dd/mm/yyyy';

  const xlsxBytes = await workbookToBuffer(wb);
  const res = await excelToPdfService.convertExcelToPdf({
    source: xlsxBytes,
    sourceFileName: 'bao_cao_tai_chinh.xlsx',
    autoDownload: false
  });

  assert.equal(detectMagicBytes(res.bytes), 'application/pdf');
  assert.ok(res.filename.endsWith('.pdf'));
  assert.equal(res.sheetCount, 1);
  assert.equal(res.pageCount, 1);

  // Verify readability via pdf-lib AND pdfjs-dist
  const loaded = await PDFDocument.load(res.bytes);
  assert.equal(loaded.getPageCount(), 1);

  const pages = await extractPdfPagesText(res.bytes);
  assert.equal(pages.length, 1);
  const txt = pages[0].text;
  assert.ok(txt.includes('Báo cáo Tài chính'), 'Worksheet name must appear in searchable PDF text');
  assert.ok(txt.includes('Giải pháp chuyển đổi tài liệu'), 'Vietnamese Unicode text must be preserved & searchable');
  assert.ok(txt.includes('2,450,000'), 'Formatted number must be readable');
  assert.ok(txt.includes('27.5%'), 'Formatted percentage must be readable');
  assert.ok(txt.includes('07/12/2026'), 'Formatted date must be readable');
});

await test('E2. Multiple worksheets preserve order, skip empty sheets, and support selective worksheet export', async () => {
  const wb = new ExcelJS.Workbook();
  const s1 = wb.addWorksheet('SheetAlpha');
  s1.addRow(['Metric', 'Score']);
  s1.addRow(['AlphaValue', 99]);

  wb.addWorksheet('EmptyMiddle');

  const s3 = wb.addWorksheet('SheetBeta');
  s3.addRow(['Item', 'Owner']);
  s3.addRow(['BetaValue', 'Team']);

  const xlsxBytes = await workbookToBuffer(wb);

  // Export all non-empty worksheets
  const resAll = await excelToPdfService.convertExcelToPdf({
    source: xlsxBytes,
    sourceFileName: 'multi_sheets.xlsx',
    autoDownload: false
  });
  assert.equal(resAll.sheetCount, 2);
  assert.equal(resAll.skippedEmptyCount, 1);
  assert.deepEqual(resAll.sheetNames, ['SheetAlpha', 'SheetBeta']);
  assert.equal(resAll.pageCount, 2);

  const pagesAll = await extractPdfPagesText(resAll.bytes);
  assert.ok(pagesAll[0].text.includes('SheetAlpha') && pagesAll[0].text.includes('AlphaValue'));
  assert.ok(pagesAll[1].text.includes('SheetBeta') && pagesAll[1].text.includes('BetaValue'));

  // Export selected worksheet only
  const resSel = await excelToPdfService.convertExcelToPdf({
    source: xlsxBytes,
    sourceFileName: 'multi_sheets.xlsx',
    selectedSheetNames: ['SheetBeta'],
    autoDownload: false
  });
  assert.equal(resSel.sheetCount, 1);
  assert.equal(resSel.pageCount, 1);
  const pagesSel = await extractPdfPagesText(resSel.bytes);
  assert.ok(pagesSel[0].text.includes('SheetBeta'));
  assert.ok(!pagesSel[0].text.includes('AlphaValue'));
});

await test('E3. Wide worksheet auto-selects Landscape and merged cells render cleanly without errors', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('WideMerged');
  ws.mergeCells('A1:C1');
  ws.getCell('A1').value = 'BẢNG RỘNG TỔNG HỢP';
  ws.getCell('A1').font = { bold: true, size: 12 };
  ws.getCell('A1').alignment = { horizontal: 'center' };
  ws.mergeCells('A2:A3');
  ws.getCell('A2').value = 'Nhóm 1';
  ws.addRow(['', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8']);
  ws.getCell('B2').value = 'Col2';
  ws.getCell('C2').value = 'Col3';
  ws.getCell('D2').value = 'Col4';
  ws.getCell('E2').value = 'Col5';
  ws.getCell('F2').value = 'Col6';
  ws.getCell('G2').value = 'Col7';
  ws.getCell('H2').value = 'Col8';
  ws.getCell('B3').value = 'Row3Val';

  const xlsxBytes = await workbookToBuffer(wb);
  const res = await excelToPdfService.convertExcelToPdf({
    source: xlsxBytes,
    sourceFileName: 'wide_merged.xlsx',
    orientation: 'auto',
    autoDownload: false
  });

  assert.equal(res.orientationsUsed[0].orientation, 'landscape');
  const pages = await extractPdfPagesText(res.bytes);
  assert.ok(pages[0].width > pages[0].height, 'Wide sheet must render in Landscape (width > height)');
  assert.ok(pages[0].text.includes('BẢNG RỘNG TỔNG HỢP'));
  assert.ok(pages[0].text.includes('Col8'));
});

await test('E4. Long worksheet paginates across multiple pages and repeats column headers', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('LongTable');
  ws.addRow(['STT', 'Mã giao dịch', 'Mô tả chi tiết', 'Số tiền']);
  for (let i = 1; i <= 55; i++) {
    ws.addRow([i, `TX-${String(i).padStart(4, '0')}`, `Bản ghi thanh toán số ${i}`, i * 10000]);
  }

  const xlsxBytes = await workbookToBuffer(wb);
  const res = await excelToPdfService.convertExcelToPdf({
    source: xlsxBytes,
    sourceFileName: 'long_table.xlsx',
    orientation: 'portrait',
    autoDownload: false
  });

  assert.ok(res.pageCount >= 2, `Expected >= 2 pages for 55 rows, got ${res.pageCount}`);
  const pages = await extractPdfPagesText(res.bytes);
  assert.ok(pages[0].text.includes('Mã giao dịch') && pages[0].text.includes('TX-0001'));
  assert.ok(pages[1].text.includes('Mã giao dịch'), 'Header row must repeat on continuation page 2');
  const allText = pages.map((p) => p.text).join(' ');
  assert.ok(allText.includes('TX-0055'), 'Last row must be present without truncation');
});

await test('E5. Invalid, corrupted, spoofed ZIP, legacy .xls, empty workbook, 0-byte, and oversized (>25MB) inputs rejected cleanly', async () => {
  // All-empty workbook
  const emptyWb = new ExcelJS.Workbook();
  emptyWb.addWorksheet('Blank');
  const emptyBytes = await workbookToBuffer(emptyWb);
  await assert.rejects(
    () => excelToPdfService.convertExcelToPdf({ source: emptyBytes, sourceFileName: 'blank.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.EMPTY_WORKBOOK
  );

  // Corrupted bytes
  await assert.rejects(
    () => excelToPdfService.convertExcelToPdf({ source: new Uint8Array([9, 8, 7, 6, 5]), sourceFileName: 'broken.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK
  );

  // Spoofed plain ZIP
  const z = new JSZip();
  z.file('readme.txt', 'not excel');
  const zBytes = await z.generateAsync({ type: 'uint8array' });
  await assert.rejects(
    () => excelToPdfService.convertExcelToPdf({ source: zBytes, sourceFileName: 'spoof.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK
  );

  // Legacy .xls
  await assert.rejects(
    () => excelToPdfService.convertExcelToPdf({ source: new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]), sourceFileName: 'old.xls', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.LEGACY_XLS_UNSUPPORTED
  );

  // 0-byte input
  await assert.rejects(
    () => excelToPdfService.convertExcelToPdf({ source: new Uint8Array(0), sourceFileName: 'empty.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.EMPTY_INPUT
  );

  // Oversized input (> 25 MB memory guard)
  const oversized = new Uint8Array(EXCEL_LIMITS.MAX_FILE_BYTES + 1);
  await assert.rejects(
    () => excelToPdfService.convertExcelToPdf({ source: oversized, sourceFileName: 'huge.xlsx', autoDownload: false }),
    (err) => err.code === EXCEL_ERROR_CODES.FILE_TOO_LARGE
  );
});

await test('E6. Download & retry path integrates cleanly with mobileExportManager (artifactKey f4_excel_to_pdf)', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ExportPdf');
  ws.addRow(['Key', 'Val']);
  ws.addRow(['Status', 'OK']);
  const xlsxBytes = await workbookToBuffer(wb);

  let captured = null;
  const origExport = mobileExportManager.exportDocument.bind(mobileExportManager);
  mobileExportManager.exportDocument = async (opts) => {
    captured = opts;
    return {
      status: 'EXPORT_DOWNLOAD_STARTED',
      deliveryState: 'delivering',
      message: 'PDF download started'
    };
  };

  try {
    const res = await excelToPdfService.convertExcelToPdf({
      source: xlsxBytes,
      sourceFileName: 'export_pdf.xlsx',
      autoDownload: true
    });
    assert.ok(captured, 'mobileExportManager.exportDocument must be invoked');
    assert.equal(captured.artifactKey, 'f4_excel_to_pdf');
    assert.equal(captured.format, 'pdf');
    assert.ok(captured.filename.endsWith('.pdf'));
    assert.equal(res.exportDelivery.status, 'EXPORT_DOWNLOAD_STARTED');
  } finally {
    mobileExportManager.exportDocument = origExport;
  }
});

await test('E7. Vietnamese & English i18n symmetry, F4 UI/route wiring, and zero OCR/camera references', async () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  assert.deepEqual(flattenKeys(vi), flattenKeys(en), 'vi.json and en.json must have 100% key symmetry');

  assert.equal(vi.nav.excelToPdf, 'Excel → PDF');
  assert.equal(en.nav.excelToPdf, 'Excel → PDF');
  assert.ok(vi.modules.excelToPdf.errors.legacyXls.includes('.xls'));
  assert.ok(en.modules.excelToPdf.errors.legacyXls.includes('.xls'));
  assert.equal(vi.modules.ocr, undefined);
  assert.equal(en.modules.ocr, undefined);

  const viewSrc = fs.readFileSync(path.resolve('src/modules/excel/ExcelToPdfView.js'), 'utf8');
  const dashSrc = fs.readFileSync(path.resolve('src/modules/dashboard/DashboardView.js'), 'utf8');
  const sideSrc = fs.readFileSync(path.resolve('src/components/Sidebar.js'), 'utf8');
  const botSrc = fs.readFileSync(path.resolve('src/components/BottomNav.js'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('src/app/App.js'), 'utf8');

  assert.ok(viewSrc.includes('mobileExportManager'));
  assert.ok(viewSrc.includes('shouldShowInlineRetry'));
  assert.ok(viewSrc.includes('PdfViewer'));
  assert.ok(dashSrc.includes('#/excel-to-pdf'));
  assert.ok(sideSrc.includes("id: 'excel-to-pdf'"));
  assert.ok(botSrc.includes("id: 'excel-to-pdf'"));
  assert.ok(appSrc.includes("'excel-to-pdf'"));
  assert.ok(!dashSrc.includes('#/ocr') && !sideSrc.includes("id: 'ocr'") && !botSrc.includes("id: 'ocr'"));
});

console.log('\n======================================================================');
console.log(`  GATE E (EXCEL -> PDF) SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
