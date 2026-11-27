/**
 * Universal Tools - WP-2.3.2 Automated Test Suite
 * PDF to Word (.docx) Comprehensive Verification:
 * 1. Text normalization & Vietnamese Unicode preservation
 * 2. Viewport coordinate transformation (Portrait, Landscape, Rotation 90/180/270°, Mixed Dimensions)
 * 3. Adaptive visual line grouping & word spacing recovery
 * 4. Paragraph & Heading inference (Heading 1/2/3, Bold, Italic)
 * 5. Multi-column layout reading order
 * 6. Sparse text vs 100% No-text differentiation (OCR roadmap guidance WP-2.3.4/WP-2.3.5)
 * 7. Partial no-text page preservation (mixed scanned/vector pages)
 * 8. Error handling: Corrupted PDF, Password-protected PDF, Empty 0-byte PDF
 * 9. DOCX OpenXML ZIP structure & XML parsing verification (JSZip inspection of word/document.xml)
 * 10. TaskManager lifecycle, cancellation, and Stale Result Suppression
 * 11. Source ArrayBuffer immutability & Filename sanitization
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { taskManager } from '../src/core/TaskManager.js';
import { downloadManager } from '../src/core/DownloadManager.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';
import {
  extractNormalizedTextItems,
  groupIntoVisualLines,
  reorderMultiColumnLines,
  reconstructBlocks,
  extractPageBlocks,
  normalizeUnicode
} from '../src/modules/pdf-convert/word/pdfTextExtractor.js';
import { buildDocxBlob } from '../src/modules/pdf-convert/word/docxBuilder.js';
import { docxConversionService } from '../src/modules/pdf-convert/word/docxConversionService.js';
import { DOCX_ERROR_CODES, DocxConversionError } from '../src/modules/pdf-convert/word/docxConversionErrors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fixturesDir = path.resolve(__dirname, 'fixtures/pdf');
const convertFixturesDir = path.resolve(__dirname, 'fixtures/pdf-convert');

function loadFixture(filename) {
  let p = path.join(fixturesDir, filename);
  if (!fs.existsSync(p)) {
    p = path.join(convertFixturesDir, filename);
  }
  if (!fs.existsSync(p)) {
    throw new Error(`Fixture not found: ${filename} (searched ${fixturesDir} and ${convertFixturesDir})`);
  }
  return fs.readFileSync(p);
}

let passedTests = 0;
let totalTests = 0;

function assert(condition, message) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`✔ [PASS] ${message}`);
  } else {
    console.error(`✘ [FAIL] ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
}

console.log('\n======================================================================');
console.log('  UNIVERSAL TOOLS - WP-2.3.2 PDF TO WORD (.DOCX) TEST SUITE');
console.log('======================================================================\n');

async function runTests() {
  // ------------------------------------------------------------------
  // 1. UNICODE NORMALIZATION & VIETNAMESE PRESERVATION
  // ------------------------------------------------------------------
  console.log('--- 1. UNICODE NORMALIZATION & VIETNAMESE PRESERVATION ---');

  const testStr = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM - Độc lập - Tự do - Hạnh phúc';
  const normalized = normalizeUnicode(testStr);
  assert(normalized === testStr.normalize('NFC'), '1.1 normalizeUnicode produces exact NFC normalized string');

  const vietnamesePdfBuffer = loadFixture('vietnamese-unicode.pdf');
  const vietDoc = await loadPdfDocument(vietnamesePdfBuffer);
  const vietPage = await vietDoc.getPage(1);
  const vietBlocks = await extractPageBlocks(vietPage);

  assert(vietBlocks.charCount > 20, `1.2 Vietnamese text extracted successfully (${vietBlocks.charCount} chars)`);
  const combinedVietText = vietBlocks.blocks.map(b => b.text).join(' ');
  assert(
    combinedVietText.includes('CỘNG HÒA') || combinedVietText.includes('VIỆT NAM'),
    `1.3 Preserved complex Vietnamese diacritics in extracted text: "${combinedVietText.slice(0, 40)}..."`
  );
  vietDoc.destroy();

  // ------------------------------------------------------------------
  // 2. VIEWPORT COORDINATE NORMALIZATION & ROTATION (0°, 90°, 180°, 270°)
  // ------------------------------------------------------------------
  console.log('\n--- 2. VIEWPORT COORDINATE NORMALIZATION & ROTATED PAGES ---');

  const preRotatedBuffer = loadFixture('pre-rotated.pdf');
  const rotDoc = await loadPdfDocument(preRotatedBuffer);

  assert(rotDoc.numPages === 3, '2.1 Pre-rotated document loaded with 3 pages');

  // Page 1 is rotated 90 deg
  const p1 = await rotDoc.getPage(1);
  const itemsP1 = await extractNormalizedTextItems(p1);
  assert(itemsP1.viewport.rotation === 90, '2.2 Page 1 rotation 90° recognized in viewport');
  assert(itemsP1.items.length > 0, '2.3 Page 1 normalized text items extracted');
  assert(itemsP1.items[0].y >= 0 && itemsP1.items[0].y <= itemsP1.viewport.height, '2.4 Page 1 Y-coordinate normalized within top-down viewport bounds');

  // Page 2 is rotated 180 deg
  const p2 = await rotDoc.getPage(2);
  const itemsP2 = await extractNormalizedTextItems(p2);
  assert(itemsP2.viewport.rotation === 180, '2.5 Page 2 rotation 180° recognized in viewport');
  assert(itemsP2.items.length > 0, '2.6 Page 2 normalized text items extracted');

  // Page 3 is rotated 270 deg
  const p3 = await rotDoc.getPage(3);
  const itemsP3 = await extractNormalizedTextItems(p3);
  assert(itemsP3.viewport.rotation === 270, '2.7 Page 3 rotation 270° recognized in viewport');
  assert(itemsP3.items.length > 0, '2.8 Page 3 normalized text items extracted');
  rotDoc.destroy();

  // ------------------------------------------------------------------
  // 3. MIXED PAGE DIMENSIONS (PORTRAIT & LANDSCAPE)
  // ------------------------------------------------------------------
  console.log('\n--- 3. MIXED PAGE DIMENSIONS (PORTRAIT & LANDSCAPE) ---');

  const mixedBuffer = loadFixture('mixed-dimensions.pdf');
  const mixedDoc = await loadPdfDocument(mixedBuffer);
  const mp1 = await mixedDoc.getPage(1);
  const mp2 = await mixedDoc.getPage(2);

  const b1 = await extractPageBlocks(mp1);
  const b2 = await extractPageBlocks(mp2);

  assert(b1.width !== b2.width || b1.height !== b2.height, `3.1 Mixed page dimensions handled: P1(${b1.width}x${b1.height}) vs P2(${b2.width}x${b2.height})`);
  mixedDoc.destroy();

  // ------------------------------------------------------------------
  // 4. ADAPTIVE LINE GROUPING & WORD SPACING RECOVERY
  // ------------------------------------------------------------------
  console.log('\n--- 4. ADAPTIVE LINE GROUPING & WORD SPACING ---');

  // Simulate disjoint text items on same baseline
  const mockItems = [
    { str: 'Universal', x: 50, y: 100, width: 60, height: 12, fontSize: 12, isBold: false, isItalic: false },
    { str: 'Tools', x: 120, y: 101.5, width: 40, height: 12, fontSize: 12, isBold: false, isItalic: false },
    { str: 'Document', x: 170, y: 99.8, width: 65, height: 12, fontSize: 12, isBold: false, isItalic: false }
  ];

  const groupedLines = groupIntoVisualLines(mockItems, 612);
  assert(groupedLines.length === 1, '4.1 Disjoint items within adaptive baseline tolerance grouped into single visual line');
  assert(groupedLines[0].items.length === 3, '4.2 Line contains all 3 items in sorted X order');

  const blocksFromLine = reconstructBlocks(groupedLines, 12);
  assert(blocksFromLine[0].text === 'Universal Tools Document', `4.3 Inter-word spaces recovered naturally: "${blocksFromLine[0].text}"`);

  // ------------------------------------------------------------------
  // 5. PARAGRAPH & HEADING INFERENCE (HEADING 1/2/3, BOLD, ITALIC)
  // ------------------------------------------------------------------
  console.log('\n--- 5. PARAGRAPH & HEADING INFERENCE ---');

  const mockHeadingItems = [
    // Big Title (24pt)
    { str: 'BÁO CÁO DỰ ÁN 2026', x: 50, y: 50, width: 250, height: 24, fontSize: 24, isBold: true, isItalic: false },
    // Section Heading (16pt)
    { str: '1. Khảo sát thị trường', x: 50, y: 120, width: 180, height: 16, fontSize: 16, isBold: true, isItalic: false },
    // Body paragraph (11pt)
    { str: 'Thị trường công cụ web đang phát triển mạnh mẽ.', x: 50, y: 160, width: 300, height: 11, fontSize: 11, isBold: false, isItalic: false },
    { str: 'Người dùng ưu tiên các giải pháp bảo mật dữ liệu.', x: 50, y: 176, width: 310, height: 11, fontSize: 11, isBold: false, isItalic: true }
  ];

  const headingLines = groupIntoVisualLines(mockHeadingItems, 612);
  const classifiedBlocks = reconstructBlocks(headingLines, 11);

  assert(classifiedBlocks.length === 3, `5.1 Classified into 3 blocks (Heading 1, Heading 2, Paragraph)`);
  assert(classifiedBlocks[0].type === 'heading1', `5.2 Title (24pt) inferred as heading1`);
  assert(classifiedBlocks[1].type === 'heading2', `5.3 Sub-heading (16pt) inferred as heading2`);
  assert(classifiedBlocks[2].type === 'paragraph', `5.4 Body text inferred as paragraph`);
  assert(classifiedBlocks[2].runs.some(r => r.italics === true), '5.5 Italic run preserved inside paragraph');

  // ------------------------------------------------------------------
  // 6. MULTI-COLUMN READING ORDER REORDERING
  // ------------------------------------------------------------------
  console.log('\n--- 6. MULTI-COLUMN READING ORDER ---');

  const multiColumnBuffer = loadFixture('multi-column.pdf');
  const mcDoc = await loadPdfDocument(multiColumnBuffer);
  const mcPage = await mcDoc.getPage(1);
  const mcBlocks = await extractPageBlocks(mcPage);

  assert(mcBlocks.blocks.length >= 1, '6.1 Multi-column PDF extracted');
  const mcFullText = mcBlocks.blocks.map(b => b.text).join(' ');
  // Left column should appear before right column
  const leftIdx = mcFullText.indexOf('Cot Trai');
  const rightIdx = mcFullText.indexOf('Cot Phai');
  assert(leftIdx !== -1 && rightIdx !== -1 && leftIdx < rightIdx, '6.2 Multi-column lines read in natural column order (Left column before Right column)');
  mcDoc.destroy();

  // ------------------------------------------------------------------
  // 7. SPARSE TEXT VS NO-TEXT DIFFERENTIATION & OCR GUIDANCE
  // ------------------------------------------------------------------
  console.log('\n--- 7. SPARSE TEXT VS NO-TEXT DIFFERENTIATION ---');

  // 7A: Sparse text PDF (~7 characters) MUST SUCCEED (not rejected)
  const sparseBuffer = loadFixture('sparse-text.pdf');
  const sparseResult = await docxConversionService.convertPdfToDocx({
    source: sparseBuffer,
    sourceFileName: 'sparse-invoice.pdf',
    autoDownload: false
  });
  assert(sparseResult.docxBlob instanceof Blob, '7.1 Sparse text PDF (~7 chars) converted successfully into DOCX');
  assert(sparseResult.docxBlob.size > 1000, `7.2 Generated valid DOCX blob (${sparseResult.docxBlob.size} bytes) for sparse text`);

  // 7B: 100% Scanned PDF with zero text operators MUST THROW PDF_NO_EXTRACTABLE_TEXT
  const scannedBuffer = loadFixture('scanned-page.pdf');
  let noTextThrown = false;
  try {
    await docxConversionService.convertPdfToDocx({
      source: scannedBuffer,
      sourceFileName: 'scanned-document.pdf',
      autoDownload: false
    });
  } catch (err) {
    noTextThrown = true;
    assert(err.code === DOCX_ERROR_CODES.PDF_NO_EXTRACTABLE_TEXT, `7.3 Threw PDF_NO_EXTRACTABLE_TEXT for 100% scanned PDF: "${err.code}"`);
    assert(
      err.message.includes('WP-2.3.4') || err.message.includes('WP-2.3.5') || err.message.includes('OCR'),
      `7.4 Error message provides clear guidance to OCR Studio (WP-2.3.4 / WP-2.3.5): "${err.message}"`
    );
  }
  assert(noTextThrown, '7.5 Confirmed rejection of zero-text scanned PDF');

  // ------------------------------------------------------------------
  // 8. PARTIAL NO-TEXT PAGES (MIXED VECTOR & SCANNED PAGES)
  // ------------------------------------------------------------------
  console.log('\n--- 8. PARTIAL NO-TEXT PAGES (MIXED DOCUMENTS) ---');

  const partialBuffer = loadFixture('partial-notext.pdf');
  const partialResult = await docxConversionService.convertPdfToDocx({
    source: partialBuffer,
    sourceFileName: 'partial-mixed.pdf',
    autoDownload: false
  });

  assert(partialResult.pageCount === 2, '8.1 Preserved total page count (2 pages) for mixed document');
  assert(partialResult.docxBlob.size > 1000, '8.2 Mixed document successfully compiled to DOCX without crashing');

  // ------------------------------------------------------------------
  // 9. ERROR CONDITIONS: CORRUPTED, PASSWORD, EMPTY
  // ------------------------------------------------------------------
  console.log('\n--- 9. ERROR CONDITIONS (CORRUPTED, PASSWORD, EMPTY) ---');

  // 9A: Corrupted PDF
  const corruptBuffer = loadFixture('corrupted.pdf');
  let corruptThrown = false;
  try {
    await docxConversionService.convertPdfToDocx({
      source: corruptBuffer,
      sourceFileName: 'corrupted.pdf',
      autoDownload: false
    });
  } catch (err) {
    corruptThrown = true;
    assert(err.code === DOCX_ERROR_CODES.PDF_CORRUPTED, `9.1 Corrupted PDF rejected with PDF_CORRUPTED: "${err.code}"`);
  }
  assert(corruptThrown, '9.2 Confirmed corrupted PDF rejection');

  // 9B: Password-protected PDF
  const pwdBuffer = loadFixture('password-protected.pdf');
  let pwdThrown = false;
  try {
    await docxConversionService.convertPdfToDocx({
      source: pwdBuffer,
      sourceFileName: 'protected.pdf',
      autoDownload: false
    });
  } catch (err) {
    pwdThrown = true;
    assert(err.code === DOCX_ERROR_CODES.PDF_PASSWORD_PROTECTED, `9.3 Password PDF rejected with PDF_PASSWORD_PROTECTED: "${err.code}"`);
  }
  assert(pwdThrown, '9.4 Confirmed password-protected PDF rejection');

  // 9C: Empty PDF (0 bytes)
  let emptyThrown = false;
  try {
    await docxConversionService.convertPdfToDocx({
      source: new ArrayBuffer(0),
      sourceFileName: 'empty.pdf',
      autoDownload: false
    });
  } catch (err) {
    emptyThrown = true;
    assert(err.code === DOCX_ERROR_CODES.PDF_INVALID_FILE, `9.5 Empty 0-byte PDF rejected with PDF_INVALID_FILE: "${err.code}"`);
  }
  assert(emptyThrown, '9.6 Confirmed empty buffer rejection');

  // ------------------------------------------------------------------
  // 10. DOCX OPENXML ZIP INTEGRITY & XML INSPECTION
  // ------------------------------------------------------------------
  console.log('\n--- 10. DOCX OPENXML ZIP INTEGRITY & XML INSPECTION ---');

  const multiPageBuffer = loadFixture('multi-page-text.pdf');
  const multiResult = await docxConversionService.convertPdfToDocx({
    source: multiPageBuffer,
    sourceFileName: 'multi-test.pdf',
    autoDownload: false
  });

  const docxZipBuffer = await multiResult.docxBlob.arrayBuffer();
  const zip = await JSZip.loadAsync(docxZipBuffer);

  // Check required OpenXML ZIP parts
  assert(zip.file('[Content_Types].xml') !== null, '10.1 DOCX ZIP contains [Content_Types].xml');
  assert(zip.file('_rels/.rels') !== null, '10.2 DOCX ZIP contains _rels/.rels');
  assert(zip.file('word/document.xml') !== null, '10.3 DOCX ZIP contains word/document.xml');

  // Inspect XML content of word/document.xml
  const docXml = await zip.file('word/document.xml').async('text');
  assert(docXml.includes('<w:document') && docXml.includes('</w:document>'), '10.4 word/document.xml contains valid XML root structure');
  assert(docXml.includes('<w:p'), '10.5 word/document.xml contains paragraph elements (<w:p>)');
  assert(docXml.includes('<w:br w:type="page"/>') || docXml.includes('w:type="page"'), '10.6 word/document.xml contains page breaks between pages');
  assert(docXml.includes('TRANG THU NGHIEM') && docXml.includes('Noi dung'), '10.7 word/document.xml contains actual extracted text content');

  // ------------------------------------------------------------------
  // 11. TASKMANAGER LIFECYCLE & CANCELLATION / STALE SUPPRESSION
  // ------------------------------------------------------------------
  console.log('\n--- 11. TASKMANAGER LIFECYCLE & STALE RESULT SUPPRESSION ---');

  let reportedProgressValues = [];
  const trackedResult = await docxConversionService.convertPdfToDocx({
    source: multiPageBuffer,
    sourceFileName: 'lifecycle-test.pdf',
    autoDownload: false,
    onProgress: (percent, msg) => {
      reportedProgressValues.push(percent);
    }
  });

  assert(reportedProgressValues.length >= 3, '11.1 Progress updates emitted continuously');
  assert(reportedProgressValues[reportedProgressValues.length - 1] === 100, '11.2 Final progress reached 100%');

  const trackedTask = taskManager.getTask(trackedResult.taskId);
  assert(trackedTask !== null && trackedTask.status.toLowerCase() === 'completed', '11.3 TaskManager record transitioned to COMPLETED');

  // Test Stale Result Suppression / Cancellation
  const cancelTaskPromise = docxConversionService.convertPdfToDocx({
    source: multiPageBuffer,
    sourceFileName: 'cancel-test.pdf',
    autoDownload: true
  });

  // Find newly created task and cancel immediately
  const tasks = taskManager.getAllTasks();
  const latestTask = tasks[tasks.length - 1];
  docxConversionService.cancelTask(latestTask.id);

  let cancelCaught = false;
  try {
    await cancelTaskPromise;
  } catch (err) {
    cancelCaught = true;
    assert(err.code === DOCX_ERROR_CODES.TASK_CANCELLED, `11.4 Cancelled task cleanly aborted with TASK_CANCELLED: "${err.code}"`);
  }
  assert(cancelCaught, '11.5 Cancellation prevented stale result delivery');

  // Test 11.6 & 11.7: Simulation of cancellation DURING Packer.toBlob() packing phase
  let packerCancelledCaught = false;
  let packerCancelTaskId = null;
  const packerCancelPromise = docxConversionService.convertPdfToDocx({
    source: multiPageBuffer,
    sourceFileName: 'packer-cancel-test.pdf',
    autoDownload: true,
    onProgress: (pct) => {
      // Trigger cancellation right when Word generation / Packer compression begins (progress >= 70%)
      if (pct >= 70 && packerCancelTaskId) {
        docxConversionService.cancelTask(packerCancelTaskId);
      }
    }
  });

  const allTasksNow = taskManager.getAllTasks();
  packerCancelTaskId = allTasksNow[allTasksNow.length - 1].id;

  try {
    await packerCancelPromise;
  } catch (err) {
    packerCancelledCaught = true;
    assert(err.code === DOCX_ERROR_CODES.TASK_CANCELLED, `11.6 Cancellation during Packer phase rejected cleanly with TASK_CANCELLED: "${err.code}"`);
  }
  assert(packerCancelledCaught, '11.7 Packer cancellation confirmed caught');
  const packerTaskRecord = taskManager.getTask(packerCancelTaskId);
  assert(packerTaskRecord.status === 'cancelled', '11.8 TaskManager preserved cancelled status (did NOT flip to completed)');
  assert(!packerTaskRecord.outputFile, '11.9 No stale output file associated with cancelled Packer task');

  // ------------------------------------------------------------------
  // 12. SOURCE BUFFER IMMUTABILITY & FILENAME SANITIZATION
  // ------------------------------------------------------------------
  console.log('\n--- 12. BUFFER IMMUTABILITY & FILENAME SANITIZATION ---');

  const originalBuffer = multiPageBuffer.slice(0);
  const testInput = multiPageBuffer.slice(0);

  const immutabilityResult = await docxConversionService.convertPdfToDocx({
    source: testInput,
    sourceFileName: 'Tài liệu !@#$%^&*() kiểm thử.pdf',
    autoDownload: false
  });

  // Verify byte-level equality of input buffer
  assert(testInput.byteLength === originalBuffer.byteLength, '12.1 Source buffer byteLength unchanged (not detached)');
  const inputBytes = new Uint8Array(testInput);
  const origBytes = new Uint8Array(originalBuffer);
  let bytesMatch = true;
  for (let i = 0; i < inputBytes.length; i++) {
    if (inputBytes[i] !== origBytes[i]) {
      bytesMatch = false;
      break;
    }
  }
  assert(bytesMatch, '12.2 Source buffer byte content identical before and after conversion (Immutability verified)');

  // Verify sanitized output filename
  assert(
    immutabilityResult.filename.endsWith('.docx') &&
    !immutabilityResult.filename.includes('!@#$%^&*()') &&
    immutabilityResult.filename.includes('_converted.docx'),
    `12.3 Dangerous characters sanitized in filename: "${immutabilityResult.filename}"`
  );

  console.log('\n======================================================================');
  console.log(`  WP-2.3.2 PDF TO WORD TEST SUITE: ALL ${passedTests}/${totalTests} TESTS PASSED!`);
  console.log('======================================================================\n');
}

runTests().catch(err => {
  console.error('\n❌ TEST SUITE FAILED:', err);
  process.exit(1);
});
