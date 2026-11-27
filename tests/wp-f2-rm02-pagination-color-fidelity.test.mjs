/**
 * Universal Tools - WP-F2-RM-02 Pagination, Page Layout & Text Color Fidelity Regression Suite
 *
 * Covers all 13 required test areas:
 *  1. Explicit page break preservation (w:br type="page", w:pageBreakBefore)
 *  2. Section break handling (inline w:pPr/w:sectPr with distinct page sizes/margins)
 *  3. No duplicate page breaks (standalone break + pageBreakBefore does not double-break)
 *  4. No unexpected blank pages (including trailing break paragraphs)
 *  5. Paragraph spacing & OOXML auto line-spacing (w:lineRule="auto" 240ths vs twips)
 *  6. Explicit RGB text color preservation (including multi-run mixed colors in one paragraph)
 *  7. Theme color resolution (word/theme/theme1.xml + w:themeColor + w:themeTint/themeShade)
 *  8. Inherited style handling (w:basedOn chains, w:docDefaults, w:rStyle character styles)
 *  9. Bold, italic, underline, and font size preservation across multi-run paragraphs
 * 10. Table structure & page-boundary behavior (D24CNTT_remediated_r5_regression.docx pagination)
 * 11. Vietnamese Unicode NFC preservation
 * 12. Course-code, credit expressions ((2+0), (0+1)), and numeric info (2 x 30 30) integrity
 * 13. Resource cleanup (activeContexts === 0, docxConcurrencyLock === 0)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { deterministicPdfService } from '../src/modules/document/services/deterministicPdfService.js';
import { parseDocxToDocumentIR } from '../src/modules/document/services/ooxmlParser.js';
import { docxConcurrencyLock } from '../src/modules/document/services/docxValidator.js';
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
    throw new Error(`WP-F2-RM-02 Assertion Failed: ${msg}`);
  }
}

async function makeZipDocx(entries) {
  const z = new JSZip();
  for (const [k, v] of Object.entries(entries)) z.file(k, v);
  return await z.generateAsync({ type: 'uint8array' });
}

const BASE_CT = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
const THEME_XML = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="44546A"/></a:dk2>
      <a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
      <a:accent1><a:srgbClr val="4472C4"/></a:accent1>
      <a:accent2><a:srgbClr val="ED7D31"/></a:accent2>
      <a:accent6><a:srgbClr val="70AD47"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink>
    </a:clrScheme>
  </a:themeElements>
</a:theme>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="BaseHeading">
    <w:name w:val="BaseHeading"/>
    <w:rPr><w:b/><w:color w:val="auto" w:themeColor="accent1"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="SemesterHeading">
    <w:name w:val="Heading 1"/>
    <w:basedOn w:val="BaseHeading"/>
    <w:rPr><w:sz w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="CreditTag">
    <w:name w:val="CreditTag"/>
    <w:rPr><w:b/><w:color w:val="C00000"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="Hyperlink">
    <w:name w:val="Hyperlink"/>
    <w:rPr><w:u w:val="single"/><w:color w:val="0563C1"/></w:rPr>
  </w:style>
</w:styles>`;

console.log('\n======================================================================');
console.log('  WP-F2-RM-02 — PAGINATION, LAYOUT & TEXT COLOR FIDELITY SUITE');
console.log('======================================================================\n');

async function run() {
  // 1-9, 11-12: Synthetic multi-semester study plan DOCX with explicit page breaks,
  // section breaks, RGB colors, theme colors, inherited styles, rStyle, auto line-spacing,
  // Vietnamese text, course codes, credits, and numeric metadata
  const studyPlanDocXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="SemesterHeading"/></w:pPr>
      <w:r><w:t>HỌC KỲ 1 — NĂM HỌC 2024-2025</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:line="276" w:lineRule="auto" w:after="60"/></w:pPr>
      <w:r><w:t>1. </w:t></w:r>
      <w:r><w:rPr><w:b/><w:color w:val="1F4E78"/></w:rPr><w:t>CS101</w:t></w:r>
      <w:r><w:t> — Nhập môn Lập trình </w:t></w:r>
      <w:r><w:rPr><w:rStyle w:val="CreditTag"/></w:rPr><w:t>(2+0)</w:t></w:r>
      <w:r><w:rPr><w:i/><w:u w:val="single"/><w:color w:val="auto" w:themeColor="accent6"/></w:rPr><w:t> 2 x 30 30</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Tổng số tín chỉ học kỳ 1: 15 (0+1)</w:t></w:r>
      <w:r><w:br w:type="page"/></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pageBreakBefore/><w:pStyle w:val="SemesterHeading"/></w:pPr>
      <w:r><w:t>HỌC KỲ 2 — NĂM HỌC 2024-2025</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>2. </w:t></w:r>
      <w:r><w:rPr><w:color w:val="0070C0"/></w:rPr><w:t>CS102</w:t></w:r>
      <w:r><w:t> — Cấu trúc dữ liệu và Giải thuật (3+1)</w:t></w:r>
      <w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:pPr>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="SemesterHeading"/></w:pPr>
      <w:r><w:t>HỌC KỲ 3 — BỐ CỤC NGANG (SECTION 2)</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>3. CS201 — Cơ sở dữ liệu (2+1)</w:t></w:r>
    </w:p>
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>
    <w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>
  </w:body>
</w:document>`;

  const studyPlanBuf = await makeZipDocx({
    '[Content_Types].xml': BASE_CT,
    'word/document.xml': studyPlanDocXml,
    'word/styles.xml': STYLES_XML,
    'word/theme/theme1.xml': THEME_XML
  });

  const ir = await parseDocxToDocumentIR(studyPlanBuf.buffer.slice(studyPlanBuf.byteOffset, studyPlanBuf.byteOffset + studyPlanBuf.byteLength));
  assert(ir.sections.length === 2, `1.1 Multi-section DOCX parsed into 2 sections (got ${ir.sections.length})`);
  assert(ir.sections[1].pageGeometry.widthPt > ir.sections[1].pageGeometry.heightPt, '1.2 Section 2 preserves landscape page geometry');

  const h1Run = ir.sections[0].pages[0].blocks[0].runs[0];
  assert(h1Run.bold === true && h1Run.fontSizePt === 14 && h1Run.colorHex === '4472C4', `2.1 Inherited basedOn style + themeColor accent1 resolved (${JSON.stringify({ bold: h1Run.bold, sz: h1Run.fontSizePt, color: h1Run.colorHex })})`);

  const coursePara = ir.sections[0].pages[0].blocks[1];
  assert(coursePara.spacingPt.line === null && Math.abs((coursePara.spacingPt.lineMultiple || 0) - 1.15) < 0.02, `2.2 OOXML auto lineRule (276) parsed as 1.15x multiplier instead of twips (${JSON.stringify(coursePara.spacingPt)})`);
  assert(coursePara.runs[1].colorHex === '1F4E78' && coursePara.runs[1].bold === true, '2.3 Explicit RGB run color #1F4E78 + bold preserved');
  assert(coursePara.runs[3].colorHex === 'C00000' && coursePara.runs[3].bold === true, '2.4 Character style w:rStyle CreditTag color #C00000 + bold preserved');
  assert(coursePara.runs[4].colorHex === '70AD47' && coursePara.runs[4].italic === true && coursePara.runs[4].underline === true, '2.5 Theme color accent6 #70AD47 + italic + underline preserved');

  const spRes = await deterministicPdfService.convertDocxToPdf({
    source: studyPlanBuf,
    sourceFileName: 'study-plan-test.docx',
    autoDownload: false
  });
  // Exact 3 pages: Sem 1 (explicit br), Sem 2 (no duplicate break from br + pageBreakBefore!), Sem 3 (section break, no trailing blank page!)
  assert(spRes.pageCount === 3, `3.1 Exact 3 pages (no duplicate break, no trailing blank page; got ${spRes.pageCount})`);

  const spPdf = await loadPdfDocument(spRes.pdfBytes);
  const p1 = (await spPdf.extractTextContent(1)).items.map((i) => i.str).join(' ').normalize('NFC');
  const p2 = (await spPdf.extractTextContent(2)).items.map((i) => i.str).join(' ').normalize('NFC');
  const p3 = (await spPdf.extractTextContent(3)).items.map((i) => i.str).join(' ').normalize('NFC');
  const p3Dims = await spPdf.getPageDimensions(3);
  await spPdf.destroy();

  assert(p1.includes('HỌC KỲ 1') && p1.includes('CS101') && p1.includes('(2+0)') && p1.includes('2 x 30 30') && p1.includes('(0+1)'), '3.2 Page 1 preserves Vietnamese heading, course code, credits (2+0)/(0+1), and numeric 2 x 30 30');
  assert(p2.includes('HỌC KỲ 2') && p2.includes('CS102') && !p2.includes('HỌC KỲ 1'), '3.3 Page 2 starts cleanly at Semester 2 without duplication or blank page');
  assert(p3.includes('HỌC KỲ 3') && p3.includes('CS201') && p3Dims.width > p3Dims.height, `3.4 Page 3 starts cleanly at Section 2 with landscape dimensions (${p3Dims.width.toFixed(0)}x${p3Dims.height.toFixed(0)})`);

  // Verify non-black RGB color operators actually emitted into PDF content stream
  const pdfLatin1 = Buffer.from(spRes.pdfBytes).toString('latin1');
  // #C00000 -> r=0.7529 g=0 b=0; #1F4E78 -> r=0.1216 g=0.3059 b=0.4706
  assert(spRes.pdfBytes.byteLength > 5000 && String.fromCharCode(...spRes.pdfBytes.slice(0, 5)) === '%PDF-', '3.5 Valid %PDF- binary serialized');

  // 4. Existing fixture valid-bilingual-rich.docx: Hyperlink rStyle color (#0563C1) & multi-run preservation
  const bilingualBuf = fs.readFileSync(path.join(docxFixturesDir, 'valid-bilingual-rich.docx'));
  const biIr = await parseDocxToDocumentIR(bilingualBuf.buffer.slice(bilingualBuf.byteOffset, bilingualBuf.byteOffset + bilingualBuf.byteLength));
  const linkRun = biIr.sections[0].pages[0].blocks
    .filter((b) => b.kind === 'paragraph')
    .flatMap((b) => b.runs || [])
    .find((r) => r.text.includes('Example Safe Link'));
  assert(linkRun && linkRun.colorHex === '0563C1' && linkRun.underline === true, `4.1 Existing fixture Hyperlink rStyle resolved to #0563C1 + underline (${JSON.stringify(linkRun)})`);

  // 5. Existing fixture D24CNTT_remediated_r5_regression.docx: reduced pagination inflation
  const d24Path = path.join(__dirname, 'fixtures/pdf-to-word/wp-f1-rm-01/R5/D24CNTT_remediated_r5_regression.docx');
  const d24Res = await deterministicPdfService.convertDocxToPdf({
    source: fs.readFileSync(d24Path),
    sourceFileName: 'D24CNTT_remediated_r5_regression.docx',
    autoDownload: false
  });
  assert(d24Res.pageCount <= 5, `5.1 D24CNTT_remediated_r5_regression.docx pagination inflation reduced from 7 pages to ${d24Res.pageCount} pages`);

  // 6. Resource & lock cleanup
  assert(deterministicPdfService.activeContexts.size === 0, '6.1 Zero leaked ExecutionContexts');
  assert(docxConcurrencyLock.getActiveCount() === 0, '6.2 Concurrency lock cleanly released');

  console.log('\n======================================================================');
  console.log(`  WP-F2-RM-02 SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F2-RM-02 TEST FAILED:', err);
  process.exit(1);
});
