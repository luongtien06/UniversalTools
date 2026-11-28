/**
 * Universal Tools - PDF Studio View (F1 PDF->Word, F3 PDF/Scan->Excel, PDF Viewer)
 * Production-clean UI without development test fixture buttons or milestone badges.
 */

import { t } from '../../i18n/index.js';
import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager, shouldShowInlineRetry } from '../../shared/export/mobileExportManager.js';
import { errorHandler } from '../../core/ErrorHandler.js';
import { PdfViewer } from '../../components/PdfViewer.js';
import { loadPdfDocument } from './pdfEngine.js';
import { docxConversionService } from '../pdf-convert/word/docxConversionService.js';
import { excelConversionService } from '../pdf-convert/excel/excelConversionService.js';

let activeTool = 'viewer';
let activeViewer = null;

const state = {
  // PDF to Word state (F1)
  wordFile: null, // { name, size, pageCount, buffer }
  wordPageRange: 'all',
  isConvertingWord: false,
  activeWordTaskId: null,
  wordResult: null,

  // PDF to Excel state (F3)
  excelFile: null, // { name, size, pageCount, buffer }
  excelPageRange: 'all',
  isConvertingExcel: false,
  activeExcelTaskId: null,
  excelResult: null,

  // Unified preview visibility state (single source of truth across F1/F3/Viewer)
  previewOpen: false,

  lastResult: null
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function syncToolFromHash() {
  if (typeof window === 'undefined' || !window.location?.hash) return;
  const queryIdx = window.location.hash.indexOf('?');
  if (queryIdx === -1) return;
  const params = new URLSearchParams(window.location.hash.slice(queryIdx + 1));
  const tool = params.get('tool');
  if (tool === 'viewer' || tool === 'to-word' || tool === 'to-excel') {
    activeTool = tool;
  }
}

export function renderPdfView() {
  syncToolFromHash();
  return `
    <div class="page-container pdf-studio-page">
      <header class="page-header">
        <div>
          <h1 class="page-title">${t('modules.pdf.title')}</h1>
          <p class="page-subtitle">${t('modules.pdf.desc')}</p>
        </div>
      </header>

      <!-- Navigation Tabs between PDF Tools -->
      <div class="pdf-tool-nav" id="pdf-tool-tabs" role="tablist" aria-label="${t('modules.pdf.title')}">
        <button
          type="button"
          role="tab"
          aria-selected="${activeTool === 'viewer' ? 'true' : 'false'}"
          class="pdf-tool-tab ${activeTool === 'viewer' ? 'active' : ''}"
          data-tool="viewer"
        >
          ${t('modules.pdf.viewerTab')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${activeTool === 'to-word' ? 'true' : 'false'}"
          class="pdf-tool-tab ${activeTool === 'to-word' ? 'active' : ''}"
          data-tool="to-word"
        >
          ${t('modules.pdf.toWord.tab')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${activeTool === 'to-excel' ? 'true' : 'false'}"
          class="pdf-tool-tab ${activeTool === 'to-excel' ? 'active' : ''}"
          data-tool="to-excel"
        >
          ${t('modules.pdf.toExcel.tab')}
        </button>
      </div>

      <!-- Active Tool Stage -->
      <div id="pdf-tool-content">
        ${renderActiveToolContent()}
      </div>

      <!-- PDF Viewer Stage for Previews -->
      <div id="pdf-viewer-stage" class="pdf-viewer-stage" style="display: none;">
        <div class="pdf-viewer-stage-head">
          <h3 class="card-heading" id="viewer-stage-title">${t('modules.pdf.previewStageTitle')}</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-close-preview-top">
            ${t('modules.pdf.closePreviewBtn')}
          </button>
        </div>
        <div id="pdf-viewer-mount" class="pdf-viewer-mount"></div>
      </div>
    </div>
  `;
}

function renderActiveToolContent() {
  switch (activeTool) {
    case 'to-word':
      return renderToWordTool();
    case 'to-excel':
      return renderToExcelTool();
    case 'viewer':
    default:
      return renderViewerTool();
  }
}

/* ================= 1. Viewer Tool ================= */
function renderViewerTool() {
  return `
    <div class="dropzone" id="viewer-dropzone" role="button" tabindex="0" aria-label="${t('modules.pdf.viewerTitle')}">
      <div class="dropzone-emoji" aria-hidden="true">📄</div>
      <h2 class="dropzone-title">${t('modules.pdf.viewerTitle')}</h2>
      <p class="dropzone-hint">${t('modules.pdf.viewerDesc')}</p>
      <input type="file" id="viewer-file-input" accept="application/pdf,.pdf" style="display: none;" />
      <button type="button" class="btn btn-primary" id="btn-select-viewer-file">
        ${t('modules.pdf.viewerSelectBtn')}
      </button>
    </div>
  `;
}

/* ================= 2. PDF to Word Tool (F1) ================= */
function renderToWordTool() {
  const file = state.wordFile;
  const isConverting = state.isConvertingWord;

  return `
    <div class="card card-flat">
      <h2 class="card-heading">${t('modules.pdf.toWord.title')}</h2>
      <p class="card-subdesc">${t('modules.pdf.toWord.desc')}</p>

      <div class="dropzone dropzone-compact" id="to-word-dropzone" role="button" tabindex="0" aria-label="${t('modules.pdf.toWord.selectPdf')}">
        <div class="dropzone-title">
          ${file
            ? escapeHtml(t('modules.pdf.toWord.fileSelected', {
                name: file.name,
                size: `${(file.size / 1024).toFixed(1)} KB`,
                pages: file.pageCount
              }))
            : t('modules.pdf.toWord.selectPdf')}
        </div>
        <p class="dropzone-hint">
          ${file ? t('modules.pdf.toWord.changeFileHint') : t('modules.pdf.toWord.selectFileHint')}
        </p>
        <input type="file" id="to-word-file-input" accept="application/pdf,.pdf" style="display: none;" />
      </div>

      ${file ? `
        <div class="config-panel">
          <h3 class="config-panel-title">${t('modules.pdf.toWord.configTitle')}</h3>

          <div class="form-grid">
            <div class="form-field">
              <label for="to-word-range-input" class="form-label">${t('modules.pdf.toWord.pageRange')}</label>
              <input
                type="text"
                id="to-word-range-input"
                class="input"
                value="${escapeHtml(state.wordPageRange)}"
                placeholder="${escapeHtml(t('modules.pdf.toWord.pageRangePlaceholder'))}"
              />
              <span class="field-hint">${t('modules.pdf.toWord.rangeHint')}</span>
            </div>
          </div>

          <div class="action-bar">
            <button type="button" class="btn btn-primary" id="btn-run-to-word" ${isConverting ? 'disabled' : ''}>
              ${t('modules.pdf.toWord.convertBtn')}
            </button>
            ${isConverting ? `
              <button type="button" class="btn btn-danger-outline" id="btn-cancel-to-word">
                ${t('modules.pdf.toWord.cancelBtn')}
              </button>
            ` : ''}
            <button type="button" class="btn btn-secondary" id="btn-preview-word-pdf" ${state.previewOpen ? 'hidden' : ''}>
              ${t('modules.pdf.toWord.previewPdf')}
            </button>
            <button type="button" class="btn btn-tertiary" id="btn-change-word-file">
              ${t('modules.pdf.toWord.changeFile')}
            </button>
          </div>
        </div>
      ` : `
        <p class="empty-state-text">${t('modules.pdf.toWord.noFileSelected')}</p>
      `}

      <div id="to-word-status-container" aria-live="polite"></div>
    </div>
  `;
}

/* ================= 3. PDF / Scan to Excel Tool (F3) ================= */
function renderToExcelTool() {
  const file = state.excelFile;
  const isConverting = state.isConvertingExcel;

  return `
    <div class="card card-flat">
      <h2 class="card-heading">${t('modules.pdf.toExcel.title')}</h2>
      <p class="card-subdesc">${t('modules.pdf.toExcel.desc')}</p>

      <div class="dropzone dropzone-compact" id="to-excel-dropzone" role="button" tabindex="0" aria-label="${t('modules.pdf.toExcel.selectPdf')}">
        <div class="dropzone-title">
          ${file
            ? escapeHtml(t('modules.pdf.toExcel.fileSelected', {
                name: file.name,
                size: `${(file.size / 1024).toFixed(1)} KB`,
                pages: file.pageCount
              }))
            : t('modules.pdf.toExcel.selectPdf')}
        </div>
        <p class="dropzone-hint">
          ${file ? t('modules.pdf.toExcel.changeFileHint') : t('modules.pdf.toExcel.selectFileHint')}
        </p>
        <input type="file" id="to-excel-file-input" accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" style="display: none;" />
      </div>

      ${file ? `
        <div class="config-panel">
          <h3 class="config-panel-title">${t('modules.pdf.toExcel.configTitle')}</h3>

          <div class="form-grid">
            <div class="form-field">
              <label for="to-excel-range-input" class="form-label">${t('modules.pdf.toExcel.pageRange')}</label>
              <input
                type="text"
                id="to-excel-range-input"
                class="input"
                value="${escapeHtml(state.excelPageRange)}"
                placeholder="${escapeHtml(t('modules.pdf.toExcel.pageRangePlaceholder'))}"
              />
              <span class="field-hint">${t('modules.pdf.toExcel.rangeHint')}</span>
            </div>
          </div>

          <div class="action-bar">
            <button type="button" class="btn btn-primary" id="btn-run-to-excel" ${isConverting ? 'disabled' : ''}>
              ${t('modules.pdf.toExcel.convertBtn')}
            </button>
            ${isConverting ? `
              <button type="button" class="btn btn-danger-outline" id="btn-cancel-to-excel">
                ${t('modules.pdf.toExcel.cancelBtn')}
              </button>
            ` : ''}
            ${!file.isImage ? `
              <button type="button" class="btn btn-secondary" id="btn-preview-excel-pdf" ${state.previewOpen ? 'hidden' : ''}>
                ${t('modules.pdf.toExcel.previewPdf')}
              </button>
            ` : ''}
            <button type="button" class="btn btn-tertiary" id="btn-change-excel-file">
              ${t('modules.pdf.toExcel.changeFile')}
            </button>
          </div>
        </div>
      ` : `
        <p class="empty-state-text">${t('modules.pdf.toExcel.noFileSelected')}</p>
      `}

      <div id="to-excel-status-container" aria-live="polite"></div>
    </div>
  `;
}

/* ================= Event Bindings ================= */
export function bindPdfEvents() {
  const tabsContainer = document.getElementById('pdf-tool-tabs');
  tabsContainer?.addEventListener('click', (e) => {
    const tab = e.target.closest('.pdf-tool-tab');
    if (!tab) return;
    const tool = tab.dataset.tool;
    if (tool && tool !== activeTool) {
      hideViewerStage();
      activeTool = tool;
      refreshToolView();
    }
  });

  document.getElementById('btn-close-preview-top')?.addEventListener('click', () => {
    hideViewerStage();
  });

  bindActiveToolEvents();
}

function refreshToolView() {
  const content = document.getElementById('pdf-tool-content');
  if (content) {
    content.innerHTML = renderActiveToolContent();
    document.querySelectorAll('.pdf-tool-tab').forEach((tabEl) => {
      const isActive = tabEl.dataset.tool === activeTool;
      tabEl.classList.toggle('active', isActive);
      tabEl.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    bindActiveToolEvents();
  }
}

function bindActiveToolEvents() {
  if (activeTool === 'viewer') bindViewerEvents();
  if (activeTool === 'to-word') bindToWordEvents();
  if (activeTool === 'to-excel') bindToExcelEvents();
}

/* ================= Viewer Events ================= */
function bindViewerEvents() {
  const btnSelect = document.getElementById('btn-select-viewer-file');
  const fileInput = document.getElementById('viewer-file-input');
  const dropzone = document.getElementById('viewer-dropzone');

  btnSelect?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput?.click();
  });
  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput?.click();
    }
  });
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await openInViewer(file);
  });

  dropzone?.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone?.addEventListener('dragleave', () => { dropzone.classList.remove('dragover'); });
  dropzone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) await openInViewer(file);
  });
}

