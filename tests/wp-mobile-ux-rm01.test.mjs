/**
 * Universal Tools — WP-MOBILE-UX-RM-01 Automated Regression Suite
 *
 * Covers all Section 10 mandatory requirements:
 *   A. Export UI & Embedded Browser (Zalo / Messenger) Handling:
 *      - Successful download does NOT open the floating export dialog (#ut-mobile-export-sheet)
 *      - Successful download displays only a concise non-blocking inline status & hides retry controls
 *      - Failed / cancelled download displays inline retry action without duplicate downloads
 *      - Blob URL lifecycle stays safe (deferred revocation, zero premature revoke)
 *      - Zalo & Messenger in-app browsers detected accurately without false saveConfirmed states,
 *        using capability-first Web Share when supported and external-browser warning otherwise
 *   B. Preview Controls Deduplication across F1–F4:
 *      - Visible preview hides duplicate open/render preview buttons
 *      - Collapsed preview exposes a single reopen control and keeps state synchronized
 *   C. Unnecessary Print Controls Removal:
 *      - Zero application print buttons or print disclaimers remain in F1–F4 UIs & locales
 *      - Standard PDF generation and download remain 100% functional
 *   D. OCR Unified File/Camera Input & Explicit Confirmation Workflow:
 *      - INPUT_SELECTION -> CAMERA_PERMISSION -> LIVE_CAMERA -> CAPTURED_PREVIEW -> CONFIRMED_IMAGE -> OCR_PROCESSING
 *      - Camera permission requested ONLY after explicit "Bật camera" action
 *      - Rear camera preferred (`facingMode: { ideal: 'environment' }`)
 *      - Captured image is NEVER processed before explicit "Xác nhận" confirmation
 *      - "Chụp lại" revokes previous preview URL and replaces prior captured image
 *      - Confirmed image enters existing ocrImageWorkflowService pipeline
 *      - Active MediaStreamTracks stopped on capture, cancel, tab switch, and unmount
 *      - Insecure context & unsupported getUserMedia fall back gracefully
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

const {
  MobileExportManager,
  EXPORT_STATUS,
  EXPORT_MIME_TYPES,
  detectExportCapabilities,
  shouldShowInlineRetry,
  isArtifactUsable,
  verifyExportBlobIntegrity
} = await import('../src/shared/export/mobileExportManager.js');
const { OCR_INPUT_STATES, createImagePanelController } = await import('../src/modules/ocr/ui/OcrImagePanel.js');
const { createOcrStudioController } = await import('../src/modules/ocr/OcrView.js');
const { createDocxPreviewPanelController } = await import('../src/modules/document/ui/DocxPreviewPanel.js');
const { CameraStreamController } = await import('../src/modules/camera/cameraStreamController.js');
const { createCameraPanelController } = await import('../src/modules/camera/CameraScanPanel.js');
const { deterministicPdfService } = await import('../src/modules/document/services/deterministicPdfService.js');
const { PdfViewer } = await import('../src/components/PdfViewer.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✘ [FAIL] ${name}\n    ${err?.stack || err}`);
  }
}

const VALID_PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');

function createMockExportEnv({
  ua = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
  userActivationActive = false,
  shareImpl = null,
  canShareImpl = null,
  anchorSupported = true
} = {}) {
  const createdUrls = [];
  const revokedUrls = [];
  const clickedAnchors = [];
  const shareCalls = [];
  const elementsById = new Map();

  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      id: '',
      href: '',
      download: '',
      rel: '',
      textContent: '',
      hidden: false,
      disabled: false,
      style: {},
      attributes: new Map(),
      children: [],
      parentNode: null,
      listeners: new Map(),
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
        if (k === 'id') this.id = String(v);
      },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
        if (child.id) elementsById.delete(child.id);
      },
      remove() {
        if (this.id) elementsById.delete(this.id);
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
      },
      async click() {
        let prevented = false;
        const ev = { preventDefault() { prevented = true; } };
        for (const fn of (this.listeners.get('click') || [])) {
          await fn(ev);
        }
        if (this.tagName === 'A' && !prevented) {
          clickedAnchors.push({ href: this.href, download: this.download });
        }
      }
    };
    if (el.tagName === 'A' && !anchorSupported) {
      delete el.download;
    }
    return el;
  };

  const body = makeEl('body');
  const nav = {
    userAgent: ua,
    platform: /iPhone|iPad/i.test(ua) ? 'iPhone' : 'Linux armv8l',
    maxTouchPoints: 5
  };
  if (typeof userActivationActive === 'boolean') {
    nav.userActivation = { isActive: userActivationActive };
  }
  if (shareImpl) {
    nav.share = async (payload) => {
      shareCalls.push(payload);
      return shareImpl(payload);
    };
  }
  if (canShareImpl) {
    nav.canShare = canShareImpl;
  }

  const win = {
    location: { href: 'https://example.local/#/pdf?tool=to-word' },
    matchMedia: () => ({ matches: false }),
    addEventListener() {}
  };

  return {
    createdUrls,
    revokedUrls,
    clickedAnchors,
    shareCalls,
    elementsById,
    win,
    env: {
      navigator: nav,
      window: win,
      document: {
        documentElement: { lang: 'vi' },
        body,
        createElement: makeEl,
        getElementById: (id) => elementsById.get(id) || null
      },
      URL: {
        createObjectURL: () => {
          const u = `blob:ux_test_${createdUrls.length + 1}`;
          createdUrls.push(u);
          return u;
        },
        revokeObjectURL: (u) => revokedUrls.push(u)
      }
    }
  };
}

class DomNodeMock {
  constructor(tag, id = '') {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id;
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.src = '';
    this.srcdoc = '';
    this.innerHTML = '';
    this.textContent = '';
    this.readOnly = false;
    this.dataset = {};
    this.style = {};
    this.files = [];
    this.attributes = new Map();
    this.classes = new Set();
    this.listeners = new Map();
    this.children = [];
    this.parentNode = null;
    this.classList = {
      add: (...cls) => cls.forEach((c) => this.classes.add(c)),
      remove: (...cls) => cls.forEach((c) => this.classes.delete(c)),
      toggle: (c, force) => {
        const next = typeof force === 'boolean' ? force : !this.classes.has(c);
        if (next) this.classes.add(c); else this.classes.delete(c);
        return next;
      },
      contains: (c) => this.classes.has(c)
    };
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : (k === 'src' ? this.src : null); }
  removeAttribute(k) {
    this.attributes.delete(k);
    if (k === 'src') this.src = '';
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  closest(sel) {
    if (!sel.startsWith('#')) return null;
    const id = sel.slice(1);
    let cur = this;
    while (cur) {
      if (cur.id === id) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  addEventListener(type, fn, opts) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    if (opts?.signal) {
      opts.signal.addEventListener('abort', () => this.listeners.get(type)?.delete(fn), { once: true });
    }
  }
  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
  async dispatch(type, extra = {}) {
    let stopped = false;
    const ev = {
      type,
      target: extra.target || this,
      preventDefault() {},
      stopPropagation() { stopped = true; },
      ...extra
    };
    let cur = this;
    while (cur) {
      for (const fn of Array.from(cur.listeners.get(type) || [])) {
        await fn(ev);
      }
      if (stopped || extra.bubbles === false) break;
      cur = cur.parentNode;
    }
  }
  async click() {
    return this.dispatch('click', { bubbles: true, target: this });
  }
}

function buildOcrImageDomFromHtml(html) {
  const root = new DomNodeMock('div', 'ocr-studio-root');
  const byId = new Map([['ocr-studio-root', root]]);
  const lookup = (sel) => {
    if (!sel.startsWith('#')) return null;
    return byId.get(sel.slice(1)) || null;
  };

  // Parse all id="..." occurrences from rendered HTML to create complete inspectable nodes
  const tagIdRegex = /<([a-z0-9]+)\b[^>]*?\bid="([^"]+)"[^>]*>/gi;
  let m;
  while ((m = tagIdRegex.exec(html)) !== null) {
    const [, tag, id] = m;
    const fullTag = m[0];
    const node = new DomNodeMock(tag, id);
    node.querySelector = lookup;
    if (/\bhidden\b/i.test(fullTag)) node.hidden = true;
    if (/\bdisabled\b/i.test(fullTag)) node.disabled = true;
    const sandboxMatch = fullTag.match(/\bsandbox="([^"]*)"/i);
    if (sandboxMatch) node.setAttribute('sandbox', sandboxMatch[1]);

    // Extract immediate textContent for leaf controls (<button>, <p>, <span>, etc.)
    const afterIdx = m.index + fullTag.length;
    const closeIdx = html.indexOf(`</${tag}>`, afterIdx);
    if (closeIdx !== -1 && closeIdx - afterIdx < 300) {
      const inner = html.slice(afterIdx, closeIdx);
      if (!inner.includes('<')) {
        node.textContent = inner.trim();
      }
    }
    byId.set(id, node);
  }

  // Wire dropzone parent-child hierarchy so click bubbling & closest() match real DOM
  const dz = byId.get('ocr-img-dropzone');
  const selWrap = byId.get('ocr-img-input-selection');
  if (dz && selWrap) {
    dz.appendChild(selWrap);
    if (byId.get('ocr-img-select-btn')) selWrap.appendChild(byId.get('ocr-img-select-btn'));
    if (byId.get('ocr-img-camera-btn')) selWrap.appendChild(byId.get('ocr-img-camera-btn'));
  }

  const camDz = byId.get('cam-dropzone');
  const camSel = byId.get('cam-input-selection');
  if (camDz && camSel) {
    camDz.appendChild(camSel);
    if (byId.get('cam-btn-choose-photo')) camSel.appendChild(byId.get('cam-btn-choose-photo'));
    if (byId.get('cam-btn-start')) camSel.appendChild(byId.get('cam-btn-start'));
  }

  root.querySelector = lookup;
  root.ownerDocument = { createElement: (t) => new DomNodeMock(t) };
  return { root, byId };
}

function makeNonBlankRgba(w, h) {
  const arr = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < arr.length; i += 4) {
    arr[i] = (i % 200) + 25;
    arr[i + 1] = 80;
    arr[i + 2] = 140;
    arr[i + 3] = 255;
  }
  return arr;
}

console.log('======================================================================');
console.log('  WP-MOBILE-UX-RM-01: EXPORT UX, ZALO/MESSENGER, PREVIEW/PRINT & CAMERA');
console.log('======================================================================');

// =========================================================================
// A. EXPORT UI & ZALO / MESSENGER IN-APP BROWSER TESTS
// =========================================================================

await test('A1. Successful mobile download does NOT open floating export dialog, hides retry, and never fakes saveConfirmed', async () => {
  const android = createMockExportEnv({
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
    userActivationActive: false
  });
  const mgr = new MobileExportManager({ env: android.env, downloadConsumeGraceMs: 120 });
  const docxBlob = new Blob(['PK\x03\x04...valid_docx_payload_bytes_1234567890'], { type: EXPORT_MIME_TYPES.docx });

  const res = await mgr.exportDocument({
    blob: docxBlob,
    filename: 'Báo_cáo_tài_chính.docx',
    format: 'docx',
    artifactKey: 'f1_pdf_to_word'
  });

  assert.equal(res.status, EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
  assert.equal(res.saveConfirmed, false, 'Initiating browser download must NEVER claim saveConfirmed=true');
  assert.equal(res.message, 'Đã bắt đầu tải tệp xuống trình duyệt.');
  assert.equal(android.elementsById.has('ut-mobile-export-sheet'), false, 'Floating export sheet must NOT appear on successful download');
  assert.equal(shouldShowInlineRetry(res), false, 'Retry control must NOT be displayed after successful delivery initiation');
  assert.equal(android.clickedAnchors.length, 1, 'Exactly one browser download event initiated');
  assert.equal(android.revokedUrls.length, 0, 'Blob URL must NOT be prematurely revoked while browser consumes download');
});

await test('A2. Failed delivery surfaces inline retry action, recovers cleanly without duplicate downloads, and preserves Blob URL safety', async () => {
  let anchorAllowed = false;
  const mock = createMockExportEnv({ anchorSupported: false, userActivationActive: true });
  const origCreateEl = mock.env.document.createElement;
  mock.env.document.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (String(tag).toLowerCase() === 'a' && anchorAllowed) {
      el.download = '';
    }
    return el;
  };

  const mgr = new MobileExportManager({ env: mock.env });
  const pdfBlob = new Blob([VALID_PDF_BYTES], { type: 'application/pdf' });

  // 1st attempt fails (no anchor download, no Web Share) -> inline retry becomes true
  const firstRes = await mgr.exportDocument({
    blob: pdfBlob,
    bytes: VALID_PDF_BYTES,
    filename: 'test_retry.pdf',
    format: 'pdf',
    artifactKey: 'f2_docx_to_pdf'
  });
  assert.equal(shouldShowInlineRetry(firstRes), true, 'Failed/unhandled delivery must expose inline retry');
  assert.equal(mock.elementsById.has('ut-mobile-export-sheet'), false, 'Still no floating dialog on failure');

  // Enable anchor download and invoke retry concurrently twice -> only ONE download triggered!
  anchorAllowed = true;
  const [retryRes, dupRetry] = await Promise.all([
    mgr.retryExport({ artifactKey: 'f2_docx_to_pdf' }),
    mgr.retryExport({ artifactKey: 'f2_docx_to_pdf' })
  ]);

  assert.equal(retryRes.status, EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
  assert.equal(dupRetry.duplicateBlocked, true, 'Concurrent retry tap must not trigger duplicate downloads');
  assert.equal(mock.clickedAnchors.length, 1, 'Retry must trigger exactly one download');
  assert.equal(shouldShowInlineRetry(retryRes), false, 'Inline retry hides once retry initiates download');
});

await test('A3. Zalo & Messenger in-app browsers: accurate detection, zero fake saves, external-browser warning, and capability-first Web Share fallback', async () => {
  // 1. Zalo Android WebView without file Web Share
  const zaloEnv = createMockExportEnv({
    ua: 'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A; wv) AppleWebKit/537.36 Version/4.0 Chrome/127.0.0.0 Mobile Safari/537.36 Zalo Android/24.09.01',
    userActivationActive: true
  });
  const zaloCaps = detectExportCapabilities(zaloEnv.env);
  assert.equal(zaloCaps.isZaloWebView, true);
  assert.equal(zaloCaps.embeddedApp, 'zalo');
  assert.equal(zaloCaps.isInAppWebView, true);

  const zaloMgr = new MobileExportManager({ env: zaloEnv.env });
  const zaloRes = await zaloMgr.exportDocument({
    blob: new Blob(['PK\x03\x04...docx_zalo_test_bytes_123456789012'], { type: EXPORT_MIME_TYPES.docx }),
    filename: 'Hop_dong_Zalo.docx',
    format: 'docx',
    artifactKey: 'zalo_doc'
  });

  assert.equal(zaloRes.restrictedWebView, true);
  assert.equal(zaloRes.requiresExternalBrowser, true);
  assert.equal(zaloRes.saveConfirmed, false, 'Zalo WebView must never claim file was saved');
  assert.equal(zaloEnv.clickedAnchors.length, 0, 'Must not rely on silent-drop anchor.click() in Zalo WebView');
  assert.match(zaloRes.message, /Chrome|Safari/);
  assert.equal(shouldShowInlineRetry(zaloRes), true, 'Inline retry remains available while Blob stays in memory');
  assert.equal(isArtifactUsable(zaloMgr.getReusableArtifact('zalo_doc')), true, 'Generated Blob preserved safely in memory');
  assert.equal(zaloEnv.win.location.href, 'https://example.local/#/pdf?tool=to-word', 'Must NEVER force external navigation without user action');

  // 2. Facebook Messenger iOS WebView WITH working file Web Share -> uses graceful Web Share capability!
  const messengerShareEnv = createMockExportEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/MessengerForiOS;FBAV/460.0.0;FB_IAB/MESSENGER]',
    userActivationActive: true,
    canShareImpl: () => true,
    shareImpl: async () => {}
  });
  const msgCaps = detectExportCapabilities(messengerShareEnv.env);
  assert.equal(msgCaps.isMessengerWebView, true);
  assert.equal(msgCaps.embeddedApp, 'messenger');

  const msgMgr = new MobileExportManager({ env: messengerShareEnv.env });
  const msgRes = await msgMgr.exportDocument({
    blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }),
    bytes: VALID_PDF_BYTES,
    filename: 'Messenger_Share.pdf',
    format: 'pdf'
  });
  assert.equal(msgRes.status, EXPORT_STATUS.EXPORT_HANDED_OFF, 'Messenger WebView with canShare({files}) uses graceful Web Share');
  assert.equal(msgRes.restrictedWebView, false);
  assert.equal(msgRes.saveConfirmed, false);
  assert.equal(messengerShareEnv.shareCalls.length, 1);

  // 3. Facebook Messenger Android WebView WITHOUT file Web Share -> shows external-browser warning
  const messengerBlockedEnv = createMockExportEnv({
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/127.0.0.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/462.0.0]',
    userActivationActive: true
  });
  const msgBlockedMgr = new MobileExportManager({ env: messengerBlockedEnv.env });
  const msgBlockedRes = await msgBlockedMgr.exportDocument({
    blob: new Blob(['PK\x03\x04...xlsx_messenger_bytes_123456789012'], { type: EXPORT_MIME_TYPES.xlsx }),
    filename: 'Bang_luong.xlsx',
    format: 'xlsx'
  });
  assert.equal(msgBlockedRes.restrictedWebView, true);
  assert.equal(msgBlockedRes.embeddedApp, 'messenger');
  assert.equal(msgBlockedRes.saveConfirmed, false);
});

// =========================================================================
// B. PREVIEW CONTROLS DEDUPLICATION TESTS (F1–F4)
// =========================================================================

await test('B1. F2 Document Studio preview hides duplicate render button when visible, collapses, and reopens cleanly in sync', async () => {
  const mockSvc = {
    attachIframe() {},
    cancel() {},
    clear() {},
    renderPreview: async (file) => ({
      token: 1,
      sourceFileName: file.name,
      sourceSizeBytes: file.size,
      pageCount: 2,
      srcdoc: '<section class="docx">Nội dung trang 1</section>',
      warnings: []
    })
  };
  const panel = createDocxPreviewPanelController({ loadService: async () => mockSvc });
  const html = panel.renderHtml();
  const { root, byId } = buildOcrImageDomFromHtml(html);
  panel.bindEvents(root);

  byId.get('docx-prev-file-input').files = [{ name: 'hop-dong.docx', size: 4096 }];
  await byId.get('docx-prev-file-input').dispatch('change');
  await new Promise((r) => setTimeout(r, 20));

  // Visible preview: body open, single collapse toggle ("Thu gọn xem trước"), NO duplicate render/open button visible!
  assert.equal(byId.get('docx-prev-body').hidden, false);
  assert.equal(byId.get('docx-prev-render-btn').hidden, true, 'Must NOT show extra render/open button while preview is visible');
  assert.equal(byId.get('docx-prev-toggle-btn').getAttribute('aria-expanded'), 'true');
  assert.match(byId.get('docx-prev-toggle-btn').textContent, /Thu gọn|Hide/i);

  // Collapse preview -> body hidden, single button switches to "Mở xem trước"
  await byId.get('docx-prev-toggle-btn').click();
  assert.equal(panel.getUiState().previewOpen, false);
  assert.equal(byId.get('docx-prev-body').hidden, true);
  assert.equal(byId.get('docx-prev-toggle-btn').getAttribute('aria-expanded'), 'false');
  assert.match(byId.get('docx-prev-toggle-btn').textContent, /Mở xem trước|Show Preview/i);
  assert.equal(byId.get('docx-prev-render-btn').hidden, true, 'Only ONE reopen button (#docx-prev-toggle-btn) should be shown');

  // Reopen preview -> synchronized back to visible
  await byId.get('docx-prev-toggle-btn').click();
  assert.equal(panel.getUiState().previewOpen, true);
  assert.equal(byId.get('docx-prev-body').hidden, false);
  assert.equal(byId.get('docx-prev-toggle-btn').getAttribute('aria-expanded'), 'true');
  panel.unmount();
});

await test('B2. F1 & F3 PDF Studio synchronizes single previewOpen state and suppresses duplicate PdfViewer close button', () => {
  const pdfSrc = fs.readFileSync(path.resolve('src/modules/pdf/PdfView.js'), 'utf8');
  assert.ok(pdfSrc.includes('previewOpen: false'), 'PdfView must maintain single previewOpen state');
  assert.ok(pdfSrc.includes('id="btn-preview-word-pdf" ${state.previewOpen ? \'hidden\' : \'\'}'));
  assert.ok(pdfSrc.includes('id="btn-preview-excel-pdf" ${state.previewOpen ? \'hidden\' : \'\'}'));
  assert.ok(pdfSrc.includes('hideToolbarClose: true'), 'Embedded PdfViewer hides toolbar close button to avoid duplicating #btn-close-preview-top');

  // Verify PdfViewer respects hideToolbarClose: true
  const container = {
    _html: '',
    set innerHTML(v) { this._html = v; },
    get innerHTML() { return this._html; },
    querySelector() { return null; }
  };
  const viewer = new PdfViewer(container, { hideToolbarClose: true });
  try { viewer._renderSkeleton(); } catch {}
  assert.equal(container._html.includes('data-action="close"'), false, 'PdfViewer must omit duplicate close button when hideToolbarClose=true');
});

// =========================================================================
// C. PRINT CONTROLS REMOVAL & PDF EXPORT PRESERVATION
// =========================================================================

await test('C1. Unnecessary print buttons and print disclaimers are completely removed while PDF generation continues to work', async () => {
  const uiFiles = [
    'src/modules/document/ui/DocxPreviewPanel.js',
    'src/modules/document/DocumentView.js',
    'src/modules/pdf/PdfView.js',
    'src/components/PdfViewer.js',
    'src/modules/ocr/OcrView.js',
    'src/modules/ocr/ui/OcrImagePanel.js',
    'src/modules/ocr/ui/OcrPdfPanel.js',
    'src/modules/camera/CameraScanPanel.js'
  ];
  for (const rel of uiFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(/docx-prev-print-btn|docx-prev-disclaimer|handlePrint\s*\(|window\.print\s*\(/i.test(src), false, `${rel} must not contain application print buttons/handlers`);
  }

  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  assert.equal('printBtn' in vi.modules.document.docxPreviewPdf, false);
  assert.equal('printDisclaimer' in vi.modules.document.docxPreviewPdf, false);
  assert.equal('printBtn' in en.modules.document.docxPreviewPdf, false);
  assert.equal('printDisclaimer' in en.modules.document.docxPreviewPdf, false);
  assert.equal(/In trình duyệt|Browser Print/i.test(JSON.stringify(vi.modules.document) + JSON.stringify(en.modules.document)), false);

  // Confirm F2 DOCX -> PDF generation still produces a valid %PDF- binary
  const docxBytes = fs.readFileSync(path.resolve('tests/fixtures/wp26-docx/valid-bilingual-rich.docx'));
  const pdfOut = await deterministicPdfService.convertDocxToPdf({
    source: docxBytes,
    sourceFileName: 'valid-bilingual-rich.docx',
    autoDownload: false
  });
  assert.ok(pdfOut.pdfBlob.size > 500);
  assert.equal((await verifyExportBlobIntegrity(pdfOut.pdfBlob, 'pdf')).validSignature, true);
});

// =========================================================================
// D. OCR UNIFIED FILE/CAMERA CAPTURE & EXPLICIT CONFIRMATION TESTS
// =========================================================================

await test('D1. OCR Camera state machine: INPUT_SELECTION -> CAMERA_PERMISSION -> LIVE_CAMERA -> CAPTURED_PREVIEW -> CONFIRMED_IMAGE -> OCR_PROCESSING', async () => {
  const createdUrls = [];
  const revokedUrls = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => { const u = `blob:ocr_cam_${createdUrls.length + 1}`; createdUrls.push(u); return u; };
  URL.revokeObjectURL = (u) => revokedUrls.push(u);

  try {
    let getUserMediaCalls = 0;
    let lastConstraints = null;
    let stoppedTracks = 0;
    let captureCount = 0;
    let selectImageCalls = 0;
    let runOcrCalls = 0;

    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

    const realCamController = new CameraStreamController({
      mediaDevices: {
        getUserMedia: async (constraints) => {
          getUserMediaCalls += 1;
          lastConstraints = constraints;
          return {
            getTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
            getVideoTracks: () => [{ getSettings: () => ({ width: 1280, height: 720, facingMode: 'environment' }) }]
          };
        }
      },
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage() {},
          getImageData: (_x, _y, w, h) => ({ data: makeNonBlankRgba(w, h) })
        }),
        toBlob: (cb) => {
          captureCount += 1;
          cb(new Blob([pngHeader, new Uint8Array([captureCount])], { type: 'image/png' }));
        }
      })
    });

    const mockImgSvc = {
      selectImageFile: async (file, opts) => {
        selectImageCalls += 1;
        opts?.onStateChange?.('ready');
        return {
          fileName: file.name || 'capture.png',
          sizeBytes: file.size || 64,
          width: 800,
          height: 600,
          megapixels: '0.48',
          objectUrl: 'blob:confirmed_ocr_img'
        };
      },
      runImageOcr: async (_f, opts) => {
        runOcrCalls += 1;
        opts?.onStateChange?.('processing');
        assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.OCR_PROCESSING);
        opts?.onStateChange?.('completed');
        return {
          text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
          previewText: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
          processedText: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
          rawText: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
          confidence: 96,
          durationMs: 42,
          warnings: []
        };
      },
      clear: async () => {},
      getState: () => ({ fileMeta: null })
    };

    const panel = createImagePanelController({
      loadService: async () => mockImgSvc,
      cameraController: realCamController
    });
    const html = panel.renderHtml(false);
    const { root, byId } = buildOcrImageDomFromHtml(html);

    // Prepare video element dimensions so CameraStreamController._waitForVideoReady resolves
    const videoEl = byId.get('ocr-img-camera-video');
    videoEl.videoWidth = 1280;
    videoEl.videoHeight = 720;
    videoEl.readyState = 4;
    videoEl.play = async () => {};

    panel.bindEvents(root);
    assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.IDLE);
    assert.equal(byId.get('ocr-img-input-selection').hidden, true);
    assert.equal(getUserMediaCalls, 0, 'Camera permission must NOT be requested before user clicks Enable camera');

    // 1. Tap upload area -> INPUT_SELECTION ("Chọn tệp" & "Bật camera" visible; still 0 camera requests!)
    await byId.get('ocr-img-dropzone').click();
    assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.INPUT_SELECTION);
    assert.equal(byId.get('ocr-img-input-selection').hidden, false);
    assert.equal(byId.get('ocr-img-select-btn').textContent.trim(), 'Chọn tệp');
    assert.equal(byId.get('ocr-img-camera-btn').textContent.trim(), 'Bật camera');
    assert.equal(getUserMediaCalls, 0);

    // 2. Tap "Bật camera" -> CAMERA_PERMISSION -> LIVE_CAMERA (prefers rear facingMode: environment)
    await byId.get('ocr-img-camera-btn').click();
    assert.equal(getUserMediaCalls, 1);
    assert.deepEqual(lastConstraints.video.facingMode, { ideal: 'environment' });
    assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.LIVE_CAMERA);
    assert.equal(byId.get('ocr-img-live-wrap').hidden, false);
    assert.equal(byId.get('ocr-img-capture-btn').disabled, false);

    // 3. Tap "Chụp ảnh" -> CAPTURED_PREVIEW (stops camera tracks, does NOT invoke OCR or selectImageFile!)
    await byId.get('ocr-img-capture-btn').click();
    assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.CAPTURED_PREVIEW);
    assert.equal(stoppedTracks, 1, 'Live camera stream must stop immediately once frame is captured');
    assert.equal(byId.get('ocr-img-captured-wrap').hidden, false);
    assert.equal(byId.get('ocr-img-captured-preview').src, 'blob:ocr_cam_1');
    assert.equal(selectImageCalls, 0, 'Captured image must NOT enter OCR workflow before explicit confirmation');
    assert.equal(runOcrCalls, 0, 'OCR must NEVER start automatically on capture');

    // 4. Tap "Chụp lại" -> revokes blob:ocr_cam_1, restarts camera, and captures replacement photo
    await byId.get('ocr-img-retake-btn').click();
    assert.ok(revokedUrls.includes('blob:ocr_cam_1'), 'Retake must revoke previous captured preview URL');
    assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.LIVE_CAMERA);
    await byId.get('ocr-img-capture-btn').click();
    assert.equal(byId.get('ocr-img-captured-preview').src, 'blob:ocr_cam_2');
    assert.equal(selectImageCalls, 0);

    // 5. Tap "Xác nhận" -> CONFIRMED_IMAGE (enters existing ocrImageWorkflowService.selectImageFile!)
    await byId.get('ocr-img-confirm-btn').click();
    assert.equal(panel.getUiState().inputFlowState, OCR_INPUT_STATES.CONFIRMED_IMAGE);
    assert.equal(selectImageCalls, 1, 'Confirmed image enters existing OCR image workflow');
    assert.ok(revokedUrls.includes('blob:ocr_cam_2'), 'Temporary staging URL revoked after handoff to workflow');
    assert.equal(byId.get('ocr-img-preview-row').hidden, false);
    assert.equal(byId.get('ocr-img-start-btn').disabled, false);
    assert.equal(runOcrCalls, 0, 'Still waits for user to start OCR after confirming image');

    // 6. Tap "Bắt đầu OCR" -> OCR_PROCESSING -> completed Vietnamese text!
    await byId.get('ocr-img-start-btn').click();
    assert.equal(runOcrCalls, 1);
    assert.equal(byId.get('ocr-img-result-text').value, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM');

    panel.unmount();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  }
});

await test('D2. OCR Camera handles permission denial, insecure context, unsupported getUserMedia fallback, file picker Option A, and tab-switch track cleanup', async () => {
  // 1. Permission denied -> surfaces Vietnamese error and keeps Option A ("Chọn tệp") usable
  const deniedCam = new CameraStreamController({
    mediaDevices: {
      getUserMedia: async () => {
        const err = new Error('Denied');
        err.name = 'NotAllowedError';
        throw err;
      }
    }
  });
  let selectedFiles = [];
  const mockSvc = {
    selectImageFile: async (f, opts) => {
      selectedFiles.push(f);
      opts?.onStateChange?.('ready');
      return { fileName: f.name, sizeBytes: f.size || 50, width: 400, height: 300, megapixels: '0.12', objectUrl: 'blob:file_opt_a' };
    },
    clear: async () => {},
    getState: () => ({ fileMeta: null })
  };

  const panelDenied = createImagePanelController({
    loadService: async () => mockSvc,
    cameraController: deniedCam
  });
  const dom1 = buildOcrImageDomFromHtml(panelDenied.renderHtml(false));
  panelDenied.bindEvents(dom1.root);

  await dom1.byId.get('ocr-img-dropzone').click();
  await dom1.byId.get('ocr-img-camera-btn').click();
  assert.equal(panelDenied.getUiState().inputFlowState, OCR_INPUT_STATES.INPUT_SELECTION);
  assert.equal(dom1.byId.get('ocr-img-error-banner').hidden, false);
  assert.match(dom1.byId.get('ocr-img-error-banner').textContent, /từ chối|quyền/i);

  // Option A ("Chọn tệp") still works seamlessly after camera denial!
  let pickerOpened = 0;
  dom1.byId.get('ocr-img-file-input').addEventListener('click', () => { pickerOpened += 1; });
  await dom1.byId.get('ocr-img-select-btn').click();
  assert.equal(pickerOpened, 1);
  dom1.byId.get('ocr-img-file-input').files = [{ name: 'invoice.png', size: 512 }];
  await dom1.byId.get('ocr-img-file-input').dispatch('change');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(selectedFiles.length, 1);
  assert.equal(panelDenied.getUiState().inputFlowState, OCR_INPUT_STATES.CONFIRMED_IMAGE);
  panelDenied.unmount();

  // 2. Insecure context (HTTP LAN) -> explains HTTPS requirement & keeps file selection open
  const panelInsecure = createImagePanelController({
    loadService: async () => mockSvc,
    isSecureContextFn: () => false
  });
  const dom2 = buildOcrImageDomFromHtml(panelInsecure.renderHtml(false));
  panelInsecure.bindEvents(dom2.root);
  await dom2.byId.get('ocr-img-dropzone').click();
  await dom2.byId.get('ocr-img-camera-btn').click();
  assert.equal(dom2.byId.get('ocr-img-warning-banner').hidden, false);
  assert.match(dom2.byId.get('ocr-img-warning-banner').textContent, /HTTPS|bảo mật/i);
  panelInsecure.unmount();

  // 3. Unsupported getUserMedia -> falls back gracefully to <input accept="image/*" capture="environment">
  const unsupportedCam = new CameraStreamController({ mediaDevices: null });
  const panelFallback = createImagePanelController({
    loadService: async () => mockSvc,
    cameraController: unsupportedCam
  });
  const dom3 = buildOcrImageDomFromHtml(panelFallback.renderHtml(false));
  let fallbackInputClicked = 0;
  dom3.byId.get('ocr-img-camera-fallback-input').addEventListener('click', () => { fallbackInputClicked += 1; });
  panelFallback.bindEvents(dom3.root);
  await dom3.byId.get('ocr-img-dropzone').click();
  await dom3.byId.get('ocr-img-camera-btn').click();
  assert.equal(fallbackInputClicked, 1, 'Unsupported getUserMedia must trigger capture="environment" file input fallback');
  panelFallback.unmount();

  // 4. OcrView tab switch stops active Image-panel camera tracks immediately
  let tabTrackStopped = 0;
  const tabCam = new CameraStreamController({
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => { tabTrackStopped += 1; } }],
        getVideoTracks: () => [{ getSettings: () => ({ width: 640, height: 480 }) }]
      })
    }
  });
  const studio = createOcrStudioController({
    loadImageService: async () => mockSvc,
    imageCameraController: tabCam
  });
  const dom4 = buildOcrImageDomFromHtml(studio.renderView());
  dom4.byId.get('ocr-img-camera-video').videoWidth = 640;
  dom4.byId.get('ocr-img-camera-video').videoHeight = 480;
  dom4.byId.get('ocr-img-camera-video').readyState = 4;
  dom4.byId.get('ocr-img-camera-video').play = async () => {};
  studio.bindEvents(dom4.root);

  await dom4.byId.get('ocr-img-dropzone').click();
  await dom4.byId.get('ocr-img-camera-btn').click();
  assert.equal(tabCam.isActive(), true);

  // Switch to PDF tab -> camera tracks MUST stop!
  await dom4.byId.get('ocr-tab-pdf').click();
  assert.equal(tabCam.isActive(), false);
  assert.equal(tabTrackStopped, 1, 'Switching OCR tabs must stop active camera stream tracks');
  studio.unmount();
});

await test('D3. F4 CameraScanPanel (#ocr-panel-camera) also enforces unified selection & explicit "Xác nhận" before committing capture', async () => {
  let trackStops = 0;
  const mockCam = {
    isLiveCameraSupported: () => true,
    start: async () => ({ active: true, ready: true, width: 1024, height: 768 }),
    stop: () => { trackStops += 1; },
    captureFrame: async () => ({
      blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }),
      rgba: makeNonBlankRgba(64, 64),
      width: 1024,
      height: 768,
      mimeType: 'image/png',
      sizeBytes: 64
    })
  };
  const camPanel = createCameraPanelController({ cameraController: mockCam });
  const dom = buildOcrImageDomFromHtml(camPanel.renderHtml(false));
  camPanel.bindEvents(dom.root);

  assert.equal(dom.byId.get('cam-input-selection').hidden, true);
  await dom.byId.get('cam-dropzone').click();
  assert.equal(dom.byId.get('cam-input-selection').hidden, false, 'Clicking F4 dropzone reveals Chọn tệp / Bật camera');

  await dom.byId.get('cam-btn-start').click();
  await dom.byId.get('cam-btn-capture').click();
  assert.equal(camPanel.getSession().getPages().length, 0, 'F4 capture must stay in staging preview until Xác nhận');
  assert.equal(dom.byId.get('cam-staging-wrap').hidden, false);
  assert.ok(trackStops >= 1, 'Camera stream stopped while reviewing staged capture');

  await dom.byId.get('cam-btn-confirm-capture').click();
  assert.equal(camPanel.getSession().getPages().length, 1, 'Confirming staged capture commits page to F4 session');
  assert.equal(dom.byId.get('cam-workspace').hidden, false);
  camPanel.dispose();
});

console.log('======================================================================');
console.log(`  WP-MOBILE-UX-RM-01 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');
if (failed > 0) {
  process.exit(1);
}
