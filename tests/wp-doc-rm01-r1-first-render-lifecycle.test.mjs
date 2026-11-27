/**
 * WP-DOC-RM-01-R1 — DOCX Preview First-Render Lifecycle Regression Suite
 *
 * Verifies:
 *  1. First DOCX selection writes iframe.srcdoc EXACTLY ONCE (zero competing writes or premature blanking)
 *  2. #docx-prev-iframe-wrap is visible (hidden === false) BEFORE iframe.srcdoc is assigned
 *  3. status transitions to 'preview_ready' ONLY AFTER iframe load event fires (in browser rAF lifecycle)
 *  4. Real Owner curriculum DOCX (tests/University_2024-202_.docx) passes validation and preserves
 *     academic years, semesters, course codes, Vietnamese course names, credits & totals
 *  5. Collapse/reopen preserves rendered iframe without re-assigning srcdoc
 *  6. Repeated selection of same file, file switching, rapid switching (stale suppression), and error recovery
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

const { createDocxPreviewPanelController } = await import('../src/modules/document/ui/DocxPreviewPanel.js');
const { validateDocxBuffer, DOCX_ERROR_CODES, DocxError } = await import('../src/modules/document/services/docxValidator.js');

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

class TraceableEl {
  constructor(id, onSrcdocWrite = null) {
    this.id = id;
    this.hidden = id === 'docx-prev-iframe-wrap' || id === 'docx-prev-loading' || id === 'docx-prev-error';
    this.disabled = false;
    this.className = '';
    this.value = '';
    this._srcdoc = '';
    this.innerHTML = '';
    this.textContent = '';
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.listeners = new Map();
    this.files = [];
    this._onSrcdocWrite = onSrcdocWrite;
    this.classList = {
      add: (c) => { if (!this.className.includes(c)) this.className += ` ${c}`; },
      remove: (c) => { this.className = this.className.replace(c, '').trim(); }
    };
  }
  get srcdoc() { return this._srcdoc; }
  set srcdoc(v) {
    this._srcdoc = String(v ?? '');
    if (this._onSrcdocWrite) this._onSrcdocWrite(this._srcdoc);
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn, opts = {}) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    const wrapped = opts?.once ? (ev) => { this.listeners.get(type)?.delete(wrapped); return fn(ev); } : fn;
    wrapped._orig = fn;
    this.listeners.get(type).add(wrapped);
  }
  removeEventListener(type, fn) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const item of set) {
      if (item === fn || item._orig === fn) set.delete(item);
    }
  }
  async dispatch(type, extra = {}) {
    const ev = { type, target: this, preventDefault() {}, stopPropagation() {}, ...extra };
    for (const fn of Array.from(this.listeners.get(type) || [])) {
      await fn(ev);
    }
  }
}

function createDom(onSrcdocWrite) {
  const ids = [
    'docx-preview-panel', 'docx-prev-state-badge', 'docx-prev-dropzone',
    'docx-prev-file-input', 'docx-prev-select-btn', 'docx-prev-meta',
    'docx-prev-file-name', 'docx-prev-file-stats', 'docx-prev-progress-wrap',
    'docx-prev-progressbar', 'docx-prev-progress-fill', 'docx-prev-progress-text',
    'docx-prev-export-pdf-btn', 'docx-prev-render-btn', 'docx-prev-cancel-btn',
    'docx-prev-print-btn', 'docx-prev-clear-btn', 'docx-prev-feedback',
    'docx-prev-surface', 'docx-prev-page-count', 'docx-prev-toggle-btn',
    'docx-prev-body', 'docx-prev-empty', 'docx-prev-loading',
    'docx-prev-loading-msg', 'docx-prev-error', 'docx-prev-error-msg',
    'docx-prev-iframe-wrap', 'docx-prev-iframe'
  ];
  const byId = new Map(ids.map((id) => [id, new TraceableEl(id, id === 'docx-prev-iframe' ? onSrcdocWrite : null)]));
  const root = byId.get('docx-preview-panel');
  root.querySelector = (sel) => {
    const m = sel.match(/^#(.+)$/);
    return m ? (byId.get(m[1]) || null) : null;
  };
  return { root, byId };
}

console.log('\n======================================================================');
console.log('  WP-DOC-RM-01-R1 — FIRST-RENDER LIFECYCLE REGRESSION SUITE');
console.log('======================================================================\n');

// 1-6. Single srcdoc write, visible-before-load, load event required before preview_ready
await test('01-06. First DOCX selection reveals container BEFORE single srcdoc write & waits for iframe load', async () => {
  const srcdocWrites = [];
  let attachedArg = 'UNSET';
  const { root, byId } = createDom((val) => {
    srcdocWrites.push({
      len: val.length,
      wrapHidden: byId.get('docx-prev-iframe-wrap').hidden,
      bodyHidden: byId.get('docx-prev-body').hidden
    });
  });

  // Simulate browser window + requestAnimationFrame to test the full browser load-wait path
  const origWin = globalThis.window;
  const origRaf = globalThis.requestAnimationFrame;
  globalThis.window = {};
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 5);

  try {
    const mockSvc = {
      attachIframe(arg) { attachedArg = arg; },
      cancel() {},
      clear() {},
      renderPreview: async (file, { onProgress }) => {
        onProgress({ state: 'validating', progress: 10, message: 'Validating' });
        onProgress({ state: 'processing', progress: 60, message: 'Rendering' });
        // Simulate docxPreviewService firing preview_ready progress BEFORE returning
        onProgress({ state: 'preview_ready', progress: 100, message: 'Ready' });
        return {
          token: 1,
          sourceFileName: file.name,
          sourceSizeBytes: file.size,
          pageCount: 1,
          srcdoc: '<!DOCTYPE html><body>Học Kỳ 1 - Năm Học 24 - 25</body>',
          warnings: []
        };
      }
    };

    const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
    panel.bindEvents(root);

    const input = byId.get('docx-prev-file-input');
    input.files = [{ name: 'University_2024-202_.docx', size: 15432 }];
    const renderPromise = input.dispatch('change');

    // Wait for rAF to assign srcdoc, BEFORE firing iframe load
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(attachedArg, null, 'Panel must detach service from iframe (single-owner)');
    assert.equal(srcdocWrites.length, 1, `Expected EXACTLY 1 srcdoc write on first render, got ${srcdocWrites.length}`);
    assert.equal(srcdocWrites[0].wrapHidden, false, 'iframe wrap MUST be visible BEFORE srcdoc assignment');
    assert.equal(srcdocWrites[0].bodyHidden, false, 'preview body MUST be visible BEFORE srcdoc assignment');
    assert.ok(srcdocWrites[0].len > 20, 'srcdoc must contain full HTML document');
    assert.notEqual(panel.getUiState().status, 'preview_ready', 'Must NOT declare preview_ready before iframe load event');

    // Now fire iframe load event
    await byId.get('docx-prev-iframe').dispatch('load');
    await renderPromise;

    assert.equal(panel.getUiState().status, 'preview_ready', 'Must transition to preview_ready after iframe load');
    assert.equal(srcdocWrites.length, 1, 'Zero additional srcdoc writes after preview_ready');

    // Collapse & reopen must NOT rewrite srcdoc
    await byId.get('docx-prev-toggle-btn').dispatch('click');
    await byId.get('docx-prev-toggle-btn').dispatch('click');
    assert.equal(srcdocWrites.length, 1, 'Collapse/reopen must preserve iframe without rewriting srcdoc');
    panel.unmount();
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = origRaf;
  }
});

// 7-11. Real Owner curriculum DOCX validation & content check
await test('07. Real Owner curriculum DOCX (tests/University_2024-202_.docx) passes validation & preserves curriculum text', async () => {
  assert.equal(fs.existsSync('tests/University_2024-202_.docx'), true, 'Owner curriculum DOCX must exist in workspace');
  const buf = fs.readFileSync('tests/University_2024-202_.docx');
  const val = await validateDocxBuffer(new Uint8Array(buf));
  assert.ok(val.entryCount > 0);
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('text');
  const plain = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(plain.includes('Học Kỳ 1 - Năm Học 24 - 25'));
  assert.ok(plain.includes('KTCH014'));
  assert.ok(plain.includes('Pháp luật đại cương'));
  assert.ok(plain.includes('(2+0)'));
  assert.ok(plain.includes('(0+1)'));
  assert.ok(plain.includes('Số tín: 11'));
  assert.ok(plain.includes('Cộng'));
});

// 8-11. Rapid switching aborts pending iframe load & error recovery works cleanly
await test('08-11. Rapid file switch aborts pending iframe load & invalid file recovers cleanly', async () => {
  const { root, byId } = createDom();
  const origWin = globalThis.window;
  const origRaf = globalThis.requestAnimationFrame;
  globalThis.window = {};
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 5);

  try {
    let token = 0;
    const mockSvc = {
      attachIframe() {},
      cancel() {},
      clear() {},
      renderPreview: async (file) => {
        if (file.name === 'bad.docx') {
          throw new DocxError(DOCX_ERROR_CODES.DOCX_UNSUPPORTED_FORMAT, 'Invalid DOCX');
        }
        return {
          token: ++token,
          sourceFileName: file.name,
          sourceSizeBytes: file.size,
          pageCount: 1,
          srcdoc: `<p>DOC:${file.name}</p>`,
          warnings: []
        };
      }
    };

    const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
    panel.bindEvents(root);

    const input = byId.get('docx-prev-file-input');
    // Start file A (iframe load never fires yet)
    input.files = [{ name: 'first.docx', size: 100 }];
    const pA = input.dispatch('change');
    await new Promise((r) => setTimeout(r, 20));

    // Switch to file B while A is awaiting iframe load -> A's mount aborts cleanly
    input.files = [{ name: 'second.docx', size: 200 }];
    const pB = input.dispatch('change');
    await new Promise((r) => setTimeout(r, 20));
    await byId.get('docx-prev-iframe').dispatch('load');
    await Promise.all([pA, pB]);

    assert.equal(panel.getUiState().status, 'preview_ready');
    assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('DOC:second.docx'));

    // Invalid file -> error -> recover
    input.files = [{ name: 'bad.docx', size: 50 }];
    await input.dispatch('change');
    assert.equal(panel.getUiState().status, 'unsupported');
    assert.equal(byId.get('docx-prev-error').hidden, false);

    input.files = [{ name: 'first.docx', size: 100 }];
    const pRec = input.dispatch('change');
    await new Promise((r) => setTimeout(r, 20));
    await byId.get('docx-prev-iframe').dispatch('load');
    await pRec;
    assert.equal(panel.getUiState().status, 'preview_ready');
    assert.ok(byId.get('docx-prev-iframe').srcdoc.includes('DOC:first.docx'));
    panel.unmount();
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = origRaf;
  }
});

console.log('\n======================================================================');
console.log(`  WP-DOC-RM-01-R1 SUITE COMPLETE: ${passed} passed, ${failed} failed`);
console.log('======================================================================\n');

if (failed > 0) process.exit(1);