/* ================= To Word Events (F1) ================= */
function bindToWordEvents() {
  const dropzone = document.getElementById('to-word-dropzone');
  const fileInput = document.getElementById('to-word-file-input');

  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput?.click();
    }
  });
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await loadWordFile(file);
  });

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });
  dropzone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) await loadWordFile(file);
  });

  document.getElementById('btn-change-word-file')?.addEventListener('click', () => {
    hideViewerStage();
    state.wordFile = null;
    state.wordResult = null;
    mobileExportManager.invalidateArtifact('f1_pdf_to_word');
    refreshToolView();
  });

  document.getElementById('btn-preview-word-pdf')?.addEventListener('click', async () => {
    if (state.wordFile) {
      await openInViewer(new File([state.wordFile.buffer], state.wordFile.name, { type: 'application/pdf' }));
    }
  });

  const rangeInput = document.getElementById('to-word-range-input');
  rangeInput?.addEventListener('change', (e) => {
    const nextRange = e.target.value.trim() || 'all';
    if (nextRange !== state.wordPageRange) {
      state.wordPageRange = nextRange;
      state.wordResult = null;
      mobileExportManager.invalidateArtifact('f1_pdf_to_word');
    }
  });

  document.getElementById('btn-run-to-word')?.addEventListener('click', async () => {
    await executeToWord();
  });

  document.getElementById('btn-cancel-to-word')?.addEventListener('click', () => {
    if (state.activeWordTaskId) {
      docxConversionService.cancelTask(state.activeWordTaskId);
      state.isConvertingWord = false;
      refreshToolView();
    }
  });
}

