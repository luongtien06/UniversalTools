/**
 * Universal Tools - DOCX Preview -> Browser Print/PDF Service (WP-2.6)
 * Uses pinned docx-preview@0.4.1 via lazy dynamic import().
 *
 * Isolation & security guarantees:
 *  - Shared DOCX validation & ZIP resource limits (docxValidator.js)
 *  - Renders docx-preview inside a DETACHED HTMLDocument (never touches live app DOM)
 *  - Sanitizes rendered DOM & CSS (strips scripts, event handlers, external URLs, @import,
 *    @font-face, unsafe schemes, SVG/iframes/forms)
 *  - Displays preview inside <iframe sandbox="" srcdoc="..."> (ZERO sandbox permissions:
 *    no allow-scripts, no allow-same-origin, opaque origin + strict CSP meta tag)
 *  - Browser-native Print / Save as PDF via window.print() using an ephemeral @media print
 *    portal populated strictly from the sanitized HTML/CSS and removed immediately on afterprint
 *  - Concurrency lock (max 1 concurrent DOCX task), generation tokens, cancellation & cleanup
 */

import { taskManager } from '../../../core/TaskManager.js';
import { errorHandler } from '../../../core/ErrorHandler.js';
import {
  DOCX_LIMITS,
  DOCX_ERROR_CODES,
  DocxError,
  docxConcurrencyLock,
  validateDocxBuffer
} from './docxValidator.js';
import {
  sanitizePreviewCss,
  sanitizePreviewDomTree,
  buildIsolatedPreviewSrcdoc,
  PREVIEW_CSP_CONTENT
} from './htmlSanitizer.js';

let cachedDocxPreview = null;
async function loadDocxPreview() {
  if (!cachedDocxPreview) {
    cachedDocxPreview = await import('docx-preview');
  }
  return cachedDocxPreview;
}

export const PRINT_PORTAL_ID = 'ut-docx-print-portal';

export class DocxPreviewService {
  constructor(deps = {}) {
    this.taskMgr = deps.taskManager || taskManager;
    this.errorMgr = deps.errorHandler || errorHandler;
    this.previewLoader = deps.loadDocxPreview || loadDocxPreview;
    this.lock = deps.concurrencyLock || docxConcurrencyLock;
    this.limits = { ...DOCX_LIMITS, ...(deps.limits || {}) };

    this.runToken = 0;
    this.activeTaskId = null;
    this.activePreview = null;
    this.attachedIframe = null;
    this.managedObjectUrls = new Set();
    this.disposed = false;
  }

  _reportError(err, context) {
    const docxErr = err instanceof DocxError
      ? err
      : new DocxError(DOCX_ERROR_CODES.DOCX_PREVIEW_FAILED, err?.message || String(err));
    if (docxErr.code !== DOCX_ERROR_CODES.DOCX_CANCELLED) {
      this.errorMgr?.handle?.(docxErr, context);
    }
    return docxErr;
  }

