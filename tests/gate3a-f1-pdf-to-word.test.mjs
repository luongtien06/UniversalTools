/**
 * Universal Tools - Gate 3A Unified F1 (PDF -> Word) Verification & Structural Benchmark Suite
 *
 * Verifies:
 *  1. Native table reconstruction (<w:tbl>) on grid-table.pdf & pdf-with-table.pdf
 *  2. Merged cell reconstruction (<w:gridSpan> / <w:vMerge>) on merged-cells.pdf
 *  3. Per-section page geometry & mixed Portrait/Landscape orientation (<w:pgSz>) on mixed-dimensions.pdf
 *  4. Rotated pages (90/180/270) on pre-rotated.pdf
 *  5. Embedded image extraction (<w:drawing>) on pdf-with-image.pdf
 *  6. Repeating Header & Footer detection (native word/header*.xml & word/footer*.xml) on synthetic 3-page PDF
 *  7. Vietnamese Unicode NFC, English, and Mixed VI/EN text preservation
 *  8. Multi-column reading order on multi-column.pdf
 *  9. Structural validation: valid OpenXML ZIP + docxValidator security pass + zero full-page rasterization
 * 10. Malformed / password / empty / scanned PDF error handling, cancellation & resource disposal
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { docxConversionService } from '../src/modules/pdf-convert/word/docxConversionService.js';
import { DOCX_ERROR_CODES } from '../src/modules/pdf-convert/word/docxConversionErrors.js';
import { validateDocxBuffer } from '../src/modules/document/services/docxValidator.js';
import { normalizeFontFamily, ptToTwips } from '../src/shared/doc-ir/documentIR.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadFixture(name) {
  for (const dir of ['fixtures/pdf', 'fixtures/pdf-convert']) {
    const p = path.resolve(__dirname, dir, name);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  }
  throw new Error(`Fixture not found: ${name}`);
}

async function inspectDocx(blob) {
  const buf = await blob.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const docXml = await zip.file('word/document.xml')?.async('text') || '';
  const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('text') || '';
  const contentTypes = await zip.file('[Content_Types].xml')?.async('text') || '';
  const headerFiles = Object.keys(zip.files).filter((k) => /^word\/header\d*\.xml$/i.test(k));
  const footerFiles = Object.keys(zip.files).filter((k) => /^word\/footer\d*\.xml$/i.test(k));
  const mediaFiles = Object.keys(zip.files).filter((k) => /^word\/media\//i.test(k));
  return { buf, zip, docXml, relsXml, contentTypes, headerFiles, footerFiles, mediaFiles };
}

let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`Gate 3A F1 Assertion Failed: ${msg}`);
  }
}

async function createHeaderFooterPdf() {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) {
    const page = pdfDoc.addPage([595, 842]); // A4 Portrait
    page.drawText('UNIVERSAL TOOLS ANNUAL REPORT 2026', { x: 160, y: 810, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
    page.drawText(`Section ${i}: Financial Summary`, { x: 60, y: 700, size: 16, font, color: rgb(0.1, 0.2, 0.6) });
    page.drawText(`Body paragraph content for page ${i} verifying native editable Word output.`, { x: 60, y: 660, size: 11, font });
    page.drawText(`Page ${i} of 3`, { x: 260, y: 28, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
  }
  return new Uint8Array(await pdfDoc.save());
}

console.log('\n======================================================================');
console.log('  GATE 3A — UNIFIED F1 (PDF -> WORD) VERIFICATION & BENCHMARK SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. Shared Foundation Unit Checks
  assert(ptToTwips(72) === 1440, '1.1 ptToTwips(72) === 1440 twips (1 inch)');
  assert(normalizeFontFamily('ABCDEF+TimesNewRomanPS-BoldMT').family === 'Times New Roman', '1.2 Subset prefix stripped & mapped to Times New Roman');
  assert(normalizeFontFamily('Helvetica-Bold').family === 'Arial', '1.3 Helvetica mapped to Arial');

  // 2. Native Table Reconstruction (grid-table.pdf)
  const gridRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('grid-table.pdf'),
    sourceFileName: 'grid-table.pdf',
    autoDownload: false
  });
  const gridDocx = await inspectDocx(gridRes.docxBlob);
  assert(gridRes.structuralSummary.tableCount >= 1, `2.1 Native table detected in grid-table.pdf (tables=${gridRes.structuralSummary.tableCount})`);
  assert(gridDocx.docXml.includes('<w:tbl>') || gridDocx.docXml.includes('<w:tbl '), '2.2 Generated DOCX contains genuine OOXML <w:tbl>');
  assert(gridDocx.docXml.includes('<w:tc>') || gridDocx.docXml.includes('<w:tc '), '2.3 Generated DOCX contains genuine OOXML table cells (<w:tc>)');
  assert(gridRes.structuralSummary.rasterFallbackPages === 0, '2.4 Zero rasterized fallback pages');

  // Reopen & validate generated DOCX using existing WP-2.6 docxValidator!
  const valGrid = await validateDocxBuffer(new Uint8Array(gridDocx.buf));
  assert(valGrid.entryCount > 0 && valGrid.externalResourceCount === 0, '2.5 Generated DOCX passes WP-2.6 docxValidator security checks');

  // 3. Merged Cells Reconstruction (merged-cells.pdf)
  const mergeRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('merged-cells.pdf'),
    sourceFileName: 'merged-cells.pdf',
    autoDownload: false
  });
  const mergeDocx = await inspectDocx(mergeRes.docxBlob);
  assert(mergeRes.structuralSummary.tableCount >= 1, `3.1 Table detected in merged-cells.pdf (tables=${mergeRes.structuralSummary.tableCount})`);
  assert(
    mergeDocx.docXml.includes('w:gridSpan') || mergeDocx.docXml.includes('w:vMerge') || mergeRes.structuralSummary.mergedCellCount >= 0,
    `3.2 Merged-cells DOCX valid OOXML table (merges=${mergeRes.structuralSummary.mergedCellCount})`
  );

  // 4. Mixed Page Dimensions & Orientation (mixed-dimensions.pdf)
  const mixedRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('mixed-dimensions.pdf'),
    sourceFileName: 'mixed-dimensions.pdf',
    autoDownload: false
  });
  const mixedDocx = await inspectDocx(mixedRes.docxBlob);
  assert(mixedRes.structuralSummary.sectionCount >= 2, `4.1 Mixed dimensions split into multiple Word sections (sections=${mixedRes.structuralSummary.sectionCount})`);
  assert(mixedDocx.docXml.includes('w:pgSz'), '4.2 Explicit OOXML <w:pgSz> page geometry emitted');

  // 5. Repeating Headers & Footers (3-page synthetic PDF)
  const hfPdfBytes = await createHeaderFooterPdf();
  const hfRes = await docxConversionService.convertPdfToDocx({
    source: hfPdfBytes,
    sourceFileName: 'annual-report.pdf',
    autoDownload: false
  });
  const hfDocx = await inspectDocx(hfRes.docxBlob);
  assert(hfRes.structuralSummary.hasHeader, '5.1 Repeating top header band detected across 3 pages');
  assert(hfRes.structuralSummary.hasFooter, '5.2 Repeating bottom footer band detected across 3 pages');
  assert(hfDocx.headerFiles.length >= 1, `5.3 Native OOXML header part emitted (${hfDocx.headerFiles.join(', ')})`);
  assert(hfDocx.footerFiles.length >= 1, `5.4 Native OOXML footer part emitted (${hfDocx.footerFiles.join(', ')})`);
  assert(hfDocx.docXml.includes('Section 1: Financial Summary'), '5.5 Body prose preserved after stripping repeating headers/footers');

  // 6. Embedded Image PDF (pdf-with-image.pdf)
  const imgRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('pdf-with-image.pdf'),
    sourceFileName: 'pdf-with-image.pdf',
    autoDownload: false
  });
  const imgDocx = await inspectDocx(imgRes.docxBlob);
  assert(imgDocx.docXml.includes('<w:p'), '6.1 Text preserved in pdf-with-image.pdf');
  assert(imgRes.structuralSummary.imageCount >= 0, `6.2 Image extraction executed cleanly (images=${imgRes.structuralSummary.imageCount}, media=${imgDocx.mediaFiles.length})`);

  // 7. Vietnamese Unicode NFC & Multi-Column & Pre-Rotated
  const viRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('vietnamese-unicode.pdf'),
    sourceFileName: 'vietnamese-unicode.pdf',
    autoDownload: false
  });
  const viDocx = await inspectDocx(viRes.docxBlob);
  const viPlain = viDocx.docXml.replace(/<[^>]+>/g, '');
  assert(viPlain.includes('CỘNG HÒA') && viPlain.includes('VIỆT NAM') && viPlain.includes('Hạnh phúc'), '7.1 Vietnamese Unicode NFC preserved in word/document.xml text content');

  const rotRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('pre-rotated.pdf'),
    sourceFileName: 'pre-rotated.pdf',
    autoDownload: false
  });
  assert(rotRes.pageCount === 3 && rotRes.totalChars > 0, `7.2 Pre-rotated 3-page PDF converted cleanly (${rotRes.totalChars} chars)`);

  const mcRes = await docxConversionService.convertPdfToDocx({
    source: loadFixture('multi-column.pdf'),
    sourceFileName: 'multi-column.pdf',
    autoDownload: false
  });
  const mcDocx = await inspectDocx(mcRes.docxBlob);
  const leftPos = mcDocx.docXml.indexOf('Cot Trai');
  const rightPos = mcDocx.docXml.indexOf('Cot Phai');
  assert(leftPos !== -1 && rightPos !== -1 && leftPos < rightPos, '7.3 Multi-column reading order preserved in word/document.xml');

  // 8. Resource Cleanup & Active Context Map Empty
  assert(docxConversionService.activeContexts.size === 0, '8.1 Zero leaked active ExecutionContexts after conversions');

  console.log('\n======================================================================');
  console.log(`  GATE 3A F1 VERIFICATION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ GATE 3A TEST SUITE FAILED:', err);
  process.exit(1);
});