async function loadWordFile(file) {
  try {
    const buffer = await file.arrayBuffer();
    const doc = await loadPdfDocument(buffer);
    state.wordFile = {
      name: file.name,
      size: file.size,
      pageCount: doc.numPages,
      buffer
    };
    state.wordResult = null;
    mobileExportManager.invalidateArtifact('f1_pdf_to_word');
    await doc.destroy();
    refreshToolView();
  } catch (err) {
    errorHandler.handle(err, t('modules.pdf.toWord.errorTitle'));
  }
}

function buildWordFingerprint() {
  if (!state.wordFile) return null;
  return `${state.wordFile.name}:${state.wordFile.buffer?.byteLength || state.wordFile.size}:${state.wordPageRange}`;
}

async function executeToWord() {
  if (!state.wordFile || state.isConvertingWord) return;

  state.isConvertingWord = true;
  refreshToolView();

  const currentStatusContainer = document.getElementById('to-word-status-container');
  renderProgress(currentStatusContainer, t('modules.pdf.toWord.preparing'), 5);

  const rangeVal = document.getElementById('to-word-range-input')?.value?.trim() || state.wordPageRange || 'all';
  state.wordPageRange = rangeVal;
  const fingerprint = buildWordFingerprint();

  const wordRetryProducer = async () => {
    if (!state.wordFile) throw new Error(t('export.missingRetrySource'));
    const fresh = await docxConversionService.convertPdfToDocx({
      source: state.wordFile.buffer,
      sourceFileName: state.wordFile.name,
      pageRange: state.wordPageRange,
      autoDownload: false
    });
    state.wordResult = fresh;
    return {
      blob: fresh.docxBlob,
      filename: fresh.filename,
      format: 'docx',
      sourceFingerprint: buildWordFingerprint()
    };
  };
  mobileExportManager.registerRetryProducer('f1_pdf_to_word', wordRetryProducer, fingerprint);

  try {
    const result = await docxConversionService.convertPdfToDocx({
      source: state.wordFile.buffer,
      sourceFileName: state.wordFile.name,
      pageRange: state.wordPageRange,
      autoDownload: true,
      onProgress: (pct, msg) => {
        renderProgress(currentStatusContainer, msg, pct);
      }
    });

    mobileExportManager.registerRetryProducer('f1_pdf_to_word', wordRetryProducer, fingerprint);
    state.isConvertingWord = false;
    state.activeWordTaskId = null;
    state.wordResult = result;
    refreshToolView();

    const finalizedStatusContainer = document.getElementById('to-word-status-container');
    renderWordSuccess(finalizedStatusContainer, result);
  } catch (err) {
    state.isConvertingWord = false;
    state.activeWordTaskId = null;
    refreshToolView();
    const errorStatusContainer = document.getElementById('to-word-status-container');
    renderWordError(errorStatusContainer, err);
  }
}

