/**
 * Universal Tools - Excel to PDF View (Gate E — F4: Excel .xlsx -> Searchable PDF)
 * Browser-only client-side conversion UI consistent with F1, F2, and F3.
 * Preserves WP-MOBILE-EXPORT-RM-02 & WP-MOBILE-UX-RM-01 delivery & inline retry UX.
 */

import { t } from '../../i18n/index.js';
import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager, shouldShowInlineRetry } from '../../shared/export/mobileExportManager.js';
import { PdfViewer } from '../../components/PdfViewer.js';
import { excelToPdfService } from './excelToPdfService.js';
import { EXCEL_ERROR_CODES, EXCEL_LIMITS } from './excelConversionErrors.js';

let activePdfViewer = null;

const state = {
  file: null, // { name, size, buffer }
  workbook: null,
  exportAllSheets: true,
  selectedSheets: new Set(),
  orientation: 'auto', // 'auto' | 'portrait' | 'landscape'
  previewSheetIndex: 0,
  pdfPreviewOpen: false,
  isConverting: false,
  activeTaskId: null,
  result: null,
  error: null
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function mapExcelErrorMessage(err) {
  switch (err?.code) {
    case EXCEL_ERROR_CODES.EMPTY_INPUT:
      return t('modules.excelToPdf.errors.emptyInput');
    case EXCEL_ERROR_CODES.LEGACY_XLS_UNSUPPORTED:
      return t('modules.excelToPdf.errors.legacyXls');
    case EXCEL_ERROR_CODES.UNSUPPORTED_FORMAT:
      return t('modules.excelToPdf.errors.unsupportedFormat');
    case EXCEL_ERROR_CODES.FILE_TOO_LARGE:
      return t('modules.excelToPdf.errors.fileTooLarge');
    case EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK:
      return t('modules.excelToPdf.errors.invalidWorkbook');
    case EXCEL_ERROR_CODES.EMPTY_WORKBOOK:
      return t('modules.excelToPdf.errors.emptyWorkbook');
    case EXCEL_ERROR_CODES.NO_SHEETS_SELECTED:
      return t('modules.excelToPdf.errors.noSheetsSelected');
    case EXCEL_ERROR_CODES.CANCELLED:
      return t('modules.excelToPdf.errors.cancelled');
    default:
      return err?.message || t('modules.excelToPdf.errors.conversionFailed');
  }
}

function buildSourceFingerprint() {
  if (!state.file || !state.workbook) return null;
  const activeNames = state.exportAllSheets
    ? state.workbook.sheets.filter((s) => !s.isEmpty).map((s) => s.name)
    : state.workbook.sheets.filter((s) => !s.isEmpty && state.selectedSheets.has(s.name)).map((s) => s.name);
  return `${state.file.name}:${state.file.size}:${state.orientation}:${activeNames.join('|')}`;
}

export function renderExcelToPdfView() {
  return `
    <div class="page-container excel-studio-page" id="excel-to-pdf-root">
      <header class="page-header">
        <div>
          <h1 class="page-title">${t('modules.excelToPdf.title')}</h1>
          <p class="page-subtitle">${t('modules.excelToPdf.desc')}</p>
        </div>
      </header>

      <div id="excel-to-pdf-content">
        ${renderMainCard()}
      </div>

      <div id="excel-pdf-viewer-stage" class="pdf-viewer-stage" style="display: none;">
        <div class="pdf-viewer-stage-head">
          <h3 class="card-heading" id="excel-pdf-viewer-title">${t('modules.excelToPdf.pdfPreviewTitle')}</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-close-excel-pdf-preview">
            ${t('modules.pdf.closePreviewBtn')}
          </button>
        </div>
        <div id="excel-pdf-viewer-mount" class="pdf-viewer-mount"></div>
      </div>
    </div>
  `;
}

function renderSheetPreview(workbook) {
  const nonEmpty = workbook.sheets.filter((s) => !s.isEmpty);
  if (nonEmpty.length === 0) return '';

  const safeIdx = Math.max(0, Math.min(state.previewSheetIndex, nonEmpty.length - 1));
  const sheet = nonEmpty[safeIdx];
  const maxRows = Math.min(sheet.rows.length, EXCEL_LIMITS.PREVIEW_MAX_ROWS);
  const maxCols = Math.min(sheet.colCount, EXCEL_LIMITS.PREVIEW_MAX_COLS);

  const rowsHtml = [];
  for (let r = 0; r < maxRows; r++) {
    const row = sheet.rows[r];
    const cellsHtml = [];
    for (let c = 0; c < Math.min(row.cells.length, maxCols); c++) {
      const cell = row.cells[c];
      if (cell.mergedCovered) continue;
      const tag = r === 0 ? 'th' : 'td';
      const colSpanAttr = cell.colSpan > 1 ? ` colspan="${Math.min(cell.colSpan, maxCols - c)}"` : '';
      const rowSpanAttr = cell.rowSpan > 1 ? ` rowspan="${Math.min(cell.rowSpan, maxRows - r)}"` : '';
      cellsHtml.push(`<${tag}${colSpanAttr}${rowSpanAttr}>${escapeHtml(cell.text)}</${tag}>`);
    }
    rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
  }

  return `
    <div class="excel-preview-section">
      <div class="excel-preview-head">
        <h3 class="config-panel-title">${t('modules.excelToPdf.previewTitle')}</h3>
        ${nonEmpty.length > 1 ? `
          <select id="excel-pdf-preview-sheet" class="input input-compact" aria-label="${t('modules.excelToPdf.previewSheetLabel')}">
            ${nonEmpty.map((s, idx) => `
              <option value="${idx}" ${idx === safeIdx ? 'selected' : ''}>${escapeHtml(s.name)} (${s.rowCount}×${s.colCount})</option>
            `).join('')}
          </select>
        ` : `<span class="muted-caption">${escapeHtml(sheet.name)} (${sheet.rowCount}×${sheet.colCount})</span>`}
      </div>
      <div class="excel-preview-table-wrap">
        <table class="excel-preview-table">
          <tbody>${rowsHtml.join('')}</tbody>
        </table>
      </div>
      ${sheet.rowCount > maxRows || sheet.colCount > maxCols ? `
        <p class="muted-caption">${escapeHtml(t('modules.excelToPdf.previewTruncated', { rows: maxRows, totalRows: sheet.rowCount, cols: maxCols, totalCols: sheet.colCount }))}</p>
      ` : ''}
    </div>
  `;
}

function renderMainCard() {
  const file = state.file;
  const wb = state.workbook;
  const isConverting = state.isConverting;

  return `
    <div class="card card-flat">
      <div class="dropzone dropzone-compact" id="excel-pdf-dropzone" role="button" tabindex="0" aria-label="${t('modules.excelToPdf.selectFile')}">
        <div class="dropzone-title">
          ${file && wb
            ? escapeHtml(t('modules.excelToPdf.fileSelected', {
                name: file.name,
                size: formatFileSize(file.size),
                sheets: wb.nonEmptySheetCount,
                totalSheets: wb.sheetCount
              }))
            : t('modules.excelToPdf.selectFile')}
        </div>
        <p class="dropzone-hint">
          ${file ? t('modules.excelToPdf.changeFileHint') : t('modules.excelToPdf.selectFileHint')}
        </p>
        <input
          type="file"
          id="excel-pdf-file-input"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          style="display: none;"
        />
      </div>

      ${wb ? `
        <div class="config-panel">
          <h3 class="config-panel-title">${t('modules.excelToPdf.sheetSelectionTitle')}</h3>

          <label class="checkbox-row">
            <input type="checkbox" id="excel-pdf-export-all" ${state.exportAllSheets ? 'checked' : ''} />
            <span>${t('modules.excelToPdf.exportAllSheets')} (${wb.nonEmptySheetCount})</span>
          </label>

          ${!state.exportAllSheets ? `
            <div class="sheet-selector-list" id="excel-pdf-sheet-list">
              ${wb.sheets.map((s) => `
                <label class="sheet-selector-item ${s.isEmpty ? 'sheet-empty' : ''}">
                  <input
                    type="checkbox"
                    class="excel-pdf-sheet-checkbox"
                    value="${escapeHtml(s.name)}"
                    ${!s.isEmpty && state.selectedSheets.has(s.name) ? 'checked' : ''}
                    ${s.isEmpty ? 'disabled' : ''}
                  />
                  <span>${escapeHtml(s.name)}</span>
                  <span class="muted-caption">
                    ${s.isEmpty
                      ? t('modules.excelToPdf.emptySheetBadge')
                      : `${s.rowCount} × ${s.colCount}`}
                  </span>
                </label>
              `).join('')}
            </div>
          ` : ''}

          <div class="form-grid">
            <div class="form-field">
              <label for="excel-pdf-orientation" class="form-label">${t('modules.excelToPdf.orientationLabel')}</label>
              <select id="excel-pdf-orientation" class="input">
                <option value="auto" ${state.orientation === 'auto' ? 'selected' : ''}>${t('modules.excelToPdf.orientationAuto')}</option>
                <option value="portrait" ${state.orientation === 'portrait' ? 'selected' : ''}>${t('modules.excelToPdf.orientationPortrait')}</option>
                <option value="landscape" ${state.orientation === 'landscape' ? 'selected' : ''}>${t('modules.excelToPdf.orientationLandscape')}</option>
              </select>
            </div>
          </div>

          ${renderSheetPreview(wb)}

          <div class="action-bar">
            <button type="button" class="btn btn-primary" id="btn-run-excel-to-pdf" ${isConverting ? 'disabled' : ''}>
              ${t('modules.excelToPdf.convertBtn')}
            </button>
            ${isConverting ? `
              <button type="button" class="btn btn-danger-outline" id="btn-cancel-excel-to-pdf">
                ${t('actions.cancel')}
              </button>
            ` : ''}
            <button type="button" class="btn btn-tertiary" id="btn-change-excel-pdf-file">
              ${t('modules.excelToPdf.changeFile')}
            </button>
          </div>
        </div>
      ` : `
        <p class="empty-state-text">${t('modules.excelToPdf.noFileSelected')}</p>
      `}

      <div id="excel-to-pdf-status-container" aria-live="polite"></div>
    </div>
  `;
}

function refreshView() {
  const container = document.getElementById('excel-to-pdf-content');
  if (container) {
    container.innerHTML = renderMainCard();
    bindCardEvents();
    const statusEl = document.getElementById('excel-to-pdf-status-container');
    if (state.result) renderSuccess(statusEl, state.result);
    else if (state.error) renderError(statusEl, state.error);
  }
}

export function bindExcelToPdfEvents() {
  document.getElementById('btn-close-excel-pdf-preview')?.addEventListener('click', () => {
    hidePdfPreview();
  });
  bindCardEvents();
  const statusEl = document.getElementById('excel-to-pdf-status-container');
  if (state.result) renderSuccess(statusEl, state.result);
  else if (state.error) renderError(statusEl, state.error);
}

export function unmountExcelToPdfView() {
  hidePdfPreview();
  if (state.activeTaskId) {
    excelToPdfService.cancelTask(state.activeTaskId);
    state.activeTaskId = null;
    state.isConverting = false;
  }
}

function bindCardEvents() {
  const dropzone = document.getElementById('excel-pdf-dropzone');
  const fileInput = document.getElementById('excel-pdf-file-input');

  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput?.click();
    }
  });
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleFileSelected(file);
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
    if (file) await handleFileSelected(file);
  });

  document.getElementById('excel-pdf-export-all')?.addEventListener('change', (e) => {
    state.exportAllSheets = Boolean(e.target.checked);
    state.result = null;
    hidePdfPreview();
    mobileExportManager.invalidateArtifact('f4_excel_to_pdf');
    refreshView();
  });

  document.querySelectorAll('.excel-pdf-sheet-checkbox').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const sheetName = e.target.value;
      if (e.target.checked) state.selectedSheets.add(sheetName);
      else state.selectedSheets.delete(sheetName);
      state.result = null;
      hidePdfPreview();
      mobileExportManager.invalidateArtifact('f4_excel_to_pdf');
    });
  });

  document.getElementById('excel-pdf-orientation')?.addEventListener('change', (e) => {
    state.orientation = e.target.value || 'auto';
    state.result = null;
    hidePdfPreview();
    mobileExportManager.invalidateArtifact('f4_excel_to_pdf');
  });

  document.getElementById('excel-pdf-preview-sheet')?.addEventListener('change', (e) => {
    state.previewSheetIndex = Number(e.target.value) || 0;
    refreshView();
  });

  document.getElementById('btn-change-excel-pdf-file')?.addEventListener('click', () => {
    hidePdfPreview();
    state.file = null;
    state.workbook = null;
    state.result = null;
    state.error = null;
    state.selectedSheets.clear();
    state.previewSheetIndex = 0;
    mobileExportManager.invalidateArtifact('f4_excel_to_pdf');
    refreshView();
  });

  document.getElementById('btn-run-excel-to-pdf')?.addEventListener('click', async () => {
    await executeConversion();
  });

  document.getElementById('btn-cancel-excel-to-pdf')?.addEventListener('click', () => {
    if (state.activeTaskId) {
      excelToPdfService.cancelTask(state.activeTaskId);
      state.isConverting = false;
      state.activeTaskId = null;
      refreshView();
    }
  });
}

