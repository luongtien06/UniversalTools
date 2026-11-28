/**
 * Universal Tools - PDF Scan OCR Panel (WP-2.3.5 Gate 4)
 * Strictly lazy-loads ocrPdfWorkflowService.js on user action.
 * Zero static imports of workflow services, PDF.js, OcrEngineService, or Tesseract.js.
 * Renders all OCR output strictly via .value / .textContent (never innerHTML).
 */

import { t } from '../../../i18n/index.js';
import { shouldShowInlineRetry } from '../../../shared/export/mobileExportManager.js';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function mapStatusKey(state) {
  switch (state) {
    case 'validating': return 'modules.ocr.common.statusValidating';
    case 'ready': return 'modules.ocr.common.statusReady';
    case 'processing': return 'modules.ocr.common.statusProcessing';
    case 'cancelling': return 'modules.ocr.common.statusCancelling';
    case 'completed': return 'modules.ocr.common.statusCompleted';
    case 'completed_with_warnings': return 'modules.ocr.common.statusCompletedWarnings';
    case 'partial': return 'modules.ocr.common.statusPartial';
    case 'cancelled': return 'modules.ocr.common.statusCancelled';
    case 'failed': return 'modules.ocr.common.statusFailed';
    default: return 'modules.ocr.common.statusIdle';
  }
}

function mapPageStatusKey(status) {
  if (status === 'completed') return 'modules.ocr.pdf.pageStatusCompleted';
  if (status === 'failed') return 'modules.ocr.pdf.pageStatusFailed';
  return 'modules.ocr.pdf.pageStatusCancelled';
}

