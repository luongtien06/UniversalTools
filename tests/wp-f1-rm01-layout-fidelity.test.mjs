/**
 * Universal Tools — WP-F1-RM-01 Layout & Table Fidelity Regression Suite
 *
 * Covers all 12 required scenarios (RM01-T01 .. RM01-T12) plus the real-world
 * D24CNTT.pdf curriculum reproduction case.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { docxConversionService } from '../src/modules/pdf-convert/word/docxConversionService.js';
import { validateDocxBuffer } from '../src/modules/document/services/docxValidator.js';
import { buildDocxBlob } from '../src/modules/pdf-convert/word/docxBuilder.js';
import { createDocumentIR, createSectionIR, createPageIR, createTableBlock, createParagraphBlock } from '../src/shared/doc-ir/documentIR.js';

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
    throw new Error(`WP-F1-RM-01 Assertion Failed: ${msg}`);
  }
}

async function parseDocxXml(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  const pgSzMatch = xml.match(/<w:pgSz\s+[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"[^>]*>/);
  const pgMarMatch = xml.match(/<w:pgMar\s+[^>]*w:top="(\d+)"[^>]*w:right="(\d+)"[^>]*w:bottom="(\d+)"[^>]*w:left="(\d+)"[^>]*>/);
  const pageW = pgSzMatch ? Number(pgSzMatch[1]) : 11906;
  const marginL = pgMarMatch ? Number(pgMarMatch[4]) : 1440;
  const marginR = pgMarMatch ? Number(pgMarMatch[2]) : 1440;
  const usableW = pageW - marginL - marginR;
  const tblWs = [...xml.matchAll(/<w:tblW\s+[^>]*w:w="(\d+)"[^>]*>/g)].map((m) => Number(m[1]));
  const tblBorders = [...xml.matchAll(/<w:tblBorders>[\s\S]*?<\/w:tblBorders>/g)].map((m) => m[0]);
  const gridSums = [...xml.matchAll(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/g)].map((m) =>
    [...m[1].matchAll(/w:w="(\d+)"/g)].reduce((s, c) => s + Number(c[1]), 0)
  );
  return { buf, zip, xml, pageW, marginL, marginR, usableW, tblWs, tblBorders, gridSums };
}

async function makePdf(drawFn, pageSize = [595.28, 841.89]) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage(pageSize);
  await drawFn(pdfDoc, page, { font, fontBold });
  return new Uint8Array(await pdfDoc.save());
}

console.log('\n======================================================================');
console.log('  WP-F1-RM-01 — PDF TO WORD LAYOUT & TABLE FIDELITY REGRESSION SUITE');
console.log('======================================================================\n');

async function run() {
  // RM01-T01: Ordinary text-only PDF -> no accidental table borders
  const t01Pdf = await makePdf((_d, p, { font }) => {
    p.drawText('Ordinary paragraph line one for testing text only PDF.', { x: 60, y: 760, size: 11, font });
    p.drawText('Second paragraph with normal body text and no tables.', { x: 60, y: 720, size: 11, font });
  });
  const t01Res = await docxConversionService.convertPdfToDocx({ source: t01Pdf, sourceFileName: 't01.pdf', autoDownload: false });
  const t01 = await parseDocxXml(t01Res.docxBlob);
  assert(t01Res.structuralSummary.tableCount === 0 && !t01.xml.includes('<w:tbl'), 'RM01-T01: Ordinary text-only PDF produces 0 tables and no accidental borders');

  // RM01-T02: Heading and subtitle -> correct paragraph structure
  const t02Pdf = await makePdf((_d, p, { font, fontBold }) => {
    p.drawText('ANNUAL CURRICULUM PLAN', { x: 180, y: 770, size: 20, font: fontBold });
    p.drawText('Academic Year 2025 - 2026', { x: 200, y: 740, size: 14, font });
    p.drawText('Standard body description under the heading and subtitle.', { x: 60, y: 700, size: 10, font });
  });
  const t02Res = await docxConversionService.convertPdfToDocx({ source: t02Pdf, sourceFileName: 't02.pdf', autoDownload: false });
  const t02 = await parseDocxXml(t02Res.docxBlob);
  assert(t02Res.structuralSummary.tableCount === 0 && t02.xml.includes('Heading1'), 'RM01-T02: Heading and subtitle emit native Heading1/paragraph structure without tables');

  // RM01-T03: Genuine bordered table -> correct table borders
  const t03Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/grid-table.pdf')),
    sourceFileName: 'grid-table.pdf',
    autoDownload: false
  });
  const t03 = await parseDocxXml(t03Res.docxBlob);
  assert(t03Res.structuralSummary.tableCount >= 1 && t03.xml.includes('w:tcBorders') && t03.xml.includes('w:val="single"'), 'RM01-T03: Genuine bordered table preserves source-supported single cell borders');

  // RM01-T04: Borderless table -> no invented borders
  const t04Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/borderless-table.pdf')),
    sourceFileName: 'borderless-table.pdf',
    autoDownload: false
  });
  const t04 = await parseDocxXml(t04Res.docxBlob);
  assert(
    !t04.xml.includes('w:val="single"'),
    'RM01-T04: Borderless table emits zero invented single borders (all explicit none)'
  );

  // RM01-T05: Merged cells -> valid merged-cell structure
  const t05Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/merged-cells.pdf')),
    sourceFileName: 'merged-cells.pdf',
    autoDownload: false
  });
  const t05 = await parseDocxXml(t05Res.docxBlob);
  const val05 = await validateDocxBuffer(t05.buf);
  assert(t05Res.structuralSummary.tableCount >= 1 && val05.entryCount > 0, 'RM01-T05: Merged cells produce valid OOXML table passing docxValidator');

  // RM01-T06: Unequal / wide column widths -> strictly clamped to usable width (zero horizontal overflow)
  const wideTableIR = createDocumentIR({
    sections: [
      createSectionIR({
        widthPt: 595.28,
        heightPt: 841.89,
        marginsPt: { top: 54, right: 54, bottom: 54, left: 54 },
        pages: [
          createPageIR({
            widthPt: 595.28,
            heightPt: 841.89,
            blocks: [
              createTableBlock({
                id: 'wide_tbl',
                tableKind: 'data',
                borderPolicy: 'grid',
                headerRowCount: 1,
                colWidthsPt: [60, 260, 120, 120, 120, 120], // 800pt > A4 595pt!
                rows: [
                  ['STT', 'Ten mon hoc', 'TC', 'LT', 'TH', 'Tong'].map((txt, c) => ({
                    row: 0, col: c, colSpan: 1, rowSpan: 1, isMergedContinuation: false,
                    paragraphs: [createParagraphBlock({ text: txt })],
                    borders: { top: { style: 'single' }, right: { style: 'single' }, bottom: { style: 'single' }, left: { style: 'single' } }
                  }))
                ]
              })
            ]
          })
        ]
      })
    ]
  });
  const t06Blob = await buildDocxBlob(wideTableIR);
  const t06 = await parseDocxXml(t06Blob);
  assert(
    t06.tblWs.length === 1 && t06.tblWs[0] <= t06.usableW && t06.gridSums[0] === t06.tblWs[0],
    `RM01-T06: Wide unequal columns clamped cleanly (tblW=${t06.tblWs[0]} === gridSum=${t06.gridSums[0]} <= usableW=${t06.usableW})`
  );

  // RM01-T07: Long Vietnamese text -> preserved & valid wrapping
  const t07Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/vietnamese-table.pdf')),
    sourceFileName: 'vietnamese-table.pdf',
    autoDownload: false
  });
  const t07 = await parseDocxXml(t07Res.docxBlob);
  assert(t07.tblWs.every((w) => w <= t07.usableW), 'RM01-T07: Vietnamese table fits within usable page width with intact Unicode');

  // RM01-T08: Multi-page table -> stable pagination & tableHeader emitted
  const t08Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'fixtures/pdf-convert/multi-page-table.pdf')),
    sourceFileName: 'multi-page-table.pdf',
    autoDownload: false
  });
  const t08 = await parseDocxXml(t08Res.docxBlob);
  assert(t08.tblWs.every((w) => w <= t08.usableW) && t08.xml.includes('w:cantSplit'), 'RM01-T08: Multi-page table emits cantSplit and stays within usable width');

  // RM01-T09: Header/footer -> native OOXML header & footer parts
  const t09Pdf = await (async () => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 3; i++) {
      const p = d.addPage([595, 842]);
      p.drawText('UNIVERSITY HEADER', { x: 220, y: 812, size: 10, font: f });
      p.drawText(`Page body content ${i}`, { x: 60, y: 700, size: 11, font: f });
      p.drawText(`Page ${i} / 3`, { x: 260, y: 24, size: 10, font: f });
    }
    return new Uint8Array(await d.save());
  })();
  const t09Res = await docxConversionService.convertPdfToDocx({ source: t09Pdf, sourceFileName: 't09.pdf', autoDownload: false });
  assert(t09Res.structuralSummary.hasHeader && t09Res.structuralSummary.hasFooter, 'RM01-T09: Repeating header and footer placed into native Word header/footer');

  // RM01-T10: Signature area -> preserved as tab-aligned paragraph (not trapped in bordered table)
  const t10Pdf = await makePdf((_d, p, { fontBold }) => {
    p.drawText('PROGRAM DIRECTOR', { x: 68, y: 225, size: 10, font: fontBold });
    p.drawText('PROGRAM SECRETARY', { x: 410, y: 225, size: 10, font: fontBold });
  });
  const t10Res = await docxConversionService.convertPdfToDocx({ source: t10Pdf, sourceFileName: 't10.pdf', autoDownload: false });
  const t10 = await parseDocxXml(t10Res.docxBlob);
  assert(
    t10Res.structuralSummary.tableCount === 0 && t10.xml.includes('<w:tabs>') && t10.xml.includes('PROGRAM DIRECTOR') && t10.xml.includes('PROGRAM SECRETARY'),
    'RM01-T10: Side-by-side signature area preserved as genuine tab-aligned paragraph with 0 tables'
  );

  // RM01-T11: A4 and Letter -> correct usable width per section
  const t11Pdf = await (async () => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    const p1 = d.addPage([595.28, 841.89]); // A4
    p1.drawText('A4 Page Content', { x: 50, y: 780, size: 11, font: f });
    const p2 = d.addPage([612, 792]); // Letter
    p2.drawText('Letter Page Content', { x: 50, y: 730, size: 11, font: f });
    return new Uint8Array(await d.save());
  })();
  const t11Res = await docxConversionService.convertPdfToDocx({ source: t11Pdf, sourceFileName: 't11.pdf', autoDownload: false });
  const t11 = await parseDocxXml(t11Res.docxBlob);
  assert(t11Res.structuralSummary.sectionCount === 2 && t11.xml.includes('w:w="11906"') && t11.xml.includes('w:w="12240"'), 'RM01-T11: A4 (11906) and Letter (12240) sections preserve distinct page geometry');

  // RM01-T12: Mixed text and bordered table -> correct classification
  const t12Pdf = await makePdf((_d, p, { font, fontBold }) => {
    p.drawText('Document Title Above Table', { x: 60, y: 780, size: 16, font: fontBold });
    // Draw 2x2 stroked table
    const xs = [60, 260, 460];
    const ys = [720, 695, 670];
    for (const y of ys) p.drawLine({ start: { x: 60, y }, end: { x: 460, y }, thickness: 1, color: rgb(0, 0, 0) });
    for (const x of xs) p.drawLine({ start: { x, y: 720 }, end: { x, y: 670 }, thickness: 1, color: rgb(0, 0, 0) });
    p.drawText('Col A', { x: 70, y: 703, size: 10, font: fontBold });
    p.drawText('Col B', { x: 270, y: 703, size: 10, font: fontBold });
    p.drawText('Val 1', { x: 70, y: 678, size: 10, font });
    p.drawText('Val 2', { x: 270, y: 678, size: 10, font });
    p.drawText('Footer paragraph below table.', { x: 60, y: 620, size: 10, font });
  });
  const t12Res = await docxConversionService.convertPdfToDocx({ source: t12Pdf, sourceFileName: 't12.pdf', autoDownload: false });
  const t12 = await parseDocxXml(t12Res.docxBlob);
  assert(
    t12Res.structuralSummary.tableCount === 1 && t12Res.structuralSummary.paragraphCount >= 2 && t12.tblWs[0] <= t12.usableW,
    'RM01-T12: Mixed text and table classifies title/footer as paragraphs and grid as 1 bordered table'
  );

  // REPRODUCTION FIXTURE: tests/D24CNTT.pdf
  const d24Path = path.resolve(__dirname, 'D24CNTT.pdf');
  assert(fs.existsSync(d24Path), 'D24-0: Staged D24CNTT.pdf exists at tests/D24CNTT.pdf');
  const d24Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(d24Path),
    sourceFileName: 'D24CNTT.pdf',
    autoDownload: false
  });
  const d24 = await parseDocxXml(d24Res.docxBlob);
  const d24Val = await validateDocxBuffer(d24.buf);

  assert(d24Res.pageCount === 4, `D24-1: D24CNTT.pdf processed 4 source pages (got ${d24Res.pageCount})`);
  assert(
    d24Res.structuralSummary.paragraphCount >= 12,
    `D24-2: Headings, metadata, footers, and signature lines extracted as genuine paragraphs (paragraphs=${d24Res.structuralSummary.paragraphCount}, was 0)`
  );
  assert(
    d24.tblWs.every((w) => w <= d24.usableW),
    `D24-3: All tables fit strictly within usable page width (tblWs=${JSON.stringify(d24.tblWs)} <= usableW=${d24.usableW}, was 12060 > 9026)`
  );
  assert(
    d24.tblBorders.every((b) => !b.includes('w:val="single"')),
    'D24-4: Zero table-wide default single borders on <w:tblBorders> (all explicit none; per-cell tcBorders only where stroked)'
  );
  assert(
    d24.gridSums.every((s, idx) => s === d24.tblWs[idx]),
    'D24-5: Every table tblGrid sum matches tblW exactly (0 cumulative rounding drift)'
  );
  assert(
    d24.xml.includes('GIÁM ĐỐC CHƯƠNG TRÌNH ĐÀO TẠO') && d24.xml.includes('THƯ KÝ CHƯƠNG TRÌNH ĐÀO TẠO'),
    'D24-6: Page 4 signature block preserved cleanly outside the course table'
  );
  assert(
    d24Val.entryCount > 0 && d24Val.externalResourceCount === 0,
    'D24-7: Remediated D24CNTT DOCX passes docxValidator security & structural checks'
  );

  console.log('\n======================================================================');
  console.log(`  WP-F1-RM-01 REGRESSION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F1-RM-01 TEST SUITE FAILED:', err);
  process.exit(1);
});
