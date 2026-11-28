/**
 * Universal Tools - DOCX Preview -> Browser Print/PDF Panel UI Controller (WP-2.6 / WP-DOC-RM-01)
 * Lazy-loads docxPreviewService (and docx-preview@0.4.1) strictly on user interaction.
 * Renders preview strictly inside <iframe sandbox="" srcdoc="..."> (zero permissions).
 * Zero static imports of docx-preview or docxPreviewService.
 */

import { t } from '../../../i18n/index.js';
import { mobileExportManager } from '../../../shared/export/mobileExportManager.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function mapErrorToState(code) {
  switch (code) {
    case 'DOCX_CANCELLED': return 'cancelled';
    case 'DOCX_FILE_TOO_LARGE': return 'file_too_large';
    case 'DOCX_RESOURCE_LIMIT_EXCEEDED':
    case 'DOCX_TIMEOUT': return 'resource_limit_exceeded';
    case 'DOCX_UNSUPPORTED_FORMAT':
    case 'DOCX_ENCRYPTED_OR_PROTECTED':
    case 'DOCX_INVALID_STRUCTURE': return 'unsupported';
    default: return 'failed';
  }
}

export function createDocxPreviewPanelController(options = {}) {
  const loadService = options.loadService || (async () => {
    const mod = await import('../services/docxPreviewService.js');
    return mod.docxPreviewService;
  });
  const loadPdfExportService = options.loadPdfExportService || (async () => {
    const mod = await import('../services/deterministicPdfService.js');
    return mod.deterministicPdfService;
  });
  const autoPreview = options.autoPreview !== false;

  let serviceInstance = null;
  let renderSeq = 0;
  let activeMountAbort = null;
  let lastPdfExport = null; // { fileRef, result }
  let state = {
    status: 'ready',
    progress: 0,
    statusMessage: '',
    selectedFile: null,
    preview: null,
    mountingPreview: false,
    previewOpen: true,
    isExportingPdf: false,
    canRetryPdfExport: false,
    exportNotice: '',
    warnings: [],
    error: null
  };

  function cancelPendingMount() {
    if (typeof activeMountAbort === 'function') {
      const fn = activeMountAbort;
      activeMountAbort = null;
      fn();
    }
  }

  function nextAnimationFrame() {
    if (typeof requestAnimationFrame === 'function') {
      return new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }
    return Promise.resolve();
  }

  function waitForIframeLoad(iframe, isStale) {
    // Only wait for real browser iframe load events (non-DOM Node unit tests have no rAF/browser navigation)
    const isRealBrowserIframe =
      typeof window !== 'undefined' &&
      typeof requestAnimationFrame === 'function' &&
      typeof iframe?.addEventListener === 'function';

    if (!isRealBrowserIframe) {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        iframe.removeEventListener('load', onLoad);
        if (activeMountAbort === onAbort) activeMountAbort = null;
        resolve(ok);
      };
      const onLoad = () => done(!isStale());
      const onAbort = () => done(false);
      activeMountAbort = onAbort;
      iframe.addEventListener('load', onLoad, { once: true });
    });
  }

  let rootEl = null;
  let listeners = [];

  function clearListeners() {
    for (const { el, type, fn } of listeners) {
      el?.removeEventListener?.(type, fn);
    }
    listeners = [];
  }

  function on(el, type, fn) {
    if (!el) return;
    el.addEventListener(type, fn);
    listeners.push({ el, type, fn });
  }

  function getStateLabel(statusKey) {
    return t(`modules.document.docxStates.${statusKey}`);
  }

  function renderHtml() {
    return `
      <section class="doc-panel doc-docx-panel" id="docx-preview-panel" aria-label="${t('modules.document.docxPreviewPdf.title')}">
        <div class="doc-card">
          <div class="doc-panel-head">
            <div>
              <h2 class="doc-panel-title">${t('modules.document.docxPreviewPdf.title')}</h2>
              <p class="doc-panel-desc">${t('modules.document.docxPreviewPdf.desc')}</p>
            </div>
            <span class="doc-state-pill doc-state-ready" id="docx-prev-state-badge">${getStateLabel('ready')}</span>
          </div>

          <div class="doc-dropzone" id="docx-prev-dropzone" tabindex="0" role="button" aria-label="${t('modules.document.docxPreviewPdf.dropzoneLabel')}">
            <div class="doc-dropzone-label">${t('modules.document.docxPreviewPdf.dropzoneLabel')}</div>
            <div class="doc-dropzone-hint">${t('modules.document.docxPreviewPdf.dropzoneHint')}</div>
            <input type="file" id="docx-prev-file-input" class="doc-file-input" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
            <button type="button" class="doc-btn doc-btn-primary" id="docx-prev-select-btn">${t('modules.document.docxPreviewPdf.selectFileBtn')}</button>
          </div>

          <div class="doc-banner doc-banner-warning doc-print-disclaimer" id="docx-prev-disclaimer">
            ${escapeHtml(t('modules.document.docxPreviewPdf.printDisclaimer'))}
          </div>

          <div class="doc-meta-box" id="docx-prev-meta" hidden>
            <div class="doc-meta-primary" id="docx-prev-file-name"></div>
            <div class="doc-meta-secondary" id="docx-prev-file-stats"></div>
          </div>

          <div class="doc-progress-wrap" id="docx-prev-progress-wrap" hidden>
            <div class="doc-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="docx-prev-progressbar">
              <div class="doc-progress-fill" id="docx-prev-progress-fill" style="width:0%"></div>
            </div>
            <div class="doc-progress-text" id="docx-prev-progress-text"></div>
          </div>

          <div class="doc-actions">
            <button type="button" class="doc-btn doc-btn-primary" id="docx-prev-export-pdf-btn" disabled>${t('modules.document.docxPreviewPdf.exportPdfBtn')}</button>
            <button type="button" class="doc-btn" id="docx-prev-retry-export-btn" hidden>${t('export.retryBtn')}</button>
            <button type="button" class="doc-btn" id="docx-prev-render-btn" disabled>${t('modules.document.docxPreviewPdf.renderBtn')}</button>
            <button type="button" class="doc-btn" id="docx-prev-print-btn" hidden>${t('modules.document.docxPreviewPdf.printBtn')}</button>
            <button type="button" class="doc-btn" id="docx-prev-cancel-btn" hidden>${t('actions.cancel')}</button>
            <button type="button" class="doc-btn" id="docx-prev-clear-btn" disabled>${t('modules.document.docxPreviewPdf.clearBtn')}</button>
          </div>

          <div id="docx-prev-feedback" class="doc-feedback-region" aria-live="polite"></div>

          <div id="docx-prev-surface" class="doc-docx-output-box">
            <div class="doc-preview-bar">
              <span class="doc-preview-label">${t('modules.document.docxPreviewPdf.isolatedLabel')}</span>
              <div class="doc-preview-bar-actions">
                <span class="doc-meta-secondary" id="docx-prev-page-count"></span>
                <button type="button" class="doc-btn doc-btn-compact" id="docx-prev-toggle-btn" aria-expanded="true">
                  ${t('modules.document.docxPreviewPdf.closePreviewBtn')}
                </button>
              </div>
            </div>

            <div id="docx-prev-body" class="doc-preview-body">
              <div id="docx-prev-empty" class="doc-preview-placeholder">
                <div class="doc-meta-primary">${escapeHtml(t('modules.document.docxPreviewPdf.emptyPreviewTitle'))}</div>
                <div class="doc-meta-secondary">${escapeHtml(t('modules.document.docxPreviewPdf.emptyPreviewDesc'))}</div>
              </div>

              <div id="docx-prev-loading" class="doc-preview-placeholder" hidden>
                <div class="doc-meta-primary">${escapeHtml(t('modules.document.docxPreviewPdf.loadingPreview'))}</div>
                <div class="doc-meta-secondary" id="docx-prev-loading-msg"></div>
              </div>

              <div id="docx-prev-error" class="doc-preview-placeholder doc-preview-error-box" hidden>
                <div class="doc-meta-primary">${escapeHtml(t('modules.document.docxPreviewPdf.previewErrorTitle'))}</div>
                <div class="doc-meta-secondary" id="docx-prev-error-msg"></div>
              </div>

              <div id="docx-prev-iframe-wrap" class="doc-iframe-wrap doc-iframe-wrap-tall" hidden>
                <iframe id="docx-prev-iframe" class="doc-isolated-iframe doc-isolated-iframe-tall" sandbox="" referrerpolicy="no-referrer" title="${t('modules.document.docxPreviewPdf.iframeTitle')}"></iframe>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function syncUi() {
    if (!rootEl) return;
    const badge = rootEl.querySelector('#docx-prev-state-badge');
    const metaBox = rootEl.querySelector('#docx-prev-meta');
    const fileNameEl = rootEl.querySelector('#docx-prev-file-name');
    const fileStatsEl = rootEl.querySelector('#docx-prev-file-stats');
    const progWrap = rootEl.querySelector('#docx-prev-progress-wrap');
    const progBar = rootEl.querySelector('#docx-prev-progressbar');
    const progFill = rootEl.querySelector('#docx-prev-progress-fill');
    const progText = rootEl.querySelector('#docx-prev-progress-text');
    const exportPdfBtn = rootEl.querySelector('#docx-prev-export-pdf-btn');
    const retryExportBtn = rootEl.querySelector('#docx-prev-retry-export-btn');
    const renderBtn = rootEl.querySelector('#docx-prev-render-btn');
    const cancelBtn = rootEl.querySelector('#docx-prev-cancel-btn');
    const printBtn = rootEl.querySelector('#docx-prev-print-btn');
    const clearBtn = rootEl.querySelector('#docx-prev-clear-btn');
    const feedbackEl = rootEl.querySelector('#docx-prev-feedback');
    const pageCountEl = rootEl.querySelector('#docx-prev-page-count');
    const toggleBtn = rootEl.querySelector('#docx-prev-toggle-btn');
    const previewBody = rootEl.querySelector('#docx-prev-body');
    const emptyEl = rootEl.querySelector('#docx-prev-empty');
    const loadingEl = rootEl.querySelector('#docx-prev-loading');
    const loadingMsgEl = rootEl.querySelector('#docx-prev-loading-msg');
    const errorBoxEl = rootEl.querySelector('#docx-prev-error');
    const errorMsgEl = rootEl.querySelector('#docx-prev-error-msg');
    const iframeWrap = rootEl.querySelector('#docx-prev-iframe-wrap');
    const iframe = rootEl.querySelector('#docx-prev-iframe');

    const isPreviewBusy = !state.isExportingPdf && (state.status === 'validating' || state.status === 'processing');
    const isBusy = isPreviewBusy || state.isExportingPdf;

    if (badge) {
      badge.textContent = getStateLabel(state.status);
      badge.className = `doc-state-pill doc-state-${state.status}`;
    }

    if (metaBox) {
      metaBox.hidden = !state.selectedFile;
      if (state.selectedFile) {
        if (fileNameEl) fileNameEl.textContent = state.selectedFile.name || 'document.docx';
        if (fileStatsEl) {
          fileStatsEl.textContent = state.preview
            ? t('modules.document.docxPreviewPdf.statsSummary', {
                size: formatBytes(state.preview.sourceSizeBytes),
                pages: state.preview.pageCount
              })
            : formatBytes(state.selectedFile.size || 0);
        }
      }
    }

    if (progWrap) {
      progWrap.hidden = !isBusy;
      if (progBar) progBar.setAttribute('aria-valuenow', String(state.progress));
      if (progFill) progFill.style.width = `${state.progress}%`;
      if (progText) progText.textContent = state.statusMessage;
    }

    if (exportPdfBtn) exportPdfBtn.disabled = !state.selectedFile || isBusy;
    if (retryExportBtn) {
      retryExportBtn.hidden = !(state.selectedFile && state.canRetryPdfExport);
      retryExportBtn.disabled = isBusy;
    }
    if (renderBtn) renderBtn.disabled = !state.selectedFile || isBusy;
    if (cancelBtn) cancelBtn.hidden = !isPreviewBusy;
    if (printBtn) printBtn.hidden = !state.preview || isBusy;
    if (clearBtn) clearBtn.disabled = (!state.selectedFile && !state.preview && !state.error) || isBusy;

    if (feedbackEl) {
      const parts = [];
      if (state.error) {
        parts.push(`<div class="doc-banner doc-banner-error" role="alert">${escapeHtml(state.error)}</div>`);
      }
      if (state.exportNotice) {
        parts.push(`<div class="doc-banner doc-banner-success" role="status">${escapeHtml(state.exportNotice)}</div>`);
      }
      if (state.warnings.length > 0) {
        parts.push(
          `<div class="doc-banner doc-banner-warning">${state.warnings.map((w) => `<div>• ${escapeHtml(w)}</div>`).join('')}</div>`
        );
      }
      feedbackEl.innerHTML = parts.join('');
    }

    if (pageCountEl) {
      pageCountEl.textContent = state.preview
        ? t('modules.document.docxPreviewPdf.pageCount', { pages: state.preview.pageCount })
        : '';
    }

    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', state.previewOpen ? 'true' : 'false');
      toggleBtn.textContent = state.previewOpen
        ? t('modules.document.docxPreviewPdf.closePreviewBtn')
        : t('modules.document.docxPreviewPdf.openPreviewBtn');
    }

    if (previewBody) {
      previewBody.hidden = !state.previewOpen;
    }

    const showIframe = (Boolean(state.preview) && !isPreviewBusy) || state.mountingPreview;
    const showLoading = isPreviewBusy && !state.mountingPreview;
    const showError = !isPreviewBusy && !showIframe && Boolean(state.error);
    const showEmpty = !isPreviewBusy && !showIframe && !showError;

    if (emptyEl) emptyEl.hidden = !showEmpty;
    if (loadingEl) {
      loadingEl.hidden = !showLoading;
      if (loadingMsgEl) loadingMsgEl.textContent = state.statusMessage || '';
    }
    if (errorBoxEl) {
      errorBoxEl.hidden = !showError;
      if (errorMsgEl) errorMsgEl.textContent = state.error || '';
    }
    if (iframeWrap) {
      iframeWrap.hidden = !showIframe;
    }

    if (iframe) {
      if (iframe.getAttribute?.('sandbox') !== '') {
        iframe.setAttribute('sandbox', '');
      }
      if (iframe.getAttribute?.('referrerpolicy') !== 'no-referrer') {
        iframe.setAttribute('referrerpolicy', 'no-referrer');
      }
      if (showIframe && state.preview) {
        if (iframe.dataset.token !== String(state.preview.token)) {
          iframe.srcdoc = state.preview.srcdoc;
          iframe.dataset.token = String(state.preview.token);
        }
      } else if (!state.preview && !state.mountingPreview) {
        if (iframe.srcdoc) {
          iframe.srcdoc = '';
        }
        if (iframe.dataset.token !== undefined) {
          delete iframe.dataset.token;
        }
      }
    }
  }

  function handleSelectFile(file) {
    if (!file) return;
    renderSeq += 1;
    cancelPendingMount();
    serviceInstance?.cancel?.();
    lastPdfExport = null;
    mobileExportManager.invalidateArtifact('f2_docx_to_pdf');
    state = {
      status: 'ready',
      progress: 0,
      statusMessage: '',
      selectedFile: file,
      preview: null,
      mountingPreview: false,
      previewOpen: true,
      isExportingPdf: false,
      canRetryPdfExport: false,
      exportNotice: '',
      warnings: [],
      error: null
    };
    syncUi();

    if (autoPreview) {
      return handleRender();
    }
    return undefined;
  }

  async function handleRender() {
    if (!state.selectedFile) return null;
    const targetFile = state.selectedFile;
    const seq = ++renderSeq;
    const isStale = () => seq !== renderSeq;
    cancelPendingMount();

    state = {
      ...state,
      status: 'validating',
      progress: 5,
      statusMessage: getStateLabel('validating'),
      preview: null,
      mountingPreview: false,
      previewOpen: true,
      exportNotice: '',
      warnings: [],
      error: null
    };
    syncUi();

    try {
      serviceInstance = await loadService();
      if (isStale()) return null;

      // DocxPreviewPanel is the sole owner of #docx-prev-iframe:
      // do not let docxPreviewService write srcdoc while the iframe container is hidden (0x0).
      serviceInstance.attachIframe?.(null);

      const preview = await serviceInstance.renderPreview(targetFile, {
        onProgress: ({ state: st, progress, message }) => {
          if (isStale()) return;
          // Hold preview_ready until the iframe is visible, laid out, and has fired its load event
          const mappedStatus = st === 'preview_ready' ? 'processing' : st;
          const mappedProgress = st === 'preview_ready' ? 95 : progress;
          state = { ...state, status: mappedStatus, progress: mappedProgress, statusMessage: message };
          syncUi();
        }
      });

      if (isStale()) return null;

      const iframe = rootEl?.querySelector?.('#docx-prev-iframe') || null;
      if (iframe) {
        // 1. Reveal iframe container FIRST so it obtains real non-zero layout dimensions before srcdoc load
        state = {
          ...state,
          status: 'processing',
          progress: 96,
          mountingPreview: true,
          previewOpen: true
        };
        syncUi();

        // 2. Yield one animation frame so the browser commits layout for #docx-prev-iframe-wrap
        await nextAnimationFrame();
        if (isStale()) return null;

        // 3. Assign sandbox + srcdoc ONCE and wait for the iframe load event before declaring preview_ready
        if (iframe.getAttribute?.('sandbox') !== '') {
          iframe.setAttribute('sandbox', '');
        }
        if (iframe.getAttribute?.('referrerpolicy') !== 'no-referrer') {
          iframe.setAttribute('referrerpolicy', 'no-referrer');
        }
        const loadPromise = waitForIframeLoad(iframe, isStale);
        iframe.dataset.token = String(preview.token);
        iframe.srcdoc = preview.srcdoc;
        const loaded = await loadPromise;
        if (!loaded || isStale()) return null;
      }

      state = {
        ...state,
        status: 'preview_ready',
        progress: 100,
        statusMessage: '',
        preview,
        mountingPreview: false,
        previewOpen: true,
        warnings: preview.warnings || [],
        error: null
      };
      syncUi();
      return preview;
    } catch (err) {
      if (isStale()) return null;
      state = {
        ...state,
        status: mapErrorToState(err?.code),
        progress: 0,
        statusMessage: '',
        preview: null,
        mountingPreview: false,
        error: err?.message || String(err)
      };
      syncUi();
      return null;
    }
  }

  function handleCancel() {
    renderSeq += 1;
    cancelPendingMount();
    serviceInstance?.cancel?.();
    state = {
      ...state,
      status: 'cancelled',
      progress: 0,
      statusMessage: '',
      preview: null,
      mountingPreview: false,
      isExportingPdf: false,
      error: null
    };
    syncUi();
  }

  function handleClear() {
    renderSeq += 1;
    cancelPendingMount();
    serviceInstance?.clear?.();
    lastPdfExport = null;
    mobileExportManager.invalidateArtifact('f2_docx_to_pdf');
    const input = rootEl?.querySelector?.('#docx-prev-file-input');
    if (input) input.value = '';
    state = {
      status: 'ready',
      progress: 0,
      statusMessage: '',
      selectedFile: null,
      preview: null,
      mountingPreview: false,
      previewOpen: true,
      isExportingPdf: false,
      canRetryPdfExport: false,
      exportNotice: '',
      warnings: [],
      error: null
    };
    syncUi();
  }

  function handleTogglePreview() {
    state = { ...state, previewOpen: !state.previewOpen };
    syncUi();
  }

  async function handleExportDeterministicPdf({ isRetry = false } = {}) {
    if (!state.selectedFile || state.isExportingPdf) return;
    const prevPreview = state.preview;
    const currentFile = state.selectedFile;
    const sourceName = currentFile.name || 'document.docx';
    const fingerprint = `${sourceName}:${currentFile.size || 0}`;

    const hasReusableBlob = Boolean(
      lastPdfExport &&
      lastPdfExport.fileRef === currentFile &&
      lastPdfExport.result?.pdfBlob &&
      typeof lastPdfExport.result.pdfBlob.size === 'number' &&
      lastPdfExport.result.pdfBlob.size > 0
    );

    const retryProducer = async () => {
      const pdfSvc = await loadPdfExportService();
      const freshRes = await pdfSvc.convertDocxToPdf({
        source: currentFile,
        sourceFileName: sourceName,
        autoDownload: false,
        onProgress: (pct, msg) => {
          state = { ...state, status: 'processing', progress: pct, statusMessage: msg };
          syncUi();
        }
      });
      lastPdfExport = { fileRef: currentFile, result: freshRes };
      return {
        blob: freshRes.pdfBlob,
        bytes: freshRes.pdfBytes,
        filename: freshRes.filename,
        format: 'pdf',
        sourceFingerprint: fingerprint
      };
    };

    mobileExportManager.registerRetryProducer('f2_docx_to_pdf', retryProducer, fingerprint);

    // Fast path: reuse valid existing PDF artifact synchronously with fresh user gesture!
    if (hasReusableBlob) {
      state = {
        ...state,
        isExportingPdf: true,
        error: null
      };
      syncUi();
      try {
        const cachedRes = lastPdfExport.result;
        const delivery = isRetry
          ? await mobileExportManager.retryExport({
              artifactKey: 'f2_docx_to_pdf',
              sourceFingerprint: fingerprint,
              retryProducer,
              throwOnError: true
            })
          : await mobileExportManager.deliverOrReuseArtifact({
              artifactKey: 'f2_docx_to_pdf',
              sourceFingerprint: fingerprint,
              retryProducer
            });
        const deliveryNote = delivery?.message ? ` — ${delivery.message}` : '';
        state = {
          ...state,
          isExportingPdf: false,
          canRetryPdfExport: !delivery?.saveConfirmed,
          status: prevPreview ? 'preview_ready' : 'ready',
          progress: 100,
          statusMessage: '',
          exportNotice: `${cachedRes.filename} (${cachedRes.pageCount} trang, ${formatBytes(cachedRes.size)})${deliveryNote}`,
          preview: prevPreview,
          error: delivery?.status === 'EXPORT_FAILED' ? (delivery.message || t('export.failed')) : null
        };
      } catch (err) {
        state = {
          ...state,
          isExportingPdf: false,
          canRetryPdfExport: true,
          status: mapErrorToState(err?.code),
          progress: 0,
          statusMessage: '',
          preview: prevPreview,
          error: err?.message || String(err)
        };
      }
      syncUi();
      return;
    }

    state = {
      ...state,
      isExportingPdf: true,
      status: 'processing',
      progress: 10,
      statusMessage: isRetry ? t('export.retrying') : 'Đang chuyển đổi DOCX sang PDF chuẩn (Track A)...',
      exportNotice: '',
      warnings: [],
      error: null
    };
    syncUi();

    try {
      const pdfSvc = await loadPdfExportService();
      const res = await pdfSvc.convertDocxToPdf({
        source: currentFile,
        sourceFileName: sourceName,
        autoDownload: true,
        onProgress: (pct, msg) => {
          state = { ...state, status: 'processing', progress: pct, statusMessage: msg };
          syncUi();
        }
      });
      if (res?.pdfBlob && typeof res.pdfBlob.size === 'number' && res.pdfBlob.size > 0) {
        lastPdfExport = { fileRef: currentFile, result: res };
      }
      const warnings = [];
      if (res.fontSubstitutions?.length > 0) {
        warnings.push(`Phông chữ thay thế cục bộ (SIL OFL Tiếng Việt): ${res.fontSubstitutions.map((f) => `${f.from} → ${f.to}`).join(', ')}`);
      }
      if (res.unsupportedFeatures?.length > 0) {
        warnings.push(`Thành phần OOXML chưa hỗ trợ ở Track A: ${res.unsupportedFeatures.join(', ')}`);
      }
      const deliveryNote = res.exportDelivery?.message ? ` — ${res.exportDelivery.message}` : '';
      state = {
        ...state,
        isExportingPdf: false,
        canRetryPdfExport: !res.exportDelivery?.saveConfirmed,
        status: prevPreview ? 'preview_ready' : 'ready',
        progress: 100,
        statusMessage: '',
        exportNotice: `${res.filename} (${res.pageCount} trang, ${formatBytes(res.size)})${deliveryNote}`,
        preview: prevPreview,
        warnings,
        error: null
      };
    } catch (err) {
      state = {
        ...state,
        isExportingPdf: false,
        canRetryPdfExport: true,
        status: mapErrorToState(err?.code),
        progress: 0,
        statusMessage: '',
        preview: prevPreview,
        error: err?.message || String(err)
      };
    }
    syncUi();
  }

  function handlePrint() {
    if (!state.preview || !serviceInstance) return;
    try {
      serviceInstance.printPreview(state.preview);
    } catch (err) {
      state = { ...state, status: mapErrorToState(err?.code), error: err?.message || String(err) };
      syncUi();
    }
  }

  function bindEvents(container) {
    clearListeners();
    rootEl = container?.querySelector?.('#docx-preview-panel') || container;
    if (!rootEl) return () => {};

    const dropzone = rootEl.querySelector('#docx-prev-dropzone');
    const fileInput = rootEl.querySelector('#docx-prev-file-input');
    const selectBtn = rootEl.querySelector('#docx-prev-select-btn');
    const exportPdfBtn = rootEl.querySelector('#docx-prev-export-pdf-btn');
    const retryExportBtn = rootEl.querySelector('#docx-prev-retry-export-btn');
    const renderBtn = rootEl.querySelector('#docx-prev-render-btn');
    const cancelBtn = rootEl.querySelector('#docx-prev-cancel-btn');
    const printBtn = rootEl.querySelector('#docx-prev-print-btn');
    const clearBtn = rootEl.querySelector('#docx-prev-clear-btn');
    const toggleBtn = rootEl.querySelector('#docx-prev-toggle-btn');

    // Prevent synthetic fileInput.click() from bubbling to dropzone and opening picker twice
    on(fileInput, 'click', (e) => { e.stopPropagation(); });
    on(selectBtn, 'click', (e) => { e.stopPropagation(); fileInput?.click(); });
    on(dropzone, 'click', (e) => {
      if (e.target === fileInput || e.target?.closest?.('#docx-prev-select-btn')) return;
      fileInput?.click();
    });
    on(dropzone, 'keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput?.click(); }
    });
    on(dropzone, 'dragover', (e) => { e.preventDefault(); dropzone.classList.add('is-dragover'); });
    on(dropzone, 'dragleave', () => dropzone.classList.remove('is-dragover'));
    on(dropzone, 'drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      const f = e.dataTransfer?.files?.[0];
      if (f) handleSelectFile(f);
    });
    on(fileInput, 'change', (e) => {
      const f = e.target?.files?.[0];
      // Reset input value so re-selecting the same file always triggers change
      try { e.target.value = ''; } catch {}
      if (f) handleSelectFile(f);
    });
    on(exportPdfBtn, 'click', () => handleExportDeterministicPdf({ isRetry: false }));
    on(retryExportBtn, 'click', () => handleExportDeterministicPdf({ isRetry: true }));
    on(renderBtn, 'click', () => handleRender());
    on(cancelBtn, 'click', () => handleCancel());
    on(printBtn, 'click', () => handlePrint());
    on(clearBtn, 'click', () => handleClear());
    on(toggleBtn, 'click', () => handleTogglePreview());

    syncUi();
    return () => clearListeners();
  }

  function unmount() {
    renderSeq += 1;
    cancelPendingMount();
    clearListeners();
    serviceInstance?.clear?.();
    lastPdfExport = null;
    mobileExportManager.invalidateArtifact('f2_docx_to_pdf');
    rootEl = null;
  }

  return {
    renderHtml,
    bindEvents,
    unmount,
    getUiState: () => ({ ...state })
  };
}
