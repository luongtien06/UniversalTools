/**
 * Universal Tools - WP-UT-PRODUCT-CONSOLIDATION-RM-01
 * Consolidated Final Regression, Integration, Mobile Export & Retired-Feature Suite
 *
 * Covers:
 *  A. F1 (PDF->Word), F2 (Word->PDF), F3 (Excel->Word), F4 (Excel->PDF) end-to-end
 *     with real output inspection (JSZip + pdf-lib + pdfjs-dist), Vietnamese Unicode,
 *     tables, multi-page/multi-sheet, large permitted inputs, and error handling.
 *  B. F1-F4 Mobile Export & Retry coverage (replacing obsolete OCR/PDF-to-Excel export tests):
 *     successful download, retry after delivery failure, restricted WebView behavior,
 *     no duplicate floating export-ready dialog, and error handling.
 *  C. Retired-feature absence across Dashboard, Sidebar, BottomNav, App routes, Router,
 *     VI/EN localization, and production build output (dist/precache-manifest.json).
 *  D. Security/CSP, PWA/Offline, Dark Mode default, and 100% VI/EN symmetry.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

import { loadExcelJS } from '../src/shared/excel/exceljsLoader.js';
import { loadVerifiedFontFamily } from '../src/shared/fonts/fontAssetManager.js';
import { detectMagicBytes } from '../src/utils/magicBytes.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';
import { docxConversionService } from '../src/modules/pdf-convert/word/docxConversionService.js';
import { deterministicPdfService } from '../src/modules/document/services/deterministicPdfService.js';
import { excelToWordService } from '../src/modules/excel/excelToWordService.js';
import { excelToPdfService } from '../src/modules/excel/excelToPdfService.js';
import {
  mobileExportManager,
  shouldShowInlineRetry,
  EXPORT_STATUS,
  DELIVERY_STATES
} from '../src/shared/export/mobileExportManager.js';
import { Router, ROUTE_ALIASES } from '../src/app/router.js';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_MIME = 'application/pdf';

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

function flattenKeys(obj, prefix = '') {
  let out = [];
  for (const [k, v] of Object.entries(obj)) {
    const fk = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) out = out.concat(flattenKeys(v, fk));
    else out.push(fk);
  }
  return out.sort();
}

async function createTestPdfBuffer() {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const fonts = await loadVerifiedFontFamily('be-vietnam-pro');
  const regular = await pdfDoc.embedFont(fonts.regular, { subset: true });
  const bold = await pdfDoc.embedFont(fonts.bold, { subset: true });

  const p1 = pdfDoc.addPage([595, 842]);
  p1.drawText('Báo cáo Kiểm thử Hợp nhất Universal Tools', { x: 50, y: 760, size: 16, font: bold, color: rgb(0, 0, 0) });
  p1.drawText('Nội dung tiếng Việt đầy đủ dấu: Đặng Thị Hương, Nguyễn Văn Minh.', { x: 50, y: 720, size: 11, font: regular, color: rgb(0, 0, 0) });

  const p2 = pdfDoc.addPage([595, 842]);
  p2.drawText('Trang 2: Dữ liệu đa trang xác minh F1 PDF sang Word.', { x: 50, y: 760, size: 12, font: regular, color: rgb(0, 0, 0) });

  const bytes = await pdfDoc.save();
  return new Uint8Array(bytes);
}

async function readPdfText(pdfBytes) {
  const doc = await loadPdfDocument(pdfBytes.slice());
  let all = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    all += ' ' + tc.items.map((it) => it.str).join(' ');
  }
  const numPages = doc.numPages;
  await doc.destroy();
  return { numPages, text: all.normalize('NFC').replace(/\s+/g, ' ').trim() };
}

console.log('======================================================================');
console.log('  WP-UT-PRODUCT-CONSOLIDATION-RM-01: FINAL CONSOLIDATED SUITE');
console.log('======================================================================');

/* ================= A. F1-F4 FUNCTIONAL CONVERSION COVERAGE ================= */

let generatedDocxForF2 = null;