async function handleFileSelected(file) {
  hidePdfPreview();
  state.result = null;
  state.error = null;
  mobileExportManager.invalidateArtifact('f4_excel_to_pdf');

  const statusEl = document.getElementById('excel-to-pdf-status-container');
  renderProgress(statusEl, t('modules.excelToPdf.readingWorkbook'), 15);

  try {
    const buffer = await file.arrayBuffer();
    const parsed = await excelToPdfService.inspectWorkbook(buffer, file.name);
    state.file = { name: file.name, size: file.size, buffer };
    state.workbook = parsed;
    state.exportAllSheets = true;
    state.previewSheetIndex = 0;
    state.selectedSheets = new Set(parsed.sheets.filter((s) => !s.isEmpty).map((s) => s.name));

    if (parsed.nonEmptySheetCount === 0) {
      state.error = { code: EXCEL_ERROR_CODES.EMPTY_WORKBOOK };
    }
    refreshView();
  } catch (err) {
    state.file = null;
    state.workbook = null;
    state.error = err;
    refreshView();
  }
}

async function executeConversion() {
  if (!state.file || !state.workbook || state.isConverting) return;

  hidePdfPreview();
  state.isConverting = true;
  state.result = null;
  state.error = null;
  const taskId = `f4_excel_pdf_${Date.now()}`;
  state.activeTaskId = taskId;
  refreshView();

  const statusEl = document.getElementById('excel-to-pdf-status-container');
  renderProgress(statusEl, t('modules.excelToPdf.preparing'), 5);

  const selectedSheetNames = state.exportAllSheets ? null : Array.from(state.selectedSheets);
  const fingerprint = buildSourceFingerprint();

  const retryProducer = async () => {
    if (!state.workbook) throw new Error(t('export.missingRetrySource'));
    const fresh = await excelToPdfService.convertExcelToPdf({
      parsedWorkbook: state.workbook,
      sourceFileName: state.file.name,
      selectedSheetNames,
      orientation: state.orientation,
      autoDownload: false
    });
    state.result = fresh;
    return {
      blob: fresh.pdfBlob,
      filename: fresh.filename,
      format: 'pdf',
      sourceFingerprint: buildSourceFingerprint()
    };
  };
  mobileExportManager.registerRetryProducer('f4_excel_to_pdf', retryProducer, fingerprint);

  try {
    const result = await excelToPdfService.convertExcelToPdf({
      parsedWorkbook: state.workbook,
      sourceFileName: state.file.name,
      selectedSheetNames,
      orientation: state.orientation,
      autoDownload: true,
      taskId,
      onProgress: (pct, msg) => {
        renderProgress(document.getElementById('excel-to-pdf-status-container'), msg, pct);
      }
    });

    mobileExportManager.registerRetryProducer('f4_excel_to_pdf', retryProducer, fingerprint);
    state.isConverting = false;
    state.activeTaskId = null;
    state.result = result;
    refreshView();
  } catch (err) {
    state.isConverting = false;
    state.activeTaskId = null;
    state.error = err;
    refreshView();
  }
}

