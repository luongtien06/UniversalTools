/**
 * Universal Tools - WP-2.6 Isolated Unit Tests: DOCX Preview & DOM Isolation
 * Verifies docxPreviewService, detached rendering, sandbox="" iframe isolation,
 * CSS/DOM external-resource blocking, cancellation, replacement, and disposal.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { DocxPreviewService } from '../src/modules/document/services/docxPreviewService.js';
import { DOCX_ERROR_CODES, DocxError } from '../src/modules/document/services/docxValidator.js';
import { sanitizePreviewCss, sanitizePreviewDomTree, PREVIEW_CSP_CONTENT } from '../src/modules/document/services/htmlSanitizer.js';

const FIXTURES_DIR = path.resolve('tests/fixtures/wp26-docx');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

/** Minimal detached DOM mock for Node.js unit testing */
class MockElement {
  constructor(tagName) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attributes = [];
    this.childNodes = [];
    this.textContent = '';
    this._innerHTML = '';
  }
  setAttribute(name, value) {
    const existing = this.attributes.find((a) => a.name.toLowerCase() === name.toLowerCase());
    if (existing) existing.value = String(value);
    else this.attributes.push({ name, value: String(value) });
  }
  getAttribute(name) {
    return this.attributes.find((a) => a.name.toLowerCase() === name.toLowerCase())?.value ?? null;
  }
  removeAttribute(name) {
    this.attributes = this.attributes.filter((a) => a.name.toLowerCase() !== name.toLowerCase());
  }
  appendChild(child) {
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    this.childNodes = this.childNodes.filter((c) => c !== child);
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType !== 1) continue;
        if (selector === 'style' && c.tagName === 'STYLE') out.push(c);
        if (selector === 'section.docx' && c.tagName === 'SECTION' && (c.getAttribute('class') || '').includes('docx')) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  get innerHTML() {
    if (this._innerHTML) return this._innerHTML;
    return this.childNodes.map((c) => {
      if (c.nodeType === 3) return c.nodeValue;
      const attrs = c.attributes.map((a) => ` ${a.name}="${a.value}"`).join('');
      const tag = c.tagName.toLowerCase();
      return `<${tag}${attrs}>${c.textContent || c.innerHTML}</${tag}>`;
    }).join('');
  }
}

function createMockDetachedDocument() {
  return {
    createElement(tag) { return new MockElement(tag); }
  };
}

function createMockManagers() {
  const tasks = [];
  const errors = [];
  return {
    tasks,
    errors,
    taskManager: {
      createTask(meta) {
        const t = { id: `tp_${tasks.length + 1}`, ...meta, status: 'pending', progress: 0 };
        tasks.push(t);
        return t;
      },
      updateProgress(id, p) {
        const t = tasks.find((x) => x.id === id);
        if (t) { t.progress = p; t.status = 'processing'; }
      },
      completeTask(id, out) {
        const t = tasks.find((x) => x.id === id);
        if (t) { t.status = 'completed'; t.outputFile = out; }
      },
      failTask(id, msg) {
        const t = tasks.find((x) => x.id === id);
        if (t) { t.status = 'failed'; t.error = msg; }
      },
      cancelTask(id) {
        const t = tasks.find((x) => x.id === id);
        if (t) { t.status = 'cancelled'; }
      }
    },
    errorHandler: {
      handle(err, ctx) { errors.push({ code: err?.code, ctx }); }
    }
  };
}

function loadFixtureFile(name) {
  const buf = fs.readFileSync(path.join(FIXTURES_DIR, name));
  return {
    name,
    size: buf.length,
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  };
}

console.log('======================================================================');
console.log('  WP-2.6 DOCX UNIT TESTS: PREVIEW ISOLATION, CSP & LIFECYCLE');
console.log('======================================================================');

await test('1.1 sanitizePreviewCss blocks @import, @font-face, external url(), expression() while allowing raster data: URI', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const css = `
    @import url("https://evil.invalid/steal.css");
    @font-face { font-family: Evil; src: url("https://evil.invalid/font.woff2"); }
    .bg1 { background-image: url("https://evil.invalid/pixel.png"); }
    .bg2 { background-image: url("${validPng}"); }
    .x { width: expression(alert(1)); behavior: url(x.htc); }
  `;
  const clean = sanitizePreviewCss(css);
  assert.ok(!clean.includes('evil.invalid'));
  assert.ok(!clean.includes('@import'));
  assert.ok(!clean.includes('@font-face'));
  assert.ok(!clean.includes('expression('));
  assert.ok(clean.includes(validPng));
});

