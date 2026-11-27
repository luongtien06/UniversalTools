/**
 * Universal Tools — WP-F1-RM-01-R2 Table Structure, Column Geometry & Data Integrity Suite
 *
 * Covers R2-T01 through R2-T15 plus full course-by-course reconciliation between
 * tests/D24CNTT.pdf and the generated R2 DOCX.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';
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
    throw new Error(`WP-F1-RM-01-R2 Assertion Failed: ${msg}`);
  }
}

// Source PDF verified 9 physical column widths (pt) from D24CNTT.pdf stroked cell rects
const SOURCE_COL_WIDTHS_PT = [28.35, 48.19, 198.43, 34.02, 45.35, 51.02, 45.35, 51.02, 39.69];
const SOURCE_TOTAL_PT = SOURCE_COL_WIDTHS_PT.reduce((a, b) => a + b, 0);

function parseDocxTables(xml) {
  const tblMatches = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map((m) => m[0]);
  return tblMatches.map((tbl) => {
    const tblW = Number(tbl.match(/<w:tblW\s+[^>]*w:w="(\d+)"/)?.[1] || 0);
    const tblLayout = tbl.match(/<w:tblLayout\s+w:type="([^"]+)"/)?.[1] || '';
    const tblBorders = tbl.match(/<w:tblBorders>[\s\S]*?<\/w:tblBorders>/)?.[0] || '';
    const gridCols = [...(tbl.match(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/)?.[1] || '').matchAll(/w:w="(\d+)"/g)].map((m) => Number(m[1]));
    const rows = [...tbl.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((m) => {
      const tr = m[0];
      const hasCantSplit = tr.includes('<w:cantSplit');
      const hasTblHeader = tr.includes('<w:tblHeader');
      const cells = [...tr.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((cm) => {
        const tc = cm[0];
        const tcW = Number(tc.match(/<w:tcW\s+[^>]*w:w="(\d+)"/)?.[1] || 0);
        const gridSpan = Number(tc.match(/<w:gridSpan\s+w:val="(\d+)"/)?.[1] || 1);
        const vMergeMatch = tc.match(/<w:vMerge(?:\s+w:val="([^"]*)")?\/>/);
        const vMerge = vMergeMatch ? (vMergeMatch[1] || 'continue') : null;
        const text = [...tc.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('').trim();
        return { tcW, gridSpan, vMerge, text, raw: tc };
      });
      return { hasCantSplit, hasTblHeader, cells };
    });
    return { tblW, tblLayout, tblBorders, gridCols, rows };
  });
}

async function extractPdfCourseRecords(pdfBuf) {
  const doc = await loadPdfDocument(pdfBuf.buffer.slice(pdfBuf.byteOffset, pdfBuf.byteOffset + pdfBuf.byteLength));
  const courses = [];
  let currentSemester = '';
  const colEdges = [28.4, 56.7, 104.9, 303.3, 337.3, 382.7, 433.7, 479.1, 530.1, 569.8];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1.0 });
    const tc = await page.getTextContent({ normalizeWhitespace: true });
    const items = tc.items
      .filter((it) => it.str && it.str.trim())
      .map((it) => {
        const [, , , , tx, ty] = it.transform;
        const [x, y] = vp.convertToViewportPoint(tx, ty);
        return { x, y, w: it.width || 0, str: it.str.trim() };
      })
      .filter((it) => it.y >= 140 && it.y <= 760);

    // Group items by visual baseline Y (within 3pt)
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    const rows = [];
    for (const it of items) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.y - it.y) <= 3.5) {
        last.items.push(it);
      } else {
        rows.push({ y: it.y, items: [it] });
      }
    }

    let pendingPrefixName = null;
    for (const r of rows) {
      const full = r.items.map((i) => i.str).join(' ');
      if (/^Học Kỳ\s+\d+/i.test(full)) {
        currentSemester = full.replace(/\s+/g, ' ').trim();
        pendingPrefixName = null;
        continue;
      }
      const cols = Array(9).fill('');
      for (const it of r.items) {
        const cx = it.x + it.w / 2;
        const probe = it.w > 40 ? it.x + 2 : cx;
        let cIdx = -1;
        for (let c = 0; c < 9; c++) {
          if (probe >= colEdges[c] - 2 && probe <= colEdges[c + 1] + 2) { cIdx = c; break; }
        }
        if (cIdx >= 0) cols[cIdx] = cols[cIdx] ? `${cols[cIdx]} ${it.str}` : it.str;
      }
      // Course row has integer STT in col 0 and uppercase course code in col 1
      if (/^\d+$/.test(cols[0]) && /^[A-Z]{2,}[0-9]{2,}/.test(cols[1])) {
        const fullName = pendingPrefixName && Math.abs(r.y - pendingPrefixName.y) <= 14
          ? `${pendingPrefixName.text} ${cols[2]}`.replace(/\s+/g, ' ').trim()
          : cols[2];
        pendingPrefixName = null;
        courses.push({
          page: p,
          y: r.y,
          semester: currentSemester,
          stt: cols[0],
          code: cols[1],
          name: fullName,
          credits: cols[3],
          required: cols[4],
          teaching: cols[5],
          lecture: cols[6],
          practice: cols[7],
          total: cols[8]
        });
      } else if (!cols[0] && !cols[1] && /^\(\d+\+\d+\)$/.test(cols[2]) && courses.length > 0) {
        const prevCourse = courses[courses.length - 1];
        if (prevCourse.page === p && Math.abs(r.y - prevCourse.y) <= 14) {
          prevCourse.name = `${prevCourse.name} ${cols[2]}`.replace(/\s+/g, ' ').trim();
        }
        pendingPrefixName = null;
      } else if (!cols[0] && !cols[1] && cols[2]) {
        // First wrapped line sits just above the STT/Code baseline in 2-line PDF rows
        pendingPrefixName = { y: r.y, text: cols[2] };
      } else {
        pendingPrefixName = null;
      }
    }
    page.cleanup?.();
  }
  await doc.destroy?.();
  return courses;
}

function extractDocxCourseRecords(tables) {
  const courses = [];
  let currentSemester = '';
  tables.forEach((tbl, ti) => {
    for (const row of tbl.rows) {
      if (row.cells.length === 1 && row.cells[0].gridSpan === 9 && /^Học Kỳ\s+\d+/i.test(row.cells[0].text)) {
        currentSemester = row.cells[0].text.replace(/\s+/g, ' ').trim();
        continue;
      }
      if (row.cells.length === 9) {
        const cols = row.cells.map((c) => c.text.replace(/\s+/g, ' ').trim());
        if (/^\d+$/.test(cols[0]) && /^[A-Z]{2,}[0-9]{2,}/.test(cols[1])) {
          courses.push({
            page: ti + 1,
            semester: currentSemester,
            stt: cols[0],
            code: cols[1],
            name: cols[2],
            credits: cols[3],
            required: cols[4],
            teaching: cols[5],
            lecture: cols[6],
            practice: cols[7],
            total: cols[8]
          });
        }
      }
    }
  });
  return courses;
}

console.log('\n======================================================================');
console.log('  WP-F1-RM-01-R2 — TABLE GEOMETRY & DATA INTEGRITY REGRESSION SUITE');
console.log('======================================================================\n');

async function run() {
  const pdfPath = path.resolve(__dirname, 'D24CNTT.pdf');
  const pdfBuf = fs.readFileSync(pdfPath);
  const res = await docxConversionService.convertPdfToDocx({
    source: pdfBuf,
    sourceFileName: 'D24CNTT.pdf',
    autoDownload: false
  });
  const buf = new Uint8Array(await res.docxBlob.arrayBuffer());
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  const tables = parseDocxTables(xml);

  const pgSzMatch = xml.match(/<w:pgSz\s+[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"[^>]*>/);
  const pgMarMatch = xml.match(/<w:pgMar\s+[^>]*w:top="(\d+)"[^>]*w:right="(\d+)"[^>]*w:bottom="(\d+)"[^>]*w:left="(\d+)"[^>]*>/);
  const pageW = Number(pgSzMatch[1]);
  const usableW = pageW - Number(pgMarMatch[2]) - Number(pgMarMatch[4]);

  // R2-T01: Physical column count matches source (9 columns on all 4 pages)
  assert(
    tables.length === 4 && tables.every((t) => t.gridCols.length === 9),
    `R2-T01: All 4 tables have exact 9 physical columns (counts=${tables.map((t) => t.gridCols.length).join(',')})`
  );

  // R2-T02: Column boundary extraction stable across all 4 pages (within +-2 twips)
  const refCols = tables[0].gridCols;
  const colsConsistent = tables.every((t) =>
    t.gridCols.every((w, i) => Math.abs(w - refCols[i]) <= 2)
  );
  assert(colsConsistent, `R2-T02: Column boundaries consistent across pages 1-4 (${refCols.join(',')})`);

  // R2-T03: Column width proportions match source PDF geometry within 0.5% tolerance
  const maxPropDiffPct = Math.max(
    ...refCols.map((tw, i) => {
      const docxProp = tw / tables[0].tblW;
      const pdfProp = SOURCE_COL_WIDTHS_PT[i] / SOURCE_TOTAL_PT;
      return Math.abs(docxProp - pdfProp) * 100;
    })
  );
  assert(
    maxPropDiffPct <= 0.5,
    `R2-T03: Column width proportions match source PDF within 0.5% (maxDiff=${maxPropDiffPct.toFixed(3)}%)`
  );

  // R2-T04: Total table width does not exceed usable page width
  assert(
    tables.every((t) => t.tblW <= usableW && t.tblLayout === 'fixed'),
    `R2-T04: All tables fit strictly within usableW=${usableW} with fixed layout (tblWs=${tables.map((t) => t.tblW).join(',')})`
  );

  // R2-T05: tblW, tblGrid, and per-row tcW sums agree 100%
  let gridAgree = true;
  for (const t of tables) {
    const gridSum = t.gridCols.reduce((a, b) => a + b, 0);
    if (gridSum !== t.tblW) gridAgree = false;
    for (const row of t.rows) {
      const spanSum = row.cells.reduce((a, c) => a + c.gridSpan, 0);
      const tcWSum = row.cells.reduce((a, c) => a + c.tcW, 0);
      if (spanSum !== 9 || tcWSum !== t.tblW) gridAgree = false;
    }
  }
  assert(gridAgree, 'R2-T05: tblW, tblGrid, per-row gridSpan (=== 9), and per-row tcW sums agree 100%');

  // R2-T06: Header row structure (9 columns, exact labels, tableHeader enabled, 0 false vMerge)
  const expectedHeaders = ['STT', 'Mã MH', 'Tên môn học', 'Tín chỉ', 'Bắt buộc', 'Giảng dạy', 'Lý thuyết', 'Thực hành', 'Tổng số'];
  const headersOk = tables.every((t) =>
    t.rows[0].hasTblHeader &&
    t.rows[0].cells.length === 9 &&
    t.rows[0].cells.every((c, i) => c.text === expectedHeaders[i] && c.vMerge === null)
  );
  assert(headersOk, 'R2-T06: All 4 tables emit exact 9-column repeating header row with zero false vMerge');

  // R2-T07: Semester banner rows use valid colSpan=9 merges (10 banners across pages 1-3)
  const semesterRows = tables.flatMap((t) =>
    t.rows.filter((r) => r.cells.length === 1 && r.cells[0].gridSpan === 9 && /^Học Kỳ\s+\d+/i.test(r.cells[0].text))
  );
  assert(
    semesterRows.length === 10,
    `R2-T07: All 10 semester banner rows reconstructed as valid colSpan=9 merged cells (found=${semesterRows.length})`
  );

  // R2-T08: Semester summary ("Cộng") rows preserve exact numeric column placement
  const congRows = tables.flatMap((t) =>
    t.rows.filter((r) => r.cells.length === 9 && r.cells[0].text === 'Cộng')
  );
  const congValid = congRows.length >= 9 && congRows.every((r) => /^\d+$/.test(r.cells[3].text) && /^\d+$/.test(r.cells[8].text));
  assert(
    congValid,
    `R2-T08: Semester summary "Cộng" rows (${congRows.length}) align credits in col 3 and total hours in col 8`
  );

  // R2-T09: Empty cells structurally preserved with ZERO false vertical merges (was 152 in R1!)
  const totalVMerges = tables.reduce(
    (sum, t) => sum + t.rows.reduce((rs, r) => rs + r.cells.filter((c) => c.vMerge !== null).length, 0),
    0
  );
  assert(totalVMerges === 0, `R2-T09: Zero phantom vertical merges across all 4 tables (vMerges=${totalVMerges}, was 258 tags in R1)`);

  // R2-T10 & R2-T11: Full Course-by-Course Data Integrity Reconciliation (PDF vs R2 DOCX)
  const pdfCourses = await extractPdfCourseRecords(pdfBuf);
  const docxCourses = extractDocxCourseRecords(tables);
  const mismatches = [];
  const missing = [];
  for (let i = 0; i < pdfCourses.length; i++) {
    const src = pdfCourses[i];
    const dst = docxCourses[i];
    if (!dst) {
      missing.push(src);
      continue;
    }
    for (const k of ['stt', 'code', 'name', 'credits', 'required', 'teaching', 'lecture', 'practice', 'total', 'semester']) {
      if (src[k] !== dst[k]) {
        mismatches.push({ index: i, code: src.code, field: k, pdf: src[k], docx: dst[k] });
      }
    }
  }
  if (mismatches.length > 0) {
    console.error('MISMATCHES:', JSON.stringify(mismatches.slice(0, 10), null, 2));
  }
  assert(
    pdfCourses.length >= 60 && pdfCourses.length === docxCourses.length && missing.length === 0 && mismatches.length === 0,
    `R2-T10/T11: 100% course-by-course reconciliation (${docxCourses.length}/${pdfCourses.length} courses, ${missing.length} missing, ${mismatches.length} mismatched)`
  );

  // R2-T12: Borders — zero table-wide default single borders; per-cell borders only where stroked
  assert(
    tables.every((t) => !t.tblBorders.includes('w:val="single"')),
    'R2-T12: Zero global table-wide single borders on <w:tblBorders>'
  );

  // R2-T13: Row cantSplit present on all rows (no unintended row tearing)
  assert(
    tables.every((t) => t.rows.every((r) => r.hasCantSplit)),
    'R2-T13: All table rows emit <w:cantSplit/> cleanly'
  );

  // R2-T14: Multi-page stability & native header/footer + signature preserved outside tables
  assert(
    res.structuralSummary.hasHeader && res.structuralSummary.hasFooter && res.structuralSummary.paragraphCount >= 12 &&
    xml.includes('GIÁM ĐỐC CHƯƠNG TRÌNH ĐÀO TẠO') && xml.includes('THƯ KÝ CHƯƠNG TRÌNH ĐÀO TẠO'),
    'R2-T14: Multi-page headers, footers, and Page 4 signatures preserved outside tables'
  );

  // R2-T15: Security & OOXML validation passes docxValidator
  const val = await validateDocxBuffer(buf);
  assert(val.entryCount > 0 && val.externalResourceCount === 0, 'R2-T15: R2 DOCX passes docxValidator security & package integrity checks');

  console.log('\n======================================================================');
  console.log(`  WP-F1-RM-01-R2 SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F1-RM-01-R2 TEST SUITE FAILED:', err);
  process.exit(1);
});