  _revokeManagedUrls() {
    for (const url of this.managedObjectUrls) {
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      } catch {}
    }
    this.managedObjectUrls.clear();
  }

  _clearIframe() {
    if (this.attachedIframe) {
      try {
        this.attachedIframe.setAttribute('sandbox', '');
        this.attachedIframe.srcdoc = '';
      } catch {}
    }
  }

  _removePrintPortal() {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(PRINT_PORTAL_ID);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    document.body?.classList?.remove('ut-docx-printing');
  }

  cancel() {
    this.runToken += 1;
    if (this.activeTaskId) {
      const id = this.activeTaskId;
      this.activeTaskId = null;
      this.taskMgr?.cancelTask?.(id);
    }
    this._clearIframe();
    this._removePrintPortal();
    this._revokeManagedUrls();
    return true;
  }

  clear() {
    this.cancel();
    this.activePreview = null;
  }

  dispose() {
    this.clear();
    this.attachedIframe = null;
    this.disposed = true;
  }

  getActivePreview() {
    return this.activePreview;
  }

  getManagedObjectUrlCount() {
    return this.managedObjectUrls.size;
  }

  /**
   * Binds an iframe element and enforces strict sandbox="" isolation (zero permissions).
   */
  attachIframe(iframeEl) {
    this.attachedIframe = iframeEl || null;
    if (this.attachedIframe) {
      this.attachedIframe.setAttribute('sandbox', '');
      this.attachedIframe.setAttribute('referrerpolicy', 'no-referrer');
      if (this.activePreview?.srcdoc) {
        this.attachedIframe.srcdoc = this.activePreview.srcdoc;
      } else {
        this.attachedIframe.srcdoc = '';
      }
    }
  }

  /**
   * Validates and renders a DOCX file into an isolated, CSP-locked srcdoc preview.
   */
  async renderPreview(source, options = {}) {
    if (this.disposed) {
      throw this._reportError(new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED, 'Service disposed'), 'DOCX Preview');
    }

    const effectiveLimits = { ...this.limits, ...(options.limits || {}) };
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};

    let releaseLock;
    try {
      releaseLock = this.lock.acquire(effectiveLimits.maxConcurrentTasks);
    } catch (lockErr) {
      throw this._reportError(lockErr, 'DOCX Preview');
    }

    this._clearIframe();
    this._removePrintPortal();
    this._revokeManagedUrls();

    this.runToken += 1;
    const token = this.runToken;
    const isStale = () => this.disposed || token !== this.runToken;

    let task = null;
    const startMs = Date.now();

    try {
      onProgress({ state: 'validating', progress: 10, message: 'Đang kiểm tra cấu trúc và giới hạn an toàn DOCX...' });

      const validation = await validateDocxBuffer(source, {
        limits: effectiveLimits,
        isCancelled: isStale,
        loadJSZip: options.loadJSZip
      });

      if (isStale()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      task = this.taskMgr.createTask({
        moduleId: 'document',
        action: 'docx-preview-pdf',
        inputFile: { name: validation.fileName, size: validation.sizeBytes }
      });
      this.activeTaskId = task.id;
      task.cancelHandler = () => {
        if (this.runToken === token) {
          this.runToken += 1;
        }
      };

      this.taskMgr.updateProgress(task.id, 35, 'Đang nạp thư viện xem trước DOCX...');
      onProgress({ state: 'processing', progress: 35, message: 'Đang nạp thư viện xem trước DOCX...' });

      const docxPreview = await this.previewLoader();
      if (isStale()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      this.taskMgr.updateProgress(task.id, 60, 'Đang dựng bố cục trang trong môi trường cô lập...');
      onProgress({ state: 'processing', progress: 60, message: 'Đang dựng bố cục trang trong môi trường cô lập...' });

      // Render into a detached HTMLDocument (no browsing context, no script execution, never touches live app DOM)
      const createDetachedDoc = options.createDetachedDocument || (() => {
        if (typeof document !== 'undefined' && document.implementation?.createHTMLDocument) {
          return document.implementation.createHTMLDocument('docx-preview-isolated');
        }
        return null;
      });

      const detachedDoc = createDetachedDoc();
      if (!detachedDoc) {
        throw new DocxError(DOCX_ERROR_CODES.DOCX_PREVIEW_FAILED, 'Browser DOM implementation unavailable for isolated rendering');
      }

      const styleContainer = detachedDoc.createElement('div');
      const bodyContainer = detachedDoc.createElement('div');

      await docxPreview.renderAsync(validation.arrayBuffer, bodyContainer, styleContainer, {
        inWrapper: true,
        hideWrapperOnPrint: false,
        ignoreWidth: false,
        ignoreHeight: false,
        ignoreFonts: true,
        breakPages: true,
        debug: false,
        experimental: false,
        className: 'docx',
        trimXmlDeclaration: true,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        ignoreLastRenderedPageBreak: false,
        useBase64URL: true,
        renderChanges: false,
        renderComments: false,
        renderAltChunks: false
      });

      if (isStale()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);
      if (Date.now() - startMs > effectiveLimits.maxProcessingDurationMs) {
        throw new DocxError(DOCX_ERROR_CODES.DOCX_TIMEOUT, `Exceeded ${effectiveLimits.maxProcessingDurationMs} ms`);
      }

      this.taskMgr.updateProgress(task.id, 85, 'Đang cô lập DOM và áp dụng chính sách CSP...');
      onProgress({ state: 'processing', progress: 85, message: 'Đang cô lập DOM và áp dụng chính sách CSP...' });

      // Collect & sanitize styles generated by docx-preview
      const styleNodes = Array.from(styleContainer.querySelectorAll ? styleContainer.querySelectorAll('style') : []);
      const rawCss = styleNodes.map((s) => s.textContent || '').join('\n');
      const sanitizedCss = sanitizePreviewCss(rawCss);

      // Sanitize rendered body DOM tree before serialization
      const sanitizeStats = sanitizePreviewDomTree(bodyContainer);
      const sanitizedBodyHtml = bodyContainer.innerHTML || '';

      // Estimate rendered page count from docx-preview <section class="docx"> wrappers
      const pageNodes = bodyContainer.querySelectorAll ? bodyContainer.querySelectorAll('section.docx') : [];
      const pageCount = Math.max(1, pageNodes.length || 0);

      const srcdoc = buildIsolatedPreviewSrcdoc(sanitizedCss, sanitizedBodyHtml, validation.fileName);

      const warnings = [...validation.warnings];
      if (sanitizeStats.removedElements > 0 || sanitizeStats.removedAttributes > 0 || sanitizeStats.blockedExternalUrls > 0) {
        warnings.push(
          `Lớp cô lập xem trước đã loại bỏ ${sanitizeStats.removedElements} phần tử, ${sanitizeStats.removedAttributes} thuộc tính và chặn ${sanitizeStats.blockedExternalUrls} liên kết tài nguyên ngoài.`
        );
      }

      if (isStale()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      const previewResult = {
        token,
        sourceFileName: validation.fileName,
        sourceSizeBytes: validation.sizeBytes,
        pageCount,
        srcdoc,
        sanitizedCss,
        sanitizedBodyHtml,
        cspPolicy: PREVIEW_CSP_CONTENT,
        sandboxAttr: '',
        sanitizeStats,
        validationSummary: {
          entryCount: validation.entryCount,
          declaredTotalDecompressed: validation.declaredTotalDecompressed,
          actualInspectedBytes: validation.actualInspectedBytes,
          imageCount: validation.imageCount,
          externalResourceCount: validation.externalResourceCount
        },
        warnings,
        durationMs: Date.now() - startMs
      };

      this.activePreview = previewResult;
      if (this.attachedIframe) {
        this.attachedIframe.setAttribute('sandbox', '');
        this.attachedIframe.setAttribute('referrerpolicy', 'no-referrer');
        this.attachedIframe.srcdoc = srcdoc;
      }

      this.activeTaskId = null;
      this.taskMgr.completeTask(task.id, { name: `${validation.fileName} (Preview)`, size: validation.sizeBytes });
      onProgress({ state: 'preview_ready', progress: 100, message: 'Bản xem trước DOCX đã sẵn sàng.' });

      return previewResult;
    } catch (err) {
      const normalized = this._reportError(err, 'DOCX Preview');
      if (task) {
        this.activeTaskId = null;
        if (normalized.code === DOCX_ERROR_CODES.DOCX_CANCELLED) {
          this.taskMgr.cancelTask(task.id);
        } else {
          this.taskMgr.failTask(task.id, normalized.message);
        }
      }
      throw normalized;
    } finally {
      releaseLock();
    }
  }

  /**
   * Triggers browser-native Print / Save as PDF (window.print()) using an ephemeral
   * @media print-only portal populated strictly from the sanitized preview HTML/CSS,
   * then immediately restores normal UI state on afterprint.
   */
  printPreview(preview = this.activePreview) {
    if (!preview || preview.token !== this.runToken) {
      throw this._reportError(
        new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED, 'No active preview available to print'),
        'DOCX Print'
      );
    }

    if (typeof window === 'undefined' || typeof document === 'undefined' || typeof window.print !== 'function') {
      throw this._reportError(
        new DocxError(DOCX_ERROR_CODES.DOCX_PREVIEW_FAILED, 'Browser window.print() is unavailable'),
        'DOCX Print'
      );
    }

    this._removePrintPortal();

    const portal = document.createElement('div');
    portal.id = PRINT_PORTAL_ID;
    portal.className = 'ut-docx-print-portal';
    portal.setAttribute('aria-hidden', 'true');

    const styleEl = document.createElement('style');
    styleEl.textContent = `
      #${PRINT_PORTAL_ID} .docx-wrapper { background: #ffffff !important; padding: 0 !important; }
      #${PRINT_PORTAL_ID} .docx-wrapper > section.docx { box-shadow: none !important; margin: 0 auto !important; page-break-after: always; break-after: page; }
      #${PRINT_PORTAL_ID} .docx-wrapper > section.docx:last-child { page-break-after: auto; break-after: auto; }
      ${preview.sanitizedCss}
    `;

    const contentWrap = document.createElement('div');
    contentWrap.className = 'ut-docx-print-content';
    contentWrap.innerHTML = preview.sanitizedBodyHtml;

    portal.appendChild(styleEl);
    portal.appendChild(contentWrap);
    document.body.appendChild(portal);
    document.body.classList.add('ut-docx-printing');

    const cleanup = () => {
      window.removeEventListener('afterprint', cleanup);
      this._removePrintPortal();
    };
    window.addEventListener('afterprint', cleanup, { once: true });

    try {
      window.print();
    } finally {
      // Safety fallback in case browser suppresses afterprint event
      setTimeout(cleanup, 1000);
    }

    return true;
  }
}

export const docxPreviewService = new DocxPreviewService();