await test('1.2 sanitizePreviewDomTree removes <script>, <iframe>, <svg>, on* handlers, javascript: href, external img src', () => {
  const root = new MockElement('div');
  const script = new MockElement('script');
  script.textContent = 'alert(1)';
  const iframe = new MockElement('iframe');
  const svg = new MockElement('svg');
  const p = new MockElement('p');
  p.setAttribute('onclick', 'alert(2)');
  p.setAttribute('style', 'background: url(https://evil.invalid/bg.png)');
  const imgBad = new MockElement('img');
  imgBad.setAttribute('src', 'https://evil.invalid/tracker.png');
  const imgGood = new MockElement('img');
  imgGood.setAttribute('src', 'data:image/png;base64,AAAA');
  const aBad = new MockElement('a');
  aBad.setAttribute('href', 'javascript:alert(3)');

  root.appendChild(script);
  root.appendChild(iframe);
  root.appendChild(svg);
  p.appendChild(imgBad);
  p.appendChild(imgGood);
  p.appendChild(aBad);
  root.appendChild(p);

  const stats = sanitizePreviewDomTree(root);
  const html = root.innerHTML;
  assert.equal(stats.removedElements, 3);
  assert.ok(stats.removedAttributes >= 2);
  assert.equal(stats.blockedExternalUrls, 1);
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<iframe'));
  assert.ok(!html.includes('<svg'));
  assert.ok(!html.includes('onclick'));
  assert.ok(!html.includes('evil.invalid'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('data:image/png;base64,AAAA'));
});

await test('2.1 Valid multi-page DOCX renders isolated srcdoc with CSP, sandbox="", 2 pages, zero parent DOM injection', async () => {
  const mocks = createMockManagers();
  let capturedRenderOptions = null;

  const svc = new DocxPreviewService({
    ...mocks,
    loadDocxPreview: async () => ({
      renderAsync: async (_ab, bodyEl, styleEl, opts) => {
        capturedRenderOptions = opts;
        const st = new MockElement('style');
        st.textContent = '.docx { padding: 20px; }';
        styleEl.appendChild(st);

        const wrap = new MockElement('div');
        wrap.setAttribute('class', 'docx-wrapper');
        const page1 = new MockElement('section');
        page1.setAttribute('class', 'docx');
        page1.textContent = 'Trang 1';
        const page2 = new MockElement('section');
        page2.setAttribute('class', 'docx');
        page2.textContent = 'Trang 2';
        wrap.appendChild(page1);
        wrap.appendChild(page2);
        bodyEl.appendChild(wrap);
      }
    })
  });

  const mockIframe = {
    attrs: {},
    srcdoc: '',
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  svc.attachIframe(mockIframe);

  const res = await svc.renderPreview(loadFixtureFile('valid-bilingual-rich.docx'), {
    createDetachedDocument: createMockDetachedDocument
  });

  // Strict sandbox="" (zero permissions — no allow-scripts, no allow-same-origin)
  assert.equal(mockIframe.attrs.sandbox, '');
  assert.equal(mockIframe.attrs.referrerpolicy, 'no-referrer');
  assert.equal(res.sandboxAttr, '');
  assert.equal(res.pageCount, 2);
  assert.ok(res.srcdoc.includes(PREVIEW_CSP_CONTENT));
  assert.ok(res.srcdoc.includes("script-src 'none'"));
  assert.ok(res.srcdoc.includes("connect-src 'none'"));
  assert.ok(res.srcdoc.includes('Trang 1'));
  assert.ok(res.srcdoc.includes('Trang 2'));
  assert.equal(mockIframe.srcdoc, res.srcdoc);

  // Confirm secure docx-preview options
  assert.equal(capturedRenderOptions.ignoreFonts, true);
  assert.equal(capturedRenderOptions.breakPages, true);
  assert.equal(capturedRenderOptions.useBase64URL, true);
  assert.equal(capturedRenderOptions.renderAltChunks, false);
});

await test('2.2 Invalid/malformed/missing-OOXML DOCX rejected before docx-preview is invoked', async () => {
  const mocks = createMockManagers();
  let previewCalled = false;
  const svc = new DocxPreviewService({
    ...mocks,
    loadDocxPreview: async () => ({
      renderAsync: async () => { previewCalled = true; }
    })
  });

  await assert.rejects(
    () => svc.renderPreview(loadFixtureFile('malformed-not-zip.docx'), { createDetachedDocument: createMockDetachedDocument }),
    (err) => err instanceof DocxError && err.code === DOCX_ERROR_CODES.DOCX_UNSUPPORTED_FORMAT
  );
  await assert.rejects(
    () => svc.renderPreview(loadFixtureFile('missing-ooxml.docx'), { createDetachedDocument: createMockDetachedDocument }),
    (err) => err instanceof DocxError && err.code === DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE
  );
  assert.equal(previewCalled, false);
});

await test('2.3 Cancellation, replacement, and disposal clear iframe srcdoc and suppress stale renders', async () => {
  const mocks = createMockManagers();
  let finishRender;
  const svc = new DocxPreviewService({
    ...mocks,
    loadDocxPreview: async () => ({
      renderAsync: () => new Promise((r) => { finishRender = r; })
    })
  });

  const mockIframe = { attrs: {}, srcdoc: 'old', setAttribute(k, v) { this.attrs[k] = v; } };
  svc.attachIframe(mockIframe);

  const p = svc.renderPreview(loadFixtureFile('valid-bilingual-rich.docx'), {
    createDetachedDocument: createMockDetachedDocument
  });
  await new Promise((r) => setTimeout(r, 20));
  svc.cancel();
  if (finishRender) finishRender();

  await assert.rejects(() => p, (err) => err.code === DOCX_ERROR_CODES.DOCX_CANCELLED);
  assert.equal(mockIframe.srcdoc, '');
  assert.equal(svc.getActivePreview(), null);
  assert.equal(svc.getManagedObjectUrlCount(), 0);

  svc.dispose();
  await assert.rejects(
    () => svc.renderPreview(loadFixtureFile('valid-bilingual-rich.docx'), { createDetachedDocument: createMockDetachedDocument }),
    (err) => err.code === DOCX_ERROR_CODES.DOCX_CANCELLED
  );
});

console.log('\n======================================================================');
console.log(`  WP-2.6 DOCX PREVIEW SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
