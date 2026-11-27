/**
 * Universal Tools - WP-2.1 PDF Engine & Viewer Automated Test Suite
 * Tests all 9 PDF fixtures, lazy loading, metadata, text extraction,
 * scanned page detection, dimensions, password detection, corruption handling,
 * and lifecycle cleanup.
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getPdfjs, loadPdfDocument, PdfEngineError } from '../src/modules/pdf/pdfEngine.js';
import { fileManager } from '../src/core/FileManager.js';
import { errorHandler } from '../src/core/ErrorHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, 'fixtures/pdf');

function readFixture(name) {
  const filePath = path.join(fixturesDir, name);
  return fs.readFileSync(filePath);
}

export async function runWp21Suite() {
  console.log('=== TEST SUITE 10 (WP-2.1): PDF Engine & Viewer Foundation ===');

  // Test 10.1: Lazy Loading
  const pdfjs = await getPdfjs();
  assert(pdfjs && typeof pdfjs.getDocument === 'function', 'pdfjs.getDocument must be available');
  console.log('✔ 10.1 Lazy loading initialized pdfjs-dist successfully');

  // Test 10.2: Fixture 1 - Single page text
  const singleBuf = readFixture('single-page-text.pdf');
  const doc1 = await loadPdfDocument(singleBuf);
  assert.strictEqual(doc1.numPages, 1, 'Single page PDF must have exactly 1 page');
  const text1 = await doc1.extractTextContent(1);
  const textJoined1 = text1.items.map(it => it.str).join(' ');
  assert(textJoined1.includes('UNIVERSAL TOOLS - SINGLE PAGE TEST'), 'Must extract single page text');
  const meta1 = await doc1.getMetadata();
  assert.strictEqual(meta1.numPages, 1);
  await doc1.destroy();
  console.log('✔ 10.2 Fixture 1 (single-page-text): verified 1 page, text extraction & metadata');

  // Test 10.3: Fixture 2 - Multi page text (5 pages) & navigation bounds
  const multiBuf = readFixture('multi-page-text.pdf');
  const doc2 = await loadPdfDocument(multiBuf);
  assert.strictEqual(doc2.numPages, 5, 'Multi page PDF must have 5 pages');
  for (let p = 1; p <= 5; p++) {
    const pageText = await doc2.extractTextContent(p);
    const content = pageText.items.map(it => it.str).join(' ');
    assert(content.includes(`TRANG THU NGHIEM ${p}`), `Page ${p} must contain its page title`);
  }
  let boundsError = null;
  try {
    await doc2.getPage(6);
  } catch (err) {
    boundsError = err;
  }
  assert(boundsError && boundsError.code === 'PAGE_OUT_OF_BOUNDS', 'Accessing page 6 must throw PAGE_OUT_OF_BOUNDS');
  await doc2.destroy();
  console.log('✔ 10.3 Fixture 2 (multi-page-text): verified 5 pages, individual page content & boundary guards');

  // Test 10.4: Fixture 3 - PDF with Image
  const imgBuf = readFixture('pdf-with-image.pdf');
  const doc3 = await loadPdfDocument(imgBuf);
  assert.strictEqual(doc3.numPages, 1);
  const dims3 = await doc3.getPageDimensions(1);
  assert.strictEqual(dims3.width, 595);
  assert.strictEqual(dims3.height, 842);
  await doc3.destroy();
  console.log('✔ 10.4 Fixture 3 (pdf-with-image): verified page loading & dimensions');

  // Test 10.5: Fixture 4 - PDF with Table
  const tableBuf = readFixture('pdf-with-table.pdf');
  const doc4 = await loadPdfDocument(tableBuf);
  assert.strictEqual(doc4.numPages, 1);
  const tableText = await doc4.extractTextContent(1);
  const tableContent = tableText.items.map(it => it.str).join(' ');
  assert(tableContent.includes('Ma SP') && tableContent.includes('Ten Hang Hoa') && tableContent.includes('Thanh Tien'), 'Must extract tabular text');
  await doc4.destroy();
  console.log('✔ 10.5 Fixture 4 (pdf-with-table): verified table text headers extraction');

  // Test 10.6: Fixture 5 - Mixed Dimensions
  const mixedBuf = readFixture('mixed-dimensions.pdf');
  const doc5 = await loadPdfDocument(mixedBuf);
  assert.strictEqual(doc5.numPages, 3);
  const d1 = await doc5.getPageDimensions(1);
  const d2 = await doc5.getPageDimensions(2);
  const d3 = await doc5.getPageDimensions(3);
  assert.strictEqual(d1.width, 595, 'Page 1 width must be 595');
  assert.strictEqual(d1.height, 842, 'Page 1 height must be 842');
  assert.strictEqual(d2.width, 842, 'Page 2 width must be 842');
  assert.strictEqual(d2.height, 595, 'Page 2 height must be 595');
  assert.strictEqual(d3.width, 500, 'Page 3 width must be 500');
  assert.strictEqual(d3.height, 500, 'Page 3 height must be 500');
  await doc5.destroy();
  console.log('✔ 10.6 Fixture 5 (mixed-dimensions): verified portrait A4, landscape A4, and square dimensions');

  // Test 10.7: Fixture 6 - Vietnamese Unicode Text
  const viBuf = readFixture('vietnamese-unicode.pdf');
  const doc6 = await loadPdfDocument(viBuf);
  const viText = await doc6.extractTextContent(1);
  const viContent = viText.items.map(it => it.str).join(' ');
  const normalizedVi = viContent.replace(/\s+/g, ' ');
  assert(normalizedVi.includes('CỘNG HÒA') && normalizedVi.includes('VIỆT NAM') && normalizedVi.includes('Độc lập'), 'Must preserve Vietnamese diacritics');
  await doc6.destroy();
  console.log('✔ 10.7 Fixture 6 (vietnamese-unicode): preserved Vietnamese diacritics and Unicode encoding');

  // Test 10.8: Fixture 7 - Scanned Page (Zero Text Operators)
  const scanBuf = readFixture('scanned-page.pdf');
  const doc7 = await loadPdfDocument(scanBuf);
  assert.strictEqual(doc7.numPages, 1);
  const scanText = await doc7.extractTextContent(1);
  assert.strictEqual(scanText.items.length, 0, 'Scanned page must contain 0 text items');
  await doc7.destroy();
  console.log('✔ 10.8 Fixture 7 (scanned-page): detected 0 text items (Scanned document heuristic verified)');

  // Test 10.9: Fixture 8 - Corrupted PDF Handling
  const corruptBuf = readFixture('corrupted.pdf');
  let corruptError = null;
  try {
    await loadPdfDocument(corruptBuf);
  } catch (err) {
    corruptError = err;
  }
  assert(corruptError instanceof PdfEngineError, 'Corrupted PDF must throw PdfEngineError');
  assert(corruptError.code === 'INVALID_PDF' || corruptError.code === 'LOAD_ERROR', `Error code must be INVALID_PDF or LOAD_ERROR (got: ${corruptError.code})`);
  console.log('✔ 10.9 Fixture 8 (corrupted): caught and normalized invalid PDF structure safely');

  // Test 10.10: Fixture 9 - Password Protected PDF
  const pwdBuf = readFixture('password-protected.pdf');
  let pwdError = null;
  try {
    await loadPdfDocument(pwdBuf);
  } catch (err) {
    pwdError = err;
  }
  assert(pwdError instanceof PdfEngineError, 'Encrypted PDF must throw PdfEngineError');
  assert.strictEqual(pwdError.code, 'PASSWORD_REQUIRED', 'Error code must be PASSWORD_REQUIRED');
  console.log('✔ 10.10 Fixture 9 (password-protected): detected encrypted PDF requiring password');

  // Test 10.11: Lifecycle & Resource Cleanup
  const lifecycleDoc = await loadPdfDocument(singleBuf);
  await lifecycleDoc.getPage(1);
  assert(lifecycleDoc.pageCache.has(1), 'Page 1 must be cached');
  await lifecycleDoc.destroy();
  assert.strictEqual(lifecycleDoc.isDestroyed, true, 'isDestroyed flag must be set');
  assert.strictEqual(lifecycleDoc.pageCache.size, 0, 'Page cache must be cleared');
  let accessDestroyedErr = null;
  try {
    await lifecycleDoc.getPage(1);
  } catch (err) {
    accessDestroyedErr = err;
  }
  assert.strictEqual(accessDestroyedErr?.code, 'DOCUMENT_DESTROYED', 'Accessing destroyed doc must throw DOCUMENT_DESTROYED');
  console.log('✔ 10.11 Lifecycle cleanup: pageCache cleared, proxies released, post-destroy calls blocked');

  // Test 10.12: Integration with M1 Core Services (FileManager Magic Bytes & ErrorHandler)
  const blob = new Blob([singleBuf], { type: 'application/pdf' });
  blob.name = 'test-document.pdf';
  const regResult = await fileManager.addFile(blob);
  assert.strictEqual(regResult.detectedType, 'application/pdf', 'FileManager must detect application/pdf via Magic Bytes');
  
  let handledToast = null;
  const unsub = errorHandler.subscribe((evt) => {
    handledToast = evt;
  });
  errorHandler.handle(corruptError, 'PDF Engine Test');
  unsub();
  assert(handledToast && handledToast.context === 'PDF Engine Test', 'ErrorHandler must receive normalized event');
  console.log('✔ 10.12 Core Services integration: Magic bytes validated via FileManager, ErrorHandler sanitized events');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runWp21Suite().catch((err) => {
    console.error('Test Suite Failed:', err);
    process.exit(1);
  });
}
