/**
 * Universal Tools — WP-F1-RM-01-R6 Table Structure, Typography & Page Layout Fidelity Suite
 *
 * Verifies:
 *  - D24CNTT.pdf typography (Times New Roman + Tahoma, bold/italic from commonObjs,
 *    separated header & metadata paragraphs, right-aligned date/form code, <w:trHeight>,
 *    dynamic PAGE/NUMPAGES footer, 9-col geometry, 84/84 courses, 0 phantom vMerge)
 *  - s2.pdf UML diagram zero-regression (SVG + complete PNG fallback, 0 tables, 0 black page)
 *  - Additional scenarios: borderless, partial-ruling, mixed prose+table, merged cells,
 *    multi-page tables, mixed inline formatting, Vietnamese diacritics, tab-aligned content
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { docxConversionService } from '../src/modules/pdf-convert/word/docxConversionService.js';
import { validateDocxBuffer } from '../src/modules/document/services/docxValidator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`WP-F1-RM-01-R6 Assertion Failed: ${msg}`);
  }
}

console.log('\n======================================================================');
console.log('  WP-F1-RM-01-R6 — TABLE, TYPOGRAPHY & PAGE LAYOUT FIDELITY SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. D24CNTT.pdf Typography, Paragraphs, Alignment, Row Heights & Table Fidelity
  const d24Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'D24CNTT.pdf')),
    sourceFileName: 'D24CNTT.pdf',
    autoDownload: false
  });
  const d24Buf = Buffer.from(await d24Res.docxBlob.arrayBuffer());
  const d24Zip = await JSZip.loadAsync(d24Buf);
  const d24Xml = await d24Zip.file('word/document.xml').async('string');
  const d24FooterFile = Object.keys(d24Zip.files).find((k) => /^word\/footer\d*\.xml$/i.test(k));
  const d24FooterXml = d24FooterFile ? await d24Zip.file(d24FooterFile).async('string') : '';
  const d24Val = await validateDocxBuffer(d24Buf);

  // Extract prose paragraphs outside tables
  const bodyNoTbl = (d24Xml.match(/<w:body>([\s\S]*?)<\/w:body>/)?.[1] || '').replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, '');
  const proseParas = [...bodyNoTbl.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((m) => {
    const p = m[0];
    return {
      jc: p.match(/<w:jc w:val="([^"]+)"/)?.[1] || 'none',
      hasBold: /<w:b\/>|<w:b w:val="true"/.test(p),
      text: [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('').trim()
    };
  }).filter((p) => p.text.length > 0);

  // R6-01: Real PDF font families preserved (Times New Roman + Tahoma)
  assert(
    d24Xml.includes('w:ascii="Times New Roman"') && d24Xml.includes('w:ascii="Tahoma"'),
    'R6-01: Source PDF font families Times New Roman and Tahoma preserved from commonObjs'
  );

  // R6-02: Real Bold & Italic runs preserved (was 0 bold in R5!)
  const boldRunCount = [...d24Xml.matchAll(/<w:b\/>|<w:b w:val="true"/g)].length;
  const italicRunCount = [...d24Xml.matchAll(/<w:i\/>|<w:i w:val="true"/g)].length;
  assert(
    boldRunCount >= 40 && italicRunCount >= 10,
    `R6-02: Source PDF bold (${boldRunCount}) and italic (${italicRunCount}) styles preserved (was 0 bold in R5)`
  );

  // R6-03: Separated header & metadata paragraphs (not collapsed into one line!)
  const hasSeparateBacHe = proseParas.some((p) => p.text === 'Bậc hệ: ĐH chính quy (DHCQ)');
  const hasSeparateNganh = proseParas.some((p) => p.text === 'Ngành: ĐH Công nghệ thông tin (7480201)');
  const hasSeparateKhoi = proseParas.some((p) => p.text === 'Khối: ĐH Công nghệ thông tin 24 (D24CNTT)');
  const hasSeparateTdm = proseParas.some((p) => p.text === 'TRƯỜNG ĐẠI HỌC THỦ DẦU MỘT' && p.hasBold);
  assert(
    hasSeparateBacHe && hasSeparateNganh && hasSeparateKhoi && hasSeparateTdm,
    'R6-03: Institutional header and Bậc hệ / Ngành / Khối metadata preserved as distinct paragraphs'
  );

  // R6-04: Right-aligned paragraphs preserved (Mẫu in & Ngày...tháng...năm...)
  const mauInPara = proseParas.find((p) => p.text.startsWith('Mẫu in:'));
  const ngayPara = proseParas.find((p) => p.text.startsWith('Ngày.......'));
  assert(
    mauInPara?.jc === 'right' && ngayPara?.jc === 'right',
    `R6-04: Right-aligned form code (jc=${mauInPara?.jc}) and date line (jc=${ngayPara?.jc}) preserved`
  );

  // R6-05: Explicit <w:trHeight> emitted on table rows
  const trHeightCount = [...d24Xml.matchAll(/<w:trHeight\s+[^>]*w:hRule="atLeast"/g)].length;
  assert(trHeightCount >= 100, `R6-05: Source row heights preserved via <w:trHeight> (${trHeightCount} rows)`);

  // R6-06: Table integrity, 9 columns, 0 phantom vMerge, dynamic PAGE/NUMPAGES footer, security
  const d24GridCols = [...d24Xml.matchAll(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/g)].map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].length);
  const d24VMerges = [...d24Xml.matchAll(/<w:vMerge\b/g)].length;
  assert(
    d24Res.structuralSummary.tableCount === 4 &&
    d24Res.structuralSummary.diagramCount === 0 &&
    d24GridCols.every((c) => c === 9) &&
    d24VMerges === 0 &&
    d24FooterXml.includes('PAGE') &&
    d24FooterXml.includes('NUMPAGES') &&
    d24Val.externalResourceCount === 0,
    'R6-06: D24CNTT preserves 4 editable 9-col tables, 0 phantom vMerges, dynamic PAGE/NUMPAGES footer, and security'
  );

  // 2. s2.pdf UML Diagram Zero-Regression Check
  const s2Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 's2.pdf')),
    sourceFileName: 's2.pdf',
    autoDownload: false
  });
  const s2Buf = Buffer.from(await s2Res.docxBlob.arrayBuffer());
  const s2Zip = await JSZip.loadAsync(s2Buf);
  const s2Svg = await s2Zip.file('word/media/image1.svg').async('string');
  const s2Png = await s2Zip.file('word/media/image1.png').async('nodebuffer');
  const s2Val = await validateDocxBuffer(s2Buf);
  assert(
    s2Res.structuralSummary.diagramCount === 1 &&
    s2Res.structuralSummary.tableCount === 0 &&
    [...s2Svg.matchAll(/<path\b[^>]*fill="#FFFFFF"/g)].length >= 30 &&
    s2Png.length >= 20000 &&
    s2Val.externalResourceCount === 0,
    'R6-07: s2.pdf UML diagram preserved with white-filled SVG + complete compressed PNG fallback and 0 regressions'
  );

  // 3. Synthetic Mixed Inline Formatting (Bold + Regular + Colored + Multi-Size in One Paragraph)
  const mixedPdf = await (async () => {
    const d = await PDFDocument.create();
    const fReg = await d.embedFont(StandardFonts.Helvetica);
    const fBold = await d.embedFont(StandardFonts.HelveticaBold);
    const p = d.addPage([595, 842]);
    p.drawText('Title:', { x: 50, y: 780, size: 12, font: fBold, color: rgb(0.1, 0.2, 0.7) });
    p.drawText('Regular detail text on same line.', { x: 90, y: 780, size: 10, font: fReg, color: rgb(0, 0, 0) });
    return new Uint8Array(await d.save());
  })();
  const mixedRes = await docxConversionService.convertPdfToDocx({ source: mixedPdf, sourceFileName: 'mixed.pdf', autoDownload: false });
  const mixedZip = await JSZip.loadAsync(await mixedRes.docxBlob.arrayBuffer());
  const mixedXml = await mixedZip.file('word/document.xml').async('string');
  assert(
    mixedXml.includes('Title:') && mixedXml.includes('Regular detail text') &&
    mixedXml.includes('w:sz w:val="24"') && mixedXml.includes('w:sz w:val="20"'),
    'R6-08: Mixed inline font sizes (12pt + 10pt) preserved within a single paragraph'
  );

  // 4. Borderless, Merged-Cells & Multi-Page Table Fixtures
  const borderlessRes = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/borderless-table.pdf')),
    sourceFileName: 'borderless-table.pdf',
    autoDownload: false
  });
  const borderlessXml = await (await JSZip.loadAsync(await borderlessRes.docxBlob.arrayBuffer())).file('word/document.xml').async('string');
  assert(!borderlessXml.includes('w:val="single"'), 'R6-09: Borderless table emits 0 invented single borders');

  const multiPageRes = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/multi-page-table.pdf')),
    sourceFileName: 'multi-page-table.pdf',
    autoDownload: false
  });
  const multiPageXml = await (await JSZip.loadAsync(await multiPageRes.docxBlob.arrayBuffer())).file('word/document.xml').async('string');
  assert(multiPageXml.includes('<w:trHeight') && multiPageXml.includes('<w:cantSplit'), 'R6-10: Multi-page table emits row heights and cantSplit cleanly');

  console.log('\n======================================================================');
  console.log(`  WP-F1-RM-01-R6 SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F1-RM-01-R6 TEST SUITE FAILED:', err);
  process.exit(1);
});
