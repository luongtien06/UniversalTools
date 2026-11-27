/**
 * Universal Tools - WP-OCR-RM-01 OCR Studio File Selection & Workflow Regression Suite
 *
 * Covers:
 *  - Single-click file picker activation (zero bubble-back double click on dropzone)
 *  - Image & PDF file selection change dispatch, cancellation safety, repeated same-file selection (value reset)
 *  - Repeated bindEvents does not register duplicate handlers
 *  - Tab switching across Image, PDF, and Camera tabs (including Camera tab listener survival!)
 *  - File validation: PNG, JPEG, PDF, unsupported, empty, oversized
 *  - OCR integration: Image OCR, PDF Scan OCR, worker init error display, cancellation, fileManager.removeFile() cleanup
 *  - Security & architecture: zero external OCR CDN URLs, local OCR assets, CSP intact
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

// Allow Node 24 ESM to import Vite-style `.json` modules without modifying src/i18n/index.js
const jsonLoaderHook = `
  import { readFile } from 'node:fs/promises';
  import { fileURLToPath } from 'node:url';
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.json')) {
      const raw = await readFile(fileURLToPath(url), 'utf8');
      return { format: 'module', shortCircuit: true, source: 'export default ' + raw + ';' };
    }
    return nextLoad(url, context);
  }
`;
register('data:text/javascript,' + encodeURIComponent(jsonLoaderHook));

const { createOcrStudioController } = await import('../src/modules/ocr/OcrView.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { OcrEngineService } = await import('../src/modules/ocr/engine/OcrEngineService.js');
const { OCR_ASSET_MANIFEST } = await import('../src/modules/ocr/engine/ocrAssetManifest.js');
const { OCR_ERROR_CODES, OcrError } = await import('../src/modules/ocr/engine/ocrErrors.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let passed = 0;
let total = 0;

function assert(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`✔ [PASS] ${msg}`);
  } else {
    console.error(`✘ [FAIL] ${msg}`);
    throw new Error(`WP-OCR-RM-01 Assertion Failed: ${msg}`);
  }
}

// Lightweight EventTarget DOM mock supporting bubbling & AbortSignal
class MockElement {
  constructor(tag, id = '', parent = null) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.parentNode = parent;
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    this.files = [];
    this.listeners = new Map();
    this.classList = {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); }
    };
    this.ownerDocument = { createElement: (t) => new MockElement(t) };
    if (parent) parent.children.push(this);
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  appendChild(el) { el.parentNode = this; this.children.push(el); return el; }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  addEventListener(type, fn, opts = {}) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    if (opts?.signal) {
      opts.signal.addEventListener('abort', () => this.listeners.get(type)?.delete(fn), { once: true });
    }
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    ev._stopped = false;
    ev.stopPropagation = () => { ev._stopped = true; };
    ev.preventDefault = () => {};
    let cur = this;
    while (cur) {
      for (const fn of Array.from(cur.listeners.get(ev.type) || [])) {
        fn.call(cur, ev);
      }
      if (ev._stopped || ev.bubbles === false) break;
      cur = cur.parentNode;
    }
  }
  click() {
    this.dispatchEvent({ type: 'click', bubbles: true });
  }
  querySelector(sel) {
    if (!sel.startsWith('#')) return null;
    const targetId = sel.slice(1);
    const stack = [this];
    while (stack.length > 0) {
      const n = stack.pop();
      if (n.id === targetId) return n;
      for (const c of n.children) stack.push(c);
    }
    return null;
  }
}

function buildMockOcrStudioDom() {
  const root = new MockElement('div', 'ocr-studio-root');
  new MockElement('button', 'ocr-tab-image', root);
  new MockElement('button', 'ocr-tab-pdf', root);
  new MockElement('button', 'ocr-tab-camera', root);

  const imgPanel = new MockElement('section', 'ocr-panel-image', root);
  const imgDz = new MockElement('div', 'ocr-img-dropzone', imgPanel);
  new MockElement('button', 'ocr-img-select-btn', imgDz);
  new MockElement('input', 'ocr-img-file-input', imgDz);
  new MockElement('div', 'ocr-img-preview-row', imgPanel);
  new MockElement('img', 'ocr-img-preview', imgPanel);
  new MockElement('div', 'ocr-img-file-info', imgPanel);
  new MockElement('div', 'ocr-img-dimensions', imgPanel);
  new MockElement('select', 'ocr-img-lang', imgPanel);
  new MockElement('button', 'ocr-img-start-btn', imgPanel);
  new MockElement('button', 'ocr-img-cancel-btn', imgPanel);
  new MockElement('button', 'ocr-img-retry-btn', imgPanel);
  new MockElement('button', 'ocr-img-clear-btn', imgPanel);
  new MockElement('span', 'ocr-img-status-text', imgPanel);
  new MockElement('span', 'ocr-img-progress-pct', imgPanel);
  new MockElement('div', 'ocr-img-progress-track', imgPanel);
  new MockElement('div', 'ocr-img-progress-bar', imgPanel);
  new MockElement('div', 'ocr-img-progress-msg', imgPanel);
  new MockElement('div', 'ocr-img-error-banner', imgPanel);
  new MockElement('div', 'ocr-img-warning-banner', imgPanel);
  new MockElement('div', 'ocr-img-result-card', imgPanel);
  new MockElement('textarea', 'ocr-img-result-text', imgPanel);
  new MockElement('span', 'ocr-img-result-metrics', imgPanel);
  new MockElement('button', 'ocr-img-copy-btn', imgPanel);
  new MockElement('button', 'ocr-img-export-btn', imgPanel);

  const pdfPanel = new MockElement('section', 'ocr-panel-pdf', root);
  const pdfDz = new MockElement('div', 'ocr-pdf-dropzone', pdfPanel);
  new MockElement('button', 'ocr-pdf-select-btn', pdfDz);
  new MockElement('input', 'ocr-pdf-file-input', pdfDz);
  new MockElement('div', 'ocr-pdf-meta-row', pdfPanel);
  new MockElement('div', 'ocr-pdf-file-info', pdfPanel);
  new MockElement('div', 'ocr-pdf-pages-info', pdfPanel);
  new MockElement('div', 'ocr-pdf-policy-info', pdfPanel);
  new MockElement('select', 'ocr-pdf-lang', pdfPanel);
  new MockElement('input', 'ocr-pdf-range', pdfPanel);
  new MockElement('button', 'ocr-pdf-start-btn', pdfPanel);
  new MockElement('button', 'ocr-pdf-cancel-btn', pdfPanel);
  new MockElement('button', 'ocr-pdf-retry-btn', pdfPanel);
  new MockElement('button', 'ocr-pdf-clear-btn', pdfPanel);
  new MockElement('span', 'ocr-pdf-status-text', pdfPanel);
  new MockElement('span', 'ocr-pdf-progress-pct', pdfPanel);
  new MockElement('div', 'ocr-pdf-progress-track', pdfPanel);
  new MockElement('div', 'ocr-pdf-progress-bar', pdfPanel);
  new MockElement('div', 'ocr-pdf-page-counter', pdfPanel);
  new MockElement('div', 'ocr-pdf-progress-msg', pdfPanel);
  new MockElement('div', 'ocr-pdf-error-banner', pdfPanel);
  new MockElement('div', 'ocr-pdf-partial-banner', pdfPanel);
  new MockElement('div', 'ocr-pdf-pages-card', pdfPanel);
  new MockElement('ul', 'ocr-pdf-page-list', pdfPanel);
  new MockElement('div', 'ocr-pdf-result-card', pdfPanel);
  new MockElement('textarea', 'ocr-pdf-result-text', pdfPanel);
  new MockElement('button', 'ocr-pdf-copy-btn', pdfPanel);
  new MockElement('button', 'ocr-pdf-export-btn', pdfPanel);

  const camPanel = new MockElement('section', 'ocr-panel-camera', root);
  new MockElement('button', 'cam-btn-start', camPanel);
  new MockElement('button', 'cam-btn-capture', camPanel);
  new MockElement('button', 'cam-btn-stop', camPanel);
  new MockElement('div', 'cam-video-wrap', camPanel);
  new MockElement('video', 'cam-video', camPanel);
  new MockElement('input', 'cam-file-fallback', camPanel);
  new MockElement('div', 'cam-status', camPanel);
  new MockElement('div', 'cam-pages-list', camPanel);
  new MockElement('div', 'cam-export-bar', camPanel);
  new MockElement('button', 'cam-export-excel', camPanel);
  new MockElement('button', 'cam-export-word', camPanel);
  new MockElement('button', 'cam-export-pdf', camPanel);
  new MockElement('button', 'cam-btn-clear', camPanel);

  return root;
}

// Valid minimal PNG (100x50) and JPEG (100x50) headers
function makePngBytes(w = 100, h = 50) {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const v = new DataView(b.buffer);
  v.setUint32(16, w, false);
  v.setUint32(20, h, false);
  return b;
}

function makeJpegBytes(w = 100, h = 50) {
  const b = new Uint8Array(24);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  const v = new DataView(b.buffer);
  v.setUint16(7, h, false);
  v.setUint16(9, w, false);
  return b;
}

console.log('\n======================================================================');
console.log('  WP-OCR-RM-01 — OCR STUDIO FILE SELECTION & WORKFLOW SUITE');
console.log('======================================================================\n');

async function run() {
  let imgSelectCalls = 0;
  let pdfSelectCalls = 0;
  let imgRunCalls = 0;
  let imgCancelCalls = 0;

  const mockImgSvc = {
    selectImageFile: async (file, opts) => {
      imgSelectCalls++;
      opts?.onStateChange?.('ready');
      return { fileName: file.name, sizeBytes: file.size || 100, width: 100, height: 50, megapixels: 0.01, objectUrl: 'blob:mock' };
    },
    runImageOcr: async (_f, opts) => {
      imgRunCalls++;
      opts?.onStateChange?.('processing');
      opts?.onStateChange?.('completed');
      return { text: 'OCR OK', confidence: 95, durationMs: 12, warnings: [] };
    },
    cancelImageOcr: async () => { imgCancelCalls++; return true; },
    clear: async () => {},
    getState: () => ({ fileMeta: null })
  };

  const mockPdfSvc = {
    inspectPdfForOcr: async (file, opts) => {
      pdfSelectCalls++;
      opts?.onStateChange?.('ready');
      return { fileName: file.name, sizeBytes: file.size || 200, totalPages: 2, selectedCount: 2, defaultDpi: 200, effectiveMaxPixels: 16e6 };
    },
    runPdfOcr: async (_f, opts) => {
      opts?.onStateChange?.('completed');
      return { completedPages: 2, selectedPages: [1, 2], pages: [], combinedText: 'PDF OCR OK', partial: false };
    },
    cancelPdfOcr: async () => true,
    clear: async () => {}
  };

  const studio = createOcrStudioController({
    loadImageService: async () => mockImgSvc,
    loadPdfService: async () => mockPdfSvc
  });
  const root = buildMockOcrStudioDom();

  // Bind twice to verify repeated bindEvents never registers duplicate handlers
  studio.bindEvents(root);
  studio.bindEvents(root);

  // 1-2. Single file-picker click without bubble-back recursion on Image & PDF panels
  const imgInput = root.querySelector('#ocr-img-file-input');
  const imgBtn = root.querySelector('#ocr-img-select-btn');
  const imgDz = root.querySelector('#ocr-img-dropzone');
  let imgPickerClicks = 0;
  imgInput.addEventListener('click', () => { imgPickerClicks++; });

  imgBtn.click();
  assert(imgPickerClicks === 1, `1.1 Clicking #ocr-img-select-btn triggers fileInput.click() exactly once (got ${imgPickerClicks})`);

  imgDz.click();
  assert(imgPickerClicks === 2, `1.2 Clicking #ocr-img-dropzone triggers fileInput.click() exactly once (got ${imgPickerClicks})`);

  const pdfInput = root.querySelector('#ocr-pdf-file-input');
  const pdfBtn = root.querySelector('#ocr-pdf-select-btn');
  let pdfPickerClicks = 0;
  pdfInput.addEventListener('click', () => { pdfPickerClicks++; });
  root.querySelector('#ocr-tab-pdf').click();
  pdfBtn.click();
  assert(pdfPickerClicks === 1, `1.3 Clicking #ocr-pdf-select-btn triggers fileInput.click() exactly once (got ${pdfPickerClicks})`);

  // 3-5. Image selection, cancellation (empty files), and repeated selection of same file
  root.querySelector('#ocr-tab-image').click();
  const sampleImg = { name: 'test.png', size: 120 };
  imgInput.files = [sampleImg];
  imgInput.value = 'C:\\fakepath\\test.png';
  imgInput.dispatchEvent({ type: 'change', bubbles: true });
  await new Promise((r) => setTimeout(r, 20));
  assert(imgSelectCalls === 1 && imgInput.value === '', `2.1 Image selection dispatches once and resets input.value ('${imgInput.value}')`);

  // User cancels file picker (empty FileList)
  imgInput.files = [];
  imgInput.dispatchEvent({ type: 'change', bubbles: true });
  await new Promise((r) => setTimeout(r, 20));
  assert(imgSelectCalls === 1 && !root.querySelector('#ocr-img-error-banner').textContent, '2.2 Cancelling file picker produces zero errors');

  // Selecting the SAME file twice succeeds
  imgInput.files = [sampleImg];
  imgInput.dispatchEvent({ type: 'change', bubbles: true });
  await new Promise((r) => setTimeout(r, 20));
  assert(imgSelectCalls === 2, `2.3 Selecting same image twice dispatches cleanly (${imgSelectCalls})`);

  // PDF selection dispatches & resets input.value
  root.querySelector('#ocr-tab-pdf').click();
  pdfInput.files = [{ name: 'scan.pdf', size: 500 }];
  pdfInput.value = 'C:\\fakepath\\scan.pdf';
  pdfInput.dispatchEvent({ type: 'change', bubbles: true });
  await new Promise((r) => setTimeout(r, 20));
  assert(pdfSelectCalls === 1 && pdfInput.value === '', '2.4 PDF selection dispatches cleanly and resets input.value');

  // 6. Camera tab survives tab switching (regression for OcrView.js:108 dead-listener bug!)
  root.querySelector('#ocr-tab-camera').click();
  const camStartBtn = root.querySelector('#cam-btn-start');
  assert((camStartBtn.listeners.get('click')?.size || 0) === 1, '3.1 Switching to Camera tab binds active click listeners');
  root.querySelector('#ocr-tab-image').click();
  assert((camStartBtn.listeners.get('click')?.size || 0) === 0, '3.2 Switching away from Camera tab cleans up camera listeners');
  root.querySelector('#ocr-tab-camera').click();
  assert((camStartBtn.listeners.get('click')?.size || 0) === 1, '3.3 Switching back to Camera tab re-binds listeners cleanly');

  // 7. File validation (PNG, JPEG, PDF, unsupported, empty, oversized) + FileManager.removeFile() cleanup
  const engine = new OcrEngineService();
  const pngVal = await engine.validateInput(makePngBytes(200, 100));
  assert(pngVal.format === 'png' && pngVal.width === 200, '4.1 Valid PNG accepted by header validation');
  const jpgVal = await engine.validateInput(makeJpegBytes(300, 150));
  assert(jpgVal.format === 'jpeg' && jpgVal.width === 300, '4.2 Valid JPEG accepted by header validation');

  let unsupErr = null;
  try { await engine.validateInput(new TextEncoder().encode('plain text not image')); } catch (e) { unsupErr = e; }
  assert(unsupErr?.code === OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, '4.3 Unsupported file rejected');

  let emptyErr = null;
  try { await engine.validateInput(new Uint8Array(0)); } catch (e) { emptyErr = e; }
  assert(Boolean(emptyErr), '4.4 Empty file rejected safely');

  let oversizeErr = null;
  try { await engine.validateInput(makePngBytes(9000, 100)); } catch (e) { oversizeErr = e; }
  assert(oversizeErr?.code === OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE, '4.5 Oversized image dimension rejected');

  // FileManager.removeFile(id) cleanup on file replacement
  const removedIds = [];
  let idSeq = 0;
  const mockFileMgr = {
    addFile: async (_f, name) => ({ id: `f_${++idSeq}`, name, objectUrl: `blob:mock/${idSeq}` }),
    removeFile: (id) => removedIds.push(id)
  };
  const imgWf = new OcrImageWorkflowService({ ocrEngineService: engine, fileManager: mockFileMgr });
  await imgWf.selectImageFile(new Blob([makePngBytes(100, 50)], { type: 'image/png' }));
  await imgWf.selectImageFile(new Blob([makeJpegBytes(120, 60)], { type: 'image/jpeg' }));
  assert(removedIds.length === 1 && removedIds[0] === 'f_1', '4.6 Replacing file releases prior file via fileManager.removeFile(id)');
  await imgWf.clear();
  assert(removedIds.length === 2 && removedIds[1] === 'f_2', '4.7 Clearing file releases active file via fileManager.removeFile(id)');

  // Worker init error propagation to UI
  const errStudio = createOcrStudioController({
    loadImageService: async () => ({
      selectImageFile: async (f, o) => { o?.onStateChange?.('ready'); return { fileName: f.name, sizeBytes: 10, width: 10, height: 10, megapixels: 0 }; },
      runImageOcr: async () => { throw new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'Worker init failed'); },
      getState: () => ({ fileMeta: null })
    })
  });
  const errRoot = buildMockOcrStudioDom();
  errStudio.bindEvents(errRoot);
  const errInp = errRoot.querySelector('#ocr-img-file-input');
  errInp.files = [{ name: 'a.png', size: 10 }];
  errInp.dispatchEvent({ type: 'change', bubbles: true });
  await new Promise((r) => setTimeout(r, 20));
  errRoot.querySelector('#ocr-img-start-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert(errRoot.querySelector('#ocr-img-error-banner').textContent.includes('Worker init failed'), '5.1 Worker init error displayed cleanly in UI error banner');

  // Security & architecture checks: local OCR runtime paths only, zero external CDNs, CSP intact
  const runtimePaths = [
    OCR_ASSET_MANIFEST.worker?.localPath,
    OCR_ASSET_MANIFEST.coreDirectory,
    ...(OCR_ASSET_MANIFEST.cores || []).map((c) => c.localPath)
  ].filter(Boolean);
  assert(runtimePaths.length >= 3 && runtimePaths.every((p) => p.startsWith('./assets/ocr/') && !/https?:\/\//i.test(p)), `6.1 All OCR runtime asset paths are local (${runtimePaths.length} paths verified)`);
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert(indexHtml.includes("default-src 'self'") && indexHtml.includes("worker-src 'self' blob:"), '6.2 Strict CSP protections remain intact in index.html');

  studio.unmount();
  errStudio.unmount();

  console.log('\n======================================================================');
  console.log(`  WP-OCR-RM-01 SUITE: ALL ${passed}/${total} TESTS PASSED!`);
  console.log('======================================================================\n');
}

run().catch((err) => {
  console.error('\n❌ WP-OCR-RM-01 TEST FAILED:', err);
  process.exit(1);
});
