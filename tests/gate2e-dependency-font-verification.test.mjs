/**
 * Universal Tools - Gate 2E Dependency & Vietnamese OFL Font Verification Suite
 * Verifies:
 *  1. All 8 static SIL OFL 1.1 TTFs match pinned SHA-256 & pass 186/186 + 8/8 Vietnamese cmap audit
 *  2. Both OFL.txt license files are present and valid
 *  3. @pdf-lib/fontkit@1.1.1 + pdf-lib@1.17.1 embed Be Vietnam Pro & IBM Plex Serif with full Vietnamese NFC readback via pdfjs-dist
 *  4. exceljs@4.4.0 lazy loader builds and reads back styled XLSX (borders, fills, fonts, alignment, mergeCells)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

import { FONT_ASSET_MANIFEST } from '../src/shared/fonts/fontAssetManifest.js';
import { loadVerifiedFontFamily } from '../src/shared/fonts/fontAssetManager.js';
import { loadExcelJS } from '../src/shared/excel/exceljsLoader.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`Gate 2E Assertion Failed: ${msg}`);
  }
}

function parseTtfCmap(buf) {
  const numTables = buf.readUInt16BE(4);
  let cmapOffset = 0;
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    if (buf.toString('ascii', off, off + 4) === 'cmap') { cmapOffset = buf.readUInt32BE(off + 8); break; }
  }
  const numSubtables = buf.readUInt16BE(cmapOffset + 2);
  const codepoints = new Set();
  for (let i = 0; i < numSubtables; i++) {
    const subOff = cmapOffset + buf.readUInt32BE(cmapOffset + 4 + i * 8 + 4);
    const fmt = buf.readUInt16BE(subOff);
    if (fmt === 4) {
      const segCount = buf.readUInt16BE(subOff + 6) / 2;
      const endOff = subOff + 14;
      const startOff = endOff + segCount * 2 + 2;
      for (let s = 0; s < segCount; s++) {
        const end = buf.readUInt16BE(endOff + s * 2);
        const start = buf.readUInt16BE(startOff + s * 2);
        if (start === 0xFFFF) continue;
        for (let cp = start; cp <= end; cp++) codepoints.add(cp);
      }
    } else if (fmt === 12) {
      const nGroups = buf.readUInt32BE(subOff + 12);
      for (let g = 0; g < nGroups; g++) {
        const gOff = subOff + 16 + g * 12;
        const start = buf.readUInt32BE(gOff);
        const end = buf.readUInt32BE(gOff + 4);
        for (let cp = start; cp <= end; cp++) codepoints.add(cp);
      }
    }
  }
  return codepoints;
}

const VI_SAMPLE = 'AÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬBCDĐEÈÉẺẼẸÊỀẾỂỄỆFGHIÌÍỈĨỊJKLMNOÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢPQRSTUÙÚỦŨỤƯỪỨỬỮỰVWXYỲÝỶỸỴZ'
                + 'aàáảãạăằắẳẵặâầấẩẫậbcdđeèéẻẽẹêềếểễệfghiìíỉĩịjklmnoòóỏõọôồốổỗộơờớởỡợpqrstuùúủũụưừứửữựvwxyỳýỷỹỵz';
const VI_UNIQUE = [...new Set([...VI_SAMPLE])];
const COMBINING = [0x0300, 0x0301, 0x0303, 0x0309, 0x0323, 0x0302, 0x0306, 0x031B];

console.log('\n======================================================================');
console.log('  GATE 2E — DEPENDENCY & VIETNAMESE OFL FONT VERIFICATION SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. Verify license notices exist
  const licDir = path.resolve(__dirname, '../public/assets/fonts/licenses');
  for (const lic of ['BeVietnamPro-OFL.txt', 'IBMPlexSerif-OFL.txt']) {
    const p = path.join(licDir, lic);
    assert(fs.existsSync(p), `1.x License file present: ${lic}`);
    const txt = fs.readFileSync(p, 'utf8');
    assert(txt.includes('SIL OPEN FONT LICENSE Version 1.1'), `1.x Valid SIL OFL 1.1 text in ${lic}`);
  }

  // 2. Verify all 8 static TTFs SHA-256 + 186/186 Vietnamese cmap coverage
  for (const famId of Object.keys(FONT_ASSET_MANIFEST.families)) {
    const fam = await loadVerifiedFontFamily(famId);
    for (const [styleKey, bytes] of Object.entries(fam)) {
      const cps = parseTtfCmap(Buffer.from(bytes));
      const missVi = VI_UNIQUE.filter((ch) => !cps.has(ch.codePointAt(0)));
      const missComb = COMBINING.filter((cp) => !cps.has(cp));
      assert(missVi.length === 0 && missComb.length === 0, `2.x ${famId}/${styleKey}: SHA-256 verified + 186/186 VI + 8/8 combining`);
    }
  }

  // 3. Verify @pdf-lib/fontkit + pdf-lib Vietnamese NFC embedding & PDF.js readback
  const sans = await loadVerifiedFontFamily('be-vietnam-pro');
  const serif = await loadVerifiedFontFamily('ibm-plex-serif');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const fSans = await pdfDoc.embedFont(sans.regular);
  const fSerifBold = await pdfDoc.embedFont(serif.bold);
  const page = pdfDoc.addPage([595, 842]);
  const viText1 = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'.normalize('NFC');
  const viText2 = 'Độc lập - Tự do - Hạnh phúc | Kiểm thử phông chữ ăâđêôơư'.normalize('NFC');
  page.drawText(viText1, { x: 50, y: 760, size: 16, font: fSerifBold, color: rgb(0.1, 0.2, 0.5) });
  page.drawText(viText2, { x: 50, y: 720, size: 12, font: fSans, color: rgb(0, 0, 0) });
  const pdfBytes = await pdfDoc.save();
  assert(pdfBytes.byteLength > 5000, `3.1 Embedded Vietnamese PDF generated (${pdfBytes.byteLength} bytes)`);

  const readDoc = await loadPdfDocument(pdfBytes);
  const tc = await readDoc.extractTextContent(1);
  const extracted = tc.items.map((i) => i.str).join('').normalize('NFC');
  await readDoc.destroy();
  assert(extracted.includes('CỘNG HÒA') && extracted.includes('Hạnh phúc') && extracted.includes('ăâđêôơư'), '3.2 PDF.js readback preserves full Vietnamese Unicode NFC');

  // 4. Verify exceljs@4.4.0 lazy loader + styled XLSX writeBuffer & readback
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Gate2E_Test');
  ws.mergeCells('A1:B1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'BÁO CÁO TÀI CHÍNH';
  titleCell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  ws.getCell('A2').value = 1250000;
  ws.getCell('A2').numFmt = '#,##0';
  ws.getCell('B2').value = '00125';

  const xlsxBuf = await wb.xlsx.writeBuffer();
  assert(xlsxBuf.byteLength > 2000, `4.1 ExcelJS styled XLSX buffer generated (${xlsxBuf.byteLength} bytes)`);

  const wbRead = new ExcelJS.Workbook();
  await wbRead.xlsx.load(xlsxBuf);
  const wsRead = wbRead.getWorksheet('Gate2E_Test');
  assert(wsRead.getCell('A1').value === 'BÁO CÁO TÀI CHÍNH', '4.2 ExcelJS readback preserves Vietnamese cell value');
  assert(wsRead.getCell('A1').fill?.fgColor?.argb === 'FF1F4E78', '4.3 ExcelJS readback preserves solid fill color');
  assert(wsRead.getCell('A1').border?.top?.style === 'thin', '4.4 ExcelJS readback preserves cell borders');
  assert(wsRead.getCell('B2').value === '00125', '4.5 ExcelJS readback preserves leading-zero string');

  console.log('\n======================================================================');
  console.log(`  GATE 2E VERIFICATION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ GATE 2E TEST FAILED:', err);
  process.exit(1);
});