async function openPdfPreview(bytes, filename) {
  const stage = document.getElementById('excel-pdf-viewer-stage');
  const mount = document.getElementById('excel-pdf-viewer-mount');
  const title = document.getElementById('excel-pdf-viewer-title');
  if (!stage || !mount) return;

  state.pdfPreviewOpen = true;
  if (title) title.textContent = `${t('modules.excelToPdf.pdfPreviewTitle')} — ${filename}`;
  stage.style.display = 'block';
  stage.scrollIntoView({ behavior: 'smooth' });

  if (!activePdfViewer) {
    activePdfViewer = new PdfViewer(mount, {
      hideToolbarClose: true,
      onClose: () => hidePdfPreview()
    });
  }
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  await activePdfViewer.load(ab, { name: filename, size: bytes.byteLength });
}

function hidePdfPreview() {
  state.pdfPreviewOpen = false;
  const stage = typeof document !== 'undefined' ? document.getElementById('excel-pdf-viewer-stage') : null;
  if (stage) stage.style.display = 'none';
  if (activePdfViewer) {
    activePdfViewer.destroy();
    activePdfViewer = null;
  }
}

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

function renderSuccess(container, result) {
  if (!container) return;
  const {
    pdfBlob,
    bytes,
    filename,
    size,
    pageCount = 1,
    sheetCount = 1,
    skippedEmptyCount = 0,
    totalRows = 0,
    formulaCellsWithoutCache = 0,
    exportDelivery = null
  } = result;

  container.innerHTML = `
    <div class="pdf-result-card">
      <div>
        <h4 class="result-title-success">${t('modules.excelToPdf.success')}</h4>
        <p class="card-subdesc">
          ${escapeHtml(t('modules.excelToPdf.successMeta', { name: filename, size: formatFileSize(size) }))}
        </p>
      </div>

      <div class="result-metrics-grid">
        <div>
          <div class="meta-label">${t('modules.excelToPdf.metricsSheets')}</div>
          <div class="result-metric-value text-success">${sheetCount}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.excelToPdf.metricsPages')}</div>
          <div class="result-metric-value">${pageCount}</div>
        </div>
        <div>
          <div class="meta-label">${t('modules.excelToPdf.metricsRows')}</div>
          <div class="result-metric-value">${totalRows.toLocaleString()}</div>
        </div>
        ${skippedEmptyCount > 0 ? `
        <div>
          <div class="meta-label">${t('modules.excelToPdf.metricsSkippedEmpty')}</div>
          <div class="result-metric-value">${skippedEmptyCount}</div>
        </div>
        ` : ''}
      </div>

      ${formulaCellsWithoutCache > 0 ? `
        <div class="alert-box alert-warning">
          ${escapeHtml(t('modules.excelToPdf.uncachedFormulaWarning', { count: formulaCellsWithoutCache }))}
        </div>
      ` : ''}

      <div class="muted-caption">${t('modules.excelToPdf.limitationsNote')}</div>
      <div id="excel-pdf-delivery-feedback" class="status-feedback-line" aria-live="polite"></div>

      <div class="action-bar action-bar-end">
        <button type="button" class="btn btn-secondary" id="btn-preview-excel-pdf-output">
          ${t('modules.excelToPdf.previewPdfBtn')}
        </button>
        <button type="button" class="btn btn-outline btn-sm" id="btn-copy-excel-pdf-url" hidden>
          ${t('export.copyUrlBtn')}
        </button>
        <button type="button" class="btn btn-secondary" id="btn-retry-excel-pdf-export" ${shouldShowInlineRetry(exportDelivery) ? '' : 'hidden'}>
          ${t('export.retryBtn')}
        </button>
        <button type="button" class="btn btn-primary" id="btn-download-excel-pdf-again">
          ${t('modules.excelToPdf.downloadPdf')} (${escapeHtml(filename)})
        </button>
      </div>
    </div>
  `;

  const feedbackEl = container.querySelector('#excel-pdf-delivery-feedback');
  const dlBtn = container.querySelector('#btn-download-excel-pdf-again');
  const retryBtn = container.querySelector('#btn-retry-excel-pdf-export');
  const copyUrlBtn = container.querySelector('#btn-copy-excel-pdf-url');
  const previewBtn = container.querySelector('#btn-preview-excel-pdf-output');

  const syncDeliveryUi = (delivery, errMsg = '') => {
    if (feedbackEl) {
      feedbackEl.textContent = errMsg || delivery?.message || '';
      feedbackEl.classList.toggle('status-feedback-warning', Boolean(delivery?.restrictedWebView));
      feedbackEl.classList.toggle('status-feedback-error', Boolean(errMsg || delivery?.status === 'EXPORT_FAILED'));
    }
    if (retryBtn) {
      retryBtn.hidden = !(Boolean(errMsg) || shouldShowInlineRetry(delivery));
    }
    if (copyUrlBtn) {
      copyUrlBtn.hidden = !delivery?.restrictedWebView;
    }
  };

  syncDeliveryUi(exportDelivery);

  previewBtn?.addEventListener('click', async () => {
    await openPdfPreview(bytes, filename);
  });

  copyUrlBtn?.addEventListener('click', async () => {
    await copyCurrentPageUrlToClipboard(feedbackEl);
  });

  dlBtn?.addEventListener('click', async () => {
    if (dlBtn.disabled) return;
    dlBtn.disabled = true;
    if (retryBtn) retryBtn.disabled = true;
    try {
      const fp = buildSourceFingerprint();
      const reusable = mobileExportManager.getReusableArtifact('f4_excel_to_pdf', fp);
      const res = reusable
        ? await mobileExportManager.deliverOrReuseArtifact({
            artifactKey: 'f4_excel_to_pdf',
            sourceFingerprint: fp,
            record: reusable,
            fallbackDownloadMgr: downloadManager
          })
        : await mobileExportManager.exportDocument({
            blob: pdfBlob,
            filename,
            format: 'pdf',
            artifactKey: 'f4_excel_to_pdf',
            sourceFingerprint: fp,
            fallbackDownloadMgr: downloadManager
          });
      syncDeliveryUi(res);
    } catch (err) {
      syncDeliveryUi(null, err?.message || t('export.failed'));
    } finally {
      dlBtn.disabled = false;
      if (retryBtn) retryBtn.disabled = false;
    }
  });

  retryBtn?.addEventListener('click', async () => {
    if (retryBtn.disabled) return;
    retryBtn.disabled = true;
    if (dlBtn) dlBtn.disabled = true;
    if (feedbackEl) feedbackEl.textContent = t('export.retrying');
    try {
      const res = await mobileExportManager.retryExport({
        artifactKey: 'f4_excel_to_pdf',
        sourceFingerprint: buildSourceFingerprint(),
        fallbackDownloadMgr: downloadManager,
        throwOnError: true
      });
      syncDeliveryUi(res);
    } catch (err) {
      syncDeliveryUi(null, err?.message || t('export.failed'));
    } finally {
      retryBtn.disabled = false;
      if (dlBtn) dlBtn.disabled = false;
    }
  });
}

function renderError(container, err) {
  if (!container) return;
  const msg = mapExcelErrorMessage(err);
  container.innerHTML = `
    <div class="alert-box alert-error" role="alert">
      <h4 class="alert-title">${t('modules.excelToPdf.errorTitle')}</h4>
      <p class="alert-body">${escapeHtml(msg)}</p>
      ${state.workbook && state.workbook.nonEmptySheetCount > 0 ? `
        <div class="action-bar">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-retry-excel-pdf-run">${t('export.retryBtn')}</button>
        </div>
      ` : ''}
    </div>
  `;

  container.querySelector('#btn-retry-excel-pdf-run')?.addEventListener('click', async () => {
    await executeConversion();
  });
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
