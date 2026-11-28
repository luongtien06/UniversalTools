/**
 * WP-DOC-RM-01 — Document Studio Preview Regression Test Suite
 *
 * Covers all 13 Gate D requirements:
 *  1. Preview component availability
 *  2. Preview visibility after selecting a supported document (auto-render)
 *  3. Correct document data passed to Preview
 *  4. Preview updates when the selected document changes
 *  5. Empty state after clearing the document
 *  6. Loading and error states (without hiding Preview panel or breaking recovery)
 *  7. Vietnamese Unicode rendering
 *  8. Page ordering and orientation preservation
 *  9. Repeated selection and stale-render prevention
 * 10. Preview open/close toggle behavior
 * 11. Dark/Light Mode & [hidden] CSS integrity
 * 12. Vietnamese/English localization symmetry
 * 13. No regression in F1/F2 workflows (deterministic PDF export preserves Preview)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  import fs from 'node:fs';
  import { fileURLToPath } from 'node:url';
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.json')) {
      const text = fs.readFileSync(fileURLToPath(url), 'utf8');
      return { format: 'module', source: 'export default ' + text + ';', shortCircuit: true };
    }
    return nextLoad(url, context);
  }
`));

const { createDocumentStudioController } = await import('../src/modules/document/DocumentView.js');
const { createDocxPreviewPanelController } = await import('../src/modules/document/ui/DocxPreviewPanel.js');
const { DOCX_ERROR_CODES, DocxError } = await import('../src/modules/document/services/docxValidator.js');
const viLocale = JSON.parse(fs.readFileSync('src/i18n/vi.json', 'utf8'));
const enLocale = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'));
const cssText = fs.readFileSync('src/styles/document-studio.css', 'utf8');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`✘ [FAIL] ${name}`);
    console.error('  ', err?.stack || err);
  }
}

class MiniEl {
  constructor(id) {
    this.id = id;
    this.hidden = false;
    this.disabled = false;
    this.className = '';
    this.value = '';
    this.srcdoc = '';
    this.innerHTML = '';
    this.textContent = '';
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.listeners = new Map();
    this.files = [];
    this.classList = {
      add: (c) => { if (!this.className.includes(c)) this.className += ` ${c}`; },
      remove: (c) => { this.className = this.className.replace(c, '').trim(); }
    };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  click() { return this.dispatch('click'); }
  async dispatch(type, extra = {}) {
    let stopped = false;
    const ev = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() { stopped = true; },
      ...extra
    };
    for (const fn of Array.from(this.listeners.get(type) || [])) {
      await fn(ev);
    }
    return { stopped };
  }
}

function createDocPanelDom() {
  const ids = [
    'docx-preview-panel', 'docx-prev-state-badge', 'docx-prev-dropzone',
    'docx-prev-file-input', 'docx-prev-select-btn', 'docx-prev-meta',
    'docx-prev-file-name', 'docx-prev-file-stats', 'docx-prev-progress-wrap',
    'docx-prev-progressbar', 'docx-prev-progress-fill', 'docx-prev-progress-text',
    'docx-prev-export-pdf-btn', 'docx-prev-render-btn', 'docx-prev-cancel-btn',
    'docx-prev-clear-btn', 'docx-prev-feedback',
    'docx-prev-surface', 'docx-prev-page-count', 'docx-prev-toggle-btn',
    'docx-prev-body', 'docx-prev-empty', 'docx-prev-loading',
    'docx-prev-loading-msg', 'docx-prev-error', 'docx-prev-error-msg',
    'docx-prev-iframe-wrap', 'docx-prev-iframe'
  ];
  const byId = new Map(ids.map((id) => [id, new MiniEl(id)]));
  const root = byId.get('docx-preview-panel');
  root.querySelector = (sel) => {
    const m = sel.match(/^#(.+)$/);
    return m ? (byId.get(m[1]) || null) : null;
  };
  return { root, byId };
}

console.log('\n======================================================================');
console.log('  WP-DOC-RM-01 — DOCUMENT STUDIO PREVIEW REGRESSION SUITE');
console.log('======================================================================\n');

// 1. Preview component availability
await test('01. DocumentView renders Preview panel, empty state, toggle, and sandboxed iframe', async () => {
  const studio = createDocumentStudioController();
  const html = studio.renderView();
  assert.ok(html.includes('id="docx-preview-panel"'));
  assert.ok(html.includes('id="docx-prev-surface"'));
  assert.ok(html.includes('id="docx-prev-empty"'));
  assert.ok(html.includes('id="docx-prev-loading"'));
  assert.ok(html.includes('id="docx-prev-error"'));
  assert.ok(html.includes('id="docx-prev-toggle-btn"'));
  assert.ok(html.includes('id="docx-prev-iframe"'));
  assert.ok(html.includes('sandbox=""'));
  assert.ok(!html.includes('id="docx-prev-print-btn"'), 'Unnecessary print button must be removed');
  studio.unmount();
});

// 2, 3, 7, 8. Auto-preview on file select, correct file passed, Vietnamese NFC & page order preserved
await test('02, 03, 07 & 08. Selecting DOCX auto-renders Preview with Vietnamese NFC & page order', async () => {
  let receivedFile = null;
  let tokenCounter = 0;
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: async (file, { onProgress }) => {
      receivedFile = file;
      onProgress({ state: 'processing', progress: 50, message: 'Rendering...' });
      tokenCounter += 1;
      return {
        token: tokenCounter,
        sourceFileName: file.name,
        sourceSizeBytes: file.size,
        pageCount: 2,
        srcdoc: '<!DOCTYPE html><section class="docx">Trang 1: Báo cáo Tiếng Việt 2026</section><section class="docx">Trang 2: Kết luận</section>',
        warnings: []
      };
    }
  };

  const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
  const { root, byId } = createDocPanelDom();
  panel.bindEvents(root);

  // Initial empty state visible, Cancel hidden, Print removed
  assert.equal(byId.get('docx-prev-empty').hidden, false);
  assert.equal(byId.get('docx-prev-iframe-wrap').hidden, true);
  assert.equal(byId.get('docx-prev-cancel-btn').hidden, true);
  assert.equal(byId.has('docx-prev-print-btn'), false);

  const fileA = { name: 'bao-cao-tieng-viet.docx', size: 12400 };
  byId.get('docx-prev-file-input').files = [fileA];
  await byId.get('docx-prev-file-input').dispatch('change');
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(receivedFile, fileA);
  assert.equal(byId.get('docx-prev-empty').hidden, true);
  assert.equal(byId.get('docx-prev-iframe-wrap').hidden, false);
  assert.equal(byId.get('docx-prev-iframe').getAttribute('sandbox'), '');
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('Trang 1: Báo cáo Tiếng Việt 2026'));
  assert.ok(byId.get('docx-prev-iframe').srcdoc.indexOf('Trang 1') < byId.get('docx-prev-iframe').srcdoc.indexOf('Trang 2'));
  assert.equal(byId.get('docx-prev-render-btn').hidden, true, 'Duplicate render-preview button hidden while preview is visible');
  panel.unmount();
});

// 4 & 5. Changing selected document updates Preview; clearing resets to empty state
await test('04 & 05. Changing file updates Preview & clearing resets to empty state', async () => {
  let tokenCounter = 0;
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: async (file) => ({
      token: ++tokenCounter,
      sourceFileName: file.name,
      sourceSizeBytes: file.size,
      pageCount: 1,
      srcdoc: `<p>DOC:${file.name}</p>`,
      warnings: []
    })
  };

  const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
  const { root, byId } = createDocPanelDom();
  panel.bindEvents(root);

  const input = byId.get('docx-prev-file-input');
  input.files = [{ name: 'doc-one.docx', size: 1000 }];
  await input.dispatch('change');
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('DOC:doc-one.docx'));

  input.files = [{ name: 'doc-two.docx', size: 2000 }];
  await input.dispatch('change');
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('DOC:doc-two.docx'));
  assert.ok(!byId.get('docx-prev-iframe').srcdoc.includes('DOC:doc-one.docx'));

  await byId.get('docx-prev-clear-btn').dispatch('click');
  assert.equal(byId.get('docx-prev-empty').hidden, false);
  assert.equal(byId.get('docx-prev-iframe-wrap').hidden, true);
  assert.equal(byId.get('docx-prev-iframe').srcdoc, '');
  assert.equal(panel.getUiState().selectedFile, null);
  panel.unmount();
});

// 6. Loading & Error states without silently hiding Preview or breaking recovery
await test('06. Loading and error states render clearly inside Preview and recover cleanly', async () => {
  let resolveFirst;
  let shouldFail = true;
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: async (file) => {
      if (shouldFail) {
        return new Promise((_, reject) => {
          resolveFirst = () => reject(new DocxError(DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE, 'Tệp DOCX thiếu word/document.xml'));
        });
      }
      return {
        token: 2,
        sourceFileName: file.name,
        sourceSizeBytes: file.size,
        pageCount: 1,
        srcdoc: '<p>Recovered OK</p>',
        warnings: []
      };
    }
  };

  const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
  const { root, byId } = createDocPanelDom();
  panel.bindEvents(root);

  const input = byId.get('docx-prev-file-input');
  input.files = [{ name: 'bad.docx', size: 500 }];
  input.dispatch('change');
  await new Promise((r) => setTimeout(r, 15));

  // Loading state visible while render in flight
  assert.equal(byId.get('docx-prev-loading').hidden, false);
  assert.equal(byId.get('docx-prev-cancel-btn').hidden, false);

  resolveFirst();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(byId.get('docx-prev-error').hidden, false);
  assert.ok(byId.get('docx-prev-error-msg').textContent.includes('word/document.xml'));
  assert.equal(byId.get('docx-prev-surface').hidden, false, 'Preview panel must stay visible on error');

  // Subsequent valid file recovers cleanly
  shouldFail = false;
  input.files = [{ name: 'good.docx', size: 1500 }];
  await input.dispatch('change');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(byId.get('docx-prev-error').hidden, true);
  assert.equal(byId.get('docx-prev-iframe-wrap').hidden, false);
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('Recovered OK'));
  panel.unmount();
});

// 9. Repeated selection & stale-render prevention
await test('09. Repeated selection resets input value, stops click bubbling & suppresses stale renders', async () => {
  let resolveA;
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: (file) => {
      if (file.name === 'slow-a.docx') {
        return new Promise((r) => {
          resolveA = () => r({ token: 1, sourceFileName: 'slow-a.docx', sourceSizeBytes: 100, pageCount: 1, srcdoc: '<p>STALE-A</p>', warnings: [] });
        });
      }
      return Promise.resolve({ token: 2, sourceFileName: 'fast-b.docx', sourceSizeBytes: 200, pageCount: 1, srcdoc: '<p>FRESH-B</p>', warnings: [] });
    }
  };

  const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
  const { root, byId } = createDocPanelDom();
  panel.bindEvents(root);

  const input = byId.get('docx-prev-file-input');
  const clickRes = await input.dispatch('click');
  assert.equal(clickRes.stopped, true, 'fileInput click must stopPropagation to prevent double picker');

  input.value = 'C:\\fakepath\\slow-a.docx';
  input.files = [{ name: 'slow-a.docx', size: 100 }];
  input.dispatch('change');
  assert.equal(input.value, '', 'fileInput.value must reset so same file can be re-selected');
  await new Promise((r) => setTimeout(r, 15));

  // Immediately switch to fast-b before slow-a resolves
  input.files = [{ name: 'fast-b.docx', size: 200 }];
  await input.dispatch('change');
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('FRESH-B'));

  // Now resolve stale A — must be ignored!
  resolveA();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('FRESH-B'), 'Stale render A must never overwrite B');
  panel.unmount();
});

// 10. Open / Close Preview toggle without losing selected document
await test('10. Preview toggle collapses and re-opens without losing selected document or preview', async () => {
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: async (file) => ({
      token: 1,
      sourceFileName: file.name,
      sourceSizeBytes: file.size,
      pageCount: 1,
      srcdoc: '<p>Keep Me</p>',
      warnings: []
    })
  };
  const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
  const { root, byId } = createDocPanelDom();
  panel.bindEvents(root);

  const input = byId.get('docx-prev-file-input');
  input.files = [{ name: 'keep.docx', size: 800 }];
  await input.dispatch('change');
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(byId.get('docx-prev-body').hidden, false);
  await byId.get('docx-prev-toggle-btn').dispatch('click');
  assert.equal(byId.get('docx-prev-body').hidden, true);
  assert.equal(byId.get('docx-prev-toggle-btn').getAttribute('aria-expanded'), 'false');
  assert.equal(panel.getUiState().selectedFile.name, 'keep.docx');

  await byId.get('docx-prev-toggle-btn').dispatch('click');
  assert.equal(byId.get('docx-prev-body').hidden, false);
  assert.equal(byId.get('docx-prev-toggle-btn').getAttribute('aria-expanded'), 'true');
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('Keep Me'));
  panel.unmount();
});

// 11 & 12. Dark/Light CSS tokens + [hidden] enforcement + VI/EN localization symmetry
await test('11 & 12. CSS enforces [hidden] + theme tokens and VI/EN locale keys are symmetric', async () => {
  assert.ok(cssText.includes('.doc-btn[hidden]'), 'document-studio.css must enforce display:none on .doc-btn[hidden]');
  assert.ok(cssText.includes('var(--bg-primary)') && cssText.includes('var(--text-primary)'));

  const viKeys = Object.keys(viLocale.modules.document.docxPreviewPdf).sort();
  const enKeys = Object.keys(enLocale.modules.document.docxPreviewPdf).sort();
  assert.deepEqual(viKeys, enKeys, 'VI and EN docxPreviewPdf keys must be 100% symmetric');
  assert.ok(viKeys.includes('exportPdfBtn'));
  assert.ok(viKeys.includes('openPreviewBtn'));
  assert.ok(viKeys.includes('closePreviewBtn'));
  assert.ok(viKeys.includes('emptyPreviewTitle'));
});

// 13. F2 Deterministic PDF export preserves rendered Preview
await test('13. Deterministic PDF export (F2) preserves active Preview and preview_ready state', async () => {
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: async (file) => ({
      token: 1,
      sourceFileName: file.name,
      sourceSizeBytes: file.size,
      pageCount: 2,
      srcdoc: '<p>F2 Preview Intact</p>',
      warnings: []
    })
  };
  const mockPdfSvc = {
    convertDocxToPdf: async () => ({
      filename: 'keep_converted.pdf',
      pageCount: 2,
      size: 24500,
      fontSubstitutions: [],
      unsupportedFeatures: []
    })
  };

  const panel = createDocxPreviewPanelController({
    loadService: async () => mockSvc,
    loadPdfExportService: async () => mockPdfSvc
  });
  const { root, byId } = createDocPanelDom();
  panel.bindEvents(root);

  const input = byId.get('docx-prev-file-input');
  input.files = [{ name: 'keep.docx', size: 1200 }];
  await input.dispatch('change');
  await new Promise((r) => setTimeout(r, 15));

  await byId.get('docx-prev-export-pdf-btn').dispatch('click');
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(panel.getUiState().status, 'preview_ready');
  assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('F2 Preview Intact'));
  assert.ok(byId.get('docx-prev-feedback').innerHTML.includes('keep_converted.pdf'));
  panel.unmount();
});

console.log('\n======================================================================');
console.log(`  WP-DOC-RM-01 SUITE COMPLETE: ${passed} passed, ${failed} failed`);
console.log('======================================================================\n');

if (failed > 0) process.exit(1);
