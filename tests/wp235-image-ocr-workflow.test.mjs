/**
 * Universal Tools - WP-2.3.5 Gate 2: Image OCR Workflow Test Suite
 * Tests OcrImageWorkflowService, ocrTextExporter, ocrWorkflowErrors,
 * FileManager/DownloadManager integration, cancellation, retry, immutability,
 * and real local Tesseract.js v7.0.0 recognition.
 */

import path from 'node:path';
import zlib from 'node:zlib';

import {
  OcrEngineService
} from '../src/modules/ocr/engine/OcrEngineService.js';
import { OcrWorkerAdapter } from '../src/modules/ocr/engine/OcrWorkerAdapter.js';
import { OCR_ERROR_CODES } from '../src/modules/ocr/engine/ocrErrors.js';
import {
  IMAGE_OCR_WORKFLOW_STATE,
  OcrImageWorkflowService
} from '../src/modules/ocr/workflows/ocrImageWorkflowService.js';
import {
  createOcrTextBlob,
  exportOcrTextAsTxt,
  formatImageOcrText
} from '../src/modules/ocr/workflows/ocrTextExporter.js';
import { OCR_WORKFLOW_ERROR_CODES } from '../src/modules/ocr/workflows/ocrWorkflowErrors.js';

let passed = 0;
let failed = 0;

