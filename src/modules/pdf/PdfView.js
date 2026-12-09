/**
 * Universal Tools - PDF to Word View (F1: PDF -> Editable DOCX)
 * Scoped to F1 PDF -> Word conversion with inline PDF preview via PdfViewer.
 * Preserves WP-MOBILE-EXPORT-RM-02 & WP-MOBILE-UX-RM-01 delivery and retry improvements.
 */

import { t } from '../../i18n/index.js';
import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager, shouldShowInlineRetry } from '../../shared/export/mobileExportManager.js';
import { errorHandler } from '../../core/ErrorHandler.js';
import { PdfViewer } from '../../components/PdfViewer.js';
import { loadPdfDocument } from './pdfEngine.js';
import { docxConversionService } from '../pdf-convert/word/docxConversionService.js';

let activeViewer = null;

const state = {
  // PDF to Word state (F1)
  wordFile: null, // { name, size, pageCount, buffer }
  wordPageRange: 'all',
  isConvertingWord: false,
  activeWordTaskId: null,
  wordResult: null,
  previewOpen: false
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderPdfView() {
  return `
    <div class="page-container pdf-studio-page">
      <header class="page-header">
        <div>
          <h1 class="page-title">${t('modules.pdf.toWord.title')}</h1>
          <p class="page-subtitle">${t('modules.pdf.toWord.desc')}</p>
        </div>
      </header>

      <!-- Active Tool Stage: F1 PDF -> Word -->
      <div id="pdf-tool-content">
        ${renderToWordTool()}
      </div>

      <!-- PDF Viewer Stage for Inline Source Preview -->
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

/* ================= PDF to Word Tool (F1) ================= */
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

/* ================= Event Bindings ================= */
export function bindPdfEvents() {
  document.getElementById('btn-close-preview-top')?.addEventListener('click', () => {
    hideViewerStage();
  });

  bindToWordEvents();
}

function refreshToolView() {
  const content = document.getElementById('pdf-tool-content');
  if (content) {
    content.innerHTML = renderToWordTool();
    bindToWordEvents();
  }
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
  if (wordPrevBtn) wordPrevBtn.hidden = Boolean(state.previewOpen);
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
