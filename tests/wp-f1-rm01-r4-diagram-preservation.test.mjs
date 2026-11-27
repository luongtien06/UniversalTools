/**
 * Universal Tools — WP-F1-RM-01-R4 Diagram, Vector Graphics & Spatial Layout Preservation Suite
 *
 * Covers R4-T01 through R4-T22 on tests/s2.pdf (UML Use-Case Diagram) and tests/D24CNTT.pdf
 * (4-page 9-column academic curriculum table regression).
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
    throw new Error(`WP-F1-RM-01-R4 Assertion Failed: ${msg}`);
  }
}

console.log('\n======================================================================');
console.log('  WP-F1-RM-01-R4 — DIAGRAM & VECTOR GRAPHICS PRESERVATION SUITE');
console.log('======================================================================\n');

async function run() {
  const s2Path = path.resolve(__dirname, 's2.pdf');
  const s2Buf = fs.readFileSync(s2Path);
  const s2Res = await docxConversionService.convertPdfToDocx({
    source: s2Buf,
    sourceFileName: 's2.pdf',
    autoDownload: false
  });
  const s2Out = new Uint8Array(await s2Res.docxBlob.arrayBuffer());
  const s2Zip = await JSZip.loadAsync(s2Out);
  const s2DocXml = await s2Zip.file('word/document.xml').async('string');
  const s2RelsXml = await s2Zip.file('word/_rels/document.xml.rels').async('string');
  const svgFiles = Object.keys(s2Zip.files).filter((k) => /^word\/media\/.*\.svg$/i.test(k));
  const pngFiles = Object.keys(s2Zip.files).filter((k) => /^word\/media\/.*\.png$/i.test(k));
  const svgXml = svgFiles.length > 0 ? await s2Zip.file(svgFiles[0]).async('string') : '';
  const pngBytes = pngFiles.length > 0 ? await s2Zip.file(pngFiles[0]).async('uint8array') : new Uint8Array(0);

  // R4-T01: UML diagram detection
  assert(
    s2Res.structuralSummary.diagramCount === 1 && svgFiles.length === 1 && pngFiles.length === 1,
    `R4-T01: s2.pdf UML diagram detected and embedded (diagrams=${s2Res.structuralSummary.diagramCount}, svg=${svgFiles.length}, pngFallback=${pngFiles.length})`
  );

  // R4-T02: Diagram not classified as a table
  assert(
    s2Res.structuralSummary.tableCount === 0 && !s2DocXml.includes('<w:tbl'),
    'R4-T02: UML diagram is NOT misclassified as a Word table'
  );

  // R4-T03: All three actors retained visually (vector paths + actor labels)
  const hasActors =
    svgXml.includes('Khách') &&
    svgXml.includes('Người dùng') &&
    svgXml.includes('(sinh viên)') &&
    svgXml.includes('Quản trị viên');
  assert(hasActors, 'R4-T03: All three actors (Khách, Người dùng (sinh viên), Quản trị viên) retained in diagram SVG');

  // R4-T04: Use Case ellipses / curved shapes retained (curveTo commands 'C' in SVG paths)
  const pathCount = [...svgXml.matchAll(/<path\b/g)].length;
  const curveCmdCount = [...svgXml.matchAll(/\bC-?\d/g)].length;
  assert(
    pathCount >= 100 && curveCmdCount >= 500,
    `R4-T04: Use Case ellipses & curved vector shapes retained (paths=${pathCount}, cubicCurves=${curveCmdCount})`
  );

  // R4-T05: System boundary outer rectangle retained inside SVG
  assert(
    svgXml.includes('Hệ thống Mạng xã hội TDMU') && pathCount >= 100,
    'R4-T05: Outer system boundary rectangle and title retained in vector SVG'
  );

  // R4-T06 & R4-T07: Association lines & arrowheads retained (lineTo commands 'L' + closed arrowhead paths 'Z')
  const lineCmdCount = [...svgXml.matchAll(/\bL-?\d/g)].length;
  const closePathCount = [...svgXml.matchAll(/\bZ"/g)].length;
  assert(
    lineCmdCount >= 100 && closePathCount >= 50,
    `R4-T06/T07: Association lines and closed arrowheads retained (lineSegments=${lineCmdCount}, closedShapes=${closePathCount})`
  );

  // R4-T08 & R4-T16: All key Vietnamese UML labels preserved with intact Unicode (zero inter-character spaces)
  const requiredLabels = [
    'Hệ thống Mạng xã hội TDMU',
    'Đăng ký',
    'Đăng nhập',
    'Quên/ đổi mật khẩu',
    'Xem tin/ chợ/ kết nối',
    'Xem trang cá nhân khác',
    'Kết bạn và Theo dõi',
    'Quản lý thông tin cá nhân',
    'Quản lý tác vụ Agent',
    'Quản lý quyền Agent',
    'Quản lý phiên hội thoại với Agent',
    'Nhắn tin và Trò chuyện',
    'Quản lý bài đăng Kết nối',
    'Xem báo cáo vi phạm',
    'và gửi cảnh báo',
    'Quản lý Phòng nhắn tin'
  ];
  const missingLabels = requiredLabels.filter((lbl) => !svgXml.includes(lbl));
  assert(
    missingLabels.length === 0,
    `R4-T08/T16: All ${requiredLabels.length} required Vietnamese UML labels preserved intact (missing=${missingLabels.length})`
  );

  // R4-T09 & R4-T10: Spatial geometry — SVG <text> elements carry exact relative (x, y) coordinates matching source layout
  const textEls = [...svgXml.matchAll(/<text\s+x="([^"]+)"\s+y="([^"]+)"[^>]*>([^<]+)<\/text>/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
    text: m[3]
  }));
  const actorKhach = textEls.find((t) => t.text === 'Khách');
  const actorAdmin = textEls.find((t) => t.text === 'Quản trị viên');
  const titleEl = textEls.find((t) => t.text.includes('Hệ thống Mạng xã hội TDMU'));
  assert(
    actorKhach && actorAdmin && titleEl && actorKhach.x < titleEl.x && actorKhach.y < actorAdmin.y,
    'R4-T09/T10: Spatial coordinates preserve left-side actor column (Khách above Quản trị viên) and centered system title'
  );

  // R4-T11 & R4-T12: Aspect ratio & page placement (drawing <wp:extent> matches SVG viewBox ratio within 2%)
  const vbMatch = svgXml.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const extMatch = s2DocXml.match(/<wp:extent\s+cx="(\d+)"\s+cy="(\d+)"/);
  const vbRatio = Number(vbMatch[1]) / Number(vbMatch[2]);
  const extRatio = Number(extMatch[1]) / Number(extMatch[2]);
  const ratioDiff = Math.abs(vbRatio - extRatio) / vbRatio;
  assert(
    ratioDiff <= 0.02,
    `R4-T11/T12: Aspect ratio preserved cleanly (svgRatio=${vbRatio.toFixed(3)}, docxRatio=${extRatio.toFixed(3)}, diff=${(ratioDiff * 100).toFixed(2)}%)`
  );

  // R4-T13 & R4-T14: Valid local OOXML embedding, valid PNG fallback header, 0 external relationships
  const hasPngSig = pngBytes[0] === 137 && pngBytes[1] === 80 && pngBytes[2] === 78 && pngBytes[3] === 71;
  const s2Val = await validateDocxBuffer(s2Out);
  assert(
    s2DocXml.includes('svgBlip') && s2DocXml.includes('a:blip') && hasPngSig &&
    !s2RelsXml.includes('TargetMode="External"') && s2Val.externalResourceCount === 0,
    'R4-T13/T14: Local SVG + PNG fallback embedded cleanly with 0 external relationships (passes docxValidator)'
  );

  // R4-T15: Zero duplicate visible diagram text paragraphs outside the embedded diagram
  const bodyPlain = s2DocXml.replace(/<[^>]+>/g, '').trim();
  assert(
    !bodyPlain.includes('Hệ thống Mạng xã hội TDMU') && !bodyPlain.includes('Quản lý thông tin cá nhân'),
    `R4-T15: Zero duplicate visible diagram labels overlaid as body paragraphs (bodyTextLen=${bodyPlain.length})`
  );

  // R4-T17 .. R4-T22: D24CNTT.pdf genuine editable tables MUST remain 100% untouched (zero diagram misclassification!)
  const d24Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'D24CNTT.pdf')),
    sourceFileName: 'D24CNTT.pdf',
    autoDownload: false
  });
  const d24Out = new Uint8Array(await d24Res.docxBlob.arrayBuffer());
  const d24Zip = await JSZip.loadAsync(d24Out);
  const d24Xml = await d24Zip.file('word/document.xml').async('string');
  const d24SvgCount = Object.keys(d24Zip.files).filter((k) => /\.svg$/i.test(k)).length;
  const d24VMerges = [...d24Xml.matchAll(/<w:vMerge\b/g)].length;
  const d24GridCols = [...d24Xml.matchAll(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/g)].map((m) =>
    [...m[1].matchAll(/w:w="(\d+)"/g)].length
  );
  assert(
    d24Res.structuralSummary.tableCount === 4 &&
    d24Res.structuralSummary.diagramCount === 0 &&
    d24SvgCount === 0 &&
    d24GridCols.every((c) => c === 9) &&
    d24VMerges === 0,
    'R4-T17..T22: D24CNTT.pdf preserves 4 genuine editable 9-column tables, 0 diagrams, and 0 phantom vMerges'
  );

  console.log('\n======================================================================');
  console.log(`  WP-F1-RM-01-R4 SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F1-RM-01-R4 TEST SUITE FAILED:', err);
  process.exit(1);
});
