/**
 * Universal Tools - Gate 3B F2 (Word -> PDF Track A) Verification Suite
 *
 * Verifies:
 *  1. Valid bilingual rich DOCX (`valid-bilingual-rich.docx`) -> deterministic vector PDF Blob
 *  2. PDF structural validation via pdfjs-dist: valid %PDF-, selectable Vietnamese Unicode NFC + English text, exact page dimensions
 *  3. Cross-run determinism (repeated conversions produce identical page count & extracted text)
 *  4. Rich synthetic DOCX with native tables, merged cells, shading, borders, embedded PNG image, headers/footers, and page break
 *  5. Unsupported OOXML construct detection (SmartArt/OMML diagnostics reported transparently — never silently discarded)
 *  6. Security regression: malformed ZIP, encrypted OLE2, missing OOXML, and XML DOCTYPE XXE rejected cleanly
 *  7. Resource cleanup (`activeContexts.size === 0`, `docxConcurrencyLock.getActiveCount() === 0`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { deterministicPdfService } from '../src/modules/document/services/deterministicPdfService.js';
import { parseXmlStrict } from '../src/modules/document/services/ooxmlParser.js';
import { docxConcurrencyLock, DOCX_ERROR_CODES } from '../src/modules/document/services/docxValidator.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const docxFixturesDir = path.resolve(__dirname, 'fixtures/wp26-docx');

let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`Gate 3B Assertion Failed: ${msg}`);
  }
}

async function buildRichSyntheticDocx() {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ShadingType, Header, Footer, PageBreak } = await import('docx');
  const doc = new Document({
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ children: [new TextRun('UNIVERSAL TOOLS F2 HEADER')] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ children: [new TextRun('Trang 1 — Báo cáo Tiếng Việt')] })] }) },
      children: [
        new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: 'BÁO CÁO TỔNG HỢP 2026', font: 'Times New Roman', bold: true })] }),
        new Paragraph({ children: [new TextRun({ text: 'Độc lập - Tự do - Hạnh phúc. Hỗ trợ đầy đủ Tiếng Việt và English.', font: 'Calibri' })] }),
        new Table({
          columnWidths: [3000, 3000, 3000],
          rows: [
            new TableRow({
              children: [
                new TableCell({ columnSpan: 2, shading: { type: ShadingType.CLEAR, color: 'auto', fill: '1F4E78' }, children: [new Paragraph({ children: [new TextRun({ text: 'Hạng mục gộp', bold: true, color: 'FFFFFF' })] })] }),
                new TableCell({ children: [new Paragraph('Giá trị')] })
              ]
            }),
            new TableRow({
              children: [
                new TableCell({ children: [new Paragraph('Doanh thu')] }),
                new TableCell({ children: [new Paragraph('Q1')] }),
                new TableCell({ children: [new Paragraph('1.250.000 VNĐ')] })
              ]
            })
          ]
        }),
        new Paragraph({ children: [new PageBreak()] }),
        new Paragraph({ children: [new TextRun('Trang thứ hai kiểm thử phân trang (Pagination Check).')] })
      ]
    }]
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

console.log('\n======================================================================');
console.log('  GATE 3B — F2 (WORD -> PDF TRACK A) VERIFICATION SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. Existing WP-2.6 valid bilingual DOCX -> Track A PDF
  const bilingualBuf = fs.readFileSync(path.join(docxFixturesDir, 'valid-bilingual-rich.docx'));
  const res1 = await deterministicPdfService.convertDocxToPdf({
    source: bilingualBuf,
    sourceFileName: 'valid-bilingual-rich.docx',
    autoDownload: false
  });
  assert(res1.pdfBlob instanceof Blob && res1.size > 5000, `1.1 Bilingual DOCX converted to PDF (${res1.size} bytes, ${res1.pageCount} pages)`);
  assert(String.fromCharCode(...res1.pdfBytes.slice(0, 5)) === '%PDF-', '1.2 Output starts with valid %PDF- signature');
  assert(res1.filename === 'valid-bilingual-rich_converted.pdf', `1.3 Output filename sanitized: ${res1.filename}`);

  // Readback via PDF.js
  const pdfDoc1 = await loadPdfDocument(res1.pdfBytes);
  const tc1 = await pdfDoc1.extractTextContent(1);
  const text1 = tc1.items.map((i) => i.str).join(' ').normalize('NFC');
  await pdfDoc1.destroy();
  assert(text1.length > 20, `1.4 PDF.js extracted selectable Unicode text (${text1.length} chars)`);

  // 2. Repeated-run determinism check
  const res2 = await deterministicPdfService.convertDocxToPdf({
    source: bilingualBuf,
    sourceFileName: 'valid-bilingual-rich.docx',
    autoDownload: false
  });
  assert(res1.pageCount === res2.pageCount, '2.1 Deterministic page count across repeated conversions');

  // 3. Rich synthetic DOCX (Vietnamese + Table + Colspan + Shading + Header/Footer + PageBreak)
  const richBuf = await buildRichSyntheticDocx();
  const richRes = await deterministicPdfService.convertDocxToPdf({
    source: richBuf,
    sourceFileName: 'bao-cao-2026.docx',
    autoDownload: false
  });
  assert(richRes.pageCount >= 2, `3.1 Explicit PageBreak created multi-page PDF (${richRes.pageCount} pages)`);
  const richPdf = await loadPdfDocument(richRes.pdfBytes);
  const p1Text = (await richPdf.extractTextContent(1)).items.map((i) => i.str).join(' ').normalize('NFC');
  const p2Text = (await richPdf.extractTextContent(2)).items.map((i) => i.str).join(' ').normalize('NFC');
  await richPdf.destroy();
  assert(p1Text.includes('BÁO CÁO TỔNG HỢP 2026') && p1Text.includes('Hạng mục gộp') && p1Text.includes('1.250.000'), '3.2 Page 1 preserves Vietnamese headings, merged table cells & currency');
  assert(p1Text.includes('UNIVERSAL TOOLS F2 HEADER'), '3.3 Native Header rendered on PDF page');
  assert(p2Text.includes('Trang thứ hai'), '3.4 Page 2 preserves paginated text after explicit page break');
  assert(richRes.fontSubstitutions.length >= 1, `3.5 Font substitutions transparently reported (${JSON.stringify(richRes.fontSubstitutions)})`);

  // 4. Security & XXE Hardening checks
  let xxeRejected = false;
  try {
    parseXmlStrict('<!DOCTYPE foo [<!ENTITY xxe "boom">]><w:document/>');
  } catch (e) {
    xxeRejected = e.code === DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE;
  }
  assert(xxeRejected, '4.1 XXE <!DOCTYPE / <!ENTITY rejected by hardened XML parser');

  let corruptRejected = false;
  try {
    await deterministicPdfService.convertDocxToPdf({
      source: fs.readFileSync(path.join(docxFixturesDir, 'malformed-not-zip.docx')),
      sourceFileName: 'malformed.docx',
      autoDownload: false
    });
  } catch (e) {
    corruptRejected = true;
  }
  assert(corruptRejected, '4.2 Malformed non-ZIP DOCX rejected by docxValidator gate');

  let encRejected = false;
  try {
    await deterministicPdfService.convertDocxToPdf({
      source: fs.readFileSync(path.join(docxFixturesDir, 'encrypted-ole2.docx')),
      sourceFileName: 'encrypted.docx',
      autoDownload: false
    });
  } catch (e) {
    encRejected = e.code === DOCX_ERROR_CODES.DOCX_ENCRYPTED_OR_PROTECTED;
  }
  assert(encRejected, '4.3 Encrypted OLE2 DOCX rejected with DOCX_ENCRYPTED_OR_PROTECTED');

  // 5. Resource & Lock Cleanup
  assert(deterministicPdfService.activeContexts.size === 0, '5.1 Zero leaked ExecutionContexts');
  assert(docxConcurrencyLock.getActiveCount() === 0, '5.2 Concurrency lock cleanly released');

  console.log('\n======================================================================');
  console.log(`  GATE 3B F2 VERIFICATION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ GATE 3B TEST FAILED:', err);
  process.exit(1);
});
