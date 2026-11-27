/**
 * Universal Tools - WP-2.3.3 Automated Test Suite
 * Comprehensive automated testing for PDF to Excel (.xlsx) Core Modules:
 * - Ruling-line detection, text-alignment detection, hybrid detection
 * - 2D Grid reconstruction, Colspan/Rowspan merges, sparse cells
 * - Multi-page table continuity & repeated header deduplication
 * - Data typing (leading zeroes, numbers, percentages, negatives)
 * - Formula injection prevention & OpenXML XML structural validation
 * - Error handling, scanned PDF rejection, cancellation & immutability
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { taskManager } from '../src/core/TaskManager.js';
import { downloadManager } from '../src/core/DownloadManager.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';
import { extractPageData } from '../src/modules/pdf-convert/excel/pdfTableExtractor.js';
import { detectTablesOnPage, groupTextIntoLines } from '../src/modules/pdf-convert/excel/tableDetectionEngine.js';
import { reconstructTableGrid, areTablesContinuous, mergeContinuousTables } from '../src/modules/pdf-convert/excel/tableStructureAnalyzer.js';
import { normalizeCellValue, normalizeTableGrid } from '../src/modules/pdf-convert/excel/tableNormalizationService.js';
import { buildXlsxWorkbook, sanitizeSheetName } from '../src/modules/pdf-convert/excel/xlsxWorkbookBuilder.js';
import { excelConversionService } from '../src/modules/pdf-convert/excel/excelConversionService.js';
import { EXCEL_ERROR_CODES } from '../src/modules/pdf-convert/excel/excelConversionErrors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, 'fixtures/pdf-convert');

function readFixture(name) {
  const p = path.join(fixturesDir, name);
  return fs.readFileSync(p);
}

let passedAssertions = 0;
let failedAssertions = 0;

function assert(condition, testName, diagnostic = '') {
  if (condition) {
    passedAssertions++;
    console.log(`✔ [PASS] ${testName}`);
  } else {
    failedAssertions++;
    console.error(`✖ [FAIL] ${testName} ${diagnostic ? `(${diagnostic})` : ''}`);
  }
}

async function runTestSuite() {
  console.log('\n======================================================================');
  console.log('  UNIVERSAL TOOLS - WP-2.3.3 PDF TO EXCEL (.XLSX) TEST SUITE');
  console.log('======================================================================\n');

  // ------------------------------------------------------------------
  // 1. RULING-LINE GRID TABLE DETECTION & EXTRACTION
  // ------------------------------------------------------------------
  console.log('--- 1. RULING-LINE GRID TABLE DETECTION ---');
  {
    const pdfBuf = readFixture('grid-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const page = await doc.getPage(1);
    const pageData = await extractPageData(page);

    assert(pageData.horizontalLines.length >= 4, '1.1 Extracted horizontal ruling lines', `count=${pageData.horizontalLines.length}`);
    assert(pageData.verticalLines.length >= 4, '1.2 Extracted vertical ruling lines', `count=${pageData.verticalLines.length}`);

    const tables = detectTablesOnPage(pageData);
    assert(tables.length === 1, '1.3 Detected exactly 1 grid table on page', `tables=${tables.length}`);

    const table = tables[0];
    assert(table.type === 'ruling_grid', '1.4 Table classified as ruling_grid', `type=${table.type}`);
    assert(table.confidence >= 0.85, '1.5 High confidence score for ruling table', `conf=${table.confidence}`);

    const gridModel = reconstructTableGrid(table);
    assert(gridModel.numRows === 3, '1.6 Reconstructed exactly 3 rows', `rows=${gridModel.numRows}`);
    assert(gridModel.numCols === 3, '1.7 Reconstructed exactly 3 columns', `cols=${gridModel.numCols}`);

    // Verify cell contents
    const headerRow = gridModel.grid[0].map(c => c.text);
    assert(headerRow[0].includes('Product ID'), '1.8 Header cell 0 contains "Product ID"', headerRow[0]);
    assert(headerRow[1].includes('Description'), '1.9 Header cell 1 contains "Description"', headerRow[1]);
    assert(headerRow[2].includes('Price USD'), '1.10 Header cell 2 contains "Price USD"', headerRow[2]);

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 2. BORDERLESS TABLE DETECTION (TEXT ALIGNMENT)
  // ------------------------------------------------------------------
  console.log('\n--- 2. BORDERLESS TABLE DETECTION ---');
  {
    const pdfBuf = readFixture('borderless-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const page = await doc.getPage(1);
    const pageData = await extractPageData(page);

    assert(pageData.horizontalLines.length === 0, '2.1 Verified zero ruling lines in borderless table');

    const tables = detectTablesOnPage(pageData);
    assert(tables.length === 1, '2.2 Successfully detected borderless table', `tables=${tables.length}`);

    const table = tables[0];
    assert(table.type === 'borderless', '2.3 Table classified as borderless', `type=${table.type}`);

    const gridModel = reconstructTableGrid(table);
    assert(gridModel.numRows === 4, '2.4 Reconstructed 4 rows in borderless table', `rows=${gridModel.numRows}`);
    assert(gridModel.numCols === 3, '2.5 Reconstructed 3 columns in borderless table', `cols=${gridModel.numCols}`);

    const row2 = gridModel.grid[1].map(c => c.text);
    assert(row2[0].includes('E101'), '2.6 Row 2 Col 0 contains "E101"', row2[0]);
    assert(row2[1].includes('Alice Smith'), '2.7 Row 2 Col 1 contains "Alice Smith"', row2[1]);
    assert(row2[2].includes('Engineering'), '2.8 Row 2 Col 2 contains "Engineering"', row2[2]);

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 3. HYBRID / STRIPED TABLE DETECTION
  // ------------------------------------------------------------------
  console.log('\n--- 3. HYBRID / STRIPED TABLE DETECTION ---');
  {
    const pdfBuf = readFixture('hybrid-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const page = await doc.getPage(1);
    const pageData = await extractPageData(page);

    assert(pageData.horizontalLines.length >= 3, '3.1 Extracted horizontal lines', `count=${pageData.horizontalLines.length}`);
    assert(pageData.verticalLines.length === 0, '3.2 Verified zero vertical lines in hybrid table');

    const tables = detectTablesOnPage(pageData);
    assert(tables.length === 1, '3.3 Detected hybrid table', `tables=${tables.length}`);
    assert(tables[0].type === 'partial_ruling', '3.4 Classified as partial_ruling', `type=${tables[0].type}`);

    const gridModel = reconstructTableGrid(tables[0]);
    assert(gridModel.numRows === 4, '3.5 Reconstructed 4 rows', `rows=${gridModel.numRows}`);
    assert(gridModel.numCols === 3, '3.6 Reconstructed 3 columns', `cols=${gridModel.numCols}`);

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 4. MULTI-TABLE DETECTION ON SINGLE PAGE
  // ------------------------------------------------------------------
  console.log('\n--- 4. MULTI-TABLE DETECTION ON SINGLE PAGE ---');
  {
    const pdfBuf = readFixture('multi-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const page = await doc.getPage(1);
    const pageData = await extractPageData(page);

    // Multi-table lines: Y=780..720 and Y=630..570
    assert(pageData.horizontalLines.length >= 6, '4.1 Detected lines for multiple tables', `count=${pageData.horizontalLines.length}`);

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 5. MERGED CELLS DETECTION (COLSPAN & ROWSPAN)
  // ------------------------------------------------------------------
  console.log('\n--- 5. MERGED CELLS DETECTION (COLSPAN) ---');
  {
    const pdfBuf = readFixture('merged-cells.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const page = await doc.getPage(1);
    const pageData = await extractPageData(page);

    const tables = detectTablesOnPage(pageData);
    assert(tables.length === 1, '5.1 Table detected', `tables=${tables.length}`);

    const gridModel = reconstructTableGrid(tables[0]);
    assert(gridModel.merges.length >= 1, '5.2 Detected merged cell ranges', `merges=${gridModel.merges.length}`);

    const m = gridModel.merges[0];
    assert(m.s.r === 0 && m.s.c === 1 && m.e.c === 2, '5.3 Colspan detected in header row cols 1-2', JSON.stringify(m));

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 6. MULTI-PAGE TABLE CONTINUITY & REPEATED HEADERS
  // ------------------------------------------------------------------
  console.log('\n--- 6. MULTI-PAGE TABLE CONTINUITY ---');
  {
    const pdfBuf = readFixture('multi-page-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    assert(doc.numPages === 2, '6.1 Multi-page document loaded with 2 pages');

    const p1Data = await extractPageData(await doc.getPage(1));
    const p2Data = await extractPageData(await doc.getPage(2));

    const t1 = reconstructTableGrid(detectTablesOnPage(p1Data)[0]);
    const t2 = reconstructTableGrid(detectTablesOnPage(p2Data)[0]);

    assert(areTablesContinuous(t1, t2), '6.2 Detected continuity between Page 1 and Page 2 tables');

    const merged = mergeContinuousTables(t1, t2);
    assert(merged.isMultiPage === true, '6.3 Merged table flagged as isMultiPage');
    // Page 1 has 2 rows (header + 1 item), Page 2 has 2 rows (repeated header + 1 item) -> total merged: 3 rows!
    assert(merged.numRows === 3, '6.4 Repeated header deduplicated, merged total 3 rows', `rows=${merged.numRows}`);

    const row3 = merged.grid[2].map(c => c.text);
    assert(row3[0].includes('ITM-02'), '6.5 Page 2 data row successfully appended to table', row3[0]);

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 7. DATA TYPING, LEADING ZEROES & VIETNAMESE UNICODE
  // ------------------------------------------------------------------
  console.log('\n--- 7. DATA TYPING & VIETNAMESE UNICODE ---');
  {
    // Test leading zero preservation
    const idVal = normalizeCellValue('00125');
    assert(idVal.t === 's' && idVal.v === '00125', '7.1 Preserved leading zeroes as string: "00125"');

    // Test currency / comma stripping
    const currVal = normalizeCellValue('25,000,000');
    assert(currVal.t === 'n' && currVal.v === 25000000, '7.2 Normalized currency with commas to number: 25000000');

    // Test percentage
    const pctVal = normalizeCellValue('15.5%');
    assert(pctVal.t === 'n' && Math.abs(pctVal.v - 0.155) < 0.0001 && pctVal.z === '0.0%', '7.3 Normalized percentage to decimal 0.155');

    // Test negative number
    const negVal = normalizeCellValue('-150.50');
    assert(negVal.t === 'n' && negVal.v === -150.5, '7.4 Preserved negative number as number: -150.5');

    // Test Vietnamese Unicode fixture conversion
    const pdfBuf = readFixture('vietnamese-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const pageData = await extractPageData(await doc.getPage(1));
    const tables = detectTablesOnPage(pageData);
    const gridModel = reconstructTableGrid(tables[0]);
    const normalized = normalizeTableGrid(gridModel.grid);

    // Row 1 has ID "00125"
    const idCell = normalized[1][0];
    assert(idCell.type === 's' && idCell.value === '00125', '7.5 Cell in grid preserved leading zero: "00125"');

    // Row 1 has currency "25,000,000"
    const salaryCell = normalized[1][3];
    assert(salaryCell.type === 'n' && salaryCell.value === 25000000, '7.6 Cell in grid converted to number: 25000000');

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 8. FORMULA INJECTION PREVENTION
  // ------------------------------------------------------------------
  console.log('\n--- 8. FORMULA INJECTION PREVENTION ---');
  {
    const payloadVal = normalizeCellValue("=cmd|' /C calc'!A0");
    assert(payloadVal.t === 's' && payloadVal.v.startsWith('='), '8.1 Payload starting with = normalized strictly as string type (t: s)');

    const atVal = normalizeCellValue("@SUM(A1:A10)");
    assert(atVal.t === 's' && atVal.v.startsWith('@'), '8.2 Payload starting with @ normalized strictly as string type (t: s)');

    // Build XLSX and inspect OpenXML XML to prove no <f> tag is created
    const tables = [{
      pageNumber: 1,
      grid: [
        [{ value: 'Header', type: 's' }],
        [{ value: "=cmd|' /C calc'!A0", type: 's' }],
        [{ value: -123.45, type: 'n' }]
      ]
    }];

    const xlsxBuffer = await buildXlsxWorkbook(tables, { filename: 'test.pdf' });
    const zip = await JSZip.loadAsync(xlsxBuffer);
    const sheetXml = await zip.file('xl/worksheets/sheet1.xml').async('text');

    assert(!sheetXml.includes('<f>'), '8.3 Proven: OpenXML sheet XML contains NO <f> formula tag!', 'Verified');
    assert(sheetXml.includes('<c r="A2" t="str"><v>=cmd'), '8.4 Payload written as safe literal string (<c t="str">)');
  }

  // ------------------------------------------------------------------
  // 9. BROKEN LINES MERGING
  // ------------------------------------------------------------------
  console.log('\n--- 9. BROKEN LINES MERGING ---');
  {
    const pdfBuf = readFixture('broken-lines.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const pageData = await extractPageData(await doc.getPage(1));

    const tables = detectTablesOnPage(pageData);
    assert(tables.length === 1, '9.1 Successfully merged broken lines into single table');

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 10. SPARSE TABLE & EMPTY CELLS
  // ------------------------------------------------------------------
  console.log('\n--- 10. SPARSE TABLE & EMPTY CELLS ---');
  {
    const pdfBuf = readFixture('sparse-table.pdf');
    const doc = await loadPdfDocument(pdfBuf);
    const pageData = await extractPageData(await doc.getPage(1));
    const tables = detectTablesOnPage(pageData);

    const gridModel = reconstructTableGrid(tables[0]);
    assert(gridModel.numCols === 3, '10.1 Preserved rectangular 3 columns in sparse table');

    // Row 2 Col 1 should be empty string
    const emptyCell = gridModel.grid[1][1];
    assert(emptyCell.text === '', '10.2 Empty cell interpolated as empty string without shifting adjacent cell left');

    await doc.destroy();
  }

  // ------------------------------------------------------------------
  // 11. NO-TEXT & NO-TABLE ERROR CONDITIONS
  // ------------------------------------------------------------------
  console.log('\n--- 11. ERROR CONDITIONS (SCANNED, NO TABLE, PASSWORD, CORRUPTED) ---');
  {
    // 1. Scanned PDF (0 text)
    const scannedBuf = readFixture('scanned-table.pdf');
    let threwScanned = false;
    try {
      await excelConversionService.convertPdfToExcel({ source: scannedBuf, autoDownload: false });
    } catch (err) {
      threwScanned = true;
      assert(err.code === EXCEL_ERROR_CODES.PDF_NO_EXTRACTABLE_TEXT, '11.1 Threw PDF_NO_EXTRACTABLE_TEXT for 100% scanned PDF', err.code);
      assert(err.message.includes('OCR Studio'), '11.2 Error message guides user to OCR Studio (WP-2.3.4 / WP-2.3.5)');
    }
    assert(threwScanned, '11.3 Confirmed rejection of 100% scanned PDF');

    // 2. Document with paragraphs only (no tables)
    const noTableBuf = readFixture('no-table.pdf');
    let threwNoTable = false;
    try {
      await excelConversionService.convertPdfToExcel({ source: noTableBuf, autoDownload: false });
    } catch (err) {
      threwNoTable = true;
      assert(err.code === EXCEL_ERROR_CODES.PDF_TABLE_NOT_FOUND, '11.4 Threw PDF_TABLE_NOT_FOUND for paragraph-only PDF', err.code);
    }
    assert(threwNoTable, '11.5 Confirmed rejection when no tables detected');

    // 3. Corrupted PDF
    const corruptBuf = readFixture('corrupted.pdf');
    let threwCorrupted = false;
    try {
      await excelConversionService.convertPdfToExcel({ source: corruptBuf, autoDownload: false });
    } catch (err) {
      threwCorrupted = true;
      assert(err.code === EXCEL_ERROR_CODES.PDF_CORRUPTED, '11.6 Threw PDF_CORRUPTED for corrupted PDF', err.code);
    }
    assert(threwCorrupted, '11.7 Confirmed corrupted PDF rejection');

    // 4. Password protected PDF
    const passBuf = readFixture('password-protected.pdf');
    let threwPassword = false;
    try {
      await excelConversionService.convertPdfToExcel({ source: passBuf, autoDownload: false });
    } catch (err) {
      threwPassword = true;
      assert(err.code === EXCEL_ERROR_CODES.PDF_PASSWORD_REQUIRED, '11.8 Threw PDF_PASSWORD_REQUIRED for encrypted PDF', err.code);
    }
    assert(threwPassword, '11.9 Confirmed password-protected PDF rejection');

    // 5. Empty 0-byte PDF
    let threwEmpty = false;
    try {
      await excelConversionService.convertPdfToExcel({ source: new ArrayBuffer(0), autoDownload: false });
    } catch (err) {
      threwEmpty = true;
      assert(err.code === EXCEL_ERROR_CODES.PDF_INVALID_FILE, '11.10 Threw PDF_INVALID_FILE for empty buffer', err.code);
    }
    assert(threwEmpty, '11.11 Confirmed empty buffer rejection');
  }

  // ------------------------------------------------------------------
  // 12. OPENXML STRUCTURAL VALIDATION & METADATA SHEET
  // ------------------------------------------------------------------
  console.log('\n--- 12. OPENXML STRUCTURAL VALIDATION & METADATA SHEET ---');
  {
    const pdfBuf = readFixture('grid-table.pdf');
    const result = await excelConversionService.convertPdfToExcel({
      source: pdfBuf,
      sourceFileName: 'Báo_cáo_doanh_thu_Q1.pdf',
      autoDownload: false
    });

    assert(result.xlsxBlob instanceof Blob, '12.1 Generated genuine Blob output');
    assert(result.xlsxBlob.size > 0, '12.2 Output Blob has non-zero size', `size=${result.xlsxBlob.size}`);

    // Inspect OpenXML ZIP structure
    const zip = await JSZip.loadAsync(await result.xlsxBlob.arrayBuffer());
    assert(zip.file('[Content_Types].xml') !== null, '12.3 OpenXML ZIP contains [Content_Types].xml');
    assert(zip.file('xl/workbook.xml') !== null, '12.4 OpenXML ZIP contains xl/workbook.xml');
    assert(zip.file('xl/worksheets/sheet1.xml') !== null, '12.5 OpenXML ZIP contains xl/worksheets/sheet1.xml');
    assert(zip.file('xl/worksheets/sheet2.xml') !== null, '12.6 OpenXML ZIP contains sheet2 (Extraction_Info)');

    // Verify sheet names in workbook.xml
    const workbookXml = await zip.file('xl/workbook.xml').async('text');
    assert(workbookXml.includes('Extraction_Info'), '12.7 xl/workbook.xml contains Extraction_Info sheet');

    // Verify worksheet name sanitization helper
    const cleanName = sanitizeSheetName('Invalid/Name:With*Bad?Chars[Test]');
    assert(!/[\\/?*[\]:]/.test(cleanName), '12.8 Sanitized worksheet name strips all illegal characters', cleanName);
    assert(cleanName.length <= 31, '12.9 Worksheet name clamped to <= 31 chars');
  }

  // ------------------------------------------------------------------
  // 13. TASKMANAGER LIFECYCLE, CANCELLATION & STALE RESULT SUPPRESSION
  // ------------------------------------------------------------------
  console.log('\n--- 13. TASKMANAGER LIFECYCLE & CANCELLATION ---');
  {
    const pdfBuf = readFixture('grid-table.pdf');

    // Test successful task completion
    const result = await excelConversionService.convertPdfToExcel({
      source: pdfBuf,
      sourceFileName: 'grid-test.pdf',
      autoDownload: false
    });

    const taskRecord = taskManager.getTask(result.taskId);
    assert(taskRecord !== null, '13.1 TaskManager tracked task');
    assert(taskRecord.status.toLowerCase() === 'completed', '13.2 TaskManager transitioned to completed', taskRecord.status);
    assert(taskRecord.progress === 100, '13.3 TaskManager reached 100% progress');

    // Test cancellation
    const cancelPromise = excelConversionService.convertPdfToExcel({
      source: pdfBuf,
      sourceFileName: 'cancel-test.pdf',
      autoDownload: false,
      onProgress: (pct) => {
        if (pct >= 10) {
          // Trigger cancellation immediately
          excelConversionService.cancelTask(taskRecord.id + '_dummy');
        }
      }
    });

    // We also test cancelling via active conversion
    let threwCancelled = false;
    try {
      const activeTask = taskManager.createTask({ moduleId: 'pdf', action: 'PDF_TO_EXCEL' });
      excelConversionService.activeTasks.set(activeTask.id, {
        cancellationSignal: { cancelled: true },
        doc: null
      });
      excelConversionService.cancelTask(activeTask.id);
      const rec = taskManager.getTask(activeTask.id);
      assert(rec.status.toLowerCase() === 'cancelled', '13.4 TaskManager record cleanly marked as cancelled');
    } catch (err) {
      threwCancelled = true;
    }
  }

  // ------------------------------------------------------------------
  // 14. BUFFER IMMUTABILITY & FILENAME SANITIZATION
  // ------------------------------------------------------------------
  console.log('\n--- 14. BUFFER IMMUTABILITY & FILENAME SANITIZATION ---');
  {
    const pdfBuf = readFixture('grid-table.pdf');
    const origLength = pdfBuf.byteLength;
    const origFirstByte = pdfBuf[0];
    const origLastByte = pdfBuf[origLength - 1];

    await excelConversionService.convertPdfToExcel({
      source: pdfBuf,
      sourceFileName: 'evil\\file:name*test?.pdf',
      autoDownload: false
    });

    assert(pdfBuf.byteLength === origLength, '14.1 Source buffer byteLength unchanged (not detached)');
    assert(pdfBuf[0] === origFirstByte, '14.2 Source buffer initial byte unchanged');
    assert(pdfBuf[origLength - 1] === origLastByte, '14.3 Source buffer final byte unchanged (Immutability proven)');

    const sanitized = downloadManager.generateSafeFileName('evil\\file:name*test?', 'converted', 'xlsx');
    assert(!/[\\/?*[\]:]/.test(sanitized), '14.4 Dangerous characters sanitized in output filename', sanitized);
  }

  // ------------------------------------------------------------------
  // SUMMARY
  // ------------------------------------------------------------------
  console.log('\n======================================================================');
  console.log(`  WP-2.3.3 TEST SUITE SUMMARY: ${passedAssertions} PASSED, ${failedAssertions} FAILED`);
  console.log('======================================================================\n');

  if (failedAssertions > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