function renderWordSuccess(container, { docxBlob, filename, pageCount, textPagesCount = pageCount, noTextPagesCount = 0, totalChars = 0, size = 0, structuralSummary = null, exportDelivery = null }) {
  if (!container) return;
  const s = structuralSummary || {};
  container.innerHTML = `
    <div class="pdf-result-card">
      <div>
        <h4 class="result-title-success">${t('modules.pdf.toWord.success')}</h4>
        <p class="card-subdesc">
          ${escapeHtml(t('modules.pdf.toWord.successMeta', { name: filename, size: `${(size / 1024).toFixed(1)} KB` }))}
        </p>
      </div>

      <div class="result-metrics-grid">
        <div>
          <div class="meta-label">${t('modules.pdf.toWord.metricsProcessed')}</div>
          <div class="result-metric-value">${pageCount} ${t('modules.pdf.units.pages')}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toWord.metricsTextPages')}</div>
          <div class="result-metric-value text-success">${textPagesCount} ${t('modules.pdf.units.pages')}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toWord.metricsNoTextPages')}</div>
          <div class="result-metric-value">${noTextPagesCount} ${t('modules.pdf.units.pages')}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toWord.metricsChars')}</div>
          <div class="result-metric-value">${totalChars.toLocaleString()} ${t('modules.pdf.units.chars')}</div>
        </div>
        ${structuralSummary ? `
        <div>
          <div class="meta-label">${t('modules.pdf.toWord.editableStructure')}</div>
          <div class="result-metric-value">${s.tableCount || 0} ${t('modules.pdf.units.tables')} • ${s.imageCount || 0} ${t('modules.pdf.units.images')}</div>
        </div>
        ` : ''}
      </div>

      ${noTextPagesCount > 0 ? `
        <div class="alert-box alert-warning">
          ${escapeHtml(t('modules.pdf.toWord.noTextWarning', { count: noTextPagesCount }))}
        </div>
      ` : ''}

      <div class="muted-caption">${t('modules.pdf.toWord.disclaimer')}</div>
      <div id="word-delivery-feedback" class="status-feedback-line" aria-live="polite"></div>

      <div class="action-bar action-bar-end">
        <button type="button" class="btn btn-outline btn-sm" id="btn-copy-word-page-url" hidden>
          ${t('export.copyUrlBtn')}
        </button>
        <button type="button" class="btn btn-secondary" id="btn-retry-word-export" ${shouldShowInlineRetry(exportDelivery) ? '' : 'hidden'}>
          ${t('export.retryBtn')}
        </button>
        <button type="button" class="btn btn-primary" id="btn-download-docx-again">
          ${t('modules.pdf.toWord.downloadDocx')} (${escapeHtml(filename)})
        </button>
      </div>
    </div>
  `;

  const feedbackEl = container.querySelector('#word-delivery-feedback');
  const dlWordBtn = container.querySelector('#btn-download-docx-again');
  const retryWordBtn = container.querySelector('#btn-retry-word-export');
  const copyWordUrlBtn = container.querySelector('#btn-copy-word-page-url');

  const syncWordDeliveryUi = (delivery, errMsg = '') => {
    if (feedbackEl) {
      feedbackEl.textContent = errMsg || delivery?.message || '';
      feedbackEl.classList.toggle('status-feedback-warning', Boolean(delivery?.restrictedWebView));
      feedbackEl.classList.toggle('status-feedback-error', Boolean(errMsg || delivery?.status === 'EXPORT_FAILED'));
    }
    if (retryWordBtn) {
      retryWordBtn.hidden = !(Boolean(errMsg) || shouldShowInlineRetry(delivery));
    }
    if (copyWordUrlBtn) {
      copyWordUrlBtn.hidden = !delivery?.restrictedWebView;
    }
  };

  syncWordDeliveryUi(exportDelivery);

  copyWordUrlBtn?.addEventListener('click', async () => {
    await copyCurrentPageUrlToClipboard(feedbackEl);
  });

  dlWordBtn?.addEventListener('click', async () => {
    if (dlWordBtn.disabled) return;
    dlWordBtn.disabled = true;
    if (retryWordBtn) retryWordBtn.disabled = true;
    try {
      const fp = buildWordFingerprint();
      const reusable = mobileExportManager.getReusableArtifact('f1_pdf_to_word', fp);
      const res = reusable
        ? await mobileExportManager.deliverOrReuseArtifact({
            artifactKey: 'f1_pdf_to_word',
            sourceFingerprint: fp,
            record: reusable,
            fallbackDownloadMgr: downloadManager
          })
        : await mobileExportManager.exportDocument({
            blob: docxBlob,
            filename,
            format: 'docx',
            artifactKey: 'f1_pdf_to_word',
            sourceFingerprint: fp,
            fallbackDownloadMgr: downloadManager
          });
      syncWordDeliveryUi(res);
    } catch (err) {
      syncWordDeliveryUi(null, err?.message || t('export.failed'));
    } finally {
      dlWordBtn.disabled = false;
      if (retryWordBtn) retryWordBtn.disabled = false;
    }
  });

  retryWordBtn?.addEventListener('click', async () => {
    if (retryWordBtn.disabled) return;
    retryWordBtn.disabled = true;
    if (dlWordBtn) dlWordBtn.disabled = true;
    if (feedbackEl) feedbackEl.textContent = t('export.retrying');
    try {
      const res = await mobileExportManager.retryExport({
        artifactKey: 'f1_pdf_to_word',
        sourceFingerprint: buildWordFingerprint(),
        fallbackDownloadMgr: downloadManager,
        throwOnError: true
      });
      syncWordDeliveryUi(res);
    } catch (err) {
      syncWordDeliveryUi(null, err?.message || t('export.failed'));
    } finally {
      retryWordBtn.disabled = false;
      if (dlWordBtn) dlWordBtn.disabled = false;
    }
  });
}

