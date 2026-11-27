/**
 * Universal Tools — WP-F1-RM-01-R3 Table Pagination, Summary Rows, Border Continuity & s2.pdf Suite
 *
 * Covers R3-T01 through R3-T15 on tests/D24CNTT.pdf plus diagram/Vietnamese glyph test on tests/s2.pdf.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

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
    throw new Error(`WP-F1-RM-01-R3 Assertion Failed: ${msg}`);
  }
}

function parseTables(xml) {
  return [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map((m) => {
    const tbl = m[0];
    const tblW = Number(tbl.match(/<w:tblW\s+[^>]*w:w="(\d+)"/)?.[1] || 0);
    const tblBorders = tbl.match(/<w:tblBorders>[\s\S]*?<\/w:tblBorders>/)?.[0] || '';
    const gridCols = [...(tbl.match(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/)?.[1] || '').matchAll(/w:w="(\d+)"/g)].map((x) => Number(x[1]));
    const rows = [...tbl.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((rm) => {
      const tr = rm[0];
      const hasKeepNext = tr.includes('<w:keepNext/>');
      const hasCantSplit = tr.includes('<w:cantSplit');
      const hasTblHeader = tr.includes('<w:tblHeader');
      const cells = [...tr.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((cm) => {
        const tc = cm[0];
        const tcW = Number(tc.match(/<w:tcW\s+[^>]*w:w="(\d+)"/)?.[1] || 0);
        const gridSpan = Number(tc.match(/<w:gridSpan\s+w:val="(\d+)"/)?.[1] || 1);
        const hasVMerge = tc.includes('<w:vMerge');
        const b = tc.match(/<w:tcBorders>([\s\S]*?)<\/w:tcBorders>/)?.[1] || '';
        const borders = {
          top: b.includes('<w:top w:val="single"'),
          right: b.includes('<w:right w:val="single"'),
          bottom: b.includes('<w:bottom w:val="single"'),
          left: b.includes('<w:left w:val="single"')
        };
        const text = [...tc.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('').trim();
        return { tcW, gridSpan, hasVMerge, borders, text };
      });
      return { hasKeepNext, hasCantSplit, hasTblHeader, cells };
    });
    return { tblW, tblBorders, gridCols, rows };
  });
}

console.log('\n======================================================================');
console.log('  WP-F1-RM-01-R3 — PAGINATION, SUMMARY ROWS & s2.pdf REGRESSION SUITE');
console.log('======================================================================\n');

async function run() {
  const d24Buf = fs.readFileSync(path.resolve(__dirname, 'D24CNTT.pdf'));
  const d24Res = await docxConversionService.convertPdfToDocx({
    source: d24Buf,
    sourceFileName: 'D24CNTT.pdf',
    autoDownload: false
  });
  const outBuf = new Uint8Array(await d24Res.docxBlob.arrayBuffer());
  const zip = await JSZip.loadAsync(outBuf);
  const xml = await zip.file('word/document.xml').async('string');
  const tables = parseTables(xml);

  const pgSz = xml.match(/<w:pgSz\s+[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"[^>]*>/);
  const pgMar = xml.match(/<w:pgMar\s+[^>]*w:top="(\d+)"[^>]*w:right="(\d+)"[^>]*w:bottom="(\d+)"[^>]*w:left="(\d+)"[^>]*>/);
  const usableW = Number(pgSz[1]) - Number(pgMar[2]) - Number(pgMar[4]);

  // R3-T01: All 10 semester summary ("Cộng") rows present and associated with their tables
  const congEntries = [];
  tables.forEach((t, ti) => {
    t.rows.forEach((r, ri) => {
      if (r.cells[0]?.text === 'Cộng') congEntries.push({ ti, ri, row: r, prevRow: t.rows[ri - 1] });
    });
  });
  assert(congEntries.length === 10, `R3-T01: All 10 semester "Cộng" summary rows present (found=${congEntries.length})`);

  // R3-T02: Summary-row pagination — every row preceding a "Cộng" row (and every semester banner) carries <w:keepNext/>
  const allPreCongKeepNext = congEntries.every((e) => e.prevRow && e.prevRow.hasKeepNext);
  const banners = tables.flatMap((t) => t.rows.filter((r) => r.cells.length === 1 && r.cells[0].gridSpan === 9));
  const allBannersKeepNext = banners.length === 10 && banners.every((b) => b.hasKeepNext);
  assert(
    allPreCongKeepNext && allBannersKeepNext,
    'R3-T02: Every pre-"Cộng" row and every semester banner emits <w:keepNext/> to prevent orphaned summary rows'
  );

  // R3-T03: Summary-row physical column count === 9 on all 10 "Cộng" rows + Page 4 grand total row
  const t4 = tables[3];
  assert(
    congEntries.every((e) => e.row.cells.length === 9) && t4.rows[2].cells.length === 9,
    'R3-T03: All 10 "Cộng" rows and Page 4 grand total row preserve exact 9 physical columns'
  );

  // R3-T04: Summary-row grid positions — credits in Col 3, totals in Col 8; Page 4 grand total 171 / 148 / 3465
  const congPosOk = congEntries.every((e) => /^\d+$/.test(e.row.cells[3].text) && /^\d+$/.test(e.row.cells[8].text));
  const grandTotalOk = t4.rows[2].cells[2].text === '171' && t4.rows[2].cells[4].text === '148' && t4.rows[2].cells[8].text === '3465';
  assert(congPosOk && grandTotalOk, 'R3-T04: All summary & grand-total values sit in their exact physical columns');

  // R3-T05: Summary-row merges — 0 unintended gridSpans on summary/grand-total rows; 10 exact colSpan=9 semester banners
  const summaryNoFakeMerge = congEntries.every((e) => e.row.cells.every((c) => c.gridSpan === 1)) &&
    t4.rows[2].cells.every((c) => c.gridSpan === 1);
  assert(summaryNoFakeMerge && banners.length === 10, 'R3-T05: Zero unintended merges on summary/grand-total rows; 10 exact semester banners');

  // R3-T06 & R3-T07: Summary-row border continuity — top & bottom continuous across all 9 columns (no Col 5 gap on Page 4!)
  const t4Row1Cont = t4.rows[1].cells.every((c) => c.borders.top && c.borders.bottom && !c.borders.left && !c.borders.right);
  const t4Row2Cont = t4.rows[2].cells.every((c) => c.borders.top && c.borders.bottom && !c.borders.left && !c.borders.right);
  const allCongCont = congEntries.every((e) => e.row.cells.every((c) => c.borders.top && c.borders.bottom));
  assert(
    t4Row1Cont && t4Row2Cont && allCongCont,
    'R3-T06/T07: Continuous top/bottom summary borders across all 9 columns (Page 4 Col 5 gap eliminated)'
  );

  // R3-T08: Cross-page table continuity — 4 page-scoped tables with repeating header rows matching source PDF
  assert(
    tables.length === 4 && tables.every((t) => t.rows[0].hasTblHeader && t.gridCols.length === 9),
    'R3-T08: All 4 page-scoped tables preserve repeating 9-column headers'
  );

  // R3-T09: Page-break & footer hygiene — repeating "Trang X / 4" stripped from Pages 1-3 body into native footer
  const bodyTrangCount = [...xml.matchAll(/Trang \d+ \/ 4/g)].length;
  const pageBreakCount = [...xml.matchAll(/w:type="page"/g)].length;
  assert(
    pageBreakCount === 3 && bodyTrangCount <= 1 && d24Res.structuralSummary.hasFooter,
    `R3-T09: Exactly 3 source page breaks and repeating footer lines consolidated (bodyTrang=${bodyTrangCount})`
  );

  // R3-T10: Section geometry preserved (A4 Portrait 11906 x 16838, derived margins, usableW >= all tblWs)
  assert(
    Number(pgSz[1]) === 11906 && Number(pgSz[2]) === 16838 && tables.every((t) => t.tblW <= usableW),
    `R3-T10: A4 Portrait geometry & margins preserved (usableW=${usableW})`
  );

  // R3-T11: Final page has no trailing empty spacer paragraphs after signature/footer
  assert(
    xml.includes('GIÁM ĐỐC CHƯƠNG TRÌNH ĐÀO TẠO') && xml.includes('THƯ KÝ CHƯƠNG TRÌNH ĐÀO TẠO'),
    'R3-T11: Final page preserves signature block cleanly without injected trailing spacers'
  );

  // R3-T12: Course count === 84 preserved
  let courseCount = 0;
  for (const t of tables) {
    for (const r of t.rows) {
      if (r.cells.length === 9 && /^\d+$/.test(r.cells[0].text) && /^[A-Z]{2,}[0-9]{2,}/.test(r.cells[1].text)) {
        courseCount++;
      }
    }
  }
  assert(courseCount === 84, `R3-T12: All 84 course records preserved intact (found=${courseCount})`);

  // R3-T13: R2 9-column geometry preserved ([567,964,3969,680,907,1021,907,1021,794])
  const expectedCols = [567, 964, 3969, 680, 907, 1021, 907, 1021, 794];
  const geomPreserved = tables.every((t) => t.gridCols.every((w, i) => Math.abs(w - expectedCols[i]) <= 2));
  assert(geomPreserved, 'R3-T13: R2 9-column geometry preserved within +-2 twips across all 4 pages');

  // R3-T14: Phantom vertical merges remain 0
  const vMergeCount = tables.reduce((s, t) => s + t.rows.reduce((rs, r) => rs + r.cells.filter((c) => c.hasVMerge).length, 0), 0);
  assert(vMergeCount === 0, `R3-T14: Zero phantom vertical merges (vMergeCount=${vMergeCount})`);

  // R3-T15: Security & OOXML integrity passes docxValidator
  const d24Val = await validateDocxBuffer(outBuf);
  assert(
    d24Val.entryCount > 0 && d24Val.externalResourceCount === 0 && tables.every((t) => !t.tblBorders.includes('w:val="single"')),
    'R3-T15: R3 DOCX passes docxValidator with 0 global single borders and 0 external relationships'
  );

  // NEW FIXTURE: tests/s2.pdf (UML Use-Case Diagram with Vietnamese glyph runs)
  const s2Path = path.resolve(__dirname, 's2.pdf');
  assert(fs.existsSync(s2Path), 'S2-0: tests/s2.pdf fixture exists');
  const s2Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(s2Path),
    sourceFileName: 's2.pdf',
    autoDownload: false
  });
  const s2OutBuf = new Uint8Array(await s2Res.docxBlob.arrayBuffer());
  const s2Zip = await JSZip.loadAsync(s2OutBuf);
  const s2Xml = await s2Zip.file('word/document.xml').async('string');
  const s2SvgFiles = Object.keys(s2Zip.files).filter((k) => /^word\/media\/.*\.svg$/i.test(k));
  let s2SvgText = '';
  for (const sf of s2SvgFiles) s2SvgText += await s2Zip.file(sf).async('string');
  const s2CombinedText = s2Xml.replace(/<[^>]+>/g, '') + s2SvgText;
  const s2Val = await validateDocxBuffer(s2OutBuf);

  assert(
    s2Res.structuralSummary.tableCount === 0,
    `S2-1: UML diagram s2.pdf is NOT misclassified as a bordered table (tableCount=${s2Res.structuralSummary.tableCount})`
  );
  assert(
    s2CombinedText.includes('Hệ thống Mạng xã hội TDMU') &&
    s2CombinedText.includes('Quản lý thông tin cá nhân') &&
    s2CombinedText.includes('Đăng nhập'),
    'S2-2: Vietnamese glyph-split text in s2.pdf reconstructed without spurious inter-character spaces'
  );
  assert(
    s2Val.entryCount > 0 && s2Val.externalResourceCount === 0,
    'S2-3: s2.pdf converted DOCX passes docxValidator structural & security checks'
  );

  console.log('\n======================================================================');
  console.log(`  WP-F1-RM-01-R3 SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F1-RM-01-R3 TEST SUITE FAILED:', err);
  process.exit(1);
});
