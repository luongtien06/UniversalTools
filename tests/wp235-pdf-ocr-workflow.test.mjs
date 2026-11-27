/**
 * Universal Tools - WP-2.3.5 Gate 3: PDF Scan OCR Workflow Test Suite
 * Covers:
 *   A. PDF validation & inspection (real pdf-lib + loadPdfDocument + parsePageRange)
 *   B. Strict sequential execution & original page numbering & zero Blob accumulation
 *   C. Real local OCR integration (vie & eng independently; vie+eng gated)
 *   D. Memory & resource lifecycle (canvas 0x0, page.cleanup, single pdfDoc.destroy, source immutability)
 *   E. Two-level cancellation (during render, during OCR, between pages), stale suppression & retry
 *   F. Multi-page & partial/cancelled UTF-8 TXT export + Image OCR export regression
 *   G. Normalized error handling (document vs page errors, cleanup error resilience, path redaction)
 */

import path from 'node:path';
import zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';

import { loadPdfDocument, PdfEngineError } from '../src/modules/pdf/pdfEngine.js';
import { CONVERSION_ERROR_CODES } from '../src/modules/pdf-convert/shared/imageConversionErrors.js';
import { renderPageToImageBlob } from '../src/modules/pdf-convert/shared/imageRenderPipeline.js';
import { OcrEngineService } from '../src/modules/ocr/engine/OcrEngineService.js';
import { OcrWorkerAdapter } from '../src/modules/ocr/engine/OcrWorkerAdapter.js';
import { OCR_ERROR_CODES } from '../src/modules/ocr/engine/ocrErrors.js';
import {
  PDF_OCR_WORKFLOW_STATE,
  OcrPdfWorkflowService
} from '../src/modules/ocr/workflows/ocrPdfWorkflowService.js';
import {
  formatPdfOcrText,
  exportPdfOcrResultAsTxt,
  exportOcrTextAsTxt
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

async function createSamplePdfBytes(pageCount = 1, width = 595, height = 842) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Sample ${pageCount}-page Scan`);
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([width, height]);
  }
  return await doc.save();
}

function makePngHeaderBlob(w = 800, h = 600) {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w, false);
  dv.setUint32(20, h, false);
  return new Blob([b], { type: 'image/png' });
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

function generateTestPngBuffer(word = 'HELLO') {
  const glyphs = {
    H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
    N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001']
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

function createMockTaskManager() {
  const tasks = new Map();
  let seq = 0;
  return {
    tasks,
    createTask(opts) {
      const id = `pdf_task_${++seq}`;
      const t = { id, ...opts, status: 'pending', progress: 0, cancelHandler: null, outputFile: null, error: null };
      tasks.set(id, t);
      return t;
    },
    getTask(id) { return tasks.get(id) || null; },
    updateProgress(id, p, m) { const t = tasks.get(id); if (t) { t.progress = p; t.progressMessage = m; t.status = 'processing'; } },
    completeTask(id, out) { const t = tasks.get(id); if (t) { t.status = 'completed'; t.progress = 100; t.outputFile = out; } },
    failTask(id, err) { const t = tasks.get(id); if (t) { t.status = 'failed'; t.error = err; } },
    cancelTask(id) { const t = tasks.get(id); if (t) { t.status = 'cancelled'; } }
  };
}

function createMockDownloadManager() {
  const downloads = [];
  return {
    downloads,
    generateSafeFileName(orig, action, ext) {
      const base = String(orig || 'file').replace(/\.[^.]+$/, '');
      return `${base}_${action}.${ext}`;
    },
    downloadBlob(blob, filename) {
      downloads.push({ blob, filename });
      return true;
    }
  };
}

async function run() {
  console.log('======================================================================');
  console.log('  WP-2.3.5 GATE 3: PDF SCAN OCR WORKFLOW TEST SUITE');
  console.log('======================================================================\n');

  const pdf1Bytes = await createSamplePdfBytes(1);
  const pdf4Bytes = await createSamplePdfBytes(4);
  const pdf4Snapshot = Buffer.from(pdf4Bytes);
  const mockDm = createMockDownloadManager();
  const mockTm = createMockTaskManager();

  // =========================================================================
  // A. PDF VALIDATION & INSPECTION (REAL pdf-lib + loadPdfDocument)
  // =========================================================================
  console.log('--- A. PDF VALIDATION & INSPECTION ---');
  const inspectWf = new OcrPdfWorkflowService({
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    isMobileFn: () => false
  });

  const info1 = await inspectWf.inspectPdfForOcr(pdf1Bytes);
  assert('A.1 Single-page real PDF inspected cleanly (totalPages=1, desktop 200 DPI, 16.7 MP limit)',
    info1.totalPages === 1 && info1.defaultDpi === 200 && info1.effectiveMaxPixels === 16_700_000
  );

  const info4 = await inspectWf.inspectPdfForOcr(pdf4Bytes, { pageRange: '2,4' });
  assert('A.2 Multi-page real PDF inspected with subset pageRange "2,4"',
    info4.totalPages === 4 && info4.selectedPages.join(',') === '2,4' && inspectWf.getState().state === PDF_OCR_WORKFLOW_STATE.READY
  );
  assert('A.3 Source PDF bytes remain strictly immutable after inspection',
    Buffer.from(pdf4Bytes).equals(pdf4Snapshot)
  );

  await assertRejectsCode(
    'A.4 Empty 0-byte PDF rejected with PDF_EMPTY_FILE',
    () => inspectWf.inspectPdfForOcr(new Uint8Array(0)),
    CONVERSION_ERROR_CODES.PDF_EMPTY_FILE
  );
  await assertRejectsCode(
    'A.5 Non-PDF bytes rejected with PDF_INVALID_FILE',
    () => inspectWf.inspectPdfForOcr(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    CONVERSION_ERROR_CODES.PDF_INVALID_FILE
  );
  await assertRejectsCode(
    'A.6 Corrupt PDF structure rejected with PDF_INVALID_FILE',
    () => inspectWf.inspectPdfForOcr(Buffer.from('%PDF-1.4\ncorrupted-garbage-data\n%%EOF')),
    CONVERSION_ERROR_CODES.PDF_INVALID_FILE
  );
  await assertRejectsCode(
    'A.7 Invalid page range syntax rejected before rendering with PDF_PAGE_RANGE_INVALID',
    () => inspectWf.inspectPdfForOcr(pdf4Bytes, { pageRange: '3-1' }),
    CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID
  );
  await assertRejectsCode(
    'A.8 Out-of-range page rejected with PDF_PAGE_RANGE_INVALID',
    () => inspectWf.inspectPdfForOcr(pdf4Bytes, { pageRange: '5' }),
    CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID
  );

  const pwWf = new OcrPdfWorkflowService({
    loadPdfDocument: async () => { throw new PdfEngineError('Encrypted', 'PASSWORD_REQUIRED'); },
    errorHandler: { handle() {} }
  });
  await assertRejectsCode(
    'A.9 Password-protected PDF mapped to PDF_PASSWORD_REQUIRED',
    () => pwWf.inspectPdfForOcr(pdf1Bytes),
    CONVERSION_ERROR_CODES.PDF_PASSWORD_REQUIRED
  );

  // =========================================================================
  // B. SEQUENTIAL EXECUTION, PAGE ORDER & ZERO BLOB ACCUMULATION
  // =========================================================================
  console.log('\n--- B. SEQUENTIAL EXECUTION & RESOURCE BOUNDS ---');
  let activeRenders = 0;
  let maxConcurrentRenders = 0;
  let activeOcrs = 0;
  let maxConcurrentOcrs = 0;
  const executionTrace = [];
  let destroyCountB = 0;

  const seqEngine = new OcrEngineService({
    skipAssetVerification: true,
    isMobileFn: () => false,
    workerAdapter: new OcrWorkerAdapter({
      createWorkerImpl: async () => ({
        async reinitialize() {},
        async setParameters() {},
        async recognize() {
          activeOcrs++;
          maxConcurrentOcrs = Math.max(maxConcurrentOcrs, activeOcrs);
          executionTrace.push(`ocr:${executionTrace.length}`);
          await new Promise((r) => setTimeout(r, 10));
          activeOcrs--;
          return { data: { text: `Văn bản mẫu trang`, confidence: 92, blocks: [] } };
        },
        async terminate() {}
      })
    })
  });

  const seqWf = new OcrPdfWorkflowService({
    ocrEngineService: seqEngine,
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    isMobileFn: () => false,
    loadPdfDocument: async (bytes) => {
      const realDoc = await loadPdfDocument(bytes);
      const origDestroy = realDoc.destroy.bind(realDoc);
      realDoc.destroy = async () => {
        destroyCountB++;
        return origDestroy();
      };
      return realDoc;
    },
    renderPageToImageBlob: async ({ pageNum }) => {
      activeRenders++;
      maxConcurrentRenders = Math.max(maxConcurrentRenders, activeRenders);
      executionTrace.push(`render:${pageNum}`);
      await new Promise((r) => setTimeout(r, 5));
      activeRenders--;
      return { blob: makePngHeaderBlob(800, 600), pageNum, width: 800, height: 600, size: 32, extension: 'png' };
    }
  });

  const seqRes = await seqWf.runPdfOcr(pdf4Bytes, { pageRange: '2,4', languages: 'vie' });
  assert('B.1 Strict sequential execution (maxConcurrentRender=1, maxConcurrentOcr=1)',
    maxConcurrentRenders === 1 && maxConcurrentOcrs === 1
  );
  assert('B.2 Subset pageRange "2,4" preserves original 1-based page numbers [2, 4]',
    seqRes.pages.map((p) => p.pageNumber).join(',') === '2,4' && seqRes.completedPages === 2 && !seqRes.partial
  );
  assert('B.3 Rendered Blobs are NOT retained anywhere in OcrPdfDocumentResult',
    !JSON.stringify(seqRes).includes('Blob') && seqRes.pages.every((p) => !('blob' in p))
  );
  assert('B.4 pdfDoc.destroy() called exactly ONCE at whole-workflow termination (never per page)',
    destroyCountB === 1
  );
  assert('B.5 Source PDF bytes remain unchanged after completed PDF OCR run',
    Buffer.from(pdf4Bytes).equals(pdf4Snapshot)
  );
  await seqEngine.dispose();

  // =========================================================================
  // C. REAL LOCAL OCR INTEGRATION (eng & vie INDEPENDENTLY; vie+eng GATED)
  // =========================================================================
  console.log('\n--- C. REAL LOCAL OCR INTEGRATION (TESSERACT.JS v7.0.0) ---');
  const realEngine = new OcrEngineService({ skipAssetVerification: true, isMobileFn: () => false });
  const nodeOverrides = {
    workerPath: path.resolve('node_modules/tesseract.js/src/worker-script/node/index.js'),
    corePath: path.resolve('node_modules/tesseract.js-core'),
    langPath: path.resolve('public/assets/ocr/tessdata')
  };

  const realPdfWf = new OcrPdfWorkflowService({
    ocrEngineService: realEngine,
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    isMobileFn: () => false,
    renderPageToImageBlob: async ({ pageNum }) => {
      const word = pageNum === 1 ? 'HELLO' : 'TOI';
      const pngBuf = generateTestPngBuffer(word);
      return {
        blob: pngBuf, // Node tesseract.js worker accepts Buffer/Uint8Array (browser worker accepts Blob)
        pageNum,
        width: 200,
        height: 90,
        size: pngBuf.byteLength,
        extension: 'png'
      };
    }
  });

  try {
    await assertRejectsCode(
      'C.1 Combined "vie+eng" mode is rejected by default until Gate 5 bilingual verification',
      () => realPdfWf.runPdfOcr(pdf1Bytes, { languages: 'vie+eng', pathOverrides: nodeOverrides }),
      OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED
    );

    const realEngRes = await realPdfWf.runPdfOcr(pdf1Bytes, { languages: 'eng', pathOverrides: nodeOverrides });
    assert('C.2 Real local PDF OCR (eng.traineddata.gz) recognized "HELLO" on page 1',
      realEngRes.completedPages === 1 &&
      realEngRes.pages[0].text.toUpperCase().includes('HELLO') &&
      realEngRes.pages[0].confidence > 0,
      `got "${realEngRes.pages[0]?.text}"`
    );

    const realVieRes = await realPdfWf.runPdfOcr(pdf4Bytes, {
      pageRange: '2',
      languages: 'vie',
      pathOverrides: nodeOverrides
    });
    assert('C.3 Real local PDF OCR (vie.traineddata.gz) recognized text on subset page 2 preserving pageNumber=2',
      realVieRes.completedPages === 1 &&
      realVieRes.pages[0].pageNumber === 2 &&
      realVieRes.pages[0].text.length > 0 &&
      realVieRes.pages[0].confidence > 0,
      `got "${realVieRes.pages[0]?.text}" conf=${realVieRes.pages[0]?.confidence}`
    );
  } finally {
    await realPdfWf.dispose();
    await realEngine.dispose();
  }

  // =========================================================================
  // D. MEMORY & RESOURCE LIFECYCLE (CANVAS 0x0, MOBILE 12MP LIMIT, CLEANUP)
  // =========================================================================
  console.log('\n--- D. MEMORY & RESOURCE LIFECYCLE ---');
  // D.1 Verify real renderPageToImageBlob collapses canvas to 0x0 and calls page.cleanup()
  let fakeCanvas = null;
  let pageCleanupCount = 0;
  const origDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return null;
      fakeCanvas = {
        width: 0,
        height: 0,
        getContext() { return { fillStyle: '', fillRect() {} }; },
        toBlob(cb) { cb(makePngHeaderBlob(400, 300)); }
      };
      return fakeCanvas;
    }
  };
  try {
    const fakePdfDoc = {
      async getPage() {
        return {
          rotate: 0,
          getViewport({ scale }) { return { width: 200 * scale, height: 150 * scale }; },
          render() { return { promise: Promise.resolve(), cancel() {} }; },
          cleanup() { pageCleanupCount++; }
        };
      }
    };
    const renderedCanvasPage = await renderPageToImageBlob({ pdfDoc: fakePdfDoc, pageNum: 1, dpi: 150 });
    assert('D.1 Real renderPageToImageBlob collapses temporary canvas to 0x0 and calls page.cleanup()',
      renderedCanvasPage.blob instanceof Blob &&
      fakeCanvas.width === 0 &&
      fakeCanvas.height === 0 &&
      pageCleanupCount === 1
    );
  } finally {
    globalThis.document = origDocument;
  }

  // D.2 Verify Mobile 12 MP effective pixel limit blocks oversized page BEFORE canvas allocation
  let renderCalledForOversized = false;
  let destroyCountMobile = 0;
  const mobileWf = new OcrPdfWorkflowService({
    ocrEngineService: new OcrEngineService({ skipAssetVerification: true, isMobileFn: () => true }),
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    isMobileFn: () => true,
    loadPdfDocument: async () => ({
      numPages: 1,
      async getPageDimensions() { return { width: 4000, height: 3500 }; }, // 14 MP > 12 MP mobile limit
      async destroy() { destroyCountMobile++; }
    }),
    renderPageToImageBlob: async () => {
      renderCalledForOversized = true;
      return { blob: makePngHeaderBlob(4000, 3500), pageNum: 1 };
    }
  });
  const mobilePolicy = mobileWf.getPolicyLimits();
  const mobileRes = await mobileWf.runPdfOcr(pdf1Bytes, { languages: 'eng' });
  assert('D.2 Mobile policy enforces 150 DPI & 12 MP effective limit before canvas allocation',
    mobilePolicy.defaultDpi === 150 &&
    mobilePolicy.effectiveMaxPixels === 12_000_000 &&
    renderCalledForOversized === false &&
    mobileRes.pages[0].status === 'failed' &&
    mobileRes.pages[0].errorCode === CONVERSION_ERROR_CODES.PDF_CANVAS_LIMIT_EXCEEDED &&
    destroyCountMobile === 1
  );

  // =========================================================================
  // E. TWO-LEVEL CANCELLATION (RENDER, OCR, BETWEEN PAGES) & RETRY
  // =========================================================================
  console.log('\n--- E. TWO-LEVEL CANCELLATION & RECOVERY ---');
  // E.1 Cancel DURING page rendering
  let renderCancelCalled = false;
  let destroyCountCancelRender = 0;
  const cancelRenderWf = new OcrPdfWorkflowService({
    ocrEngineService: new OcrEngineService({ skipAssetVerification: true }),
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    loadPdfDocument: async () => ({
      numPages: 2,
      async getPageDimensions() { return { width: 500, height: 700 }; },
      async destroy() { destroyCountCancelRender++; }
    }),
    renderPageToImageBlob: async ({ cancellationSignal }) => {
      return new Promise((_, reject) => {
        cancellationSignal.currentRenderTask = {
          cancel() {
            renderCancelCalled = true;
            const e = new Error('Cancelled');
            e.name = 'RenderingCancelledException';
            reject(e);
          }
        };
      });
    }
  });

  const pCancelRender = cancelRenderWf.runPdfOcr(pdf4Bytes, { pageRange: '1-2', languages: 'eng' });
  await new Promise((r) => setTimeout(r, 20));
  await cancelRenderWf.cancelPdfOcr();
  const resCancelRender = await pCancelRender;
  assert('E.1 Cancellation during PDF render invokes renderTask.cancel(), destroys pdfDoc once, marks cancelled',
    renderCancelCalled === true &&
    destroyCountCancelRender === 1 &&
    resCancelRender.cancelled === true &&
    resCancelRender.completedPages === 0 &&
    cancelRenderWf.getState().state === PDF_OCR_WORKFLOW_STATE.CANCELLED
  );

  // E.2 Cancel DURING OCR on page 2 after page 1 completed -> partial result retained + stale suppressed + retry
  let releasePage2Ocr = null;
  let ocrCallNum = 0;
  let destroyCountCancelOcr = 0;
  const cancelOcrEngine = new OcrEngineService({
    skipAssetVerification: true,
    isMobileFn: () => false,
    workerAdapter: new OcrWorkerAdapter({
      createWorkerImpl: async () => ({
        async reinitialize() {},
        async setParameters() {},
        async recognize() {
          ocrCallNum++;
          if (ocrCallNum === 1) {
            return { data: { text: 'Nội dung trang 1 hoàn chỉnh', confidence: 95, blocks: [] } };
          }
          if (ocrCallNum === 2) {
            return new Promise((resolve) => {
              releasePage2Ocr = () => resolve({ data: { text: 'STALE_PAGE_2', confidence: 90, blocks: [] } });
            });
          }
          return { data: { text: 'Nội dung trang thử lại thành công', confidence: 93, blocks: [] } };
        },
        async terminate() {}
      })
    })
  });

  const cancelOcrWf = new OcrPdfWorkflowService({
    ocrEngineService: cancelOcrEngine,
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    loadPdfDocument: async () => ({
      numPages: 3,
      async getPageDimensions() { return { width: 500, height: 700 }; },
      async destroy() { destroyCountCancelOcr++; }
    }),
    renderPageToImageBlob: async ({ pageNum }) => ({
      blob: makePngHeaderBlob(500, 700),
      pageNum,
      width: 500,
      height: 700,
      size: 32,
      extension: 'png'
    })
  });

  const pCancelOcr = cancelOcrWf.runPdfOcr(pdf4Bytes, { pageRange: '1-3', languages: 'vie' });
  await new Promise((r) => setTimeout(r, 35));
  await cancelOcrWf.cancelPdfOcr();
  if (releasePage2Ocr) releasePage2Ocr(); // Late resolution must be suppressed
  const resCancelOcr = await pCancelOcr;

  assert('E.2 Cancellation during page 2 OCR retains page 1 text, marks pages 2-3 cancelled, suppresses stale result',
    resCancelOcr.cancelled === true &&
    resCancelOcr.partial === true &&
    resCancelOcr.completedPages === 1 &&
    resCancelOcr.pages[0].status === 'completed' &&
    resCancelOcr.pages[0].text === 'Nội dung trang 1 hoàn chỉnh' &&
    resCancelOcr.pages[1].status === 'cancelled' &&
    resCancelOcr.pages[2].status === 'cancelled' &&
    !resCancelOcr.combinedText.includes('STALE_PAGE_2') &&
    destroyCountCancelOcr === 1 &&
    cancelOcrWf.getState().state === PDF_OCR_WORKFLOW_STATE.PARTIAL
  );

  // E.3 Retry eligible cancelled pages (pages 2,3) preserving original page numbers
  const retryRes = await cancelOcrWf.retryPdfOcr();
  assert('E.3 retryPdfOcr() retries only cancelled pages [2, 3] preserving original page numbers',
    retryRes.selectedPages.join(',') === '2,3' &&
    retryRes.completedPages === 2 &&
    retryRes.cancelled === false &&
    cancelOcrWf.getState().state === PDF_OCR_WORKFLOW_STATE.COMPLETED
  );

  // E.4 Cancel BETWEEN pages (during onPageComplete callback after page 1)
  let betweenPagesCount = 0;
  const betweenWf = new OcrPdfWorkflowService({
    ocrEngineService: cancelOcrEngine,
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    loadPdfDocument: async () => ({
      numPages: 3,
      async getPageDimensions() { return { width: 500, height: 700 }; },
      async destroy() {}
    }),
    renderPageToImageBlob: async ({ pageNum }) => {
      betweenPagesCount++;
      return { blob: makePngHeaderBlob(500, 700), pageNum, width: 500, height: 700, size: 32, extension: 'png' };
    }
  });
  const resBetween = await betweenWf.runPdfOcr(pdf4Bytes, {
    pageRange: '1-3',
    languages: 'vie',
    onPageComplete: () => { betweenWf.cancelPdfOcr(); }
  });
  assert('E.4 Cancellation between pages stops before page 2 render and retains page 1 partial result',
    betweenPagesCount === 1 && resBetween.completedPages === 1 && resBetween.cancelled === true && resBetween.partial === true
  );
  await cancelOcrEngine.dispose();

  // =========================================================================
  // F. TXT EXPORT (COMPLETE, PARTIAL, CANCELLED, VIETNAMESE, IMAGE REGRESSION)
  // =========================================================================
  console.log('\n--- F. UTF-8 TXT EXPORT & IMAGE OCR REGRESSION ---');
  const completeTxt = formatPdfOcrText(seqRes);
  assert('F.1 Complete subset PDF TXT uses exact === Page N === separators (Page 2 & Page 4) with no partial warning',
    completeTxt.includes('=== Page 2 ===') &&
    completeTxt.includes('=== Page 4 ===') &&
    !completeTxt.includes('Kết quả một phần')
  );

  const partialExport = exportPdfOcrResultAsTxt(resCancelOcr, { downloadManager: mockDm });
  const partialTxtContent = await partialExport.blob.text();
  assert('F.2 Partial/cancelled PDF TXT export includes explicit notice, Vietnamese UTF-8, and DownloadManager',
    partialExport.downloaded === true &&
    partialExport.isPartial === true &&
    partialTxtContent.includes('Cảnh báo: Kết quả một phần — hoàn tất 1/3 trang đã chọn (đã hủy)') &&
    partialTxtContent.includes('Nội dung trang 1 hoàn chỉnh') &&
    partialTxtContent.includes('=== Page 2 ===')
  );

  await assertRejectsCode(
    'F.3 Refuses to export a completely failed/cancelled PDF document with 0 completed pages',
    () => Promise.resolve().then(() => exportPdfOcrResultAsTxt(resCancelRender, { downloadManager: mockDm })),
    OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED
  );

  const imgExportReg = exportOcrTextAsTxt('Tiếng Việt\r\nOK', 'sample.png', { downloadManager: mockDm });
  assert('F.4 Existing Gate 2 Image OCR TXT export remains 100% intact',
    imgExportReg.downloaded === true && imgExportReg.filename === 'sample_ocr.txt'
  );

  // =========================================================================
  // G. ERROR HANDLING (PAGE VS DOCUMENT, CLEANUP ERROR, PATH REDACTION)
  // =========================================================================
  console.log('\n--- G. ERROR HANDLING & PATH REDACTION ---');
  const errEngine = new OcrEngineService({
    skipAssetVerification: true,
    isMobileFn: () => false,
    workerAdapter: new OcrWorkerAdapter({
      createWorkerImpl: async () => ({
        async reinitialize() {},
        async setParameters() {},
        async recognize() {
          return { data: { text: 'Trang OK', confidence: 91, blocks: [] } };
        },
        async terminate() {}
      })
    })
  });

  const pageErrWf = new OcrPdfWorkflowService({
    ocrEngineService: errEngine,
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    loadPdfDocument: async () => ({
      numPages: 3,
      async getPageDimensions() { return { width: 500, height: 700 }; },
      async destroy() { throw new Error('Cleanup failed at C:\\Users\\Admin\\secret.pdf'); }
    }),
    renderPageToImageBlob: async ({ pageNum }) => {
      if (pageNum === 2) {
        throw new Error('Render crash at C:\\Users\\Admin\\private\\scan.pdf');
      }
      return { blob: makePngHeaderBlob(500, 700), pageNum, width: 500, height: 700, size: 32, extension: 'png' };
    }
  });

  const pageErrRes = await pageErrWf.runPdfOcr(pdf4Bytes, { pageRange: '1-3', languages: 'eng' });
  assert('G.1 Individual page 2 error preserves pages 1 & 3 as partial result without aborting document',
    pageErrRes.partial === true &&
    pageErrRes.completedPages === 2 &&
    pageErrRes.failedPages === 1 &&
    pageErrRes.pages[0].status === 'completed' &&
    pageErrRes.pages[1].status === 'failed' &&
    pageErrRes.pages[2].status === 'completed' &&
    pageErrWf.getState().state === PDF_OCR_WORKFLOW_STATE.PARTIAL
  );
  assert('G.2 Cleanup error captured safely in warnings without losing results or leaking local paths',
    pageErrRes.warnings.some((w) => w.includes('[LocalPath]')) &&
    !JSON.stringify(pageErrRes).includes('C:\\Users\\Admin')
  );
  assert('G.3 Source PDF bytes remain strictly unchanged after error run',
    Buffer.from(pdf4Bytes).equals(pdf4Snapshot)
  );
  await errEngine.dispose();

  console.log('\n======================================================================');
  console.log(`  WP-2.3.5 GATE 3 PDF OCR SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('======================================================================\n');
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
