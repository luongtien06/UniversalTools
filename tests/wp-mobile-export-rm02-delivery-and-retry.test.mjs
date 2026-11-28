/**
 * WP-MOBILE-EXPORT-RM-02 — Mobile File Delivery Reliability, Retry Recovery &
 * Targeted Code Optimization Automated Regression Suite
 *
 * NOTE: Automated browser/mobile capability simulations verify state machine transitions,
 * synchronous gesture preservation, native <a download> DOM wiring, Web Share payloads,
 * Object URL lifecycle, retry recovery, and F1-F4 binary output integrity.
 * They do NOT substitute for physical Android/iOS device verification.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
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
  EXPORT_MIME_TYPES,
  EXPORT_STATUS,
  DELIVERY_STATES,
  DELIVERY_OUTCOMES,
  getExportMessage,
  buildExportFilename,
  normalizeExportFile,
  verifyExportBytesIntegrity,
  verifyExportBlobIntegrity,
  isArtifactUsable,
  detectExportCapabilities,
  MobileExportManager,
  mobileExportManager
} = await import('../src/shared/export/mobileExportManager.js');

const { docxConversionService } = await import('../src/modules/pdf-convert/word/docxConversionService.js');
const { excelConversionService } = await import('../src/modules/pdf-convert/excel/excelConversionService.js');
const { scanToExcelService } = await import('../src/modules/pdf-convert/excel/scanToExcelService.js');
const { deterministicPdfService } = await import('../src/modules/document/services/deterministicPdfService.js');
const { createDocxPreviewPanelController } = await import('../src/modules/document/ui/DocxPreviewPanel.js');
const { validateDocxBuffer } = await import('../src/modules/document/services/docxValidator.js');
const { CameraSessionService } = await import('../src/modules/camera/cameraSessionService.js');
const { createCameraPanelController } = await import('../src/modules/camera/CameraScanPanel.js');
const { exportOcrTextAsTxt, exportPdfOcrResultAsTxt } = await import('../src/modules/ocr/workflows/ocrTextExporter.js');
const { buildOcrPdf, exportOcrAsPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { clearAllLocalApplicationData } = await import('../src/modules/settings/localDataCleaner.js');
const { loadExcelJS } = await import('../src/shared/excel/exceljsLoader.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

function createMockEnv({
  ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  platform = 'Win32',
  maxTouchPoints = 0,
  standalone = false,
  coarsePointer = false,
  shareImpl = null,
  canShareImpl = null,
  savePickerImpl = null,
  windowOpenImpl = null,
  fileReaderResult = null,
  anchorSupported = true,
  failAnchorClick = false,
  userActivationActive = true
} = {}) {
  const createdUrls = [];
  const revokedUrls = [];
  const clickedAnchors = [];
  const sharePayloads = [];
  const openedTabs = [];
  const elementsById = new Map();
  const winListeners = {};

  const makeEl = (tag) => {
    const upper = tag.toUpperCase();
    const el = {
      tagName: upper,
      id: '',
      href: '',
      rel: '',
      type: '',
      className: '',
      textContent: '',
      hidden: false,
      disabled: false,
      style: { cssText: '' },
      attrs: {},
      children: [],
      listeners: {},
      parentNode: null,
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
        child.parentNode = null;
        if (child.id) elementsById.delete(child.id);
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      addEventListener(ev, fn) {
        if (!this.listeners[ev]) this.listeners[ev] = [];
        this.listeners[ev].push(fn);
      },
      async click() {
        if (failAnchorClick && this.tagName === 'A') {
          throw new Error('Simulated anchor click failure');
        }
        let defaultPrevented = false;
        const ev = {
          type: 'click',
          isTrusted: true,
          preventDefault() { defaultPrevented = true; }
        };
        for (const fn of (this.listeners.click || [])) {
          await fn(ev);
        }
        if (this.tagName === 'A' && !defaultPrevented) {
          clickedAnchors.push({ href: this.href, download: this.download, id: this.id, style: { ...this.style } });
        }
      }
    };
    if (upper !== 'A' || anchorSupported) {
      el.download = '';
    }
    return el;
  };

  class MockFileReader {
    readAsDataURL(blob) {
      this.result = fileReaderResult || `data:${blob.type || 'application/octet-stream'};base64,UEsDBBQAAAA=`;
      if (typeof this.onload === 'function') this.onload();
    }
  }

  const body = makeEl('body');
  const wrappedShare = shareImpl
    ? async (payload) => {
        sharePayloads.push(payload);
        return shareImpl(payload);
      }
    : undefined;

  const env = {
    navigator: {
      userAgent: ua,
      platform,
      maxTouchPoints,
      standalone,
      share: wrappedShare,
      canShare: canShareImpl || undefined,
      userActivation: userActivationActive === null ? undefined : { isActive: userActivationActive }
    },
    window: {
      matchMedia: (q) => ({
        matches: (q.includes('standalone') && standalone) || (q.includes('coarse') && coarsePointer)
      }),
      showSaveFilePicker: savePickerImpl || undefined,
      open: windowOpenImpl || ((url, target) => { openedTabs.push({ url, target }); return {}; }),
      addEventListener: (ev, fn) => {
        if (!winListeners[ev]) winListeners[ev] = [];
        winListeners[ev].push(fn);
      },
      dispatchEvent: (ev) => {
        for (const fn of (winListeners[ev] || [])) fn();
      }
    },
    document: {
      documentElement: { lang: 'vi' },
      body,
      createElement: makeEl,
      getElementById: (id) => elementsById.get(id) || null
    },
    URL: {
      createObjectURL: (blob) => {
        const u = `blob:ut-rm02/${createdUrls.length + 1}/${blob.size}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: (u) => {
        revokedUrls.push(u);
      }
    },
    FileReader: fileReaderResult !== false ? MockFileReader : undefined
  };

  return { env, createdUrls, revokedUrls, clickedAnchors, sharePayloads, openedTabs, elementsById };
}

function makePngBytes(width = 320, height = 180) {
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((1 + width * 3) * height, 240);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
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
  return rgba;
}

const VALID_PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✘ [FAIL] ${name}: ${err?.stack || err}`);
  }
}

console.log('======================================================================');
console.log('  WP-MOBILE-EXPORT-RM-02: DELIVERY, RETRY & F1-F4 INTEGRATION SUITE');
console.log('======================================================================');

// --- SECTION A: DELIVERY STATE MACHINE & CAPABILITY ROUTING ---

await test('A01. Explicit 9-state DELIVERY_STATES machine & honest saveConfirmed confirmation semantics', async () => {
  for (const state of ['idle', 'preparing', 'ready', 'delivering', 'handoff_opened', 'saved_confirmed', 'cancelled', 'failed', 'retrying']) {
    assert.ok(Object.values(DELIVERY_STATES).includes(state), `Missing state: ${state}`);
  }

  // Only File System Access Save Picker (write + close) may report saveConfirmed = true
  let writtenBytes = 0;
  let closed = false;
  const pickerMock = createMockEnv({
    savePickerImpl: async () => ({
      createWritable: async () => ({
        write: async (b) => { writtenBytes = b.size; },
        close: async () => { closed = true; }
      })
    })
  });
  const mgr = new MobileExportManager({ env: pickerMock.env });
  const rec = mgr.prepareExport({ blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'confirmed.pdf', format: 'pdf' });
  const savedRes = await mgr.deliverPreparedExport(rec, { useSavePicker: true });
  assert.equal(savedRes.saveConfirmed, true);
  assert.equal(savedRes.deliveryState, DELIVERY_STATES.SAVED_CONFIRMED);
  assert.equal(savedRes.outcome, DELIVERY_OUTCOMES.SAVE_CONFIRMED);
  assert.ok(writtenBytes > 0 && closed);
});

await test('A02. Empty, null, or signature-corrupted Blobs are rejected before delivery', async () => {
  assert.throws(() => normalizeExportFile(null, 'x.pdf', 'pdf'), (e) => e.code === 'EXPORT_INVALID_BLOB');
  assert.throws(() => normalizeExportFile(new Blob([]), 'x.docx', 'docx'), (e) => e.code === 'EXPORT_INVALID_BLOB');

  const badZip = new TextEncoder().encode('<html>Error 500 Not a DOCX archive at all</html>');
  assert.equal(verifyExportBytesIntegrity(badZip, 'docx').valid, false);
  const { env } = createMockEnv();
  const mgr = new MobileExportManager({ env });
  assert.throws(
    () => mgr.prepareExport({ blob: new Blob([badZip]), bytes: badZip, filename: 'corrupt.docx', format: 'docx' }),
    (e) => e.code === 'EXPORT_INVALID_SIGNATURE'
  );
});

await test('A03 & A04. Canonical MIME types, zero-copy Blob reuse, and Vietnamese NFC filename normalization', () => {
  const exactMimeBlob = new Blob([VALID_PDF_BYTES], { type: EXPORT_MIME_TYPES.pdf });
  const norm = normalizeExportFile(exactMimeBlob, 'Ba\u0301o ca\u0301o Đă\u0323c biê\u0323t:/?*.pdf', 'pdf');
  assert.equal(norm.blob, exactMimeBlob, 'Must reuse Blob without copying when MIME already matches');
  assert.equal(norm.mimeType, EXPORT_MIME_TYPES.pdf);
  assert.equal(norm.filename, 'Báo cáo Đặc biệt_.pdf');
  assert.equal(norm.filename, norm.filename.normalize('NFC'));

  const builtName = buildExportFilename('Đề cương học phần D24CNTT.pdf', 'converted', 'docx');
  assert.equal(builtName, 'Đề_cương_học_phần_D24CNTT_converted.docx');
  assert.equal(builtName, builtName.normalize('NFC'));
});

await test('A05. Native <a href="blob:..." download> on Android Chrome & automatic revoked-URL regeneration on tap', async () => {
  // Simulate Android Chrome where Chromium canShare returns false for .docx (real Chromium behavior!)
  const androidChrome = createMockEnv({
    ua: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
    coarsePointer: true,
    userActivationActive: false,
    shareImpl: async () => {},
    canShareImpl: ({ files }) => files?.[0]?.type === 'application/pdf' // false for .docx!
  });

  const mgr = new MobileExportManager({ env: androidChrome.env, retentionMs: 20 });
  const docxBlob = new Blob(['PK\x03\x04...mock_docx_bytes_1234567890123456'], { type: EXPORT_MIME_TYPES.docx });
  const res = await mgr.exportDocument({ blob: docxBlob, filename: ' Báo_cáo_Android.docx ', format: 'docx', showSheet: true });

  assert.equal(res.status, EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
  assert.equal(res.deliveryState, DELIVERY_STATES.HANDOFF_OPENED);
  const dlAnchor = androidChrome.elementsById.get('ut-mobile-export-download-btn');
  assert.equal(dlAnchor.tagName, 'A', 'Download button on sheet must be a native <a> element');
  assert.equal(dlAnchor.download, 'Báo_cáo_Android.docx');
  assert.equal(dlAnchor.href, androidChrome.createdUrls[0]);
  assert.equal(androidChrome.elementsById.has('ut-mobile-export-share-btn'), false, 'Share button hidden when canShare({ files }) is false for .docx on Chromium');
  const initialClicks = androidChrome.clickedAnchors.length;

  // Force-revoke the underlying record URL to simulate an expired/revoked URL before user taps "Tải tệp xuống"
  mgr.revokeExport(res.record.id);
  assert.equal(res.record.revoked, true);

  // Tapping "Tải tệp xuống" must NOT throw — it must synchronously mint a fresh Object URL and complete native anchor download!
  await dlAnchor.click();
  assert.equal(androidChrome.createdUrls.length, 2, 'Must mint a fresh Object URL when previous URL was revoked');
  assert.equal(androidChrome.clickedAnchors.length, initialClicks + 1);
  assert.equal(androidChrome.clickedAnchors[androidChrome.clickedAnchors.length - 1].href, androidChrome.createdUrls[1], 'Native anchor must navigate to the newly minted URL');
  assert.equal(res.record.status, EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
  assert.equal(res.record.deliveryState, DELIVERY_STATES.HANDOFF_OPENED);
  assert.equal(androidChrome.elementsById.get('ut-mobile-export-retry-btn').hidden, false, 'Retry button on opt-in sheet remains available');
});

await test('A06, A07, A08 & A09. iOS CriOS/PWA auto-share upgrade, files-only payload, Share rejection, AbortError cancel, WebView warning & iOS HTTP preview-tab fallback', async () => {
  // 1. iOS Chrome (CriOS) / Standalone PWA: tapping "Tải tệp xuống" upgrades to files-only Web Share (since WKWebView drops blob: downloads)
  const iosCrios = createMockEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 CriOS/128.0.0.0 Mobile/15E148 Safari/604.1',
    userActivationActive: null,
    shareImpl: async () => {},
    canShareImpl: () => true
  });
  const iosMgr = new MobileExportManager({ env: iosCrios.env });
  await iosMgr.exportDocument({
    blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }),
    bytes: VALID_PDF_BYTES,
    filename: 'ios_crios.pdf',
    format: 'pdf',
    title: 'Should Not Leak Into Share Payload',
    showSheet: true
  });

  await iosCrios.elementsById.get('ut-mobile-export-download-btn').click();
  assert.equal(iosCrios.sharePayloads.length, 1, 'iOS CriOS download tap must route through Web Share');
  assert.deepEqual(Object.keys(iosCrios.sharePayloads[0]), ['files'], 'Web Share payload must be files-only (no title text-stub bug)');
  assert.equal(iosCrios.clickedAnchors.length, 0, 'Default broken WKWebView blob anchor navigation must be prevented');
  assert.equal(iosMgr.getDeliveryState(), DELIVERY_STATES.HANDOFF_OPENED);

  // 2. Share API rejection (non-Abort error) -> FAILED + Retry visible
  const shareFailEnv = createMockEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1',
    userActivationActive: null,
    canShareImpl: () => true,
    shareImpl: async () => { const e = new Error('Share subsystem error'); e.name = 'DataError'; throw e; }
  });
  const failMgr = new MobileExportManager({ env: shareFailEnv.env });
  await failMgr.exportDocument({ blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'fail_share.pdf', format: 'pdf', showSheet: true });
  await shareFailEnv.elementsById.get('ut-mobile-export-share-btn').click();
  assert.equal(failMgr.getStatus(), EXPORT_STATUS.EXPORT_FAILED);
  assert.equal(failMgr.getDeliveryState(), DELIVERY_STATES.FAILED);
  assert.equal(shareFailEnv.elementsById.get('ut-mobile-export-retry-btn').hidden, false);

  // 3. Share API unavailable on iOS (e.g. HTTP LAN testing) -> PDF opens preview tab for Safari Share -> Save to Files
  const iosHttpEnv = createMockEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) CriOS/128.0.0.0 Mobile/15E148 Safari/604.1',
    userActivationActive: null,
    fileReaderResult: false // disable FileReader so preview-tab fallback is exercised
  });
  const httpMgr = new MobileExportManager({ env: iosHttpEnv.env });
  await httpMgr.exportDocument({ blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'lan_test.pdf', format: 'pdf', showSheet: true });
  await iosHttpEnv.elementsById.get('ut-mobile-export-download-btn').click();
  assert.equal(iosHttpEnv.openedTabs.length, 1, 'Must open PDF in new tab on iOS CriOS when Share & FileReader are unavailable');

  // 4. Android Zalo In-App WebView (; wv) without Web Share -> surfaces honest restrictedWebView warning (never fakes save!)
  const wvEnv = createMockEnv({
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 Version/4.0 Chrome/128.0.0.0 Mobile Safari/537.36 Zalo',
    userActivationActive: false
  });
  const wvMgr = new MobileExportManager({ env: wvEnv.env });
  const zaloRes = await wvMgr.exportDocument({ blob: new Blob(['PK\x03\x04...small_docx_bytes_1234567890123456'], { type: EXPORT_MIME_TYPES.docx }), filename: 'zalo_webview.docx', format: 'docx' });
  assert.equal(zaloRes.restrictedWebView, true);
  assert.equal(zaloRes.embeddedApp, 'zalo');
  assert.equal(zaloRes.saveConfirmed, false);
  assert.equal(wvEnv.elementsById.has('ut-mobile-export-sheet'), false);

  // 5. Download API failure -> surfaces EXPORT_FAILED cleanly
  const brokenDomEnv = createMockEnv({ anchorSupported: false, userActivationActive: true });
  const brokenMgr = new MobileExportManager({ env: brokenDomEnv.env });
  const rec = brokenMgr.prepareExport({ blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'broken.pdf', format: 'pdf' });
  const failRes = await brokenMgr.deliverPreparedExport(rec, { failIfUnhandled: true });
  assert.equal(failRes.status, EXPORT_STATUS.EXPORT_FAILED);
  assert.equal(failRes.deliveryState, DELIVERY_STATES.FAILED);
});

await test('A10, A11, A12 & A13. Duplicate tap lock, concurrent task guard, deferred close revocation, and clean unmount/localDataCleaner', async () => {
  let resolveShare;
  const mock = createMockEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1',
    userActivationActive: null,
    canShareImpl: () => true,
    shareImpl: () => new Promise((r) => { resolveShare = r; })
  });
  const mgr = new MobileExportManager({ env: mock.env, retentionMs: 10, downloadConsumeGraceMs: 80 });
  const res = await mgr.exportDocument({ blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'dup.pdf', format: 'pdf', showSheet: true });

  // Active sheet must NOT be purged by purgeExpiredUrls even if retentionMs elapsed
  await new Promise((r) => setTimeout(r, 25));
  mgr.purgeExpiredUrls();
  assert.equal(res.record.revoked, false, 'Mounted sheet record must not be prematurely purged');

  // Duplicate concurrent tap on Share while first Share is open
  const p1 = mock.elementsById.get('ut-mobile-export-share-btn').click();
  const dupAttempt = await mgr.deliverPreparedExport(res.record, { preferShare: true });
  assert.equal(dupAttempt.duplicateBlocked, true);
  assert.equal(mock.sharePayloads.length, 1);
  resolveShare();
  await p1;

  // Closing sheet immediately after handoff defers URL revocation instead of killing in-flight stream
  await mock.elementsById.get('ut-mobile-export-close-btn').click();
  assert.equal(mock.revokedUrls.length, 0, 'Must defer revokeObjectURL right after handoff so browser prompt can consume blob');

  // revokeAll() (e.g. beforeunload / clearAllLocalApplicationData) flushes deferred URLs immediately
  mgr.revokeAll();
  assert.equal(mock.revokedUrls.length, 1);

  // Verify localDataCleaner also cleans up mobileExportManager
  let exportDismissed = false;
  let exportRevoked = false;
  await clearAllLocalApplicationData({
    taskManager: { getActiveTasks: () => [] },
    fileManager: { getAllFiles: () => [], clearAllFiles: () => {} },
    downloadManager: { revokeAll: () => {} },
    mobileExportManager: {
      dismissExportSheet: () => { exportDismissed = true; },
      revokeAll: () => { exportRevoked = true; }
    },
    storageManager: { init: async () => {}, clearTaskHistory: async () => {} },
    resourceManager: { scanCache: async () => {} },
    settingsManager: { set: async () => {} },
    cachesApi: null,
    localStorageApi: null
  });
  assert.equal(exportDismissed && exportRevoked, true);
});

// --- SECTION B: RETRY LIFECYCLE TESTS (B14 - B20) ---

await test('B14, B15, B16, B17, B18 & B20. Complete "Thử xuất lại" retry matrix: conversion failure, delivery failure route-switch, cancel recovery, stale/missing artifact reconversion & concurrency guard', async () => {
  let shareShouldFail = true;
  const mock = createMockEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1',
    userActivationActive: null,
    canShareImpl: () => true,
    shareImpl: async () => {
      if (shareShouldFail) {
        const e = new Error('Share failed');
        e.name = 'DataError';
        throw e;
      }
    }
  });
  const mgr = new MobileExportManager({ env: mock.env });
  const observedStates = [];

  // 1. Retry after conversion failure -> re-runs producer and succeeds
  let producerRuns = 0;
  await assert.rejects(() =>
    mgr.runExportTask('retry_conv_key', async () => {
      producerRuns += 1;
      if (producerRuns === 1) throw new Error('Transient WASM error');
      return { blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'recovered.pdf', format: 'pdf' };
    })
  );
  assert.equal(producerRuns, 1);
  assert.equal(mgr.getDeliveryState(), DELIVERY_STATES.FAILED);

  const retryAfterConvFail = await mgr.retryExport({
    artifactKey: 'retry_conv_key',
    onStatusChange: (st, _m, meta) => observedStates.push(meta?.deliveryState || st)
  });
  assert.equal(producerRuns, 2, 'Retry after conversion failure must re-execute producer');
  assert.equal(retryAfterConvFail.reconverted, true);
  assert.ok(observedStates.includes(DELIVERY_STATES.RETRYING), 'Must transition through retrying state');

  // 2. Share fails with DataError -> tapping "Thử xuất lại" reuses valid artifact (zero reconversion!), mints fresh URL & switches to fallback download!
  mgr.presentExportReadySheet(retryAfterConvFail.record, { artifactKey: 'retry_conv_key' });
  await mock.elementsById.get('ut-mobile-export-share-btn').click();
  assert.equal(mgr.getStatus(), EXPORT_STATUS.EXPORT_FAILED);
  const urlsBeforeRetry = mock.createdUrls.length;

  await mock.elementsById.get('ut-mobile-export-retry-btn').click();
  assert.equal(producerRuns, 2, 'Valid artifact retry must NOT re-run conversion');
  assert.equal(mock.createdUrls.length, urlsBeforeRetry + 1, 'Retry must mint a fresh Object URL instead of reusing old URL');
  assert.equal(mgr.getStatus(), EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED, 'Retry after web_share DataError must switch to anchor download fallback');

  // 3. Retry after user cancellation (AbortError) -> re-opens share cleanly without reconverting
  shareShouldFail = false;
  const abortMock = createMockEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1',
    userActivationActive: null,
    canShareImpl: () => true,
    shareImpl: (() => {
      let n = 0;
      return async () => {
        n += 1;
        if (n === 1) { const e = new Error('User cancelled'); e.name = 'AbortError'; throw e; }
      };
    })()
  });
  const cancelMgr = new MobileExportManager({ env: abortMock.env });
  await cancelMgr.exportDocument({ blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'cancel_retry.pdf', format: 'pdf', artifactKey: 'k_cancel', showSheet: true });
  await abortMock.elementsById.get('ut-mobile-export-share-btn').click();
  assert.equal(cancelMgr.getDeliveryState(), DELIVERY_STATES.CANCELLED);
  await abortMock.elementsById.get('ut-mobile-export-retry-btn').click();
  assert.equal(cancelMgr.getDeliveryState(), DELIVERY_STATES.HANDOFF_OPENED);

  // 4. Retry with stale fingerprint -> detects mismatch and re-runs producer
  let staleProducerCalls = 0;
  const staleRes = await mgr.retryExport({
    artifactKey: 'retry_conv_key',
    sourceFingerprint: 'NEW_SOURCE_V2',
    retryProducer: async () => {
      staleProducerCalls += 1;
      return { blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'v2.pdf', format: 'pdf', sourceFingerprint: 'NEW_SOURCE_V2' };
    }
  });
  assert.equal(staleProducerCalls, 1, 'Changed sourceFingerprint must trigger fresh conversion instead of reusing v1');
  assert.equal(staleRes.filename, 'v2.pdf');

  // 5. Retry with missing artifact and no producer -> deterministic Vietnamese error
  const missingRes = await mgr.retryExport({ artifactKey: 'non_existent_key' });
  assert.equal(missingRes.status, EXPORT_STATUS.EXPORT_FAILED);
  assert.equal(missingRes.deliveryState, DELIVERY_STATES.FAILED);
  assert.equal(missingRes.message, getExportMessage('missingRetrySource', 'vi'));

  // 6. Concurrent retry while another retry is active -> blocked cleanly
  let unlockRetry;
  const slowRetryPromise = mgr.retryExport({
    artifactKey: 'concurrent_retry_key',
    retryProducer: async () => {
      await new Promise((r) => { unlockRetry = r; });
      return { blob: new Blob([VALID_PDF_BYTES], { type: 'application/pdf' }), bytes: VALID_PDF_BYTES, filename: 'slow.pdf', format: 'pdf' };
    }
  });
  const concurrentDup = await mgr.retryExport({ artifactKey: 'concurrent_retry_key' });
  assert.equal(concurrentDup.duplicateBlocked, true);
  unlockRetry();
  await slowRetryPromise;
});

// --- SECTION C: END-TO-END F1-F4 & OCR INTEGRATION + RETRY WITHOUT RESELECTING INPUT ---

async function withSimulatedMobileEnv(uaOpts, fn) {
  const prevEnv = mobileExportManager.env;
  const mock = createMockEnv(uaOpts);
  mobileExportManager.env = mock.env;
  mobileExportManager.revokeAll();
  try {
    await fn(mock);
  } finally {
    mobileExportManager.revokeAll();
    mobileExportManager.env = prevEnv;
  }
}

await test('C19 & C21. F1 (PDF -> Word) produces valid Vietnamese DOCX, routes via mobileExportManager & reuses artifact', async () => {
  await withSimulatedMobileEnv(
    { ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/128.0.0.0 Mobile Safari/537.36', userActivationActive: false },
    async (mock) => {
      const viPdf = fs.readFileSync(path.resolve('tests/fixtures/pdf/vietnamese-unicode.pdf'));
      const res = await docxConversionService.convertPdfToDocx({
        source: viPdf,
        sourceFileName: 'Tài liệu Tiếng Việt.pdf',
        autoDownload: true
      });

      assert.ok(res.docxBlob instanceof Blob && res.size > 1000);
      assert.equal(res.filename, 'Tài_liệu_Tiếng_Việt_converted.docx');
      assert.equal((await verifyExportBlobIntegrity(res.docxBlob, 'docx')).validSignature, true);
      const val = await validateDocxBuffer(new Uint8Array(await res.docxBlob.arrayBuffer()));
      assert.ok(val.entryCount > 0 && val.externalResourceCount === 0);
      assert.ok(res.exportDelivery && res.exportDelivery.saveConfirmed === false);
      assert.equal(res.exportDelivery.status, EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
      assert.equal(mock.elementsById.has('ut-mobile-export-sheet'), false, 'No redundant floating export dialog after successful F1 Android download initiation');

      const reusable = mobileExportManager.getReusableArtifact('f1_pdf_to_word');
      assert.ok(isArtifactUsable(reusable), 'F1 artifact must be cached and reusable for immediate re-download');
    }
  );
});

await test('C19 & C22. F2 (Word -> PDF) & DocxPreviewPanel reuse valid PDF artifact & retry after failure without reselecting file', async () => {
  await withSimulatedMobileEnv(
    { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1', userActivationActive: null, canShareImpl: () => true, shareImpl: async () => {} },
    async () => {
      const docxBuf = fs.readFileSync(path.resolve('tests/fixtures/wp26-docx/valid-bilingual-rich.docx'));
      const realPdf = await deterministicPdfService.convertDocxToPdf({
        source: docxBuf,
        sourceFileName: 'valid-bilingual-rich.docx',
        autoDownload: true
      });
      assert.equal((await verifyExportBlobIntegrity(realPdf.pdfBlob, 'pdf')).validSignature, true);
      assert.equal(realPdf.filename, 'valid-bilingual-rich_converted.pdf');

      // Verify DocxPreviewPanel retry without reselecting file + artifact reuse on second click
      let convertCalls = 0;
      let failFirst = true;
      const panel = createDocxPreviewPanelController({
        autoPreview: false,
        loadService: async () => ({ attachIframe() {}, cancel() {}, clear() {} }),
        loadPdfExportService: async () => ({
          convertDocxToPdf: async ({ sourceFileName }) => {
            convertCalls += 1;
            if (failFirst) {
              failFirst = false;
              throw new Error('Simulated transient F2 failure');
            }
            const fn = `${sourceFileName.replace(/\.docx$/i, '')}_converted.pdf`;
            return {
              pdfBlob: realPdf.pdfBlob,
              pdfBytes: realPdf.pdfBytes,
              filename: fn,
              pageCount: realPdf.pageCount,
              size: realPdf.size,
              exportDelivery: await mobileExportManager.exportDocument({
                blob: realPdf.pdfBlob,
                bytes: realPdf.pdfBytes,
                filename: fn,
                format: 'pdf',
                artifactKey: 'f2_docx_to_pdf',
                sourceFingerprint: 'hop-dong.docx:2048'
              })
            };
          }
        })
      });

      const els = new Map();
      for (const id of ['docx-preview-panel', 'docx-prev-file-input', 'docx-prev-export-pdf-btn', 'docx-prev-retry-export-btn', 'docx-prev-feedback']) {
        const listeners = {};
        els.set(id, {
          id, hidden: false, disabled: false, value: '', innerHTML: '', textContent: '', dataset: {}, style: {},
          setAttribute() {}, getAttribute() { return ''; },
          addEventListener(t, fn) { (listeners[t] ||= []).push(fn); },
          removeEventListener() {},
          async click(extra = {}) { for (const fn of (listeners.click || [])) await fn({ target: this, preventDefault() {}, stopPropagation() {}, ...extra }); },
          async dispatch(t, extra = {}) { for (const fn of (listeners[t] || [])) await fn({ target: this, preventDefault() {}, stopPropagation() {}, ...extra }); }
        });
      }
      const root = els.get('docx-preview-panel');
      root.querySelector = (sel) => els.get(sel.slice(1)) || null;
      panel.bindEvents(root);

      els.get('docx-prev-file-input').files = [{ name: 'hop-dong.docx', size: 2048 }];
      await els.get('docx-prev-file-input').dispatch('change');

      // 1st click fails -> retry button unhides, selectedFile preserved
      await els.get('docx-prev-export-pdf-btn').click();
      assert.equal(convertCalls, 1);
      assert.equal(els.get('docx-prev-retry-export-btn').hidden, false, 'F2 Retry button must appear after export failure');
      assert.equal(panel.getUiState().selectedFile.name, 'hop-dong.docx');

      // Retry succeeds WITHOUT reselecting the file!
      await els.get('docx-prev-retry-export-btn').click();
      assert.equal(convertCalls, 2);
      assert.equal(panel.getUiState().error, null);

      // Subsequent export click reuses the valid PDF artifact WITHOUT re-running convertDocxToPdf!
      await els.get('docx-prev-export-pdf-btn').click();
      assert.equal(convertCalls, 2, 'Repeat export of unchanged DOCX must reuse cached PDF artifact');

      panel.unmount();
      assert.equal(mobileExportManager.getReusableArtifact('f2_docx_to_pdf'), null, 'Unmount must invalidate cached F2 artifact');
    }
  );
});

await test('C23. F3 (PDF & Scan -> Excel) produces valid XLSX workbooks and wires through mobileExportManager', async () => {
  await withSimulatedMobileEnv(
    { ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/128.0.0.0 Mobile Safari/537.36', userActivationActive: false },
    async () => {
      const gridPdf = fs.readFileSync(path.resolve('tests/fixtures/pdf-convert/grid-table.pdf'));
      const pdfXl = await excelConversionService.convertPdfToExcel({
        source: gridPdf.buffer.slice(gridPdf.byteOffset, gridPdf.byteOffset + gridPdf.byteLength),
        sourceFileName: 'Bảng lương 2026.pdf',
        autoDownload: true
      });
      assert.equal(pdfXl.filename, 'Bảng_lương_2026_converted.xlsx');
      assert.equal((await verifyExportBlobIntegrity(pdfXl.xlsxBlob, 'xlsx')).validSignature, true);
      assert.ok(mobileExportManager.getReusableArtifact('f3_pdf_to_excel'));

      const rgba = makeTableRgba(600, 300);
      const scanXl = await scanToExcelService.convertScanToExcel({
        pages: [{ rgba, width: 600, height: 300, pageNumber: 1 }],
        sourceFileName: 'Hóa đơn scan.png',
        autoDownload: true,
        ocrRecognizeFn: async () => ({
          words: [
            { text: 'Mục', bbox: { x0: 60, y0: 60, x1: 120, y1: 80 }, confidence: 95 },
            { text: 'Giá', bbox: { x0: 220, y0: 60, x1: 280, y1: 80 }, confidence: 96 },
            { text: 'Sách', bbox: { x0: 60, y0: 120, x1: 120, y1: 140 }, confidence: 94 },
            { text: '50.000', bbox: { x0: 220, y0: 120, x1: 300, y1: 140 }, confidence: 97 }
          ],
          confidence: 95
        })
      });
      assert.equal(scanXl.filename, 'Hóa_đơn_scan_excel.xlsx');
      assert.equal((await verifyExportBlobIntegrity(scanXl.xlsxBlob, 'xlsx')).validSignature, true);
      const ExcelJS = await loadExcelJS();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(scanXl.xlsxBytes);
      assert.equal(wb.worksheets[0].getCell('A2').value, 'Sách');
    }
  );
});

await test('C24 & C25. F4 Camera (Excel / Word / PDF) revision-safe reuse & OCR TXT/PDF promise error propagation', async () => {
  await withSimulatedMobileEnv(
    { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1', userActivationActive: null, canShareImpl: () => true, shareImpl: async () => {} },
    async () => {
      const pngBytes = makePngBytes(320, 180);
      const mockOcr = {
        recognize: async () => ({
          taskId: 'cam-rm02',
          rawText: 'Nội dung Camera ban đầu',
          text: 'Nội dung Camera ban đầu',
          confidence: 95,
          blocks: [],
          durationMs: 25
        })
      };

      const session = new CameraSessionService({ ocrEngineService: mockOcr });
      const page = session.addPage({ blob: new Blob([pngBytes], { type: 'image/png' }), rgba: makeTableRgba(320, 180), width: 320, height: 180 });
      await session.recognizeAllPages({ language: 'vie' });
      const revAfterOcr = session.getRevision();

      const xlRes = await session.exportToExcel({ fileName: 'cam_rm02', autoDownload: true });
      const wordRes = await session.exportToWord({ fileName: 'cam_rm02', autoDownload: true });
      const pdfRes = await session.exportToPdf({ fileName: 'cam_rm02', embedOriginalImage: false, autoDownload: true });

      assert.equal((await verifyExportBlobIntegrity(xlRes.xlsxBlob, 'xlsx')).validSignature, true);
      assert.equal((await verifyExportBlobIntegrity(wordRes.docxBlob, 'docx')).validSignature, true);
      assert.equal((await verifyExportBlobIntegrity(pdfRes.pdfBlob, 'pdf')).validSignature, true);

      // Editing text bumps session revision so prior cached Word artifact fingerprint no longer matches!
      session.setEditedText(page.id, 'Nội dung Camera đã chỉnh sửa mới');
      assert.ok(session.getRevision() > revAfterOcr);
      assert.equal(
        mobileExportManager.getReusableArtifact('f4_camera_word', `rev_${session.getRevision()}_vie_word`),
        null,
        'Edited OCR text must invalidate fingerprint match so stale Word artifact is never reused'
      );
      const wordEdited = await session.exportToWord({ fileName: 'cam_rm02', autoDownload: true });
      const zip = await JSZip.loadAsync(await wordEdited.docxBlob.arrayBuffer());
      const xmlText = (await zip.file('word/document.xml').async('text')).replace(/<[^>]+>/g, '');
      assert.ok(xmlText.includes('Nội dung Camera đã chỉnh sửa mới'));

      session.clearSession();
      assert.equal(mobileExportManager.getReusableArtifact('f4_camera_word'), null);
    }
  );

  // Verify OCR TXT & PDF export error propagation in headless mode (never silently swallowed)
  assert.throws(
    () => exportOcrTextAsTxt('Xin chào', 'ocr.png', { downloadManager: { generateSafeFileName: () => 'ocr.txt', downloadBlob: () => false } }),
    /DownloadManager returned false/
  );
  await assert.rejects(
    () => exportOcrAsPdf({
      pages: [{ text: 'Kiểm tra OCR PDF tiếng Việt', pageNumber: 1 }],
      sourceFileName: 'ocr.png',
      downloadMgr: { generateSafeFileName: () => 'ocr.pdf', downloadBlob: () => false }
    }),
    /PDF export failed|Không thể xuất/i
  );

  // Verify PDF readback
  const builtPdf = await buildOcrPdf({ pages: [{ text: 'Kiểm tra đọc lại tiếng Việt đầy đủ dấu', pageNumber: 1 }] });
  const pdfDoc = await pdfjs.getDocument({ data: builtPdf.pdfBytes, useSystemFonts: true }).promise;
  const p1 = await pdfDoc.getPage(1);
  const extracted = (await p1.getTextContent()).items.map((i) => i.str).join(' ').normalize('NFC');
  await pdfDoc.destroy();
  assert.ok(extracted.includes('Kiểm tra đọc lại tiếng Việt đầy đủ dấu'));
});

console.log('======================================================================');
console.log(`  WP-MOBILE-EXPORT-RM-02 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