export function createPdfPanelController(options = {}) {
  const loadService = options.loadService || (async () => {
    const mod = await import('../workflows/ocrPdfWorkflowService.js');
    return mod.ocrPdfWorkflowService;
  });

  const uiState = {
    service: null,
    workflowState: 'idle',
    language: 'vie',
    pageRange: 'all',
    pdfMeta: null,
    progressPct: 0,
    progressMsg: '',
    currentPageIndex: 0,
    totalSelectedPages: 0,
    livePages: [],
    result: null,
    errorMsg: '',
    warningMsg: '',
    copied: false,
    lastExportKind: null,
    canRetryExport: false
  };

  let activeMountToken = 0;
  let activeRoot = null;
  let activeCleanup = null;

  async function ensureService() {
    if (!uiState.service) {
      uiState.service = await loadService();
    }
    return uiState.service;
  }

  function renderHtml(hidden = true) {
    return `
      <section
        id="ocr-panel-pdf"
        class="ocr-panel"
        role="tabpanel"
        aria-labelledby="ocr-tab-pdf"
        ${hidden ? 'hidden' : ''}
      >
        <div class="ocr-card">
          <h2 class="ocr-panel-title">${t('modules.ocr.pdf.title')}</h2>
          <p class="ocr-panel-desc">${t('modules.ocr.pdf.desc')}</p>

          <div
            id="ocr-pdf-dropzone"
            class="ocr-dropzone"
            role="button"
            tabindex="0"
            aria-label="${t('modules.ocr.pdf.dropzoneLabel')}"
          >
            <p class="ocr-dropzone-label">${t('modules.ocr.pdf.dropzoneLabel')}</p>
            <p class="ocr-dropzone-hint">${t('modules.ocr.pdf.dropzoneHint')}</p>
            <button type="button" id="ocr-pdf-select-btn" class="ocr-btn">
              ${t('modules.ocr.pdf.selectFileBtn')}
            </button>
            <input
              id="ocr-pdf-file-input"
              class="ocr-file-input"
              type="file"
              accept="application/pdf,.pdf"
              aria-label="${t('modules.ocr.pdf.selectFileBtn')}"
            />
          </div>

          <div id="ocr-pdf-meta-row" class="ocr-preview-row" hidden>
            <div class="ocr-meta-text">
              <div id="ocr-pdf-file-info" class="ocr-meta-primary"></div>
              <div id="ocr-pdf-pages-info"></div>
              <div id="ocr-pdf-policy-info"></div>
            </div>
          </div>

          <div class="ocr-controls-grid">
            <div class="ocr-field">
              <label for="ocr-pdf-lang" class="ocr-label">${t('modules.ocr.common.languageLabel')}</label>
              <select id="ocr-pdf-lang" class="ocr-select">
                <option value="vie" ${uiState.language === 'vie' ? 'selected' : ''}>${t('modules.ocr.common.langVie')}</option>
                <option value="eng" ${uiState.language === 'eng' ? 'selected' : ''}>${t('modules.ocr.common.langEng')}</option>
              </select>
            </div>
            <div class="ocr-field">
              <label for="ocr-pdf-range" class="ocr-label">${t('modules.ocr.pdf.pageRangeLabel')}</label>
              <input
                id="ocr-pdf-range"
                class="ocr-input"
                type="text"
                value="${uiState.pageRange}"
                placeholder="${t('modules.ocr.pdf.pageRangePlaceholder')}"
              />
            </div>
          </div>

          <div class="ocr-actions">
            <button type="button" id="ocr-pdf-start-btn" class="ocr-btn ocr-btn-primary" disabled>
              ${t('modules.ocr.common.startBtn')}
            </button>
            <button type="button" id="ocr-pdf-cancel-btn" class="ocr-btn ocr-btn-danger" hidden>
              ${t('modules.ocr.common.cancelBtn')}
            </button>
            <button type="button" id="ocr-pdf-retry-btn" class="ocr-btn" hidden>
              ${t('modules.ocr.pdf.retryPartialBtn')}
            </button>
            <button type="button" id="ocr-pdf-clear-btn" class="ocr-btn" hidden>
              ${t('modules.ocr.common.clearBtn')}
            </button>
          </div>
        </div>

        <div class="ocr-status-box" aria-live="polite">
          <div class="ocr-status-header">
            <span id="ocr-pdf-status-text">${t(mapStatusKey(uiState.workflowState))}</span>
            <span id="ocr-pdf-progress-pct">${uiState.progressPct}%</span>
          </div>
          <div class="ocr-progress-track" role="progressbar" aria-label="${t('modules.ocr.common.progressLabel')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${uiState.progressPct}" id="ocr-pdf-progress-track">
            <div id="ocr-pdf-progress-bar" class="ocr-progress-bar" style="width: ${uiState.progressPct}%;"></div>
          </div>
          <div id="ocr-pdf-page-counter" class="ocr-meta-text"></div>
          <div id="ocr-pdf-progress-msg" class="ocr-meta-text"></div>
        </div>

        <div id="ocr-pdf-error-banner" class="ocr-banner ocr-banner-error" role="alert" hidden></div>
        <div id="ocr-pdf-partial-banner" class="ocr-banner ocr-banner-warning" role="status" hidden></div>

        <div id="ocr-pdf-pages-card" class="ocr-card" hidden>
          <h3 class="ocr-panel-title">${t('modules.ocr.pdf.pageListTitle')}</h3>
          <ul id="ocr-pdf-page-list" class="ocr-page-list"></ul>
        </div>

        <div id="ocr-pdf-result-card" class="ocr-card" hidden>
          <div class="ocr-status-header" style="margin-bottom: 0.65rem;">
            <label for="ocr-pdf-result-text" class="ocr-panel-title" style="margin-bottom: 0;">${t('modules.ocr.common.resultTitle')}</label>
          </div>
          <textarea
            id="ocr-pdf-result-text"
            class="ocr-textarea"
            readonly
            placeholder="${t('modules.ocr.common.resultPlaceholder')}"
          ></textarea>
          <div class="ocr-actions">
            <button type="button" id="ocr-pdf-copy-btn" class="ocr-btn">
              ${t('modules.ocr.common.copyBtn')}
            </button>
            <button type="button" id="ocr-pdf-export-docx-btn" class="ocr-btn ocr-btn-primary">
              ${t('modules.ocr.common.exportDocxBtn')}
            </button>
            <button type="button" id="ocr-pdf-export-pdf-btn" class="ocr-btn">
              ${t('modules.ocr.common.exportPdfBtn')}
            </button>
            <button type="button" id="ocr-pdf-export-btn" class="ocr-btn">
              ${t('modules.ocr.common.exportTxtBtn')}
            </button>
            <button type="button" id="ocr-pdf-export-retry-btn" class="ocr-btn" hidden>
              ${t('export.retryBtn')}
            </button>
          </div>
        </div>
      </section>
    `;
  }

  function syncDom(mountToken) {
    if (!activeRoot || mountToken !== activeMountToken) return;
    const q = (sel) => activeRoot.querySelector(sel);

    const metaRow = q('#ocr-pdf-meta-row');
    const fileInfoEl = q('#ocr-pdf-file-info');
    const pagesInfoEl = q('#ocr-pdf-pages-info');
    const policyInfoEl = q('#ocr-pdf-policy-info');
    const langSelect = q('#ocr-pdf-lang');
    const rangeInput = q('#ocr-pdf-range');
    const startBtn = q('#ocr-pdf-start-btn');
    const cancelBtn = q('#ocr-pdf-cancel-btn');
    const retryBtn = q('#ocr-pdf-retry-btn');
    const clearBtn = q('#ocr-pdf-clear-btn');
    const statusText = q('#ocr-pdf-status-text');
    const progressPct = q('#ocr-pdf-progress-pct');
    const progressTrack = q('#ocr-pdf-progress-track');
    const progressBar = q('#ocr-pdf-progress-bar');
    const pageCounter = q('#ocr-pdf-page-counter');
    const progressMsg = q('#ocr-pdf-progress-msg');
    const errBanner = q('#ocr-pdf-error-banner');
    const partialBanner = q('#ocr-pdf-partial-banner');
    const pagesCard = q('#ocr-pdf-pages-card');
    const pageList = q('#ocr-pdf-page-list');
    const resultCard = q('#ocr-pdf-result-card');
    const resultTextarea = q('#ocr-pdf-result-text');
    const copyBtn = q('#ocr-pdf-copy-btn');
    const exportBtn = q('#ocr-pdf-export-btn');
    const exportDocxBtn = q('#ocr-pdf-export-docx-btn');
    const exportPdfBtn = q('#ocr-pdf-export-pdf-btn');
    const exportRetryBtn = q('#ocr-pdf-export-retry-btn');

    const isBusy = uiState.workflowState === 'validating' || uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling';
    const hasPdf = Boolean(uiState.pdfMeta);
    const pagesToDisplay = uiState.result?.pages || uiState.livePages;
    const canExport = Boolean(uiState.result && uiState.result.completedPages > 0);
    const canRetry = hasPdf && (
      uiState.workflowState === 'failed' ||
      uiState.workflowState === 'cancelled' ||
      uiState.workflowState === 'partial'
    );

    if (langSelect) {
      langSelect.value = uiState.language;
      langSelect.disabled = isBusy;
    }
    if (rangeInput) {
      rangeInput.value = uiState.pageRange;
      rangeInput.disabled = isBusy;
    }

    if (metaRow) {
      metaRow.hidden = !hasPdf;
      if (hasPdf) {
        if (fileInfoEl) {
          fileInfoEl.textContent = uiState.pdfMeta.fileName || 'document.pdf';
        }
        if (pagesInfoEl) {
          pagesInfoEl.textContent = t('modules.ocr.pdf.metaPages', {
            pages: uiState.pdfMeta.totalPages,
            size: formatBytes(uiState.pdfMeta.sizeBytes)
          });
        }
        if (policyInfoEl) {
          policyInfoEl.textContent = t('modules.ocr.pdf.policyInfo', {
            dpi: uiState.pdfMeta.defaultDpi,
            mp: (uiState.pdfMeta.effectiveMaxPixels / 1e6).toFixed(1)
          });
        }
      }
    }

    const selectBtn = q('#ocr-pdf-select-btn');
    if (selectBtn) selectBtn.disabled = isBusy;
    if (startBtn) startBtn.disabled = !hasPdf || isBusy;
    if (cancelBtn) cancelBtn.hidden = uiState.workflowState !== 'processing';
    if (retryBtn) retryBtn.hidden = !canRetry;
    if (clearBtn) clearBtn.hidden = !(hasPdf || uiState.result || uiState.errorMsg);

    if (statusText) statusText.textContent = t(mapStatusKey(uiState.workflowState));
    if (progressPct) progressPct.textContent = `${uiState.progressPct}%`;
    if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(uiState.progressPct));
    if (progressBar) progressBar.style.width = `${uiState.progressPct}%`;
    if (pageCounter) {
      pageCounter.textContent = uiState.totalSelectedPages > 0
        ? t('modules.ocr.pdf.progressPage', {
            current: uiState.currentPageIndex,
            total: uiState.totalSelectedPages
          })
        : '';
    }
    if (progressMsg) progressMsg.textContent = uiState.progressMsg;

    if (errBanner) {
      errBanner.hidden = !uiState.errorMsg;
      errBanner.textContent = uiState.errorMsg;
    }

    if (partialBanner) {
      const showPartial = Boolean(uiState.result?.partial);
      partialBanner.hidden = !showPartial;
      if (showPartial) {
        partialBanner.textContent = t('modules.ocr.pdf.partialBanner', {
          completed: uiState.result.completedPages,
          total: uiState.result.selectedPages.length
        });
      }
    }

    if (pagesCard && pageList) {
      pagesCard.hidden = pagesToDisplay.length === 0;
      pageList.textContent = '';
      for (const p of pagesToDisplay) {
        const li = activeRoot.ownerDocument.createElement('li');
        li.className = 'ocr-page-item';
        const labelSpan = activeRoot.ownerDocument.createElement('span');
        labelSpan.textContent = t('modules.ocr.pdf.pageNumberLabel', { page: p.pageNumber });
        const badgeSpan = activeRoot.ownerDocument.createElement('span');
        badgeSpan.className = 'ocr-page-badge';
        badgeSpan.setAttribute('data-status', p.status);
        badgeSpan.textContent = t(mapPageStatusKey(p.status));
        li.appendChild(labelSpan);
        li.appendChild(badgeSpan);
        pageList.appendChild(li);
      }
    }

    if (resultCard) {
      resultCard.hidden = !uiState.result;
      if (uiState.result && resultTextarea) {
        resultTextarea.value = uiState.result.combinedText || '';
      }
    }

    if (exportBtn) {
      exportBtn.disabled = !canExport;
    }

    if (exportDocxBtn) {
      exportDocxBtn.disabled = !canExport;
    }

    if (exportPdfBtn) {
      exportPdfBtn.disabled = !canExport;
    }

    if (exportRetryBtn) {
      exportRetryBtn.hidden = !(canExport && uiState.lastExportKind && uiState.canRetryExport);
      exportRetryBtn.disabled = !canExport || isBusy;
    }

    if (copyBtn) {
      copyBtn.disabled = !canExport;
      copyBtn.textContent = uiState.copied
        ? t('modules.ocr.common.copiedBtn')
        : t('modules.ocr.common.copyBtn');
    }
  }

  async function handlePdfSelection(file, mountToken) {
    if (!file) return;
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    uiState.copied = false;

    const svc = await ensureService();
    try {
      const meta = await svc.inspectPdfForOcr(file, {
        onStateChange: (nextState) => {
          uiState.workflowState = nextState;
          syncDom(mountToken);
        }
      });
      uiState.pdfMeta = meta;
      uiState.result = null;
      uiState.livePages = [];
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.currentPageIndex = 0;
      uiState.totalSelectedPages = meta.selectedCount || meta.totalPages;
      syncDom(mountToken);
    } catch (err) {
      uiState.errorMsg = err?.message || String(err);
      syncDom(mountToken);
    }
  }

  async function handleStartOrRetry(isRetry, mountToken) {
    if (uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling') {
      return;
    }
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    uiState.copied = false;
    uiState.progressPct = 0;
    uiState.progressMsg = '';
    uiState.livePages = [];
    syncDom(mountToken);

    const svc = await ensureService();
    const runOpts = {
      languages: uiState.language,
      pageRange: isRetry ? undefined : (uiState.pageRange || 'all'),
      onStateChange: (nextState) => {
        uiState.workflowState = nextState;
        syncDom(mountToken);
      },
      onTaskCreated: (info) => {
        uiState.totalSelectedPages = info.selectedPages?.length || 0;
        uiState.currentPageIndex = 0;
        syncDom(mountToken);
      },
      onProgress: (ev) => {
        const pct = typeof ev?.percent === 'number'
          ? ev.percent
          : Math.round((ev?.progress || 0) * 100);
        uiState.progressPct = Math.max(uiState.progressPct, Math.min(100, pct));
        uiState.progressMsg = ev?.message || '';
        if (typeof ev?.pageIndex === 'number') {
          uiState.currentPageIndex = ev.pageIndex;
        }
        if (typeof ev?.totalSelected === 'number') {
          uiState.totalSelectedPages = ev.totalSelected;
        }
        syncDom(mountToken);
      },
      onPageComplete: (pageRes) => {
        uiState.livePages.push(pageRes);
        syncDom(mountToken);
      }
    };

    try {
      const res = isRetry
        ? await svc.retryPdfOcr(runOpts)
        : await svc.runPdfOcr(null, runOpts);

      uiState.result = res;
      uiState.progressPct = res.cancelled ? uiState.progressPct : 100;
      syncDom(mountToken);
    } catch (err) {
      uiState.errorMsg = err?.message || String(err);
      syncDom(mountToken);
    }
  }

  function bindEvents(root) {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    activeMountToken += 1;
    const mountToken = activeMountToken;
    activeRoot = root;

    const ac = new AbortController();
    const { signal } = ac;
    const q = (sel) => root.querySelector(sel);

    const dropzone = q('#ocr-pdf-dropzone');
    const selectBtn = q('#ocr-pdf-select-btn');
    const fileInput = q('#ocr-pdf-file-input');
    const langSelect = q('#ocr-pdf-lang');
    const rangeInput = q('#ocr-pdf-range');
    const startBtn = q('#ocr-pdf-start-btn');
    const cancelBtn = q('#ocr-pdf-cancel-btn');
    const retryBtn = q('#ocr-pdf-retry-btn');
    const clearBtn = q('#ocr-pdf-clear-btn');
    const copyBtn = q('#ocr-pdf-copy-btn');
    const exportBtn = q('#ocr-pdf-export-btn');
    const exportDocxBtn = q('#ocr-pdf-export-docx-btn');
    const exportPdfBtn = q('#ocr-pdf-export-pdf-btn');
    const exportRetryBtn = q('#ocr-pdf-export-retry-btn');

    const openFilePicker = () => {
      const isBusy = uiState.workflowState === 'validating' || uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling';
      if (isBusy || !fileInput) return;
      fileInput.click();
    };

    // Prevent synthetic fileInput.click() from bubbling back up to dropzone and re-triggering click
    fileInput?.addEventListener('click', (e) => {
      e.stopPropagation();
    }, { signal });

    selectBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      openFilePicker();
    }, { signal });

    dropzone?.addEventListener('click', (e) => {
      if (e.target === fileInput || e.target?.closest?.('#ocr-pdf-select-btn')) return;
      openFilePicker();
    }, { signal });

    dropzone?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openFilePicker();
      }
    }, { signal });

    dropzone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    }, { signal });

    dropzone?.addEventListener('dragleave', () => {
      dropzone.classList.remove('is-dragover');
    }, { signal });

    dropzone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) handlePdfSelection(file, mountToken);
    }, { signal });

    fileInput?.addEventListener('change', (e) => {
      const file = e.target?.files?.[0];
      // Reset input value so selecting the same PDF twice always dispatches change
      try { e.target.value = ''; } catch {}
      if (file) handlePdfSelection(file, mountToken);
    }, { signal });

    langSelect?.addEventListener('change', (e) => {
      const val = e.target?.value;
      if (val === 'vie' || val === 'eng') {
        uiState.language = val;
      }
    }, { signal });

    rangeInput?.addEventListener('input', (e) => {
      uiState.pageRange = e.target?.value || '';
    }, { signal });

    startBtn?.addEventListener('click', () => handleStartOrRetry(false, mountToken), { signal });
    retryBtn?.addEventListener('click', () => handleStartOrRetry(true, mountToken), { signal });

    cancelBtn?.addEventListener('click', async () => {
      if (!uiState.service) return;
      await uiState.service.cancelPdfOcr(null, (nextState) => {
        uiState.workflowState = nextState;
        syncDom(mountToken);
      });
    }, { signal });

    clearBtn?.addEventListener('click', async () => {
      if (uiState.service) {
        await uiState.service.clear((nextState) => {
          uiState.workflowState = nextState;
        });
      }
      uiState.workflowState = 'idle';
      uiState.pdfMeta = null;
      uiState.result = null;
      uiState.livePages = [];
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.currentPageIndex = 0;
      uiState.totalSelectedPages = 0;
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.copied = false;
      if (fileInput) fileInput.value = '';
      syncDom(mountToken);
    }, { signal });

    copyBtn?.addEventListener('click', async () => {
      const textToCopy = resultTextarea?.value ?? uiState.result?.combinedText ?? '';
      if (!textToCopy) return;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(textToCopy.normalize('NFC'));
        }
        uiState.copied = true;
        syncDom(mountToken);
      } catch {
        uiState.errorMsg = t('modules.ocr.common.copyFailed');
        syncDom(mountToken);
      }
    }, { signal });

    const runPdfResultExport = async (kind) => {
      if (!uiState.result) return;
      const activeBtn = kind === 'docx' ? exportDocxBtn : (kind === 'pdf' ? exportPdfBtn : exportBtn);
      if (activeBtn?.disabled) return;
      if (activeBtn) activeBtn.disabled = true;
      if (exportRetryBtn) exportRetryBtn.disabled = true;
      uiState.lastExportKind = kind;
      uiState.errorMsg = '';
      uiState.progressMsg = t('export.preparing');
      syncDom(mountToken);
      const svc = await ensureService();
      try {
        if (kind === 'docx') {
          const res = await svc.exportResultAsDocx(uiState.result);
          uiState.canRetryExport = shouldShowInlineRetry(res?.exportDelivery);
          uiState.progressMsg = res?.exportDelivery?.message || t('export.ready');
        } else if (kind === 'pdf') {
          const res = await svc.exportResultAsPdf(uiState.result, { mode: 'text' });
          uiState.canRetryExport = shouldShowInlineRetry(res?.exportDelivery);
          uiState.progressMsg = res?.exportDelivery?.message || t('export.ready');
        } else {
          const res = svc.exportResultAsTxt(uiState.result);
          const delivery = res?.exportDeliveryPromise ? await res.exportDeliveryPromise : res?.exportDelivery;
          uiState.canRetryExport = shouldShowInlineRetry(delivery);
          uiState.progressMsg = delivery?.message || t('modules.ocr.common.exportSuccess');
        }
        syncDom(mountToken);
      } catch (err) {
        uiState.canRetryExport = true;
        uiState.errorMsg = err?.message || String(err);
        syncDom(mountToken);
      } finally {
        if (activeBtn) activeBtn.disabled = false;
        if (exportRetryBtn) exportRetryBtn.disabled = false;
      }
    };

    exportBtn?.addEventListener('click', () => runPdfResultExport('txt'), { signal });
    exportDocxBtn?.addEventListener('click', () => runPdfResultExport('docx'), { signal });
    exportPdfBtn?.addEventListener('click', () => runPdfResultExport('pdf'), { signal });
    exportRetryBtn?.addEventListener('click', () => runPdfResultExport(uiState.lastExportKind || 'docx'), { signal });

    activeCleanup = () => {
      ac.abort();
      activeMountToken += 1;
      activeRoot = null;
    };

    syncDom(mountToken);
    return activeCleanup;
  }

  function unmount() {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
  }

  return {
    renderHtml,
    bindEvents,
    unmount,
    getUiState: () => ({ ...uiState })
  };
}