function assert(desc, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ✔ [PASS] ${desc}`);
  } else {
    failed++;
    console.error(`  ✖ [FAIL] ${desc}${detail ? ` (${detail})` : ''}`);
  }
}

async function assertRejectsCode(desc, fn, expectedCode) {
  try {
    await fn();
    failed++;
    console.error(`  ✖ [FAIL] ${desc} (expected ${expectedCode}, resolved)`);
  } catch (err) {
    if (err && err.code === expectedCode) {
      passed++;
      console.log(`  ✔ [PASS] ${desc} [${err.code}]`);
    } else {
      failed++;
      console.error(`  ✖ [FAIL] ${desc} (expected ${expectedCode}, got ${err?.code || err?.message})`);
    }
  }
}

function makePngHeader(w, h) {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w, false);
  dv.setUint32(20, h, false);
  return b;
}

function makeJpegHeader(w, h) {
  // Minimal SOI + SOF0 marker with width & height
  const b = new Uint8Array(20);
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xc0;
  b[4] = 0x00; b[5] = 0x0b; b[6] = 0x08;
  b[7] = (h >> 8) & 0xff; b[8] = h & 0xff;
  b[9] = (w >> 8) & 0xff; b[10] = w & 0xff;
  return b;
}

function makeWebpHeader(w, h) {
  // Minimal RIFF....WEBPVP8X header
  const b = new Uint8Array(32);
  b.set(Buffer.from('RIFF'), 0);
  b.set(Buffer.from('WEBP'), 8);
  b.set(Buffer.from('VP8X'), 12);
  const wm1 = w - 1;
  const hm1 = h - 1;
  b[24] = wm1 & 0xff; b[25] = (wm1 >> 8) & 0xff; b[26] = (wm1 >> 16) & 0xff;
  b[27] = hm1 & 0xff; b[28] = (hm1 >> 8) & 0xff; b[29] = (hm1 >> 16) & 0xff;
  return b;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const l = Buffer.alloc(4); l.writeUInt32BE(data.length, 0);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([l, t, data, c]);
}

function generateTestPng(word = 'HELLO') {
  const glyphs = {
    H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110']
  };
  const scale = 6, pad = 24, charW = 5 * scale, gap = 2 * scale;
  const width = pad * 2 + word.length * (charW + gap);
  const height = pad * 2 + 7 * scale;
  const raw = Buffer.alloc(height * (1 + width), 255);
  for (let y = 0; y < height; y++) raw[y * (1 + width)] = 0;
  for (let ci = 0; ci < word.length; ci++) {
    const g = glyphs[word[ci]];
    if (!g) continue;
    const ox = pad + ci * (charW + gap);
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (g[gy][gx] === '1') {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              raw[(pad + gy * scale + sy) * (1 + width) + 1 + (ox + gx * scale + sx)] = 0;
            }
          }
        }
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

async function run() {
  console.log('======================================================================');
  console.log('  WP-2.3.5 GATE 2: IMAGE OCR WORKFLOW TEST SUITE');
  console.log('======================================================================\n');

  // --- 1. TXT EXPORTER TESTS ---
  console.log('--- 1. OCR TEXT EXPORTER TESTS ---');
  assert('1.1 formatImageOcrText normalizes CRLF -> LF and NFD -> NFC',
    formatImageOcrText('Tiê\u0301ng Viê\u0323t\r\nDòng 2\r\n') === 'Tiếng Việt\nDòng 2'
  );
  const txtBlob = createOcrTextBlob('Cộng hòa xã hội chủ nghĩa Việt Nam');
  assert('1.2 createOcrTextBlob creates UTF-8 text/plain Blob preserving Vietnamese',
    txtBlob.type.includes('text/plain') && (await txtBlob.text()) === 'Cộng hòa xã hội chủ nghĩa Việt Nam'
  );

  let downloadedName = null;
  let downloadedBlob = null;
  const mockDm = {
    generateSafeFileName(orig, action, ext) { return `${orig.replace(/\.[^.]+$/, '')}_${action}.${ext}`; },
    downloadBlob(blob, name) { downloadedBlob = blob; downloadedName = name; return true; }
  };
  const expRes = exportOcrTextAsTxt('Hello\r\nWorld', 'hoa_don.png', { downloadManager: mockDm });
  assert('1.3 exportOcrTextAsTxt triggers DownloadManager with safe .txt filename',
    expRes.downloaded === true && downloadedName === 'hoa_don_ocr.txt' && downloadedBlob.size === 11
  );

  // --- 2. VALIDATION, FILEMANAGER LIFECYCLE & IMMUTABILITY ---
  console.log('\n--- 2. VALIDATION, FILEMANAGER CLEANUP & IMMUTABILITY ---');
  let finishMockJob = null;
  let mockText = 'Báo cáo tài chính 2026';
  const mockEngine = new OcrEngineService({
    skipAssetVerification: true,
    isMobileFn: () => false,
    workerAdapter: new OcrWorkerAdapter({
      createWorkerImpl: async (langs, oem, opts) => ({
        async reinitialize() {},
        async setParameters() {},
        async recognize() {
          opts.logger({ status: 'recognizing text', progress: 0.5 });
          return new Promise((resolve) => {
            finishMockJob = () => resolve({ data: { text: mockText, confidence: 94.5, blocks: [] } });
          });
        },
        async terminate() {}
      })
    })
  });

  const addedIds = [];
  const removedIds = [];
  const mockFileMgr = {
    async addFile(file) {
      const id = `mf_${addedIds.length + 1}`;
      addedIds.push(id);
      return { id, objectUrl: `blob:mock/${id}` };
    },
    removeFile(id) {
      removedIds.push(id);
      return true;
    }
  };

  const wf = new OcrImageWorkflowService({
    ocrEngineService: mockEngine,
    fileManager: mockFileMgr,
    downloadManager: mockDm,
    errorHandler: { handle() {} }
  });

  const pngBytes = makePngHeader(800, 600);
  const pngCopyBefore = Buffer.from(pngBytes);
  const jpegBytes = makeJpegHeader(1024, 768);
  const webpBytes = makeWebpHeader(640, 480);

  const vPng = await wf.validateImageFile(pngBytes);
  const vJpg = await wf.validateImageFile(jpegBytes);
  const vWebp = await wf.validateImageFile(webpBytes);
  assert('2.1 validateImageFile accepts PNG, JPEG, WEBP headers with exact dimensions',
    vPng.format === 'png' && vPng.width === 800 &&
    vJpg.format === 'jpeg' && vJpg.width === 1024 &&
    vWebp.format === 'webp' && vWebp.width === 640
  );
  assert('2.2 Original input buffer is immutable after validation', Buffer.from(pngBytes).equals(pngCopyBefore));

  await assertRejectsCode(
    '2.3 Oversized image (>8000px) rejected before OCR with OCR_INPUT_TOO_LARGE',
    () => wf.validateImageFile(makePngHeader(8100, 100)),
    OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE
  );
  await assertRejectsCode(
    '2.4 Unsupported PDF magic bytes rejected with OCR_INPUT_UNSUPPORTED',
    () => wf.validateImageFile(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0, 0, 0, 0, 0, 0, 0])),
    OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED
  );

  // FileManager addFile & removeFile on replacement and clear
  const blob1 = new Blob([pngBytes], { type: 'image/png' });
  const blob2 = new Blob([jpegBytes], { type: 'image/jpeg' });
  const sel1 = await wf.selectImageFile(blob1);
  const sel2 = await wf.selectImageFile(blob2);
  assert('2.5 Selecting a second image revokes previous FileManager entry via removeFile()',
    sel1.managedFileId === 'mf_1' && sel2.managedFileId === 'mf_2' && removedIds.includes('mf_1')
  );

  // --- 3. EXECUTION, BLANK WARNING, DOUBLE SUBMIT, CANCEL, RETRY & EXPORT ---
  console.log('\n--- 3. EXECUTION, DOUBLE SUBMIT, CANCELLATION, RETRY & EXPORT ---');
  const states = [];
  const pRun = wf.runImageOcr(null, {
    languages: 'vie+eng',
    onStateChange: (s) => states.push(s)
  });
  await new Promise((r) => setTimeout(r, 15));

  // Double-submission guard while processing
  await assertRejectsCode(
    '3.1 Double submission while processing rejected with OCR_WORKFLOW_BUSY',
    () => wf.runImageOcr(blob1, { languages: 'eng' }),
    OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY
  );

  finishMockJob();
  const res1 = await pRun;
  assert('3.2 runImageOcr returns normalized OcrImageResult and state=completed',
    res1.language === 'vie+eng' &&
    res1.text === 'Báo cáo tài chính 2026' &&
    res1.confidence === 94.5 &&
    res1.warnings.length === 0 &&
    wf.getState().state === IMAGE_OCR_WORKFLOW_STATE.COMPLETED
  );

  const exportInfo = wf.exportResultAsTxt();
  assert('3.3 exportResultAsTxt exports latest result cleanly',
    exportInfo.downloaded === true && exportInfo.sizeBytes > 0
  );

  // Blank image -> completed_with_warnings
  mockText = '   ';
  const pBlank = wf.runImageOcr(blob1, { languages: 'eng' });
  await new Promise((r) => setTimeout(r, 15));
  finishMockJob();
  const resBlank = await pBlank;
  assert('3.4 Blank OCR result transitions to completed_with_warnings with warning message',
    resBlank.warnings.length === 1 && wf.getState().state === IMAGE_OCR_WORKFLOW_STATE.COMPLETED_WITH_WARNINGS
  );

  // Cancellation + stale suppression + retry
  mockText = 'Kết quả sau khi thử lại thành công';
  const pCancel = wf.runImageOcr(blob1, { languages: 'vie' });
  await new Promise((r) => setTimeout(r, 15));
  const staleResolve = finishMockJob;
  await wf.cancelImageOcr();
  if (staleResolve) staleResolve(); // Late resolution must be suppressed
  await assertRejectsCode(
    '3.5 Active cancellation rejects with OCR_TASK_CANCELLED',
    () => pCancel,
    OCR_ERROR_CODES.OCR_TASK_CANCELLED
  );
  assert('3.6 Cancelled workflow remains cancelled and suppresses stale result',
    wf.getState().state === IMAGE_OCR_WORKFLOW_STATE.CANCELLED && wf.getState().hasResult === false
  );

  // Retry after cancellation
  const pRetry = wf.retryImageOcr({ languages: 'vie' });
  await new Promise((r) => setTimeout(r, 15));
  finishMockJob();
  const resRetry = await pRetry;
  assert('3.7 retryImageOcr succeeds cleanly after cancellation',
    resRetry.text === 'Kết quả sau khi thử lại thành công' &&
    wf.getState().state === IMAGE_OCR_WORKFLOW_STATE.COMPLETED
  );

  // Clear releases FileManager entry & transient text
  await wf.clear();
  assert('3.8 clear() revokes managedFileId, resets to idle, and drops transient result',
    removedIds.includes('mf_2') && wf.getState().state === IMAGE_OCR_WORKFLOW_STATE.IDLE && wf.getState().hasResult === false
  );

  await assertRejectsCode(
    '3.9 exportResultAsTxt without result throws OCR_IMAGE_EXPORT_FAILED',
    () => Promise.resolve().then(() => wf.exportResultAsTxt()),
    OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED
  );

  await wf.dispose();
  await mockEngine.dispose();

  // --- 4. REAL TESSERACT.JS v7.0.0 IMAGE WORKFLOW INTEGRATION TEST ---
  console.log('\n--- 4. REAL IMAGE OCR WORKFLOW INTEGRATION (LOCAL PINNED MODELS) ---');
  const realEngine = new OcrEngineService({ skipAssetVerification: true, isMobileFn: () => false });
  const realWf = new OcrImageWorkflowService({
    ocrEngineService: realEngine,
    fileManager: mockFileMgr,
    downloadManager: mockDm,
    errorHandler: { handle() {} }
  });
  const realPng = generateTestPng('HELLO');
  const nodeOverrides = {
    workerPath: path.resolve('node_modules/tesseract.js/src/worker-script/node/index.js'),
    corePath: path.resolve('node_modules/tesseract.js-core'),
    langPath: path.resolve('public/assets/ocr/tessdata')
  };

  try {
    const realRes = await realWf.runImageOcr(realPng, {
      languages: 'eng',
      pathOverrides: nodeOverrides
    });
    assert('4.1 Real OcrImageWorkflowService recognized "HELLO" with local eng.traineddata.gz',
      realRes.text.toUpperCase().includes('HELLO') && realRes.confidence > 0 && realRes.language === 'eng',
      `got text="${realRes.text}", conf=${realRes.confidence}`
    );
  } finally {
    await realWf.dispose();
    await realEngine.dispose();
  }

  console.log('\n======================================================================');
  console.log(`  WP-2.3.5 GATE 2 IMAGE OCR SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('======================================================================\n');
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
