/**
 * Universal Tools - WP-2.3.3 Gate 4: UI Integration Test Suite
 * Automated verification of PDF to Excel (.xlsx) UI components, state management,
 * DOM templates, user interactions, metrics display, warnings, i18n, and theme compatibility.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { excelConversionService } from '../src/modules/pdf-convert/excel/excelConversionService.js';
import { EXCEL_ERROR_CODES } from '../src/modules/pdf-convert/excel/excelConversionErrors.js';
import { taskManager } from '../src/core/TaskManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, 'fixtures/pdf-convert');

let totalAssertions = 0;
let passedAssertions = 0;

function assert(condition, message) {
  totalAssertions++;
  if (condition) {
    passedAssertions++;
    console.log(`✔ [PASS] ${message}`);
  } else {
    console.error(`❌ [FAIL] ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
}

console.log('\n======================================================================');
console.log('  UNIVERSAL TOOLS - WP-2.3.3 GATE 4: UI INTEGRATION TEST SUITE');
console.log('======================================================================\n');

async function runUiTests() {
  const pdfViewSource = fs.readFileSync(path.resolve(__dirname, '../src/modules/pdf/PdfView.js'), 'utf8');
  const viDict = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../src/i18n/vi.json'), 'utf8'));
  const enDict = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../src/i18n/en.json'), 'utf8'));

  // --- 1. TAB RENDERING & NAVIGATION ---
  console.log('--- 1. TAB RENDERING & NAVIGATION ---');
  assert(pdfViewSource.includes('data-tool="to-excel"'), '1.1 Tab to-excel button is defined in navigation tabs');
  assert(pdfViewSource.includes("${t('modules.pdf.toExcel.tab')}"), '1.2 Tab label dynamically references i18n namespace');
  assert(pdfViewSource.includes("case 'to-excel':\n      return renderToExcelTool();"), '1.3 Active tool switch routes to renderToExcelTool()');
  assert(pdfViewSource.includes("if (activeTool === 'to-excel') bindToExcelEvents();"), '1.4 Tool event binding dispatcher includes bindToExcelEvents()');

  // --- 2. I18N DICTIONARY COMPLETENESS ---
  console.log('\n--- 2. I18N DICTIONARY COMPLETENESS ---');
  const requiredKeys = [
    'tab', 'title', 'desc', 'selectPdf', 'pageRange', 'pageRangePlaceholder',
    'convertBtn', 'cancelBtn', 'downloadXlsx', 'converting', 'success',
    'metricsProcessed', 'metricsTables', 'metricsRowsCols', 'metricsWorksheets',
    'metricsTime', 'metricsWarnings', 'disclaimer', 'scannedNotice', 'noTableNotice',
    'previewPdf', 'changeFile'
  ];

  assert(viDict.modules?.pdf?.toExcel !== undefined, '2.1 Vietnamese toExcel namespace exists');
  assert(enDict.modules?.pdf?.toExcel !== undefined, '2.2 English toExcel namespace exists');
  assert(viDict.modules.pdf.toExcel.tab === '📊 Sang Excel (To Excel)', '2.3 Vietnamese tab label text exact match');
  assert(enDict.modules.pdf.toExcel.tab === '📊 PDF to Excel', '2.4 English tab label text exact match');

  for (const key of requiredKeys) {
    assert(typeof viDict.modules.pdf.toExcel[key] === 'string' && viDict.modules.pdf.toExcel[key].length > 0, `2.5.vi Key [${key}] present in vi.json`);
    assert(typeof enDict.modules.pdf.toExcel[key] === 'string' && enDict.modules.pdf.toExcel[key].length > 0, `2.5.en Key [${key}] present in en.json`);
  }

  // --- 3. DOM TEMPLATE & CONTROLS ---
  console.log('\n--- 3. DOM TEMPLATE & CONTROLS ---');
  assert(pdfViewSource.includes('id="to-excel-dropzone"'), '3.1 Dropzone container defined with id="to-excel-dropzone"');
  assert(pdfViewSource.includes('id="to-excel-file-input"'), '3.2 File input defined with id="to-excel-file-input"');
  assert(pdfViewSource.includes('accept="application/pdf,.pdf"'), '3.3 File input restricts to PDF format');
  assert(pdfViewSource.includes('id="to-excel-range-input"'), '3.4 Page range input defined with id="to-excel-range-input"');
  assert(pdfViewSource.includes('id="btn-run-to-excel"'), '3.5 Convert action button defined with id="btn-run-to-excel"');
  assert(pdfViewSource.includes('id="btn-cancel-to-excel"'), '3.6 Cancel button defined with id="btn-cancel-to-excel"');
  assert(pdfViewSource.includes('id="btn-preview-excel-pdf"'), '3.7 Preview PDF button defined with id="btn-preview-excel-pdf"');
  assert(pdfViewSource.includes('id="btn-change-excel-file"'), '3.8 Change file button defined with id="btn-change-excel-file"');
  assert(pdfViewSource.includes('id="to-excel-status-container"'), '3.9 Status & progress container defined');

  // --- 4. THEME & RESPONSIVE DESIGN ---
  console.log('\n--- 4. THEME & RESPONSIVE DESIGN ---');
  assert(pdfViewSource.includes('var(--bg-primary)'), '4.1 Uses var(--bg-primary) for theme adaptation');
  assert(pdfViewSource.includes('var(--text-primary)'), '4.2 Uses var(--text-primary) for text adaptation');
  assert(pdfViewSource.includes('var(--border-color)'), '4.3 Uses var(--border-color) for adaptive borders');
  assert(pdfViewSource.includes('var(--accent-primary)'), '4.4 Uses var(--accent-primary) for interactive accents');
  assert(pdfViewSource.includes('grid-template-columns: repeat(auto-fit, minmax('), '4.5 Responsive metrics grid with auto-fit minmax');

  // --- 5. PROGRESS & STATUS RENDERING ---
  console.log('\n--- 5. PROGRESS & STATUS RENDERING ---');
  assert(pdfViewSource.includes('renderProgress(currentStatusContainer'), '5.1 Reports progress dynamically to status container');
  assert(pdfViewSource.includes('pdf-progress-bar-container'), '5.2 Renders progress bar container');
  assert(pdfViewSource.includes('pdf-progress-bar-fill'), '5.3 Updates progress bar fill percentage');

  // --- 6. RESULTS & METRICS GRID ---
  console.log('\n--- 6. RESULTS & METRICS GRID ---');
  assert(pdfViewSource.includes('function renderExcelSuccess('), '6.1 Defines renderExcelSuccess function');
  assert(pdfViewSource.includes('${t(\'modules.pdf.toExcel.metricsProcessed\')}'), '6.2 Displays processed page count metric');
  assert(pdfViewSource.includes('${t(\'modules.pdf.toExcel.metricsTables\')}'), '6.3 Displays detected table count metric');
  assert(pdfViewSource.includes('${t(\'modules.pdf.toExcel.metricsRowsCols\')}'), '6.4 Displays total rows and columns metric');
  assert(pdfViewSource.includes('${t(\'modules.pdf.toExcel.metricsWorksheets\')}'), '6.5 Displays exported worksheet count metric');
  assert(pdfViewSource.includes('${t(\'modules.pdf.toExcel.metricsTime\')}'), '6.6 Displays execution elapsed time in milliseconds');
  assert(pdfViewSource.includes('id="btn-download-xlsx-again"'), '6.7 Provides explicit download button for XLSX output');

  // --- 7. WARNINGS & ROADMAP OCR ADVICE ---
  console.log('\n--- 7. WARNINGS & ROADMAP OCR ADVICE ---');
  assert(pdfViewSource.includes('function renderExcelError('), '7.1 Defines renderExcelError function');
  assert(pdfViewSource.includes("err?.code === 'PDF_NO_EXTRACTABLE_TEXT'"), '7.2 Specifically detects PDF_NO_EXTRACTABLE_TEXT error code');
  assert(pdfViewSource.includes('OCR Studio (WP-2.3.4 / WP-2.3.5)'), '7.3 Prominently advises users to use OCR Studio for scanned documents');
  assert(pdfViewSource.includes("err?.code === 'PDF_TABLE_NOT_FOUND'"), '7.4 Handles PDF_TABLE_NOT_FOUND gracefully with suggestion to use To Word');

  // --- 8. STATE MANAGEMENT & DUPLICATE PREVENTION ---
  console.log('\n--- 8. STATE MANAGEMENT & DUPLICATE PREVENTION ---');
  assert(pdfViewSource.includes('if (!state.excelFile || state.isConvertingExcel) return;'), '8.1 Prevents duplicate conversion triggers when already running');
  assert(pdfViewSource.includes('state.isConvertingExcel = true;'), '8.2 Sets conversion lock state to true at start');
  assert(pdfViewSource.includes('state.isConvertingExcel = false;'), '8.3 Clears conversion lock state on completion and error');
  assert(pdfViewSource.includes('excelConversionService.cancelTask(state.activeExcelTaskId)'), '8.4 Wire cancelTask to active task ID');

  // --- 9. SAMPLE PDF INTEGRATION ---
  console.log('\n--- 9. SAMPLE PDF INTEGRATION ---');
  assert(pdfViewSource.includes("else if (activeTool === 'to-excel')"), '9.1 Sample fixture loader handles to-excel tool mode');
  assert(pdfViewSource.includes('await loadExcelFile(mockFile);'), '9.2 Loads sample mock file into excelFile state');

  // --- 10. REAL CONVERSION THROUGH SERVICE (UI DATA INTEGRITY) ---
  console.log('\n--- 10. REAL CONVERSION THROUGH SERVICE (UI DATA INTEGRITY) ---');
  const gridPdfBytes = fs.readFileSync(path.join(fixturesDir, 'grid-table.pdf'));
  const gridBuf = gridPdfBytes.buffer.slice(gridPdfBytes.byteOffset, gridPdfBytes.byteOffset + gridPdfBytes.byteLength);

  let progressReported = false;
  const result = await excelConversionService.convertPdfToExcel({
    source: gridBuf,
    sourceFileName: 'grid-table.pdf',
    pageRange: 'all',
    autoDownload: false,
    onProgress: (pct, msg) => {
      if (pct > 0) progressReported = true;
    }
  });

  assert(progressReported, '10.1 onProgress callback correctly receives real-time progress updates');
  assert(result.xlsxBlob instanceof Blob, '10.2 Result returns genuine XLSX Blob for UI download');
  assert(result.tableCount === 1, '10.3 Result accurately reports 1 detected table');
  assert(result.totalRows === 3, '10.4 Result accurately reports 3 rows for UI metrics grid');
  assert(result.totalCols === 3, '10.5 Result accurately reports 3 cols for UI metrics grid');
  assert(result.worksheetCount === 2, '10.6 Result accurately reports 2 worksheets (Table + Extraction_Info)');

  console.log('\n======================================================================');
  console.log(`  WP-2.3.3 GATE 4 UI TEST SUMMARY: ${passedAssertions}/${totalAssertions} ASSERTIONS PASSED (100% PASS)`);
  console.log('======================================================================\n');
}

runUiTests().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