function renderWordError(container, err) {
  if (!container) return;
  const isNoText = err?.code === 'PDF_NO_EXTRACTABLE_TEXT';

  container.innerHTML = `
    <div class="alert-box alert-error" role="alert">
      <h4 class="alert-title">${isNoText ? t('modules.pdf.toWord.errorScannedTitle') : t('modules.pdf.toWord.errorTitle')}</h4>
      <p class="alert-body">${escapeHtml(err?.message || '')}</p>
      ${isNoText ? `
        <div class="alert-advice">${t('modules.pdf.toWord.errorScannedAdvice')}</div>
      ` : ''}
      ${state.wordFile && !isNoText ? `
        <div class="action-bar">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-retry-word-export">${t('export.retryBtn')}</button>
        </div>
      ` : ''}
    </div>
  `;

  container.querySelector('#btn-retry-word-export')?.addEventListener('click', async () => {
    await executeToWord();
  });
}

/* ================= To Excel Events (F3) ================= */
function bindToExcelEvents() {
  const dropzone = document.getElementById('to-excel-dropzone');
  const fileInput = document.getElementById('to-excel-file-input');

  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput?.click();
    }
  });
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await loadExcelFile(file);
  });

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });
  dropzone?.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) await loadExcelFile(file);
  });

  document.getElementById('btn-change-excel-file')?.addEventListener('click', () => {
    hideViewerStage();
    state.excelFile = null;
    state.excelResult = null;
    mobileExportManager.invalidateArtifact('f3_pdf_to_excel');
    mobileExportManager.invalidateArtifact('f3_scan_to_excel');
    refreshToolView();
  });

  document.getElementById('btn-preview-excel-pdf')?.addEventListener('click', async () => {
    if (state.excelFile && !state.excelFile.isImage) {
      await openInViewer(new File([state.excelFile.buffer], state.excelFile.name, { type: 'application/pdf' }));
    }
  });

  const rangeInput = document.getElementById('to-excel-range-input');
  rangeInput?.addEventListener('change', (e) => {
    const nextRange = e.target.value.trim() || 'all';
    if (nextRange !== state.excelPageRange) {
      state.excelPageRange = nextRange;
      state.excelResult = null;
      mobileExportManager.invalidateArtifact('f3_pdf_to_excel');
      mobileExportManager.invalidateArtifact('f3_scan_to_excel');
    }
  });

  document.getElementById('btn-run-to-excel')?.addEventListener('click', async () => {
    await executeToExcel();
  });

  document.getElementById('btn-cancel-to-excel')?.addEventListener('click', () => {
    if (state.activeExcelTaskId) {
      excelConversionService.cancelTask(state.activeExcelTaskId);
      state.isConvertingExcel = false;
      refreshToolView();
    }
  });
}

