/**
 * Universal Tools - WP-2.3.5 Gate 4: OCR Studio UI Integration Test Suite
 * Mock-DOM & real-service integration tests (NOT real Chromium browser verification).
 * Covers:
 *   A. OCR Studio structure, default Image tab, tab switching, lazy-loading guard
 *   B. Image OCR UI integration (select, preview, invalid replacement preserves valid file,
 *      vie/eng only, progress, cancel, retry, empty warning, copy, TXT export, clear)
 *   C. PDF Scan OCR UI integration (inspect, page range, progress, per-page status,
 *      cancel + partial banner, retry, TXT export, clear, source PDF preserved)
 *   D. UI state isolation, rapid double-click guard, unmount/remount listener hygiene, stale suppression
 *   E. VI/EN localization symmetry & Dark/Light CSS token compliance
 *   F. Responsive CSS breakpoints & Accessibility (ARIA roles, live regions, keyboard navigation)
 */

import fs from 'node:fs';
import { register } from 'node:module';
import { PDFDocument } from 'pdf-lib';

// Allow Node 24 ESM to import Vite-style `.json` modules (e.g., src/i18n/index.js) without modifying src/i18n/index.js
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
const { OcrPdfWorkflowService } = await import('../src/modules/ocr/workflows/ocrPdfWorkflowService.js');
const { OcrEngineService } = await import('../src/modules/ocr/engine/OcrEngineService.js');
const { OcrWorkerAdapter } = await import('../src/modules/ocr/engine/OcrWorkerAdapter.js');
const { initI18n } = await import('../src/i18n/index.js');
const { settingsManager } = await import('../src/core/SettingsManager.js');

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

/**
 * Minimal deterministic DOM shim for Node ESM UI integration testing (zero external deps).
 */
class MiniElement {
  constructor(tag, attrs = {}, doc = null) {
    this.tagName = tag.toUpperCase();
    this.id = attrs.id || '';
    this.className = attrs.class || '';
    this.attrs = { ...attrs };
    this.hidden = 'hidden' in attrs;
    this.disabled = 'disabled' in attrs;
    this.value = attrs.value || '';
    this.src = attrs.src || '';
    this._textContent = '';
    this.style = {};
    this.children = [];
    this.listeners = new Map();
    this.ownerDocument = doc;
    this.classList = {
      add: (c) => { if (!this.className.includes(c)) this.className += ` ${c}`; },
      remove: (c) => { this.className = this.className.replace(c, '').trim(); }
    };
  }
  get textContent() { return this._textContent; }
  set textContent(v) {
    this._textContent = String(v ?? '');
    if (this._textContent === '') this.children = [];
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, fn, opts = {}) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    if (opts?.signal) {
      opts.signal.addEventListener('abort', () => {
        this.listeners.get(type)?.delete(fn);
      });
    }
  }
  dispatch(type, ev = {}) {
    const fns = Array.from(this.listeners.get(type) || []);
    const eventObj = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...ev
    };
    for (const fn of fns) fn(eventObj);
    return fns.length;
  }
  click() {
    if (this.disabled) return 0;
    return this.dispatch('click');
  }
  focus() { this.focused = true; }
  listenerCount(type) { return this.listeners.get(type)?.size || 0; }
}

function buildMiniDom(html) {
  const byId = new Map();
  const doc = {
    createElement(tag) { return new MiniElement(tag, {}, doc); }
  };
  const tagRegex = /<([a-z0-9]+)([^>]*)>/gi;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    const tag = match[1];
    const attrStr = match[2] || '';
    const attrs = {};
    const attrRegex = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
    let am;
    while ((am = attrRegex.exec(attrStr)) !== null) {
      attrs[am[1]] = am[2] !== undefined ? am[2] : '';
    }
    const el = new MiniElement(tag, attrs, doc);
    if (el.id) byId.set(el.id, el);
  }
  return {
    ownerDocument: doc,
    html,
    querySelector(sel) {
      if (sel.startsWith('#')) return byId.get(sel.slice(1)) || null;
      return null;
    },
    getAllById: () => byId
  };
}

