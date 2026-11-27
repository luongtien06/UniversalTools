/**
 * Universal Tools - Gate 3D F4 (Camera Capture -> Excel / Word / PDF) Verification Suite
 */

import JSZip from 'jszip';
import { CameraStreamController } from '../src/modules/camera/cameraStreamController.js';
import { CameraSessionService } from '../src/modules/camera/cameraSessionService.js';
import { loadExcelJS } from '../src/shared/excel/exceljsLoader.js';
import { validateDocxBuffer } from '../src/modules/document/services/docxValidator.js';
import { loadPdfDocument } from '../src/modules/pdf/pdfEngine.js';

let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`Gate 3D Assertion Failed: ${msg}`);
  }
}

function makeTableRgba(width = 600, height = 300) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255);
  const drawRect = (x1, y1, x2, y2) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const off = (y * width + x) * 4;
        rgba[off] = 20; rgba[off + 1] = 20; rgba[off + 2] = 20; rgba[off + 3] = 255;
      }
    }
  };
  for (const y of [40, 100, 160, 220]) drawRect(40, y, 540, y + 2);
  for (const x of [40, 200, 380, 540]) drawRect(x, 40, x + 2, 222);
  return { rgba, width, height };
}

console.log('\n======================================================================');
console.log('  GATE 3D — F4 (CAMERA CAPTURE -> EXCEL / WORD / PDF) TEST SUITE');
console.log('======================================================================\n');

async function run() {
  // 1. Camera Stream Lifecycle, Denied Permission & Guaranteed Track Stop
  let trackStopped = false;
  const mockStream = {
    getTracks: () => [{ stop: () => { trackStopped = true; } }],
    getVideoTracks: () => [{ getSettings: () => ({ width: 1920, height: 1080 }) }]
  };
  const camOk = new CameraStreamController({
    mediaDevices: { getUserMedia: async () => mockStream }
  });
  assert(camOk.isLiveCameraSupported(), '1.1 Camera capability detected');
  const startInfo = await camOk.start(null);
  assert(startInfo.active && startInfo.width === 1920, '1.2 Camera started only on explicit start() call');
  camOk.stop();
  assert(trackStopped && !camOk.isActive(), '1.3 MediaStreamTrack.stop() guaranteed on stop/unmount');

  const camDenied = new CameraStreamController({
    mediaDevices: {
      getUserMedia: async () => { const e = new Error('Denied'); e.name = 'NotAllowedError'; throw e; }
    }
  });
  let deniedCode = null;
  try { await camDenied.start(null); } catch (e) { deniedCode = e.code; }
  assert(deniedCode === 'CAMERA_PERMISSION_DENIED', '1.4 Permission denied handled gracefully with CAMERA_PERMISSION_DENIED');

  // 2. Multi-page Session: Add, Reorder, Rotate, Perspective Warp, Enhance, Delete
  const session = new CameraSessionService();
  const img = makeTableRgba(600, 300);
  const p1 = session.addPage({ ...img });
  const p2 = session.addPage({ ...img });
  assert(session.getPages().length === 2, '2.1 Multi-page capture session holds 2 pages');
  session.reorderPage(1, 0);
  assert(session.getPages()[0].id === p2.id, '2.2 Page reorder works cleanly');
  session.rotatePage(p2.id, 90);
  assert(session.getPages()[0].rotation === 90, '2.3 Page rotation updated (90°)');
  session.enhanceAndWarpPage(p2.id, {
    corners: [{ x: 0, y: 0 }, { x: 599, y: 0 }, { x: 599, y: 299 }, { x: 0, y: 299 }],
    preset: 'document_clean'
  });
  assert(session.getPages()[0].preset === 'document_clean', '2.4 Perspective warp & document_clean enhancement applied');
  session.deletePage(p1.id);
  assert(session.getPages().length === 1, '2.5 Page deletion works cleanly');

  // 3. Camera -> Editable Excel (.xlsx) via F3 ScanToExcelService
  const mockWords = [
    { text: 'STT', bbox: { x0: 60, y0: 60, x1: 120, y1: 80 }, confidence: 95 },
    { text: 'Sản phẩm', bbox: { x0: 220, y0: 60, x1: 330, y1: 80 }, confidence: 94 },
    { text: 'Số tiền', bbox: { x0: 410, y0: 60, x1: 500, y1: 80 }, confidence: 96 },
    { text: '001', bbox: { x0: 60, y0: 120, x1: 110, y1: 140 }, confidence: 93 },
    { text: 'Cà phê sữa đá', bbox: { x0: 220, y0: 120, x1: 340, y1: 140 }, confidence: 92 },
    { text: '35.000', bbox: { x0: 410, y0: 120, x1: 480, y1: 140 }, confidence: 97 }
  ];
  const xlRes = await session.exportToExcel({
    fileName: 'hoa_don_camera',
    autoDownload: false,
    ocrRecognizeFn: async () => ({ words: mockWords, confidence: 94 })
  });
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlRes.xlsxBytes);
  assert(wb.worksheets[0].getCell('B2').value === 'Cà phê sữa đá' && wb.worksheets[0].getCell('C2').value === 35000, '3.1 Camera -> Excel produces genuine editable Vietnamese XLSX cells');

  // 4. Camera -> Editable Word (.docx) via shared UT-DocIR + F1 docxBuilder
  const docRes = await session.exportToWord({
    fileName: 'bien_ban_camera',
    autoDownload: false,
    ocrRecognizeFn: async () => ({ text: 'BIÊN BẢN BÀN GIAO\nCộng hòa Xã hội Chủ nghĩa Việt Nam', confidence: 94 })
  });
  const zip = await JSZip.loadAsync(await docRes.docxBlob.arrayBuffer());
  const docPlain = (await zip.file('word/document.xml').async('text')).replace(/<[^>]+>/g, '');
  const valDocx = await validateDocxBuffer(new Uint8Array(await docRes.docxBlob.arrayBuffer()));
  assert(docPlain.includes('BIÊN BẢN BÀN GIAO') && docPlain.includes('Việt Nam') && valDocx.entryCount > 0, '4.1 Camera -> Word produces valid editable Vietnamese DOCX');

  // 5. Camera -> Searchable Vietnamese PDF (.pdf) via pdf-lib + fontkit + Be Vietnam Pro
  const pdfRes = await session.exportToPdf({
    fileName: 'ho_so_camera',
    autoDownload: false,
    searchable: true,
    ocrRecognizeFn: async () => ({ text: 'HỒ SƠ QUÉT CAMERA TIẾNG VIỆT 2026', confidence: 95 })
  });
  const pdfDoc = await loadPdfDocument(pdfRes.pdfBytes);
  const pdfText = (await pdfDoc.extractTextContent(1)).items.map((i) => i.str).join(' ').normalize('NFC');
  await pdfDoc.destroy();
  assert(pdfText.includes('HỒ SƠ QUÉT CAMERA TIẾNG VIỆT 2026'), '5.1 Camera -> Searchable PDF preserves selectable Vietnamese Unicode NFC');

  session.clearSession();
  assert(session.getPages().length === 0, '5.2 Session cleared cleanly');

  console.log('\n======================================================================');
  console.log(`  GATE 3D F4 VERIFICATION SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ GATE 3D TEST FAILED:', err);
  process.exit(1);
});