async function loadExcelFile(file) {
  try {
    const isImage = /^image\//i.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
    const buffer = await file.arrayBuffer();
    mobileExportManager.invalidateArtifact('f3_pdf_to_excel');
    mobileExportManager.invalidateArtifact('f3_scan_to_excel');
    if (isImage) {
      state.excelFile = {
        name: file.name,
        size: file.size,
        pageCount: 1,
        isImage: true,
        rawFile: file,
        buffer
      };
      state.excelResult = null;
      refreshToolView();
      return;
    }
    const doc = await loadPdfDocument(buffer);
    state.excelFile = {
      name: file.name,
      size: file.size,
      pageCount: doc.numPages,
      isImage: false,
      rawFile: file,
      buffer
    };
    state.excelResult = null;
    await doc.destroy();
    refreshToolView();
  } catch (err) {
    errorHandler.handle(err, t('modules.pdf.toExcel.errorTitle'));
  }
}

function getActiveExcelArtifactKey() {
  if (state.excelResult?.exportDelivery?.record?.artifactKey) {
    return state.excelResult.exportDelivery.record.artifactKey;
  }
  return state.excelFile?.isImage ? 'f3_scan_to_excel' : 'f3_pdf_to_excel';
}

function buildExcelFingerprint(artifactKey = null) {
  if (!state.excelFile) return null;
  const key = artifactKey || getActiveExcelArtifactKey();
  if (key === 'f3_scan_to_excel') {
    return `${state.excelFile.name}:${state.excelResult?.pageCount || state.excelFile.pageCount || 1}:${state.excelPageRange}`;
  }
  return `${state.excelFile.name}:${state.excelFile.buffer?.byteLength || state.excelFile.size}:${state.excelPageRange}`;
}

async function runExcelConversionCore(autoDownload, currentStatusContainer = null) {
  let result;
  if (state.excelFile.isImage) {
    const { scanToExcelService } = await import('../pdf-convert/excel/scanToExcelService.js');
    result = await scanToExcelService.convertScanToExcel({
      source: state.excelFile.rawFile || new Blob([state.excelFile.buffer]),
      sourceFileName: state.excelFile.name,
      autoDownload,
      onProgress: currentStatusContainer ? (pct, msg) => renderProgress(currentStatusContainer, msg, pct) : null
    });
  } else {
    try {
      result = await excelConversionService.convertPdfToExcel({
        source: state.excelFile.buffer,
        sourceFileName: state.excelFile.name,
        pageRange: state.excelPageRange,
        autoDownload,
        onProgress: currentStatusContainer ? (pct, msg) => renderProgress(currentStatusContainer, msg, pct) : null
      });
    } catch (pdfErr) {
      if (pdfErr?.code === 'PDF_NO_EXTRACTABLE_TEXT') {
        const { scanToExcelService } = await import('../pdf-convert/excel/scanToExcelService.js');
        result = await scanToExcelService.convertScanToExcel({
          source: state.excelFile.rawFile || new Blob([state.excelFile.buffer], { type: 'application/pdf' }),
          sourceFileName: state.excelFile.name,
          pageRange: state.excelPageRange,
          autoDownload,
          onProgress: currentStatusContainer ? (pct, msg) => renderProgress(currentStatusContainer, msg, pct) : null
        });
      } else {
        throw pdfErr;
      }
    }
  }
  return result;
}

async function executeToExcel() {
  if (!state.excelFile || state.isConvertingExcel) return;

  state.isConvertingExcel = true;
  refreshToolView();

  const currentStatusContainer = document.getElementById('to-excel-status-container');
  renderProgress(currentStatusContainer, t('modules.pdf.toExcel.converting'), 5);

  const startTime = performance.now();
  const rangeVal = document.getElementById('to-excel-range-input')?.value?.trim() || state.excelPageRange || 'all';
  state.excelPageRange = rangeVal;

  const excelRetryProducer = async () => {
    if (!state.excelFile) throw new Error(t('export.missingRetrySource'));
    const fresh = await runExcelConversionCore(false, null);
    state.excelResult = fresh;
    return {
      blob: fresh.xlsxBlob,
      bytes: fresh.xlsxBytes || null,
      filename: fresh.filename,
      format: 'xlsx',
      sourceFingerprint: buildExcelFingerprint()
    };
  };

  try {
    const result = await runExcelConversionCore(true, currentStatusContainer);
    const processingTimeMs = Math.round(performance.now() - startTime);
    result.processingTimeMs = processingTimeMs;

    state.isConvertingExcel = false;
    state.activeExcelTaskId = null;
    state.excelResult = result;
    const artifactKey = getActiveExcelArtifactKey();
    mobileExportManager.registerRetryProducer(artifactKey, excelRetryProducer, buildExcelFingerprint(artifactKey));
    refreshToolView();

    const finalizedStatusContainer = document.getElementById('to-excel-status-container');
    renderExcelSuccess(finalizedStatusContainer, result);
  } catch (err) {
    state.isConvertingExcel = false;
    state.activeExcelTaskId = null;
    refreshToolView();
    const errorStatusContainer = document.getElementById('to-excel-status-container');
    renderExcelError(errorStatusContainer, err);
  }
}

