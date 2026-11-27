/**
 * Universal Tools - WP-2.3.4 Gate 2B OCR Foundation Test Suite
 * Tests OcrAssetManager, OcrWorkerAdapter, OcrEngineService,
 * cancellation/generation tokens, input/resource limits, error sanitization,
 * and real Tesseract.js v7.0.0 recognition using pinned local Gate 2A models.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { OCR_ASSET_MANIFEST } from '../src/modules/ocr/engine/ocrAssetManifest.js';
import {
  OCR_ASSET_STATUS,
  OCR_ENGINES_CACHE_NAME,
  OCR_TASK_STATE
} from '../src/modules/ocr/engine/ocrConfig.js';
import {
  OCR_ERROR_CODES,
  OcrError,
  sanitizeOcrErrorMessage
} from '../src/modules/ocr/engine/ocrErrors.js';
import {
  OcrAssetManager,
  computeSha256Hex,
  hasGzipMagic
} from '../src/modules/ocr/engine/OcrAssetManager.js';
import { OcrWorkerAdapter } from '../src/modules/ocr/engine/OcrWorkerAdapter.js';
import {
  OcrEngineService,
  inspectImageHeader,
  normalizeOcrResult
} from '../src/modules/ocr/engine/OcrEngineService.js';

let passed = 0;
let failed = 0;

function assert(desc, condition, detail = '') {
  if (condition) {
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
    console.error(`  ✖ [FAIL] ${desc} (expected error ${expectedCode}, resolved instead)`);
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

// --------------------------------------------------------------------
// Helper: Mock CacheStorage & StorageManager
// --------------------------------------------------------------------
function createMockCaches() {
  const stores = new Map();
  return {
    _stores: stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name);
      return {
        async match(key) {
          const entry = map.get(key);
          return entry ? entry.clone() : undefined;
        },
        async put(key, response) {
          const buf = new Uint8Array(await response.arrayBuffer());
          map.set(key, new Response(buf, { status: response.status, headers: response.headers }));
        },
        async delete(key) {
          return map.delete(key);
        },
        async keys() {
          return Array.from(map.keys()).map((u) => ({ url: u }));
        }
      };
    }
  };
}

function createMockStorage() {
  const meta = new Map();
  return {
    _meta: meta,
    async getEngineMetadata(id) {
      return meta.get(id) || null;
    },
    async setEngineMetadata(id, data) {
      meta.set(id, { id, ...data, updatedAt: Date.now() });
    }
  };
}

// --------------------------------------------------------------------
// Helper: Build valid minimal PNG with custom dimensions (for header tests)
// --------------------------------------------------------------------
function makeFakePngHeader(width, height) {
  const buf = new Uint8Array(32);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

// --------------------------------------------------------------------
// Helper: Generate a real, readable grayscale PNG containing crisp text "HELLO"
// --------------------------------------------------------------------
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function generateTestTextPng(word = 'HELLO') {
  const glyphs = {
    H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
  };
  const scale = 6;
  const pad = 24;
  const charW = 5 * scale;
  const gap = 2 * scale;
  const width = pad * 2 + word.length * (charW + gap);
  const height = pad * 2 + 7 * scale;

  // White background (255), black ink (0)
  const raw = Buffer.alloc(height * (1 + width), 255);
  for (let y = 0; y < height; y++) raw[y * (1 + width)] = 0; // filter byte 0

  for (let ci = 0; ci < word.length; ci++) {
    const g = glyphs[word[ci]] || glyphs[' '];
    const ox = pad + ci * (charW + gap);
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (g[gy][gx] === '1') {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const py = pad + gy * scale + sy;
              const px = ox + gx * scale + sx;
              raw[py * (1 + width) + 1 + px] = 0;
            }
          }
        }
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

async function run() {
  console.log('======================================================================');
  console.log('  WP-2.3.4 GATE 2B: OCR ENGINE FOUNDATION TEST SUITE');
  console.log('======================================================================\n');

  // ====================================================================
  // 1. OCR ASSET MANAGER TESTS
  // ====================================================================
  console.log('--- 1. OCR ASSET MANAGER & SHA-256 / GZIP VERIFICATION ---');

  const vieGzBytes = new Uint8Array(fs.readFileSync('public/assets/ocr/tessdata/vie.traineddata.gz'));
  const vieRawBytes = new Uint8Array(zlib.gunzipSync(vieGzBytes));
  const engGzBytes = new Uint8Array(fs.readFileSync('public/assets/ocr/tessdata/eng.traineddata.gz'));

  assert('1.1 Manifest contains worker, 6 WASM cores, and vie+eng models',
    OCR_ASSET_MANIFEST.worker.localPath.startsWith('./assets/ocr/') &&
    OCR_ASSET_MANIFEST.cores.length === 6 &&
    Boolean(OCR_ASSET_MANIFEST.models.vie) &&
    Boolean(OCR_ASSET_MANIFEST.models.eng)
  );

  assert('1.2 hasGzipMagic detects gzipped vie.traineddata.gz and rejects raw bytes',
    hasGzipMagic(vieGzBytes) === true && hasGzipMagic(vieRawBytes) === false
  );

  const mockCaches1 = createMockCaches();
  const mockStorage1 = createMockStorage();
  // Seed unrelated cache entry to prove scoped cleanup never touches it
  const unrelatedCache = await mockCaches1.open('universal-tools-shell-v1');
  await unrelatedCache.put('./index.html', new Response('<html>ok</html>'));

  let fetchCount = 0;
  let serveDecompressed = false;
  const assetMgr = new OcrAssetManager({
    cachesImpl: mockCaches1,
    storageManager: mockStorage1,
    resourceManager: { async scanCache() {} },
    isOnlineFn: () => true,
    fetchImpl: async (url) => {
      fetchCount++;
      if (url.includes('vie.traineddata.gz')) {
        return new Response(serveDecompressed ? vieRawBytes : vieGzBytes, { status: 200 });
      }
      if (url.includes('eng.traineddata.gz')) {
        return new Response(engGzBytes, { status: 200 });
      }
      return new Response('', { status: 404 });
    }
  });

  const paths = assetMgr.getRuntimePaths();
  assert('1.3 getRuntimePaths returns strictly local paths (no http/https)',
    !paths.workerPath.startsWith('http') &&
    !paths.corePath.startsWith('http') &&
    !paths.langPath.startsWith('http')
  );

  // Compressed response verification + cache miss -> write
  const vieRes = await assetMgr.ensureLanguageModel('vie');
  assert('1.4 Compressed vie.traineddata.gz verified (compressed + raw SHA-256) and cached',
    vieRes.status === OCR_ASSET_STATUS.READY &&
    vieRes.representation === 'compressed' &&
    vieRes.fromCache === false &&
    vieRes.verifiedSha256 === OCR_ASSET_MANIFEST.models.vie.expectedCompressedSha256 &&
    vieRes.rawSha256 === OCR_ASSET_MANIFEST.models.vie.expectedRawSha256
  );

  // Cache hit (no additional fetch)
  const beforeHitFetch = fetchCount;
  const vieHit = await assetMgr.ensureLanguageModel('vie');
  assert('1.5 Cache hit returns READY without network fetch and re-verifies bytes',
    vieHit.fromCache === true && fetchCount === beforeHitFetch && vieHit.status === OCR_ASSET_STATUS.READY
  );

  // Transparent HTTP decompression verification (raw bytes)
  await assetMgr.invalidateModel('vie');
  serveDecompressed = true;
  const vieDecomp = await assetMgr.ensureLanguageModel('vie');
  assert('1.6 Transparently decompressed HTTP response verified against expectedRawSha256',
    vieDecomp.status === OCR_ASSET_STATUS.READY &&
    vieDecomp.representation === 'decompressed' &&
    vieDecomp.verifiedSha256 === OCR_ASSET_MANIFEST.models.vie.expectedRawSha256
  );

  // Stale version invalidation
  await mockStorage1.setEngineMetadata('tesseract-vie', {
    version: '0.0.1-stale',
    revision: 'old-commit',
    status: OCR_ASSET_STATUS.READY
  });
  const staleStatus = await assetMgr.getModelStatus('vie');
  assert('1.7 Stale metadata version detected as STALE', staleStatus.status === OCR_ASSET_STATUS.STALE);
  const revalidated = await assetMgr.ensureLanguageModel('vie');
  assert('1.8 Stale asset automatically invalidated and re-verified',
    revalidated.status === OCR_ASSET_STATUS.READY && revalidated.fromCache === false
  );

  // Corrupt HTTP 200 payload rejected (never marked READY on HTTP 200 alone)
  const corruptBytes = new Uint8Array(vieGzBytes);
  corruptBytes[corruptBytes.length - 10] ^= 0xff; // Flip byte in compressed stream
  const badAssetMgr = new OcrAssetManager({
    cachesImpl: createMockCaches(),
    storageManager: createMockStorage(),
    resourceManager: { async scanCache() {} },
    isOnlineFn: () => true,
    fetchImpl: async () => new Response(corruptBytes, { status: 200 })
  });
  await assertRejectsCode(
    '1.9 HTTP 200 with tampered SHA-256 rejected with OCR_ASSET_HASH_MISMATCH',
    () => badAssetMgr.ensureLanguageModel('vie'),
    OCR_ERROR_CODES.OCR_ASSET_HASH_MISMATCH
  );

  const truncatedMgr = new OcrAssetManager({
    cachesImpl: createMockCaches(),
    storageManager: createMockStorage(),
    resourceManager: { async scanCache() {} },
    isOnlineFn: () => true,
    fetchImpl: async () => new Response(new Uint8Array([0x1f, 0x8b, 0x00]), { status: 200 })
  });
  await assertRejectsCode(
    '1.10 Truncated/corrupt model rejected with OCR_ASSET_CORRUPTED',
    () => truncatedMgr.ensureLanguageModel('vie'),
    OCR_ERROR_CODES.OCR_ASSET_CORRUPTED
  );

  // Offline readiness: cached vie is READY offline, uncached eng is MISSING_OFFLINE
  const offlineMgr = new OcrAssetManager({
    cachesImpl: mockCaches1,
    storageManager: mockStorage1,
    resourceManager: { async scanCache() {} },
    isOnlineFn: () => false
  });
  const offCheck = await offlineMgr.checkOfflineReadiness(['vie', 'eng']);
  assert('1.11 Offline check distinguishes READY (vie) vs MISSING_OFFLINE (eng)',
    offCheck.ready === false &&
    offCheck.models[0].status === OCR_ASSET_STATUS.READY &&
    offCheck.models[1].status === OCR_ASSET_STATUS.MISSING_OFFLINE
  );
  await assertRejectsCode(
    '1.12 Offline ensureLanguageModel on uncached model throws OCR_ASSET_OFFLINE_UNAVAILABLE',
    () => offlineMgr.ensureLanguageModel('eng'),
    OCR_ERROR_CODES.OCR_ASSET_OFFLINE_UNAVAILABLE
  );

  // Scoped cleanup leaves unrelated app shell cache untouched
  await assetMgr.invalidateModel('vie');
  const shellStillThere = await (await mockCaches1.open('universal-tools-shell-v1')).match('./index.html');
  assert('1.13 Scoped OCR invalidation does NOT delete unrelated shell cache', Boolean(shellStillThere));

  // Verify worker plain asset SHA-256
  const workerBytes = new Uint8Array(fs.readFileSync('public/assets/ocr/worker.min.js'));
  const workerVer = await assetMgr.verifyPlainAssetBytes(OCR_ASSET_MANIFEST.worker, workerBytes);
  assert('1.14 Plain asset SHA-256 verification passes for local worker.min.js',
    workerVer.verifiedSha256 === OCR_ASSET_MANIFEST.worker.expectedSha256
  );

  // ====================================================================
  // 2. OCR WORKER ADAPTER TESTS
  // ====================================================================
  console.log('\n--- 2. OCR WORKER ADAPTER TESTS ---');

  let mockWorkerCreated = 0;
  let mockWorkerTerminated = 0;
  let capturedOpts = null;
  let reinitLangs = null;

  const adapter = new OcrWorkerAdapter({
    assetManager: assetMgr,
    createWorkerImpl: async (langs, oem, opts) => {
      mockWorkerCreated++;
      capturedOpts = { langs, oem, opts };
      return {
        async reinitialize(newLangs) { reinitLangs = newLangs; },
        async setParameters() {},
        async recognize() { return { data: { text: 'mock', confidence: 95, blocks: [] } }; },
        async terminate() { mockWorkerTerminated++; }
      };
    }
  });

  assert('2.1 Worker is lazily created (0 workers on construction)',
    adapter.getStatus().hasWorker === false && mockWorkerCreated === 0
  );

  await adapter.initialize('vie');
  assert('2.2 createWorker receives local paths, workerBlobURL: false, cacheMethod: none',
    capturedOpts.opts.workerPath === './assets/ocr/worker.min.js' &&
    capturedOpts.opts.corePath === './assets/ocr/core/' &&
    capturedOpts.opts.langPath === './assets/ocr/tessdata' &&
    capturedOpts.opts.workerBlobURL === false &&
    capturedOpts.opts.cacheMethod === 'none' &&
    capturedOpts.opts.gzip === true
  );

  const reuseRes = await adapter.initialize('vie');
  assert('2.3 Healthy worker reused without spawning second worker (1-worker limit)',
    reuseRes.reused === true && mockWorkerCreated === 1
  );

  const switchRes = await adapter.initialize(['vie', 'eng']);
  assert('2.4 Language switch uses reinitialize() on single worker',
    switchRes.reinitialized === true && reinitLangs === 'vie+eng' && mockWorkerCreated === 1
  );

  await adapter.terminate();
  assert('2.5 terminate() destroys worker and sets status=terminated',
    mockWorkerTerminated === 1 && adapter.getStatus().hasWorker === false && adapter.getStatus().status === 'terminated'
  );

  await adapter.initialize('eng');
  assert('2.6 Lazy worker recreation after termination works cleanly',
    mockWorkerCreated === 2 && adapter.getStatus().hasWorker === true
  );

  // Remote CDN path rejected
  const cdnAdapter = new OcrWorkerAdapter({
    assetManager: assetMgr,
    createWorkerImpl: async () => ({ terminate: async () => {} })
  });
  await assertRejectsCode(
    '2.7 Remote CDN override path rejected with OCR_WORKER_INIT_FAILED',
    () => cdnAdapter.initialize('eng', { pathOverrides: { corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core' } }),
    OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED
  );

  // Init failure normalization
  const failAdapter = new OcrWorkerAdapter({
    assetManager: assetMgr,
    createWorkerImpl: async () => { throw new Error('WASM compile error at C:\\Users\\Secret\\foo.js'); }
  });
  await assertRejectsCode(
    '2.8 Worker init failure normalized to OCR_WORKER_INIT_FAILED',
    () => failAdapter.initialize('eng'),
    OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED
  );

  // ====================================================================
  // 3. OCR ENGINE SERVICE, CANCELLATION, LIMITS & STALE SUPPRESSION
  // ====================================================================
  console.log('\n--- 3. OCR ENGINE SERVICE, QUEUEING, LIMITS & CANCELLATION ---');

  const validPng = makeFakePngHeader(800, 600);
  const oversizedDimPng = makeFakePngHeader(8500, 100);
  const oversizedDesktopPng = makeFakePngHeader(6000, 4500); // 27 MP > 24 MP
  const oversizedMobilePng = makeFakePngHeader(4000, 3500);  // 14 MP > 12 MP
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0, 0, 0, 0]);

  assert('3.1 inspectImageHeader reads PNG dimensions accurately',
    inspectImageHeader(validPng)?.width === 800 && inspectImageHeader(validPng)?.height === 600
  );

  let finishCurrentJob = null;
  let lateLogger = null;
  let engineWorkerCreates = 0;
  let engineWorkerTerminates = 0;
  const executionOrder = [];

  const mockAdapterForEngine = new OcrWorkerAdapter({
    assetManager: assetMgr,
    createWorkerImpl: async (langs, oem, opts) => {
      engineWorkerCreates++;
      lateLogger = opts.logger;
      return {
        async reinitialize() {},
        async setParameters() {},
        async recognize(img) {
          opts.logger({ status: 'recognizing text', progress: 0.4 });
          return new Promise((resolve) => {
            finishCurrentJob = (label = 'OK') => {
              executionOrder.push(label);
              opts.logger({ status: 'recognizing text', progress: 0.9 });
              resolve({
                data: {
                  text: `Tiê\u0301ng Viê\u0323t ${label}`, // NFD combining marks -> should normalize to NFC
                  confidence: 92.456,
                  blocks: [{
                    blocktype: 'text',
                    text: `Tiê\u0301ng Viê\u0323t ${label}`,
                    confidence: 92.456,
                    bbox: { x0: 10, y0: 20, x1: 200, y1: 60 },
                    paragraphs: [{
                      text: `Tiê\u0301ng Viê\u0323t ${label}`,
                      confidence: 92.456,
                      bbox: { x0: 10, y0: 20, x1: 200, y1: 60 },
                      lines: [{
                        text: `Tiê\u0301ng Viê\u0323t ${label}`,
                        confidence: 92.456,
                        bbox: { x0: 10, y0: 20, x1: 200, y1: 60 },
                        words: [{ text: label, confidence: 93, bbox: { x0: 100, y0: 20, x1: 200, y1: 60 } }]
                      }]
                    }]
                  }]
                }
              });
            };
          });
        },
        async terminate() { engineWorkerTerminates++; }
      };
    }
  });

  const engine = new OcrEngineService({
    workerAdapter: mockAdapterForEngine,
    skipAssetVerification: true,
    isMobileFn: () => false
  });

  // Input validation rejections
  await assertRejectsCode(
    '3.2 Unsupported format (PDF bytes) rejected with OCR_INPUT_UNSUPPORTED',
    () => engine.recognize(pdfBytes, { languages: 'eng' }),
    OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED
  );
  await assertRejectsCode(
    '3.3 Dimension > 8000px rejected with OCR_INPUT_TOO_LARGE',
    () => engine.recognize(oversizedDimPng, { languages: 'eng' }),
    OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE
  );
  await assertRejectsCode(
    '3.4 Desktop > 24 MP rejected with OCR_INPUT_TOO_LARGE',
    () => engine.recognize(oversizedDesktopPng, { languages: 'eng' }),
    OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE
  );

  const mobileEngine = new OcrEngineService({
    workerAdapter: mockAdapterForEngine,
    skipAssetVerification: true,
    isMobileFn: () => true
  });
  await assertRejectsCode(
    '3.5 Mobile > 12 MP rejected with OCR_INPUT_TOO_LARGE',
    () => mobileEngine.recognize(oversizedMobilePng, { languages: 'eng' }),
    OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE
  );
  await assertRejectsCode(
    '3.6 Unsupported language rejected with OCR_LANGUAGE_LOAD_FAILED',
    () => engine.recognize(validPng, { languages: 'fra' }),
    OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED
  );

  // Normal recognition + monotonic progress + Unicode NFC normalization
  const progressLog = [];
  let task1Id = null;
  const p1 = engine.recognize(validPng, {
    languages: 'vie+eng',
    onTaskCreated: (t) => { task1Id = t.taskId; },
    onProgress: (ev) => { progressLog.push(ev.progress); }
  });
  await new Promise((r) => setTimeout(r, 20));
  finishCurrentJob('Job1');
  const res1 = await p1;

  const isMonotonic = progressLog.every((v, i) => i === 0 || v >= progressLog[i - 1]);
  assert('3.7 Progress is monotonic and ends at 1.0 after completion',
    isMonotonic && progressLog[progressLog.length - 1] === 1 && progressLog[0] < 1
  );
  assert('3.8 Result text normalized to Unicode NFC with structured blocks & metrics',
    res1.text === 'Tiếng Việt Job1' &&
    res1.confidence === 92.46 &&
    res1.blocks.length === 1 &&
    res1.metrics.wordCount === 1 &&
    engine.getTaskState(task1Id).state === OCR_TASK_STATE.COMPLETED
  );

  // Forced cancellation during active recognition + stale suppression + worker recreation
  let cancelTaskId = null;
  let staleProgressAfterCancel = false;
  const pCancel = engine.recognize(validPng, {
    languages: 'eng',
    onTaskCreated: (t) => { cancelTaskId = t.taskId; },
    onProgress: () => {
      if (engine.getTaskState(cancelTaskId)?.state === OCR_TASK_STATE.CANCELLED) {
        staleProgressAfterCancel = true;
      }
    }
  });
  await new Promise((r) => setTimeout(r, 20));
  const staleResolver = finishCurrentJob;
  const cancelledOk = await engine.cancelTask(cancelTaskId);
  // Fire late progress & late resolve from terminated worker generation
  if (lateLogger) lateLogger({ status: 'late', progress: 0.99 });
  if (staleResolver) staleResolver('STALE_SHOULD_NOT_WIN');

  await assertRejectsCode(
    '3.9 Active task cancellation rejects with OCR_TASK_CANCELLED',
    () => pCancel,
    OCR_ERROR_CODES.OCR_TASK_CANCELLED
  );
  assert('3.10 Cancelled task terminates worker, suppresses stale progress/result, stays CANCELLED',
    cancelledOk === true &&
    engineWorkerTerminates >= 1 &&
    staleProgressAfterCancel === false &&
    engine.getTaskState(cancelTaskId).state === OCR_TASK_STATE.CANCELLED
  );

  // Worker lazily recreated for next task after cancellation
  const createsBefore = engineWorkerCreates;
  const pAfter = engine.recognize(validPng, { languages: 'eng' });
  await new Promise((r) => setTimeout(r, 20));
  finishCurrentJob('RecoveredJob');
  const resAfter = await pAfter;
  assert('3.11 Fresh worker lazily recreated after cancellation and completes next task',
    engineWorkerCreates === createsBefore + 1 && resAfter.text === 'Tiếng Việt RecoveredJob'
  );

  // Queue limit (max 10) & queued cancellation & dispose
  const queuedPromises = [];
  let queuedIds = [];
  // First task occupies active slot
  queuedPromises.push(engine.recognize(validPng, { languages: 'eng', onTaskCreated: (t) => queuedIds.push(t.taskId) }).catch((e) => e));
  await new Promise((r) => setTimeout(r, 15));
  // Fill queue with 10 waiting tasks
  for (let i = 0; i < 10; i++) {
    queuedPromises.push(engine.recognize(validPng, { languages: 'eng', onTaskCreated: (t) => queuedIds.push(t.taskId) }).catch((e) => e));
  }
  await new Promise((r) => setTimeout(r, 20));
  await assertRejectsCode(
    '3.12 11th queued task rejected with OCR_QUEUE_FULL',
    () => engine.recognize(validPng, { languages: 'eng' }),
    OCR_ERROR_CODES.OCR_QUEUE_FULL
  );

  // Cancel one queued task
  const qCancelled = await engine.cancelTask(queuedIds[2]);
  assert('3.13 Queued task cancelled cleanly without disturbing active task',
    qCancelled === true && engine.getTaskState(queuedIds[2]).state === OCR_TASK_STATE.CANCELLED
  );

  // Dispose cancels all remaining active & queued tasks
  await engine.dispose();
  const settled = await Promise.all(queuedPromises);
  assert('3.14 dispose() cancels all active and queued tasks cleanly',
    settled.every((r) => r instanceof OcrError && r.code === OCR_ERROR_CODES.OCR_TASK_CANCELLED) &&
    engine.getStatus().status === 'disposed' &&
    engine.getStatus().queueLength === 0
  );

  // Error sanitization
  const sanitized = sanitizeOcrErrorMessage('Failed at C:\\Users\\Admin\\secret\\file.png\n  at stack (file:///E:/WEB/foo.js:12)');
  assert('3.15 Error sanitization strips local paths and multiline stack traces',
    !sanitized.includes('Users\\Admin') && !sanitized.includes('\n') && sanitized.includes('[LocalPath]')
  );

  // ====================================================================
  // 4. REAL TESSERACT.JS v7.0.0 RECOGNITION INTEGRATION TEST (LOCAL ASSETS)
  // ====================================================================
  console.log('\n--- 4. REAL TESSERACT.JS v7.0.0 RECOGNITION (PINNED LOCAL MODELS) ---');

  const realPng = generateTestTextPng('HELLO');
  const localTessdataDir = path.resolve('public/assets/ocr/tessdata');
  const nodePathOverrides = {
    workerPath: path.resolve('node_modules/tesseract.js/src/worker-script/node/index.js'),
    corePath: path.resolve('node_modules/tesseract.js-core'),
    langPath: localTessdataDir
  };

  const realEngine = new OcrEngineService({
    skipAssetVerification: true, // File-system path in Node; asset SHA-256 already verified in Section 1
    isMobileFn: () => false
  });

  try {
    const realRes = await realEngine.recognize(realPng, {
      languages: 'eng',
      pathOverrides: nodePathOverrides
    });
    assert('4.1 Real Tesseract.js v7.0.0 recognized "HELLO" from generated PNG using local eng.traineddata.gz',
      realRes.text.toUpperCase().includes('HELLO') && realRes.confidence > 0,
      `got text="${realRes.text}", conf=${realRes.confidence}`
    );

    // Also verify real Vietnamese model loads and runs cleanly from local vie.traineddata.gz
    const vieRealRes = await realEngine.recognize(realPng, {
      languages: 'vie',
      pathOverrides: nodePathOverrides
    });
    assert('4.2 Real Tesseract.js v7.0.0 loaded local vie.traineddata.gz and returned normalized OcrResult',
      typeof vieRealRes.text === 'string' && vieRealRes.durationMs >= 0 && vieRealRes.languages[0] === 'vie',
      `got text="${vieRealRes.text}", duration=${vieRealRes.durationMs}ms`
    );
  } finally {
    await realEngine.dispose();
  }

  console.log('\n======================================================================');
  console.log(`  WP-2.3.4 GATE 2B OCR FOUNDATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('======================================================================\n');

  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