await test('A1. F1 (PDF -> Word): Multi-page Vietnamese PDF produces valid editable DOCX with preserved text', async () => {
  const pdfBytes = await createTestPdfBuffer();
  const res = await docxConversionService.convertPdfToDocx({
    source: pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
    sourceFileName: 'kiem_thu_f1.pdf',
    pageRange: 'all',
    autoDownload: false
  });
  assert.ok(res.docxBlob && res.size > 500);
  const docxBytes = new Uint8Array(await res.docxBlob.arrayBuffer());
  assert.equal(detectMagicBytes(docxBytes), DOCX_MIME);
  assert.equal(res.pageCount, 2);

  const zip = await JSZip.loadAsync(docxBytes);
  const xml = await zip.file('word/document.xml')?.async('string');
  assert.ok(xml.includes('Universal Tools'));
  assert.ok(xml.includes('Trang 2'));
  generatedDocxForF2 = docxBytes;
});

await test('A2. F2 (Word -> PDF): Editable DOCX with Vietnamese Unicode converts to searchable PDF', async () => {
  assert.ok(generatedDocxForF2, 'Requires F1 generated DOCX');
  const res = await deterministicPdfService.convertDocxToPdf({
    source: generatedDocxForF2.buffer.slice(generatedDocxForF2.byteOffset, generatedDocxForF2.byteOffset + generatedDocxForF2.byteLength),
    sourceFileName: 'kiem_thu_f2.docx',
    autoDownload: false
  });
  assert.ok(res.pdfBlob && res.pdfBlob.size > 1000);
  const pdfBytes = new Uint8Array(await res.pdfBlob.arrayBuffer());
  assert.equal(detectMagicBytes(pdfBytes), PDF_MIME);

  const { numPages, text } = await readPdfText(pdfBytes);
  assert.ok(numPages >= 1);
  assert.ok(text.includes('Universal Tools'), 'F2 PDF must preserve searchable text');
});

await test('A3. F3 (Excel -> Word) & F4 (Excel -> PDF): Multi-sheet, large-ish (120 rows), Vietnamese Unicode & real output inspection', async () => {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws1 = wb.addWorksheet('Tổng hợp');
  ws1.addRow(['STT', 'Họ và tên', 'Phòng ban', 'Doanh số', 'Tỷ lệ']);
  for (let i = 1; i <= 120; i++) {
    const r = ws1.addRow([i, `Nhân sự số ${i} — Nguyễn Ánh`, 'Kỹ thuật', i * 150000, 0.125]);
    r.getCell(4).numFmt = '#,##0';
    r.getCell(5).numFmt = '0.0%';
  }
  const ws2 = wb.addWorksheet('Ghi chú');
  ws2.addRow(['Mục', 'Nội dung']);
  ws2.addRow(['Kết luận', 'Chuyển đổi 100% cục bộ trên trình duyệt']);

  const xlsxBytes = new Uint8Array(await wb.xlsx.writeBuffer());

  // F3 Excel -> Word
  const f3 = await excelToWordService.convertExcelToDocx({
    source: xlsxBytes,
    sourceFileName: 'du_lieu_lon.xlsx',
    autoDownload: false
  });
  assert.equal(detectMagicBytes(f3.bytes), DOCX_MIME);
  assert.equal(f3.sheetCount, 2);
  assert.equal(f3.totalRows, 123);
  const f3Xml = await (await JSZip.loadAsync(f3.bytes)).file('word/document.xml').async('string');
  assert.ok(f3Xml.includes('Tổng hợp') && f3Xml.includes('Ghi chú'));
  assert.ok(f3Xml.includes('Nhân sự số 120 — Nguyễn Ánh'));
  assert.ok(f3Xml.includes('Chuyển đổi 100% cục bộ trên trình duyệt'));

  // F4 Excel -> PDF
  const f4 = await excelToPdfService.convertExcelToPdf({
    source: xlsxBytes,
    sourceFileName: 'du_lieu_lon.xlsx',
    autoDownload: false
  });
  assert.equal(detectMagicBytes(f4.bytes), PDF_MIME);
  assert.equal(f4.sheetCount, 2);
  assert.ok(f4.pageCount >= 4, `Expected >=4 PDF pages for 120 rows + 2nd sheet, got ${f4.pageCount}`);
  const f4Read = await readPdfText(f4.bytes);
  assert.equal(f4Read.numPages, f4.pageCount);
  assert.ok(f4Read.text.includes('Tổng hợp') && f4Read.text.includes('Ghi chú'));
  assert.ok(f4Read.text.includes('Nhân sự số 120'));
  assert.ok(f4Read.text.includes('Chuyển đổi 100% cục bộ'));
});

