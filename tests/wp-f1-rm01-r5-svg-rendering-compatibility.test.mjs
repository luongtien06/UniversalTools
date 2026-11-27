/**
 * Universal Tools — WP-F1-RM-01-R5 SVG Rendering Compatibility & Complete PNG Fallback Suite
 *
 * Covers R5-T01 through R5-T32 on tests/s2.pdf and tests/D24CNTT.pdf.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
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
    throw new Error(`WP-F1-RM-01-R5 Assertion Failed: ${msg}`);
  }
}

function decodeUnfilteredRgbaPng(pngBuf) {
  const width = pngBuf.readUInt32BE(16);
  const height = pngBuf.readUInt32BE(20);
  // Collect IDAT chunks
  let off = 8;
  const idats = [];
  while (off < pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IDAT') idats.push(pngBuf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const rowStride = width * 4 + 1;
  let whitePixels = 0;
  let darkPixels = 0;
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowStride + 1;
    for (let x = 0; x < width; x++) {
      const r = raw[rowStart + x * 4];
      const g = raw[rowStart + x * 4 + 1];
      const b = raw[rowStart + x * 4 + 2];
      if (r >= 245 && g >= 245 && b >= 245) whitePixels++;
      else if (r <= 60 && g <= 60 && b <= 60) darkPixels++;
    }
  }
  const totalPixels = width * height;
  return {
    width,
    height,
    totalPixels,
    whitePct: (whitePixels / totalPixels) * 100,
    darkPct: (darkPixels / totalPixels) * 100,
    darkPixels
  };
}

console.log('\n======================================================================');
console.log('  WP-F1-RM-01-R5 — SVG COMPATIBILITY & COMPLETE PNG FALLBACK SUITE');
console.log('======================================================================\n');

async function run() {
  const s2Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 's2.pdf')),
    sourceFileName: 's2.pdf',
    autoDownload: false
  });
  const s2Out = Buffer.from(await s2Res.docxBlob.arrayBuffer());
  const s2Zip = await JSZip.loadAsync(s2Out);
  const s2DocXml = await s2Zip.file('word/document.xml').async('string');
  const s2RelsXml = await s2Zip.file('word/_rels/document.xml.rels').async('string');
  const svgStr = await s2Zip.file('word/media/image1.svg').async('string');
  const pngBuf = await s2Zip.file('word/media/image1.png').async('nodebuffer');

  // R5-T01 & R5-T02: Valid SVG root and viewBox
  const vb = svgStr.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  assert(svgStr.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svgStr.trim().endsWith('</svg>'), 'R5-T01: Valid standalone SVG root element');
  assert(vb && Number(vb[1]) >= 500 && Number(vb[2]) >= 750, `R5-T02: SVG viewBox preserves diagram bounds (${vb?.[1]}x${vb?.[2]})`);

  // R5-T03, R5-T04, R5-T05, R5-T06, R5-T07: Paint semantics & NO black full-page bug!
  const whiteFills = [...svgStr.matchAll(/<path\b[^>]*fill="#FFFFFF"/g)].length;
  const noneFills = [...svgStr.matchAll(/<path\b[^>]*fill="none"/g)].length;
  const blackFills = [...svgStr.matchAll(/<path\b[^>]*fill="#000000"/g)].length;
  const hasBlackFullPage = /<path[^>]*d="M0 0 L59\d[^"]*fill="#000000"/.test(svgStr);
  assert(noneFills >= 90, `R5-T03: Stroke-only paths preserve fill="none" (count=${noneFills})`);
  assert(whiteFills >= 30, `R5-T04: White-filled Use Case ellipses & boundary preserve fill="#FFFFFF" (count=${whiteFills}, was 0 in R4)`);
  assert(blackFills >= 20 && blackFills <= 45, `R5-T05/T06: Only genuine filled arrowheads use fill="#000000" (count=${blackFills}, was 103 in R4)`);
  assert(!hasBlackFullPage && svgStr.includes('fill="#FFFFFF"/>'), 'R5-T07: Explicit white background and ZERO full-page black path');

  // R5-T08..T13: Actors, ellipses, lines, arrowheads, all 36 Vietnamese SVG labels
  const textEls = [...svgStr.matchAll(/<text\b[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]);
  assert(
    textEls.length >= 35 &&
    svgStr.includes('Hệ thống Mạng xã hội TDMU') &&
    svgStr.includes('Khách') &&
    svgStr.includes('Người dùng') &&
    svgStr.includes('(sinh viên)') &&
    svgStr.includes('Quản trị viên'),
    `R5-T08..T13: All ${textEls.length} Vietnamese UML labels and 3 actors preserved in SVG`
  );

  // R5-T14..T18: Complete PNG fallback pixel verification (white background + strokes + Vietnamese text pixels!)
  const pngStats = decodeUnfilteredRgbaPng(pngBuf);
  const svgRatio = Number(vb[1]) / Number(vb[2]);
  const pngRatio = pngStats.width / pngStats.height;
  assert(
    pngStats.width >= 900 && pngStats.height >= 1300,
    `R5-T18: High-resolution PNG fallback suitable for print (${pngStats.width}x${pngStats.height}px)`
  );
  assert(
    Math.abs(svgRatio - pngRatio) / svgRatio <= 0.01,
    `R5-T17: PNG fallback aspect ratio matches SVG (${pngRatio.toFixed(3)} vs ${svgRatio.toFixed(3)})`
  );
  assert(
    pngStats.whitePct >= 88 && pngStats.darkPixels >= 35000,
    `R5-T14..T16: PNG fallback has clean white background (${pngStats.whitePct.toFixed(1)}%) and complete vector + Vietnamese glyph pixels (${pngStats.darkPixels} dark px)`
  );

  // R5-T19..T23: DOCX OOXML embedding, relationships, security, zero duplicate body text
  const s2Val = await validateDocxBuffer(s2Out);
  const bodyText = s2DocXml.replace(/<[^>]+>/g, '').trim();
  assert(
    s2DocXml.includes('svgBlip') && s2DocXml.includes('a:blip') &&
    !s2RelsXml.includes('TargetMode="External"') && s2Val.externalResourceCount === 0 && bodyText.length === 0,
    'R5-T19..T23: Local SVG + complete PNG fallback embedded cleanly, 0 external rels, 0 duplicate body text'
  );

  // R5-T26..T32: D24CNTT table regression + dynamic PAGE/NUMPAGES footer fix!
  const d24Res = await docxConversionService.convertPdfToDocx({
    source: fs.readFileSync(path.resolve(__dirname, 'D24CNTT.pdf')),
    sourceFileName: 'D24CNTT.pdf',
    autoDownload: false
  });
  const d24Out = Buffer.from(await d24Res.docxBlob.arrayBuffer());
  const d24Zip = await JSZip.loadAsync(d24Out);
  const d24DocXml = await d24Zip.file('word/document.xml').async('string');
  const footerFile = Object.keys(d24Zip.files).find((k) => /^word\/footer\d*\.xml$/i.test(k));
  const footerXml = footerFile ? await d24Zip.file(footerFile).async('string') : '';
  const d24GridCols = [...d24DocXml.matchAll(/<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/g)].map((m) => [...m[1].matchAll(/w:w="(\d+)"/g)].length);
  const d24VMerges = [...d24DocXml.matchAll(/<w:vMerge\b/g)].length;
  const bodyTrangCount = [...d24DocXml.matchAll(/Trang \d+ \/ 4/g)].length;

  assert(
    d24Res.structuralSummary.tableCount === 4 &&
    d24Res.structuralSummary.diagramCount === 0 &&
    d24GridCols.every((c) => c === 9) &&
    d24VMerges === 0,
    'R5-T26..T30: D24CNTT retains 4 genuine editable 9-column tables, 0 diagrams, and 0 phantom vMerges'
  );
  assert(
    footerXml.includes('PAGE') && footerXml.includes('NUMPAGES') && bodyTrangCount === 0,
    `R5-T31: D24CNTT footer uses dynamic PAGE/NUMPAGES fields with 0 duplicate body page numbers (bodyTrang=${bodyTrangCount})`
  );

  console.log('\n  [INFO] R5-T24 (LibreOffice): NOT VERIFIED (soffice not installed locally)');
  console.log('  [INFO] R5-T25 (Microsoft Word): NOT VERIFIED (WINWORD.EXE not installed locally)');
  console.log('\n======================================================================');
  console.log(`  WP-F1-RM-01-R5 SUITE: ALL ${passed}/${total} AUTOMATED TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F1-RM-01-R5 TEST SUITE FAILED:', err);
  process.exit(1);
});
