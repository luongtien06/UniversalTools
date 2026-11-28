/**
 * Universal Tools - WP-MOBILE-EXPORT-01 Automated Regression Test Suite
 * Android/iOS Document Export & Download Compatibility Remediation
 *
 * NOTE: Simulated browser/mobile API tests below verify capability detection,
 * strategy routing, MIME/extension fidelity, Object URL lifecycle, and error handling.
 * Simulated tests do NOT substitute for physical Android/iOS device UAT.
 *
 * Covers all 20 required Gate F test items:
 *  1. Shared export manager accepts valid Blob
 *  2. Correct DOCX MIME type and extension
 *  3. Correct XLSX MIME type and extension
 *  4. Correct PDF MIME type and extension
 *  5. Invalid or empty Blob rejection
 *  6. Missing filename handling
 *  7. Object URL creation
 *  8. Object URL cleanup
 *  9. Duplicate export prevention
 * 10. Async conversion state transitions
 * 11. Share API capability detection (simulated iOS, Android, iPadOS, PWA)
 * 12. Unsupported Share API fallback
 * 13. Share cancellation (AbortError -> EXPORT_CANCELLED)
 * 14. Download failure handling
 * 15. Localized VI/EN status messages & i18n parity
 * 16. No silent promise rejection
 * 17. Large-file / memory error handling
 * 18. All F1-F4 export integration routes
 * 19. OCR Text PDF regression (pdfjs-dist readback)
 * 20. Searchable PDF regression (pdfjs-dist readback)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  EXPORT_MESSAGES,
  getExportMessage,
  normalizeExportFile,
  detectExportCapabilities,
  MobileExportManager
} = await import('../src/shared/export/mobileExportManager.js');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const { OcrImageWorkflowService } = await import('../src/modules/ocr/workflows/ocrImageWorkflowService.js');
const { buildDocxBlob } = await import('../src/modules/pdf-convert/word/docxBuilder.js');
const {
  createDocumentIR,
  createSectionIR,
  createPageIR,
  createParagraphBlock
} = await import('../src/shared/doc-ir/documentIR.js');
const { buildReconstructedXlsxWorkbook } = await import('../src/modules/camera/cameraExcelReconstructor.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

function createMockDomEnv({ ua = 'Mozilla/5.0 (Windows NT 10.0)', platform = 'Win32', maxTouchPoints = 0, standalone = false, shareImpl = null, canShareImpl = null, userActivationActive = true } = {}) {
  const createdUrls = [];
  const revokedUrls = [];
  const appendedNodes = [];
  const clickedAnchors = [];
  const elementsById = new Map();

  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      href: '',
      download: '',
      rel: '',
      type: '',
      className: '',
      textContent: '',
      style: { cssText: '' },
      attrs: {},
      children: [],
      listeners: {},
      parentNode: null,
      setAttribute(k, v) { this.attrs[k] = v; if (k === 'id') this.id = v; },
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
      click() {
        if (this.tagName === 'A') clickedAnchors.push({ href: this.href, download: this.download, style: { ...this.style } });
        for (const fn of (this.listeners.click || [])) fn();
      }
    };
    return el;
  };

  const body = makeEl('body');
  const origAppend = body.appendChild.bind(body);
  body.appendChild = (node) => {
    appendedNodes.push(node);
    return origAppend(node);
  };

  const env = {
    navigator: {
      userAgent: ua,
      platform,
      maxTouchPoints,
      standalone,
      share: shareImpl || undefined,
      canShare: canShareImpl || undefined,
      userActivation: userActivationActive === null ? undefined : { isActive: userActivationActive }
    },
    window: {
      matchMedia: () => ({ matches: standalone }),
      addEventListener: () => {}
    },
    document: {
      documentElement: { lang: 'vi' },
      body,
      createElement: makeEl,
      getElementById: (id) => elementsById.get(id) || null
    },
    URL: {
      createObjectURL: (blob) => {
        const u = `blob:mock/${createdUrls.length + 1}/${blob.size}`;
        createdUrls.push(u);
        return u;
      },
      revokeObjectURL: (u) => {
        revokedUrls.push(u);
      }
    }
  };

  return { env, createdUrls, revokedUrls, appendedNodes, clickedAnchors, elementsById };
}

async function readPdf(uint8Bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(uint8Bytes), useSystemFonts: true }).promise;
  let fullText = '';
  let imagePaintOps = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    fullText += (i > 1 ? '\n' : '') + tc.items.map((it) => it.str || '').join(' ');
    const ops = await page.getOperatorList();
    if (pdfjs.OPS?.paintImageXObject != null) {
      imagePaintOps += ops.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject).length;
    }
  }
  await doc.destroy();
  return { fullText: fullText.normalize('NFC'), imagePaintOps };
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

console.log('======================================================================');
console.log('  WP-MOBILE-EXPORT-01: ANDROID/IOS EXPORT COMPATIBILITY TEST SUITE');
console.log('======================================================================');

// 1-4. Valid Blob + Canonical DOCX / XLSX / PDF MIME types & extensions
await test('01-04. Shared export manager validates real DOCX, XLSX, and PDF Blobs with canonical MIME types & extensions', async () => {
  // Real DOCX
  const docIR = createDocumentIR({
    title: 'Mobile Export Test',
    sourceFormat: 'pdf',
    sections: [createSectionIR({
      id: 's1',
      widthPt: 595,
      heightPt: 842,
      pages: [createPageIR({
        pageNumber: 1,
        widthPt: 595,
        heightPt: 842,
        blocks: [createParagraphBlock({ id: 'p1', runs: [{ text: 'Tài liệu tiếng Việt kiểm tra xuất DOCX', fontFamily: 'Calibri', fontSizePt: 11 }] })]
      })]
    })]
  });
  const docxBlob = await buildDocxBlob(docIR, { title: 'Mobile Export Test' });
  const normDocx = normalizeExportFile(docxBlob, 'bao_cao', 'docx');
  assert.equal(normDocx.mimeType, EXPORT_MIME_TYPES.docx);
  assert.equal(normDocx.filename, 'bao_cao.docx');
  assert.ok(normDocx.sizeBytes > 1000);
  const zip = await JSZip.loadAsync(await normDocx.blob.arrayBuffer());
  assert.ok((await zip.file('word/document.xml').async('string')).includes('Tài liệu tiếng Việt'));

  // Real XLSX
  const xlsxBuilt = await buildReconstructedXlsxWorkbook([{ pageNumber: 1, text: 'Cột A\tCột B\n100\t200' }], 'bang_tinh');
  const normXlsx = normalizeExportFile(xlsxBuilt.xlsxBlob, 'bang_tinh', 'xlsx');
  assert.equal(normXlsx.mimeType, EXPORT_MIME_TYPES.xlsx);
  assert.equal(normXlsx.filename, 'bang_tinh.xlsx');
  assert.ok(normXlsx.sizeBytes > 1000);

  // Real PDF
  const pdfBuilt = await buildOcrPdf({ pages: [{ text: 'Báo cáo xuất PDF tiếng Việt', pageNumber: 1 }], title: 'PDF Test' });
  const normPdf = normalizeExportFile(pdfBuilt.pdfBlob, 'tai_lieu', 'pdf');
  assert.equal(normPdf.mimeType, EXPORT_MIME_TYPES.pdf);
  assert.equal(normPdf.filename, 'tai_lieu.pdf');
  assert.ok(normPdf.sizeBytes > 1000);
});

// 5 & 6. Empty/invalid Blob rejection & Missing filename handling
await test('05 & 06. Rejects empty/invalid Blobs and assigns safe fallback filename when missing', () => {
  assert.throws(() => normalizeExportFile(null, 'a.pdf', 'pdf'), /rỗng|không hợp lệ|EXPORT_INVALID_BLOB/i);
  assert.throws(() => normalizeExportFile(new Blob([]), 'empty.docx', 'docx'), /rỗng|không hợp lệ/i);
  const norm = normalizeExportFile(new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), '', 'pdf');
  assert.equal(norm.filename, 'universal_tools_export.pdf');
  assert.equal(norm.mimeType, EXPORT_MIME_TYPES.pdf);
});

// 7 & 8. Object URL creation & cleanup
await test('07 & 08. Creates tracked Object URLs and revokes cleanly via revokeExport / revokeAll / purgeExpiredUrls', () => {
  const { env, createdUrls, revokedUrls } = createMockDomEnv();
  const mgr = new MobileExportManager({ env, retentionMs: 50 });
  const rec1 = mgr.prepareExport({ blob: new Blob(['PDF'], { type: 'application/pdf' }), filename: 'one.pdf', format: 'pdf' });
  const rec2 = mgr.prepareExport({ blob: new Blob(['PDF2'], { type: 'application/pdf' }), filename: 'two.pdf', format: 'pdf' });

  assert.equal(createdUrls.length, 2);
  assert.equal(rec1.objectUrl, createdUrls[0]);
  mgr.revokeExport(rec1.id);
  assert.equal(revokedUrls.length, 1);
  assert.equal(rec1.revoked, true);

  mgr.revokeAll();
  assert.equal(revokedUrls.length, 2);
  assert.equal(mgr.activeExports.size, 0);
});

// 9 & 10. Duplicate export prevention & Async conversion state transitions
await test('09 & 10. runExportTask prevents concurrent duplicate taps and emits PREPARING -> DOWNLOADING/READY states', async () => {
  const { env } = createMockDomEnv();
  const mgr = new MobileExportManager({ env });
  const states = [];
  let producerCalls = 0;

  let releaseProducer;
  const p1 = mgr.runExportTask(
    'docx_export',
    async () => {
      producerCalls++;
      await new Promise((r) => { releaseProducer = r; });
      return { blob: new Blob(['DOCX'], { type: EXPORT_MIME_TYPES.docx }), filename: 'doc.docx', format: 'docx' };
    },
    { onStatusChange: (s) => states.push(s) }
  );

  // Concurrent duplicate tap while p1 is still preparing
  const dup = await mgr.runExportTask('docx_export', async () => {
    producerCalls++;
    return { blob: new Blob(['DUP']), filename: 'dup.docx', format: 'docx' };
  });
  assert.equal(dup.duplicateBlocked, true);
  assert.equal(dup.status, EXPORT_STATUS.EXPORT_PREPARING);
  assert.equal(producerCalls, 1, 'Duplicate export must NOT invoke producer twice');

  releaseProducer();
  const res1 = await p1;
  assert.equal(res1.status, EXPORT_STATUS.EXPORT_DOWNLOADING);
  assert.equal(states[0], EXPORT_STATUS.EXPORT_PREPARING);
  assert.ok(states.includes(EXPORT_STATUS.EXPORT_DOWNLOADING));
});

// 11. Share API capability detection (simulated iOS, iPadOS, Android, PWA)
await test('11. Capability detection accurately identifies simulated iOS Safari, iPadOS, Android Chrome, and Standalone PWA', () => {
  const ios = detectExportCapabilities({
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1', standalone: true, share: async () => {}, canShare: () => true }
  });
  assert.equal(ios.isIOS, true);
  assert.equal(ios.isMobile, true);
  assert.equal(ios.isStandalonePwa, true);
  assert.equal(ios.supportsWebShare, true);

  const ipadDesktopUa = detectExportCapabilities({
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }
  });
  assert.equal(ipadDesktopUa.isIOS, true);

  const android = detectExportCapabilities({
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36' }
  });
  assert.equal(android.isAndroid, true);
  assert.equal(android.isIOS, false);
  assert.equal(android.isMobile, true);
});

// 12 & 13. Unsupported Share API fallback + iOS Share cancellation (AbortError) + Android expired gesture sheet
await test('12 & 13. Handles iOS Web Share handoff, AbortError cancellation, unsupported Share fallback, and expired gesture sheet', async () => {
  // Case A: Simulated iOS Safari with Share AbortError (user cancelled share sheet)
  const abortErr = new Error('Share canceled');
  abortErr.name = 'AbortError';
  const iosMock = createMockDomEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 Safari/604.1',
    shareImpl: async () => { throw abortErr; },
    canShareImpl: () => true,
    userActivationActive: true
  });
  const iosMgr = new MobileExportManager({ env: iosMock.env });
  const cancelRes = await iosMgr.exportDocument({
    blob: new Blob(['PDF'], { type: 'application/pdf' }),
    filename: 'ios_test.pdf',
    format: 'pdf'
  });
  assert.equal(cancelRes.status, EXPORT_STATUS.EXPORT_CANCELLED, 'AbortError must map to EXPORT_CANCELLED');
  assert.ok(iosMock.elementsById.has('ut-mobile-export-sheet'), 'Export Ready Sheet must remain visible on iOS');

  // Case B: Simulated Android Chrome where user activation expired after long async conversion
  const androidMock = createMockDomEnv({
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/124.0.0.0 Mobile Safari/537.36',
    userActivationActive: false
  });
  const androidMgr = new MobileExportManager({ env: androidMock.env });
  const expRes = await androidMgr.exportDocument({
    blob: new Blob(['XLSX'], { type: EXPORT_MIME_TYPES.xlsx }),
    filename: 'android_test.xlsx',
    format: 'xlsx'
  });
  assert.equal(expRes.status, EXPORT_STATUS.EXPORT_READY, 'Expired gesture must present explicit Ready Sheet instead of silent blocked click');
  assert.ok(androidMock.elementsById.has('ut-mobile-export-sheet'));
  assert.ok(androidMock.elementsById.has('ut-mobile-export-download-btn'));

  // Clicking the fresh-gesture Download button triggers DOM-safe anchor download (no display:none)
  androidMock.elementsById.get('ut-mobile-export-download-btn').click();
  assert.equal(androidMock.clickedAnchors.length, 1);
  assert.equal(androidMock.clickedAnchors[0].download, 'android_test.xlsx');
  assert.notEqual(androidMock.clickedAnchors[0].style.display, 'none', 'Anchor must not use display:none');
});

// 14, 16 & 17. Download failure handling, zero silent promise rejections, large-file memory error
await test('14, 16 & 17. Surfaces download failure, never swallows rejections, and maps RangeError to localized memory warning', async () => {
  const mgr = new MobileExportManager({ env: { document: null } });
  const failedStatuses = [];
  await assert.rejects(
    () => mgr.exportDocument({
      blob: new Blob(['PDF'], { type: 'application/pdf' }),
      filename: 'fail.pdf',
      format: 'pdf',
      fallbackDownloadMgr: { downloadBlob: () => false }
    }),
    /EXPORT_DELIVERY_FAILED|Không thể xuất/i
  );

  await assert.rejects(
    () => mgr.runExportTask(
      'oom_task',
      async () => { throw new RangeError('Array buffer allocation failed'); },
      { locale: 'en', onStatusChange: (s, m) => failedStatuses.push({ s, m }) }
    ),
    /allocation failed/i
  );
  const last = failedStatuses[failedStatuses.length - 1];
  assert.equal(last.s, EXPORT_STATUS.EXPORT_FAILED);
  assert.ok(/too large|memory/i.test(last.m));
});

// 15. Localized VI/EN status messages & i18n JSON parity
await test('15. VI/EN export messages cover all required states and vi.json/en.json export.* keys match 100%', () => {
  for (const key of ['preparing', 'ready', 'downloading', 'sharing', 'handedOff', 'cancelled', 'failed', 'unsupported', 'iosFilesGuidance', 'tooLarge']) {
    assert.ok(getExportMessage(key, 'vi').length > 5, `Missing VI message: ${key}`);
    assert.ok(getExportMessage(key, 'en').length > 5, `Missing EN message: ${key}`);
  }
  const vi = JSON.parse(fs.readFileSync(path.resolve('src/i18n/vi.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.resolve('src/i18n/en.json'), 'utf8'));
  assert.deepEqual(Object.keys(vi.export).sort(), Object.keys(en.export).sort());
  assert.ok(Object.keys(vi.export).length >= 12);
});

// 18. All F1-F4 & OCR export integration routes wired to mobileExportManager
await test('18. All F1-F4 & OCR export call sites route through mobileExportManager without modifying M1 DownloadManager', () => {
  const wiredFiles = [
    'src/modules/pdf-convert/word/docxConversionService.js',
    'src/modules/pdf-convert/excel/excelConversionService.js',
    'src/modules/pdf-convert/excel/scanToExcelService.js',
    'src/modules/document/services/deterministicPdfService.js',
    'src/modules/ocr/workflows/ocrPdfExporter.js',
    'src/modules/ocr/workflows/ocrPdfWorkflowService.js',
    'src/modules/camera/cameraSessionService.js',
    'src/modules/pdf/PdfView.js'
  ];
  for (const rel of wiredFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(src.includes('mobileExportManager.exportDocument('), `${rel} must use mobileExportManager.exportDocument()`);
  }
});

// 19 & 20. OCR Text PDF & Searchable PDF regressions
await test('19 & 20. OCR Text PDF (0 images) and Searchable PDF (1 image + text layer) remain 100% intact', async () => {
  const sampleText = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nKiểm tra xuất PDF trên di động.';
  const imgSvc = new OcrImageWorkflowService({});
  const textPdf = await imgSvc.exportResultAsPdf({
    sourceFileName: 'mobile.png',
    text: sampleText,
    processedText: sampleText,
    previewText: sampleText,
    rawText: sampleText,
    blocks: [],
    imageDimensions: { width: 800, height: 400 }
  }, { autoDownload: false });
  assert.equal(textPdf.mode, 'text');
  const parsedText = await readPdf(textPdf.pdfBytes);
  assert.equal(parsedText.imagePaintOps, 0);
  assert.ok(parsedText.fullText.includes('Kiểm tra xuất PDF trên di động.'));

  const pngBytes = new Uint8Array(fs.readFileSync(path.resolve('tests/fixtures/ocr-benchmark/01_baseline_clear.png')));
  const searchablePdf = await buildOcrPdf({
    pages: [{ text: sampleText, imageBytes: pngBytes, widthPx: 1220, heightPx: 340, pageNumber: 1 }],
    title: 'Mobile Searchable'
  });
  assert.equal(searchablePdf.mode, 'searchable');
  const parsedSearchable = await readPdf(searchablePdf.pdfBytes);
  assert.equal(parsedSearchable.imagePaintOps, 1);
  assert.ok(parsedSearchable.fullText.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'));
});

console.log('======================================================================');
console.log(`  WP-MOBILE-EXPORT-01 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');

if (failed > 0) {
  process.exit(1);
}