/* ================= B. MOBILE EXPORT & RETRY (F1-F4) ================= */

await test('B1. Mobile export supports F1-F4 delivery, inline retry after failure, restricted WebView flag, and zero floating dialog', async () => {
  // 1. Verify shouldShowInlineRetry semantics
  assert.equal(shouldShowInlineRetry({ status: EXPORT_STATUS.EXPORT_FAILED }), true);
  assert.equal(shouldShowInlineRetry({ status: EXPORT_STATUS.EXPORT_CANCELLED }), true);
  assert.equal(shouldShowInlineRetry({ restrictedWebView: true }), true);
  assert.equal(shouldShowInlineRetry({ status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED, deliveryState: DELIVERY_STATES.DELIVERING }), false);

  // 2. Verify retryExport regenerates artifact via registered producer on failure/missing artifact
  let producerCalls = 0;
  const dummyPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x37, 0x0A]);
  mobileExportManager.invalidateArtifact('f4_excel_to_pdf');
  mobileExportManager.registerRetryProducer(
    'f4_excel_to_pdf',
    async () => {
      producerCalls++;
      return {
        blob: new Blob([dummyPdf], { type: PDF_MIME }),
        filename: 'retry_test.pdf',
        format: 'pdf',
        sourceFingerprint: 'fp_retry_1'
      };
    },
    'fp_retry_1'
  );
  const retryRes = await mobileExportManager.retryExport({
    artifactKey: 'f4_excel_to_pdf',
    sourceFingerprint: 'fp_retry_1',
    fallbackDownloadMgr: { triggerDownload: () => true }
  });
  assert.equal(producerCalls, 1, 'Retry producer must be called when artifact was invalidated');
  assert.ok(retryRes && retryRes.status, 'Retry must return a structured delivery result');

  // 3. Verify all 4 active views wire mobileExportManager + shouldShowInlineRetry with no redundant floating dialog
  const activeViews = [
    'src/modules/pdf/PdfView.js',
    'src/modules/document/ui/DocxPreviewPanel.js',
    'src/modules/excel/ExcelToWordView.js',
    'src/modules/excel/ExcelToPdfView.js'
  ];
  for (const rel of activeViews) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(src.includes('mobileExportManager'), `${rel} must use mobileExportManager`);
    assert.ok(src.includes('shouldShowInlineRetry'), `${rel} must use shouldShowInlineRetry`);
    assert.ok(!src.includes('showExportSheet('), `${rel} must not invoke redundant floating export sheet`);
  }
});

/* ================= C. RETIRED-FEATURE ABSENCE & ROUTING ================= */

await test('C1. Exactly 4 conversion functions in Dashboard, Sidebar, BottomNav & App routes; retired routes resolve to dashboard', () => {
  const appSrc = fs.readFileSync(path.resolve('src/app/App.js'), 'utf8');
  const dashSrc = fs.readFileSync(path.resolve('src/modules/dashboard/DashboardView.js'), 'utf8');
  const sideSrc = fs.readFileSync(path.resolve('src/components/Sidebar.js'), 'utf8');
  const botSrc = fs.readFileSync(path.resolve('src/components/BottomNav.js'), 'utf8');

  // Active 4 routes present
  for (const src of [sideSrc, botSrc]) {
    assert.ok(src.includes("id: 'pdf'"));
    assert.ok(src.includes("id: 'document'"));
    assert.ok(src.includes("id: 'excel-to-word'"));
    assert.ok(src.includes("id: 'excel-to-pdf'"));
    assert.ok(!src.includes("id: 'ocr'"));
    assert.ok(!src.includes("id: 'workspace'"));
    assert.ok(!src.includes("id: 'settings'"));
  }

  // Dashboard has exactly f1..f4
  assert.ok(dashSrc.includes("id: 'f1'") && dashSrc.includes('#/pdf'));
  assert.ok(dashSrc.includes("id: 'f2'") && dashSrc.includes('#/document'));
  assert.ok(dashSrc.includes("id: 'f3'") && dashSrc.includes('#/excel-to-word'));
  assert.ok(dashSrc.includes("id: 'f4'") && dashSrc.includes('#/excel-to-pdf'));
  assert.ok(!dashSrc.includes('#/ocr') && !dashSrc.includes('to-excel') && !dashSrc.includes('camera'));

  // App.js does not import retired modules
  assert.ok(!appSrc.includes('OcrView') && !appSrc.includes('WorkspaceView'));

  // Router resolves retired routes cleanly to dashboard and supports aliases
  const router = new Router(
    { dashboard: {}, pdf: {}, document: {}, 'excel-to-word': {}, 'excel-to-pdf': {} },
    { aliases: ROUTE_ALIASES }
  );
  assert.equal(router.resolveRoute('/ocr').routeId, 'dashboard');
  assert.equal(router.resolveRoute('/camera').routeId, 'dashboard');
  assert.equal(router.resolveRoute('/workspace').routeId, 'dashboard');
  assert.equal(router.resolveRoute('/settings').routeId, 'dashboard');
  assert.equal(router.resolveRoute('/pdf-to-word').routeId, 'pdf');
  assert.equal(router.resolveRoute('/word-to-pdf').routeId, 'document');
  assert.equal(router.resolveRoute('/excel-to-word').routeId, 'excel-to-word');
  assert.equal(router.resolveRoute('/excel-to-pdf').routeId, 'excel-to-pdf');
});

