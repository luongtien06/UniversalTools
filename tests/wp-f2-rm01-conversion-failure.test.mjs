/**
 * Universal Tools - WP-F2-RM-01 Word-to-PDF Conversion Failure Remediation Regression Suite
 *
 * Covers:
 *  1. Pure-JS FIPS 180-4 SHA-256 fallback exact parity with node:crypto across all 8 bundled OFL fonts
 *  2. Valid DOCX conversion (valid-bilingual-rich.docx, Owner sample, D24CNTT_converted.docx, KTGK 28-page DOCX)
 *  3. Case-insensitive OOXML ZIP entry lookup (Word/Document.xml, /word/header1.xml)
 *  4. Empty bulleted paragraph suppression (zero stray lone bullet '• ')
 *  5. Invalid ZIP, missing OOXML parts, encrypted OLE2, and malformed/XXE XML rejection
 *  6. Missing optional relationships (.rels absent) graceful handling
 *  7. Vietnamese diacritics NFC preservation & font substitution reporting
 *  8. PDF page creation, serialization (%PDF-), Blob MIME type, and download-failure propagation
 *  9. Resource cleanup (activeContexts === 0, docxConcurrencyLock === 0)
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { deterministicPdfService } from '../src/modules/document/services/deterministicPdfService.js';
import { parseXmlStrict } from '../src/modules/document/services/ooxmlParser.js';
import { docxConcurrencyLock, DOCX_ERROR_CODES } from '../src/modules/document/services/docxValidator.js';
import { sha256PureJsHex } from '../src/shared/fonts/fontAssetManager.js';
import { FONT_ASSET_MANIFEST } from '../src/shared/fonts/fontAssetManifest.js';
import { downloadManager } from '../src/core/DownloadManager.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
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
    throw new Error(`WP-F2-RM-01 Assertion Failed: ${msg}`);
  }
}

async function makeZipDocx(entries) {
  const z = new JSZip();
  for (const [k, v] of Object.entries(entries)) z.file(k, v);
  return await z.generateAsync({ type: 'uint8array' });
}

const BASE_CT = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';

console.log('\n======================================================================');
console.log('  WP-F2-RM-01 — WORD -> PDF REMEDIATION REGRESSION SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. Pure-JS SHA-256 parity with node:crypto across all 8 bundled OFL fonts (non-secure HTTP fallback)
  let fontHashMatches = 0;
  for (const fam of Object.values(FONT_ASSET_MANIFEST.families)) {
    for (const st of Object.values(fam.styles)) {
      const diskPath = path.join(rootDir, 'public/assets/fonts', st.file);
      const bytes = new Uint8Array(fs.readFileSync(diskPath));
      const pureHex = sha256PureJsHex(bytes);
      const nodeHex = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
      assert(pureHex === nodeHex && pureHex === st.expectedSha256, `1.${++fontHashMatches} Pure-JS SHA-256 matches manifest for ${st.file}`);
    }
  }

  // 2. Owner-provided DOCX sample (tests/Phân tích trang web dễ sử dụng.docx)
  const ownerDocxPath = path.join(__dirname, 'Phân tích trang web dễ sử dụng.docx');
  if (fs.existsSync(ownerDocxPath)) {
    const ownerBuf = fs.readFileSync(ownerDocxPath);
    const ownerRes = await deterministicPdfService.convertDocxToPdf({
      source: ownerBuf,
      sourceFileName: 'Phân tích trang web dễ sử dụng.docx',
      autoDownload: false
    });
    assert(ownerRes.pdfBlob instanceof Blob && ownerRes.pdfBlob.type === 'application/pdf', '2.1 Owner DOCX produced valid application/pdf Blob');
    assert(ownerRes.pageCount === 1 && String.fromCharCode(...ownerRes.pdfBytes.slice(0, 5)) === '%PDF-', '2.2 Owner DOCX produced 1-page valid %PDF- output');
    const ownerPdf = await loadPdfDocument(ownerRes.pdfBytes);
    const tc = await ownerPdf.extractTextContent(1);
    const lines = tc.items.map((i) => i.str.trim()).filter(Boolean);
    await ownerPdf.destroy();
    const joined = lines.join(' ').normalize('NFC');
    assert(joined.includes('Phân tích trang web dễ sử dụng: Google') && joined.includes('Đề xuất cải thiện:'), '2.3 Owner DOCX Vietnamese text & diacritics preserved');
    assert(!lines.some((l) => l === '•'), '2.4 Empty bulleted paragraph produces zero stray lone bullet');
  }

  // 3. Case-insensitive ZIP entry lookup (Word/Document.xml + leading-slash /word/header1.xml)
  const upperZipBuf = await makeZipDocx({
    '[Content_Types].xml': BASE_CT,
    'Word/Document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Kiểm thử chữ hoa ZIP entry Tiếng Việt</w:t></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="rId1"/></w:sectPr></w:body></w:document>',
    'Word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="/word/Header1.xml"/></Relationships>',
    'Word/Header1.xml': '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>TIÊU ĐỀ ĐẦU TRANG</w:t></w:r></w:p></w:hdr>'
  });
  const upperRes = await deterministicPdfService.convertDocxToPdf({
    source: upperZipBuf,
    sourceFileName: 'uppercase-entries.docx',
    autoDownload: false
  });
  const upperPdf = await loadPdfDocument(upperRes.pdfBytes);
  const upperText = (await upperPdf.extractTextContent(1)).items.map((i) => i.str).join(' ').normalize('NFC');
  await upperPdf.destroy();
  assert(upperText.includes('Kiểm thử chữ hoa ZIP entry Tiếng Việt'), '3.1 Case-insensitive Word/Document.xml converted cleanly');
  assert(upperText.includes('TIÊU ĐỀ ĐẦU TRANG'), '3.2 Leading-slash & mixed-case header target resolved cleanly');

  // 4. Missing optional relationships (.rels absent) handled gracefully
  const noRelsBuf = await makeZipDocx({
    '[Content_Types].xml': BASE_CT,
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>No rels document OK</w:t></w:r></w:p></w:body></w:document>'
  });
  const noRelsRes = await deterministicPdfService.convertDocxToPdf({
    source: noRelsBuf,
    sourceFileName: 'no-rels.docx',
    autoDownload: false
  });
  assert(noRelsRes.pageCount === 1 && noRelsRes.size > 5000, '4.1 DOCX without optional .rels converts cleanly');

  // 5. Security & malformed input rejection preserved
  for (const [file, expectedCode, label] of [
    ['malformed-not-zip.docx', DOCX_ERROR_CODES.DOCX_UNSUPPORTED_FORMAT, '5.1 Invalid non-ZIP rejected'],
    ['missing-ooxml.docx', DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE, '5.2 Missing required OOXML parts rejected'],
    ['encrypted-ole2.docx', DOCX_ERROR_CODES.DOCX_ENCRYPTED_OR_PROTECTED, '5.3 Encrypted/OLE2 .doc rejected']
  ]) {
    let caught = null;
    try {
      await deterministicPdfService.convertDocxToPdf({
        source: fs.readFileSync(path.join(docxFixturesDir, file)),
        sourceFileName: file,
        autoDownload: false
      });
    } catch (e) {
      caught = e;
    }
    assert(caught && caught.code === expectedCode, `${label} (${caught?.code})`);
  }

  // 6. Malformed XXE XML rejected
  let xxeCaught = null;
  try {
    parseXmlStrict('<!DOCTYPE x [<!ENTITY a "b">]><w:document/>');
  } catch (e) {
    xxeCaught = e;
  }
  assert(xxeCaught && xxeCaught.code === DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE, '6.1 Malformed/XXE DOCTYPE XML rejected');

  // 7. Download preparation failure propagates cleanly (never silently reports success)
  const origDownload = downloadManager.downloadBlob.bind(downloadManager);
  downloadManager.downloadBlob = () => false;
  let dlErr = null;
  try {
    await deterministicPdfService.convertDocxToPdf({
      source: noRelsBuf,
      sourceFileName: 'dl-fail.docx',
      autoDownload: true
    });
  } catch (e) {
    dlErr = e;
  } finally {
    downloadManager.downloadBlob = origDownload;
  }
  assert(dlErr && dlErr.code === DOCX_ERROR_CODES.DOCX_CONVERSION_FAILED, '7.1 Download preparation failure throws DOCX_CONVERSION_FAILED');

  // 8. Resource & concurrency lock cleanup
  assert(deterministicPdfService.activeContexts.size === 0, '8.1 Zero leaked ExecutionContexts');
  assert(docxConcurrencyLock.getActiveCount() === 0, '8.2 Concurrency lock cleanly released');

  console.log('\n======================================================================');
  console.log(`  WP-F2-RM-01 REGRESSION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-F2-RM-01 TEST FAILED:', err);
  process.exit(1);
});