function renderExcelSuccess(container, { xlsxBlob, filename, pageCount, tableCount, totalRows = 0, totalCols = 0, worksheetCount = (tableCount + 1), processingTimeMs = 0, size = 0, exportDelivery = null }) {
  if (!container) return;
  container.innerHTML = `
    <div class="pdf-result-card">
      <div>
        <h4 class="result-title-success">${t('modules.pdf.toExcel.success')}</h4>
        <p class="card-subdesc">
          ${escapeHtml(t('modules.pdf.toExcel.successMeta', { name: filename, size: `${(size / 1024).toFixed(1)} KB` }))}
        </p>
      </div>

      <div class="result-metrics-grid">
        <div>
          <div class="meta-label">${t('modules.pdf.toExcel.metricsProcessed')}</div>
          <div class="result-metric-value">${pageCount} ${t('modules.pdf.units.pages')}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toExcel.metricsTables')}</div>
          <div class="result-metric-value text-success">${tableCount} ${t('modules.pdf.units.tables')}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toExcel.metricsRowsCols')}</div>
          <div class="result-metric-value">${totalRows}R × ${totalCols}C</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toExcel.metricsWorksheets')}</div>
          <div class="result-metric-value">${worksheetCount} ${t('modules.pdf.units.sheets')}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.pdf.toExcel.metricsTime')}</div>
          <div class="result-metric-value">${processingTimeMs} ms</div>
        </div>
      </div>

      <div class="muted-caption">${t('modules.pdf.toExcel.disclaimer')}</div>
      <div id="excel-delivery-feedback" class="status-feedback-line" aria-live="polite"></div>

      <div class="action-bar action-bar-end">
        <button type="button" class="btn btn-outline btn-sm" id="btn-copy-excel-page-url" hidden>
          ${t('export.copyUrlBtn')}
        </button>
        <button type="button" class="btn btn-secondary" id="btn-retry-excel-export" ${shouldShowInlineRetry(exportDelivery) ? '' : 'hidden'}>
          ${t('export.retryBtn')}
        </button>
        <button type="button" class="btn btn-primary" id="btn-download-xlsx-again">
          ${t('modules.pdf.toExcel.downloadXlsx')} (${escapeHtml(filename)})
        </button>
      </div>
    </div>
  `;

  const feedbackEl = container.querySelector('#excel-delivery-feedback');
  const dlXlsxBtn = container.querySelector('#btn-download-xlsx-again');
  const retryExcelBtn = container.querySelector('#btn-retry-excel-export');
  const copyExcelUrlBtn = container.querySelector('#btn-copy-excel-page-url');

  const syncExcelDeliveryUi = (delivery, errMsg = '') => {
    if (feedbackEl) {
      feedbackEl.textContent = errMsg || delivery?.message || '';
      feedbackEl.classList.toggle('status-feedback-warning', Boolean(delivery?.restrictedWebView));
      feedbackEl.classList.toggle('status-feedback-error', Boolean(errMsg || delivery?.status === 'EXPORT_FAILED'));
    }
    if (retryExcelBtn) {
      retryExcelBtn.hidden = !(Boolean(errMsg) || shouldShowInlineRetry(delivery));
    }
    if (copyExcelUrlBtn) {
      copyExcelUrlBtn.hidden = !delivery?.restrictedWebView;
    }
  };

  syncExcelDeliveryUi(exportDelivery);

  copyExcelUrlBtn?.addEventListener('click', async () => {
    await copyCurrentPageUrlToClipboard(feedbackEl);
  });

  dlXlsxBtn?.addEventListener('click', async () => {
    if (dlXlsxBtn.disabled) return;
    dlXlsxBtn.disabled = true;
    if (retryExcelBtn) retryExcelBtn.disabled = true;
    try {
      const artifactKey = getActiveExcelArtifactKey();
      const fp = buildExcelFingerprint(artifactKey);
      const reusable = mobileExportManager.getReusableArtifact(artifactKey, fp);
      const res = reusable
        ? await mobileExportManager.deliverOrReuseArtifact({
            artifactKey,
            sourceFingerprint: fp,
            record: reusable,
            fallbackDownloadMgr: downloadManager
          })
        : await mobileExportManager.exportDocument({
            blob: xlsxBlob,
            filename,
            format: 'xlsx',
            artifactKey,
            sourceFingerprint: fp,
            fallbackDownloadMgr: downloadManager
          });
      syncExcelDeliveryUi(res);
    } catch (err) {
      syncExcelDeliveryUi(null, err?.message || t('export.failed'));
    } finally {
      dlXlsxBtn.disabled = false;
      if (retryExcelBtn) retryExcelBtn.disabled = false;
    }
  });

  retryExcelBtn?.addEventListener('click', async () => {
    if (retryExcelBtn.disabled) return;
    retryExcelBtn.disabled = true;
    if (dlXlsxBtn) dlXlsxBtn.disabled = true;
    if (feedbackEl) feedbackEl.textContent = t('export.retrying');
    try {
      const artifactKey = getActiveExcelArtifactKey();
      const res = await mobileExportManager.retryExport({
        artifactKey,
        sourceFingerprint: buildExcelFingerprint(artifactKey),
        fallbackDownloadMgr: downloadManager,
        throwOnError: true
      });
      syncExcelDeliveryUi(res);
    } catch (err) {
      syncExcelDeliveryUi(null, err?.message || t('export.failed'));
    } finally {
      retryExcelBtn.disabled = false;
      if (dlXlsxBtn) dlXlsxBtn.disabled = false;
    }
  });
}