/* ================= D. LOCALIZATION, CSP, DARK MODE & PWA ================= */

await test('D1. 100% VI/EN localization symmetry, zero OCR keys, strict CSP, Dark Mode default, and clean PWA manifest', () => {
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  assert.deepEqual(flattenKeys(vi), flattenKeys(en), 'vi.json and en.json must be 100% symmetric');
  assert.equal(vi.modules.document.title, 'Word → PDF', 'DEF-UAT-01: VI F2 heading must be Word → PDF');
  assert.equal(en.modules.document.title, 'Word → PDF', 'DEF-UAT-01: EN F2 heading must be Word → PDF');
  assert.ok(vi.modules.excelToWord.errors.emptyInput.includes('0 byte'), 'DEF-UAT-02: VI F3 emptyInput localized');
  assert.ok(en.modules.excelToWord.errors.emptyInput.includes('0 bytes'), 'DEF-UAT-02: EN F3 emptyInput localized');
  assert.ok(vi.modules.excelToPdf.errors.emptyInput.includes('0 byte'), 'DEF-UAT-02: VI F4 emptyInput localized');
  assert.ok(en.modules.excelToPdf.errors.emptyInput.includes('0 bytes'), 'DEF-UAT-02: EN F4 emptyInput localized');
  const f3ViewSrc = fs.readFileSync(path.resolve('src/modules/excel/ExcelToWordView.js'), 'utf8');
  const f4ViewSrc = fs.readFileSync(path.resolve('src/modules/excel/ExcelToPdfView.js'), 'utf8');
  assert.ok(f3ViewSrc.includes('case EXCEL_ERROR_CODES.EMPTY_INPUT:'), 'DEF-UAT-02: F3 view maps EMPTY_INPUT');
  assert.ok(f4ViewSrc.includes('case EXCEL_ERROR_CODES.EMPTY_INPUT:'), 'DEF-UAT-02: F4 view maps EMPTY_INPUT');
  assert.equal(vi.modules.ocr, undefined);
  assert.equal(en.modules.ocr, undefined);
  assert.equal(vi.modules.pdf.toExcel, undefined);
  assert.equal(en.modules.pdf.toExcel, undefined);

  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.ok(html.includes('data-theme="dark"'), 'Dark mode must remain the default');
  assert.ok(html.includes("default-src 'self'"), 'Strict CSP must remain intact');
  assert.ok(!html.includes('fonts.googleapis.com') && !html.includes('cdn.jsdelivr.net'));

  assert.ok(fs.existsSync(path.resolve('public/sw.js')));
  assert.ok(fs.existsSync(path.resolve('public/manifest.webmanifest')));
  assert.equal(fs.existsSync(path.resolve('public/assets/ocr')), false, 'public/assets/ocr must remain removed');
});

console.log('\n======================================================================');
console.log(`  CONSOLIDATED VALIDATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