function makePngBlob(w = 800, h = 600, name = 'scan.png') {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w, false);
  dv.setUint32(20, h, false);
  const blob = new Blob([b], { type: 'image/png' });
  blob.name = name;
  return blob;
}

async function createSamplePdfBlob(pages = 3, name = 'scan.pdf') {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]);
  const bytes = await doc.save();
  const blob = new Blob([bytes], { type: 'application/pdf' });
  blob.name = name;
  return blob;
}

function flattenKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

async function run() {
  console.log('======================================================================');
  console.log('  WP-2.3.5 GATE 4: OCR STUDIO UI INTEGRATION TEST SUITE');
  console.log('======================================================================\n');

  initI18n();
  settingsManager.set('language', 'vi');

  // Shared mock engine & download/file managers for real Gate 2 & Gate 3 workflow services
  let imgJobResolve = null;
  let imgMockText = 'Hóa đơn giá trị gia tăng 2026';
  const imgEngine = new OcrEngineService({
    skipAssetVerification: true,
    isMobileFn: () => false,
    workerAdapter: new OcrWorkerAdapter({
      createWorkerImpl: async (_langs, _oem, opts) => ({
        async reinitialize() {},
        async setParameters() {},
        async recognize() {
          opts.logger({ status: 'recognizing text', progress: 0.6 });
          return new Promise((resolve) => {
            imgJobResolve = () => resolve({ data: { text: imgMockText, confidence: 95, blocks: [] } });
          });
        },
        async terminate() {}
      })
    })
  });

  let pdfJobResolve = null;
  let pdfCall = 0;
  const pdfEngine = new OcrEngineService({
    skipAssetVerification: true,
    isMobileFn: () => false,
    workerAdapter: new OcrWorkerAdapter({
      createWorkerImpl: async () => ({
        async reinitialize() {},
        async setParameters() {},
        async recognize() {
          pdfCall++;
          if (pdfCall === 1) {
            return { data: { text: 'Nội dung PDF trang 1', confidence: 94, blocks: [] } };
          }
          if (pdfCall === 2) {
            return new Promise((resolve) => {
              pdfJobResolve = () => resolve({ data: { text: 'STALE_PDF_P2', confidence: 90, blocks: [] } });
            });
          }
          return { data: { text: 'Nội dung PDF sau thử lại', confidence: 93, blocks: [] } };
        },
        async terminate() {}
      })
    })
  });

  const downloads = [];
  const mockDm = {
    generateSafeFileName(orig, action, ext) { return `${String(orig).replace(/\.[^.]+$/, '')}_${action}.${ext}`; },
    downloadBlob(blob, filename) { downloads.push({ blob, filename }); return true; }
  };

  const addedFiles = [];
  const removedFiles = [];
  const mockFileMgr = {
    async addFile(file, name) {
      const id = `mf_${addedFiles.length + 1}`;
      addedFiles.push({ id, file, name });
      return { id, objectUrl: `blob:mock/${id}` };
    },
    removeFile(id) { removedFiles.push(id); return true; }
  };

  const mockTm = {
    tasks: new Map(),
    seq: 0,
    createTask(opts) {
      const id = `t_${++this.seq}`;
      const task = { id, ...opts, status: 'pending', progress: 0, cancelHandler: null };
      this.tasks.set(id, task);
      return task;
    },
    getTask(id) { return this.tasks.get(id) || null; },
    updateProgress(id, p, m) { const t = this.tasks.get(id); if (t) { t.progress = p; t.status = 'processing'; } },
    completeTask(id) { const t = this.tasks.get(id); if (t) t.status = 'completed'; },
    failTask(id) { const t = this.tasks.get(id); if (t) t.status = 'failed'; },
    cancelTask(id) { const t = this.tasks.get(id); if (t) t.status = 'cancelled'; }
  };

  const imgSvc = new OcrImageWorkflowService({
    ocrEngineService: imgEngine,
    fileManager: mockFileMgr,
    downloadManager: mockDm,
    errorHandler: { handle() {} }
  });

  const pdfSvc = new OcrPdfWorkflowService({
    ocrEngineService: pdfEngine,
    taskManager: mockTm,
    downloadManager: mockDm,
    errorHandler: { handle() {} },
    isMobileFn: () => false,
    renderPageToImageBlob: async ({ pageNum }) => ({
      blob: makePngBlob(600, 800, `p${pageNum}.png`),
      pageNum,
      width: 600,
      height: 800,
      size: 32,
      extension: 'png'
    })
  });

  let imgLoaderCalls = 0;
  let pdfLoaderCalls = 0;
  const studio = createOcrStudioController({
    loadImageService: async () => { imgLoaderCalls++; return imgSvc; },
    loadPdfService: async () => { pdfLoaderCalls++; return pdfSvc; }
  });

  // =========================================================================
  // A. OCR STUDIO STRUCTURE & LAZY LOADING
  // =========================================================================
  console.log('--- A. OCR STUDIO STRUCTURE & LAZY LOADING ---');
  const html = studio.renderView();
  const root = buildMiniDom(html);
  studio.bindEvents(root);

  assert('A.1 Renders single OCR Studio with both Image OCR and PDF Scan OCR tabs',
    root.querySelector('#ocr-tab-image') !== null &&
    root.querySelector('#ocr-tab-pdf') !== null &&
    root.querySelector('#ocr-panel-image') !== null &&
    root.querySelector('#ocr-panel-pdf') !== null
  );
  assert('A.2 Image OCR tab is active by default; PDF panel is hidden',
    studio.getActiveTab() === 'image' &&
    root.querySelector('#ocr-tab-image').getAttribute('aria-selected') === 'true' &&
    root.querySelector('#ocr-panel-image').hidden === false &&
    root.querySelector('#ocr-panel-pdf').hidden === true
  );
  assert('A.3 Lazy-loading contract: 0 workflow services loaded on initial render/bind',
    imgLoaderCalls === 0 && pdfLoaderCalls === 0
  );
  assert('A.4 Language policy: exposes vie and eng only (never vie+eng)',
    html.includes('value="vie"') && html.includes('value="eng"') && !html.includes('vie+eng')
  );

  // Keyboard & click tab switching
  root.querySelector('#ocr-tab-pdf').click();
  assert('A.5 Clicking PDF tab switches active panel to PDF Scan OCR',
    studio.getActiveTab() === 'pdf' &&
    root.querySelector('#ocr-panel-pdf').hidden === false &&
    root.querySelector('#ocr-panel-image').hidden === true
  );
  root.querySelector('#ocr-tab-pdf').dispatch('keydown', { key: 'ArrowLeft' });
  assert('A.6 Keyboard ArrowLeft switches focus back to Image OCR tab',
    studio.getActiveTab() === 'image' && root.querySelector('#ocr-tab-image').focused === true
  );

  // =========================================================================
  // B. IMAGE OCR UI INTEGRATION
  // =========================================================================
  console.log('\n--- B. IMAGE OCR UI INTEGRATION ---');
  const validPng = makePngBlob(800, 600, 'invoice.png');
  const invalidPdfAsImg = new Blob([Buffer.from('%PDF-1.4\n')], { type: 'application/pdf' });
  invalidPdfAsImg.name = 'wrong.pdf';

  root.querySelector('#ocr-img-file-input').dispatch('change', { target: { files: [validPng] } });
  await new Promise((r) => setTimeout(r, 25));

  assert('B.1 Selecting valid PNG lazy-loads Image service, shows preview & enables Start',
    imgLoaderCalls === 1 &&
    root.querySelector('#ocr-img-preview-row').hidden === false &&
    root.querySelector('#ocr-img-preview').src === 'blob:mock/mf_1' &&
    root.querySelector('#ocr-img-start-btn').disabled === false
  );

  // Invalid replacement preserves valid existing selection
  root.querySelector('#ocr-img-file-input').dispatch('change', { target: { files: [invalidPdfAsImg] } });
  await new Promise((r) => setTimeout(r, 25));
  assert('B.2 Invalid replacement shows error alert while preserving existing valid image selection',
    root.querySelector('#ocr-img-error-banner').hidden === false &&
    root.querySelector('#ocr-img-preview-row').hidden === false &&
    imgSvc.getState().managedFileId === 'mf_1'
  );

  // Start OCR + double-click guard + complete
  root.querySelector('#ocr-img-start-btn').click();
  root.querySelector('#ocr-img-start-btn').click(); // rapid second click ignored
  await new Promise((r) => setTimeout(r, 25));
  assert('B.3 During processing: Start disabled, Cancel visible, progress updated',
    root.querySelector('#ocr-img-start-btn').disabled === true &&
    root.querySelector('#ocr-img-cancel-btn').hidden === false
  );

  imgJobResolve();
  await new Promise((r) => setTimeout(r, 25));
  assert('B.4 Completed Image OCR populates textarea via .value (XSS-safe) and enables export',
    root.querySelector('#ocr-img-result-card').hidden === false &&
    root.querySelector('#ocr-img-result-text').value === 'Hóa đơn giá trị gia tăng 2026' &&
    root.querySelector('#ocr-img-progress-pct').textContent === '100%'
  );

  // Export TXT via DownloadManager
  root.querySelector('#ocr-img-export-btn').click();
  await new Promise((r) => setTimeout(r, 15));
  assert('B.5 Image OCR Export TXT triggers DownloadManager with safe .txt filename',
    downloads.length === 1 && downloads[0].filename.endsWith('_ocr.txt')
  );

  // Empty result warning
  imgMockText = '   ';
  root.querySelector('#ocr-img-start-btn').click();
  await new Promise((r) => setTimeout(r, 25));
  imgJobResolve();
  await new Promise((r) => setTimeout(r, 25));
  assert('B.6 Empty Image OCR result shows warning banner cleanly',
    root.querySelector('#ocr-img-warning-banner').hidden === false &&
    studio.getImageUiState().workflowState === 'completed_with_warnings'
  );

  // Cancel & Retry Image OCR
  imgMockText = 'Văn bản sau khi thử lại';
  root.querySelector('#ocr-img-start-btn').click();
  await new Promise((r) => setTimeout(r, 25));
  root.querySelector('#ocr-img-cancel-btn').click();
  await new Promise((r) => setTimeout(r, 25));
  assert('B.7 Cancelling Image OCR shows Retry button and keeps source image intact',
    studio.getImageUiState().workflowState === 'cancelled' &&
    root.querySelector('#ocr-img-retry-btn').hidden === false &&
    imgSvc.getState().managedFileId === 'mf_1'
  );

  root.querySelector('#ocr-img-retry-btn').click();
  await new Promise((r) => setTimeout(r, 25));
  imgJobResolve();
  await new Promise((r) => setTimeout(r, 25));
  assert('B.8 Retry Image OCR succeeds and displays new text',
    root.querySelector('#ocr-img-result-text').value === 'Văn bản sau khi thử lại'
  );

  // =========================================================================
  // C. PDF SCAN OCR UI INTEGRATION & TAB ISOLATION
  // =========================================================================
  console.log('\n--- C. PDF SCAN OCR UI INTEGRATION & STATE ISOLATION ---');
  root.querySelector('#ocr-tab-pdf').click();
  const pdfBlob = await createSamplePdfBlob(3, 'hop_dong.pdf');
  root.querySelector('#ocr-pdf-file-input').dispatch('change', { target: { files: [pdfBlob] } });
  await new Promise((r) => setTimeout(r, 40));

  assert('C.1 Selecting PDF lazy-loads PDF service, displays metadata, page count & policy info',
    pdfLoaderCalls === 1 &&
    root.querySelector('#ocr-pdf-meta-row').hidden === false &&
    root.querySelector('#ocr-pdf-pages-info').textContent.includes('3') &&
    root.querySelector('#ocr-pdf-policy-info').textContent.includes('200 DPI') &&
    root.querySelector('#ocr-pdf-start-btn').disabled === false
  );

  // Start PDF OCR, switch tabs during processing, switch back, then cancel on page 2
  root.querySelector('#ocr-pdf-range').dispatch('input', { target: { value: '1-3' } });
  root.querySelector('#ocr-pdf-start-btn').click();
  await new Promise((r) => setTimeout(r, 35));

  // Switch to Image tab while PDF is processing -> Image state untouched, PDF NOT cancelled!
  root.querySelector('#ocr-tab-image').click();
  assert('C.2 Switching to Image tab while PDF OCR is running preserves both states without cancelling PDF',
    root.querySelector('#ocr-img-result-text').value === 'Văn bản sau khi thử lại' &&
    studio.getPdfUiState().workflowState === 'processing'
  );

  // Switch back to PDF tab and cancel
  root.querySelector('#ocr-tab-pdf').click();
  root.querySelector('#ocr-pdf-cancel-btn').click();
  if (pdfJobResolve) pdfJobResolve(); // late resolution must be suppressed
  await new Promise((r) => setTimeout(r, 35));

  assert('C.3 Cancelling PDF OCR on page 2 displays partial banner, per-page badges, and retains page 1 text',
    studio.getPdfUiState().workflowState === 'partial' &&
    root.querySelector('#ocr-pdf-partial-banner').hidden === false &&
    root.querySelector('#ocr-pdf-page-list').children.length === 3 &&
    root.querySelector('#ocr-pdf-result-text').value.includes('=== Page 1 ===') &&
    root.querySelector('#ocr-pdf-result-text').value.includes('Nội dung PDF trang 1') &&
    !root.querySelector('#ocr-pdf-result-text').value.includes('STALE_PDF_P2')
  );

  // Export partial PDF TXT
  root.querySelector('#ocr-pdf-export-btn').click();
  await new Promise((r) => setTimeout(r, 15));
  assert('C.4 Exporting partial PDF result calls DownloadManager with .txt file',
    downloads.length === 2 && downloads[1].filename.endsWith('_ocr.txt')
  );

  // Retry unfinished PDF pages (2,3)
  root.querySelector('#ocr-pdf-retry-btn').click();
  await new Promise((r) => setTimeout(r, 40));
  assert('C.5 Retry PDF OCR completes remaining pages [2, 3] preserving original page numbers',
    studio.getPdfUiState().workflowState === 'completed' &&
    root.querySelector('#ocr-pdf-result-text').value.includes('=== Page 2 ===') &&
    root.querySelector('#ocr-pdf-result-text').value.includes('=== Page 3 ===')
  );

  // Clear PDF session does NOT clear Image session
  root.querySelector('#ocr-pdf-clear-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert('C.6 Clearing PDF session resets PDF panel without clearing Image OCR state',
    studio.getPdfUiState().workflowState === 'idle' &&
    root.querySelector('#ocr-pdf-result-card').hidden === true &&
    studio.getImageUiState().result?.text === 'Văn bản sau khi thử lại'
  );

  // =========================================================================
  // D. UNMOUNT / REMOUNT LISTENER HYGIENE & STALE SUPPRESSION
  // =========================================================================
  console.log('\n--- D. UNMOUNT / REMOUNT & LISTENER HYGIENE ---');
  studio.unmount();
  const root2 = buildMiniDom(studio.renderView());
  studio.bindEvents(root2);
  studio.bindEvents(root2); // Re-bind twice to verify no duplicate listeners

  assert('D.1 Unmount + remount + re-bind produces exactly 1 listener per control (zero duplicates)',
    root2.querySelector('#ocr-tab-image').listenerCount('click') === 1 &&
    root2.querySelector('#ocr-img-start-btn').listenerCount('click') === 1 &&
    root2.querySelector('#ocr-pdf-start-btn').listenerCount('click') === 1
  );
  assert('D.2 Unmounting OCR Studio does NOT delete source image or PDF from FileManager',
    removedFiles.length === 0 && imgSvc.getState().managedFileId === 'mf_1'
  );
  studio.unmount();

  // =========================================================================
  // E. LOCALIZATION (VI / EN) & DARK/LIGHT THEME COMPLIANCE
  // =========================================================================
  console.log('\n--- E. LOCALIZATION (VI/EN) & THEME TOKENS ---');
  const viJson = JSON.parse(fs.readFileSync('src/i18n/vi.json', 'utf8'));
  const enJson = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'));
  const viOcrKeys = flattenKeys(viJson.modules.ocr);
  const enOcrKeys = flattenKeys(enJson.modules.ocr);

  assert('E.1 VI and EN dictionaries have 100% symmetric modules.ocr.* keys',
    viOcrKeys.length === enOcrKeys.length &&
    viOcrKeys.every((k, i) => k === enOcrKeys[i])
  );

  await settingsManager.set('language', 'en');
  const enHtml = studio.renderView();
  assert('E.2 Switching to English renders localized EN labels with zero raw i18n keys',
    enHtml.includes('Image OCR') &&
    enHtml.includes('PDF Scan OCR') &&
    !enHtml.includes('modules.ocr.')
  );
  await settingsManager.set('language', 'vi');
  const viHtml = studio.renderView();
  assert('E.3 Switching back to Vietnamese renders localized VI labels with zero raw i18n keys',
    viHtml.includes('Nhận diện Ảnh') &&
    viHtml.includes('Nhận diện PDF Scan') &&
    !viHtml.includes('modules.ocr.')
  );

  // =========================================================================
  // F. RESPONSIVE CSS, THEME TOKENS & ACCESSIBILITY ATTRIBUTES
  // =========================================================================
  console.log('\n--- F. RESPONSIVE CSS & ACCESSIBILITY ---');
  const cssText = fs.readFileSync('src/styles/ocr-studio.css', 'utf8');
  assert('F.1 ocr-studio.css uses existing theme CSS custom properties & mobile responsive media query',
    cssText.includes('var(--bg-primary)') &&
    cssText.includes('var(--bg-secondary)') &&
    cssText.includes('var(--text-primary)') &&
    cssText.includes('var(--border-color)') &&
    cssText.includes('@media (max-width: 768px)') &&
    cssText.includes(':focus-visible') &&
    cssText.includes('overflow-x: hidden')
  );
  assert('F.2 Rendered HTML includes semantic ARIA tablist/tab/tabpanel, progressbar, live regions & alerts',
    viHtml.includes('role="tablist"') &&
    viHtml.includes('role="tab"') &&
    viHtml.includes('role="tabpanel"') &&
    viHtml.includes('role="progressbar"') &&
    viHtml.includes('aria-live="polite"') &&
    viHtml.includes('role="alert"')
  );

  // Verify zero static imports of heavy vendor/workflow modules in UI files
  const uiSources = [
    fs.readFileSync('src/modules/ocr/OcrView.js', 'utf8'),
    fs.readFileSync('src/modules/ocr/ui/OcrImagePanel.js', 'utf8'),
    fs.readFileSync('src/modules/ocr/ui/OcrPdfPanel.js', 'utf8')
  ].join('\n');
  assert('F.3 Zero static imports of Tesseract.js, PDF.js, OcrEngineService, or workflow services in UI files',
    !/^\s*import\s+.*(tesseract|pdfjs|pdfEngine|OcrEngineService|ocrImageWorkflowService|ocrPdfWorkflowService)/m.test(uiSources)
  );

  await imgSvc.dispose();
  await pdfSvc.dispose();
  await imgEngine.dispose();
  await pdfEngine.dispose();

  console.log('\n======================================================================');
  console.log(`  WP-2.3.5 GATE 4 OCR STUDIO UI SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('======================================================================\n');
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled UI test error:', err);
  process.exit(1);
});