function renderExcelError(container, err) {
  if (!container) return;
  const isNoText = err?.code === 'PDF_NO_EXTRACTABLE_TEXT';
  const isNoTable = err?.code === 'PDF_TABLE_NOT_FOUND';

  container.innerHTML = `
    <div class="alert-box alert-error" role="alert">
      <h4 class="alert-title">
        ${isNoText ? t('modules.pdf.toExcel.errorScannedTitle') : (isNoTable ? t('modules.pdf.toExcel.errorNoTableTitle') : t('modules.pdf.toExcel.errorTitle'))}
      </h4>
      <p class="alert-body">${escapeHtml(err?.message || '')}</p>
      ${isNoText ? `
        <div class="alert-advice">${t('modules.pdf.toExcel.errorScannedAdvice')}</div>
      ` : ''}
      ${isNoTable ? `
        <div class="alert-advice">${t('modules.pdf.toExcel.errorNoTableAdvice')}</div>
      ` : ''}
      ${state.excelFile && !isNoTable ? `
        <div class="action-bar">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-retry-excel-export">${t('export.retryBtn')}</button>
        </div>
      ` : ''}
    </div>
  `;

  container.querySelector('#btn-retry-excel-export')?.addEventListener('click', async () => {
    await executeToExcel();
  });
}

/* ================= Common Helper Functions ================= */
async function copyCurrentPageUrlToClipboard(feedbackEl) {
  const href = typeof window !== 'undefined' ? String(window.location?.href || '') : '';
  if (!href) return;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(href);
    }
    if (feedbackEl) feedbackEl.textContent = t('export.copiedUrlMsg');
  } catch {
    if (feedbackEl) feedbackEl.textContent = href;
  }
}

function syncPreviewTriggerButtons() {
  const wordPrevBtn = typeof document !== 'undefined' ? document.getElementById('btn-preview-word-pdf') : null;
  const excelPrevBtn = typeof document !== 'undefined' ? document.getElementById('btn-preview-excel-pdf') : null;
  if (wordPrevBtn) wordPrevBtn.hidden = Boolean(state.previewOpen);
  if (excelPrevBtn) excelPrevBtn.hidden = Boolean(state.previewOpen);
}

async function openInViewer(file) {
  const stage = document.getElementById('pdf-viewer-stage');
  const mount = document.getElementById('pdf-viewer-mount');
  const title = document.getElementById('viewer-stage-title');

  state.previewOpen = true;
  syncPreviewTriggerButtons();

  if (title) title.textContent = t('modules.pdf.previewFileTitle', { name: file.name });
  if (stage) {
    stage.style.display = 'block';
    stage.scrollIntoView({ behavior: 'smooth' });
  }

  if (!activeViewer) {
    activeViewer = new PdfViewer(mount, {
      hideToolbarClose: true,
      onClose: () => hideViewerStage()
    });
  }

  const buf = await file.arrayBuffer();
  await activeViewer.load(buf, { name: file.name, size: file.size });
}

function hideViewerStage() {
  state.previewOpen = false;
  syncPreviewTriggerButtons();
  const stage = typeof document !== 'undefined' ? document.getElementById('pdf-viewer-stage') : null;
  if (stage) stage.style.display = 'none';
  if (activeViewer) {
    activeViewer.destroy();
    activeViewer = null;
  }
}

function renderProgress(container, message, percent) {
  if (!container) return;
  container.innerHTML = `
    <div class="progress-panel">
      <div class="progress-panel-head">
        <span>${escapeHtml(message)}</span>
        <span class="mono-text">${Number(percent) || 0}%</span>
      </div>
      <div class="pdf-progress-bar-container">
        <div class="pdf-progress-bar-fill" style="width: ${Number(percent) || 0}%;"></div>
      </div>
    </div>
  `;
}
