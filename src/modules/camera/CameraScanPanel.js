/**
 * Universal Tools - F4 Camera Scan Panel UI Controller (WP-F4-RM-01)
 *
 * Implements the full inspectable Camera Scan workflow:
 *   Camera -> Capture -> Captured Image Preview -> Image Processing -> OCR -> Text Preview -> Export
 *
 * Uses existing OCR Studio CSS tokens (.ocr-card, .ocr-btn, .ocr-textarea, .ocr-banner)
 * for full Dark/Light Mode and VI/EN localization support.
 * Renders all OCR output and status text strictly via .value / .textContent (never innerHTML).
 */

import { t } from '../../i18n/index.js';
import { CameraStreamController, validateCapturedFrame } from './cameraStreamController.js';
import { CameraSessionService, CAMERA_OCR_STATUS } from './cameraSessionService.js';
import { mobileExportManager, shouldShowInlineRetry } from '../../shared/export/mobileExportManager.js';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function mapOcrStatusKey(ocrStatus) {
  switch (ocrStatus) {
    case CAMERA_OCR_STATUS.PROCESSING: return 'modules.ocr.common.statusProcessing';
    case CAMERA_OCR_STATUS.COMPLETED: return 'modules.ocr.common.statusCompleted';
    case CAMERA_OCR_STATUS.COMPLETED_WITH_WARNINGS: return 'modules.ocr.common.statusCompletedWarnings';
    case CAMERA_OCR_STATUS.NO_TEXT: return 'modules.ocr.common.classNoText';
    case CAMERA_OCR_STATUS.FAILED: return 'modules.ocr.common.statusFailed';
    default: return 'modules.ocr.camera.statusWaitingOcr';
  }
}

export function createCameraPanelController(options = {}) {
  const camera = options.cameraController || new CameraStreamController({
    onStreamStopped: () => {
      uiState.cameraActive = false;
      uiState.cameraReady = false;
      uiState.streamWidth = 0;
      uiState.streamHeight = 0;
      syncDom();
    }
  });
  const session = options.sessionService || new CameraSessionService({
    ocrEngineService: options.ocrEngineService,
    preprocessImageForOcr: options.preprocessImageForOcr,
    downloadManager: options.downloadManager
  });

  const uiState = {
    cameraActive: false,
    cameraReady: false,
    cameraStarting: false,
    selectionOpen: false,
    stagedFrame: null,
    streamWidth: 0,
    streamHeight: 0,
    language: 'vie',
    previewMode: 'split', // 'split' | 'image' | 'text'
    busyOcr: false,
    busyExport: false,
    progressPct: 0,
    progressMsg: '',
    statusMsg: '',
    errorMsg: '',
    warningMsg: '',
    showRawOcr: false,
    copied: false,
    retakePending: false,
    lastExportFormat: null,
    exportCanRetry: false
  };

  let rootEl = null;
  let ac = null;
  let fileSelectionSeq = 0;

  function renderHtml(hidden = true) {
    return `
      <section id="ocr-panel-camera" class="ocr-panel" role="tabpanel" aria-labelledby="ocr-tab-camera" ${hidden ? 'hidden' : ''}>
        <input type="file" id="cam-file-fallback" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" multiple class="ocr-file-input" aria-label="${t('modules.ocr.camera.choosePhotoBtn')}" />

        <div id="cam-capture-card" class="ocr-card">
          <h2 class="ocr-panel-title">${t('modules.ocr.camera.title')}</h2>
          <p class="ocr-panel-desc">${t('modules.ocr.camera.desc')}</p>

          <div
            id="cam-dropzone"
            class="ocr-dropzone ocr-dropzone-unified"
            role="button"
            tabindex="0"
            aria-label="${t('modules.ocr.camera.dropzoneLabel')}"
          >
            <p class="ocr-dropzone-label">${t('modules.ocr.camera.dropzoneLabel')}</p>
            <p class="ocr-dropzone-hint">${t('modules.ocr.camera.dropzoneHint')}</p>
            <div id="cam-input-selection" class="ocr-input-selection" hidden>
              <div class="ocr-input-selection-actions">
                <button type="button" class="ocr-btn ocr-btn-primary" id="cam-btn-choose-photo">${t('modules.ocr.camera.choosePhotoBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-start">${t('modules.ocr.camera.openCameraBtn')}</button>
              </div>
            </div>
          </div>

          <div id="cam-video-wrap" class="cam-video-wrap" hidden>
            <div class="cam-video-header">
              <span id="cam-stream-badge" class="cam-stream-badge">${t('modules.ocr.camera.streamWaiting')}</span>
            </div>
            <video id="cam-video" class="cam-video" autoplay playsinline muted></video>
            <div class="ocr-actions ocr-camera-stage-actions">
              <button type="button" class="ocr-btn ocr-btn-primary" id="cam-btn-capture" hidden disabled>${t('modules.ocr.camera.captureBtn')}</button>
              <button type="button" class="ocr-btn" id="cam-btn-stop" hidden>${t('modules.ocr.camera.stopCameraBtn')}</button>
            </div>
          </div>

          <div id="cam-staging-wrap" class="ocr-captured-review" hidden>
            <p class="ocr-meta-text">${t('modules.ocr.camera.stagingReviewHint')}</p>
            <div class="cam-image-stage">
              <img id="cam-staging-img" class="cam-preview-image" alt="${t('modules.ocr.camera.imagePreviewAlt')}" hidden />
            </div>
            <div class="ocr-actions ocr-camera-stage-actions">
              <button type="button" class="ocr-btn ocr-btn-primary" id="cam-btn-confirm-capture">${t('modules.ocr.camera.confirmCaptureBtn')}</button>
              <button type="button" class="ocr-btn" id="cam-btn-staging-retake">${t('modules.ocr.camera.retakeBtn')}</button>
            </div>
          </div>

          <div id="cam-status" class="ocr-meta-text" style="margin-top: 0.75rem;" aria-live="polite"></div>
        </div>

        <div id="cam-error-banner" class="ocr-banner ocr-banner-error" role="alert" hidden></div>
        <div id="cam-warning-banner" class="ocr-banner ocr-banner-warning" role="status" hidden></div>

        <div id="cam-workspace" class="cam-workspace" hidden>
          <div class="cam-preview-switcher" role="tablist" aria-label="${t('modules.ocr.camera.previewTabsLabel')}">
            <button type="button" class="ocr-tab cam-view-tab" id="cam-view-split" role="tab" aria-selected="true" data-cam-view="split">
              ${t('modules.ocr.camera.viewSplit')}
            </button>
            <button type="button" class="ocr-tab cam-view-tab" id="cam-view-image" role="tab" aria-selected="false" data-cam-view="image">
              ${t('modules.ocr.camera.viewImage')}
            </button>
            <button type="button" class="ocr-tab cam-view-tab" id="cam-view-text" role="tab" aria-selected="false" data-cam-view="text">
              ${t('modules.ocr.camera.viewText')}
            </button>
          </div>

          <div id="cam-preview-grid" class="cam-preview-grid" data-view-mode="split">
            <!-- Captured Image Preview Pane -->
            <div id="cam-image-preview-pane" class="ocr-card cam-pane">
              <div class="ocr-status-header" style="margin-bottom: 0.65rem;">
                <h3 class="ocr-panel-title" style="margin-bottom: 0;">${t('modules.ocr.camera.imagePreviewTitle')}</h3>
                <span id="cam-image-meta" class="ocr-meta-text"></span>
              </div>

              <div class="cam-image-stage">
                <img id="cam-captured-img" class="cam-preview-image" alt="${t('modules.ocr.camera.imagePreviewAlt')}" />
              </div>

              <div id="cam-pages-list" class="cam-pages-strip" hidden></div>

              <div class="ocr-controls-grid" style="margin-top: 0.85rem;">
                <div class="ocr-field">
                  <label for="cam-ocr-lang" class="ocr-label">${t('modules.ocr.common.languageLabel')}</label>
                  <select id="cam-ocr-lang" class="ocr-select">
                    <option value="vie" ${uiState.language === 'vie' ? 'selected' : ''}>${t('modules.ocr.common.langVie')}</option>
                    <option value="eng" ${uiState.language === 'eng' ? 'selected' : ''}>${t('modules.ocr.common.langEng')}</option>
                  </select>
                </div>
              </div>

              <div class="ocr-actions">
                <button type="button" class="ocr-btn ocr-btn-primary" id="cam-btn-run-ocr">${t('modules.ocr.camera.continueOcrBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-replace-photo">${t('modules.ocr.camera.replacePhotoBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-retake">${t('modules.ocr.camera.retakeBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-rotate">${t('modules.ocr.camera.rotateBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-clear-capture">${t('modules.ocr.camera.clearCaptureBtn')}</button>
              </div>
            </div>

            <!-- Recognized Text Preview Pane -->
            <div id="cam-text-preview-pane" class="ocr-card cam-pane">
              <div class="ocr-status-header" style="margin-bottom: 0.5rem;">
                <label for="cam-ocr-text" class="ocr-panel-title" style="margin-bottom: 0;">${t('modules.ocr.camera.textPreviewTitle')}</label>
                <span id="cam-ocr-metrics" class="ocr-meta-text"></span>
              </div>

              <div class="ocr-status-box" style="margin-bottom: 0.75rem;" aria-live="polite">
                <div class="ocr-status-header">
                  <span id="cam-ocr-status-text">${t('modules.ocr.camera.statusWaitingOcr')}</span>
                  <span id="cam-ocr-progress-pct">0%</span>
                </div>
                <div class="ocr-progress-track" role="progressbar" aria-label="${t('modules.ocr.common.progressLabel')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="cam-ocr-progress-track">
                  <div id="cam-ocr-progress-bar" class="ocr-progress-bar" style="width: 0%;"></div>
                </div>
                <div id="cam-ocr-progress-msg" class="ocr-meta-text"></div>
              </div>

              <div id="cam-text-mode-note" class="ocr-meta-text" style="margin-bottom: 0.4rem;" hidden></div>

              <textarea
                id="cam-ocr-text"
                class="ocr-textarea"
                placeholder="${t('modules.ocr.camera.textPreviewPlaceholder')}"
              ></textarea>

              <div class="ocr-actions">
                <button type="button" class="ocr-btn" id="cam-btn-copy" disabled>${t('modules.ocr.common.copyBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-rerun-ocr" disabled>${t('modules.ocr.camera.rerunOcrBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-toggle-raw" hidden>${t('modules.ocr.common.toggleRawBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-restore-text" hidden>${t('modules.ocr.camera.restoreTextBtn')}</button>
                <button type="button" class="ocr-btn" id="cam-btn-clear">${t('modules.ocr.camera.clearRestartBtn')}</button>
              </div>
            </div>
          </div>

          <!-- Export Bar -->
          <div id="cam-export-bar" class="ocr-card">
            <div class="ocr-status-header" style="margin-bottom: 0.5rem;">
              <h3 class="ocr-panel-title" style="margin-bottom: 0;">${t('modules.ocr.camera.exportTitle')}</h3>
              <span id="cam-export-hint" class="ocr-meta-text"></span>
            </div>
            <div class="ocr-actions" style="margin-top: 0.5rem;">
              <button type="button" class="ocr-btn ocr-btn-primary" id="cam-export-word" disabled>${t('modules.ocr.camera.exportWordBtn')}</button>
              <button type="button" class="ocr-btn" id="cam-export-pdf" disabled>${t('modules.ocr.camera.exportPdfBtn')}</button>
              <button type="button" class="ocr-btn" id="cam-btn-retry-export" hidden>${t('export.retryBtn')}</button>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function syncDom() {
    if (!rootEl || typeof rootEl.querySelector !== 'function') return;
    const q = (sel) => rootEl.querySelector(sel);

    const pages = session.getPages();
    const activePage = session.getActivePage();
    const state = session.getInspectableState(activePage?.id || null);
    const hasCapture = Boolean(activePage);
    const exportReadiness = session.getExportReadiness();
    const isBusy = uiState.busyOcr || uiState.busyExport || uiState.cameraStarting;

    // Camera controls & initial capture card visibility
    // Hide the empty capture card once an image is selected (unless live camera is active)
    const captureCard = q('#cam-capture-card');
    const camDropzone = q('#cam-dropzone');
    const camInputSelection = q('#cam-input-selection');
    const btnStart = q('#cam-btn-start');
    const btnCapture = q('#cam-btn-capture');
    const btnStop = q('#cam-btn-stop');
    const btnChoosePhoto = q('#cam-btn-choose-photo');
    const btnReplacePhoto = q('#cam-btn-replace-photo');
    const videoWrap = q('#cam-video-wrap');
    const streamBadge = q('#cam-stream-badge');
    const stagingWrap = q('#cam-staging-wrap');
    const stagingImg = q('#cam-staging-img');
    const hasStaged = Boolean(uiState.stagedFrame);

    if (captureCard) captureCard.hidden = hasCapture && !uiState.cameraActive;
    if (hasStaged && captureCard) captureCard.hidden = false;
    if (camDropzone) camDropzone.hidden = uiState.cameraActive || hasStaged;
    if (camInputSelection) camInputSelection.hidden = !uiState.selectionOpen || uiState.cameraActive || hasStaged;
    if (btnStart) btnStart.disabled = uiState.cameraStarting || uiState.busyOcr || uiState.busyExport;
    if (btnChoosePhoto) btnChoosePhoto.disabled = isBusy;
    if (btnReplacePhoto) btnReplacePhoto.disabled = isBusy;
    if (videoWrap) videoWrap.hidden = !uiState.cameraActive;
    if (stagingWrap) stagingWrap.hidden = !hasStaged;
    if (stagingImg) {
      if (hasStaged && uiState.stagedFrame?.previewUrl) {
        if (stagingImg.getAttribute?.('src') !== uiState.stagedFrame.previewUrl) {
          stagingImg.src = uiState.stagedFrame.previewUrl;
        }
        stagingImg.hidden = false;
      } else {
        stagingImg.removeAttribute?.('src');
        stagingImg.hidden = true;
      }
    }
    if (btnCapture) {
      btnCapture.hidden = !uiState.cameraActive;
      btnCapture.disabled = !uiState.cameraReady || uiState.busyOcr || uiState.busyExport;
    }
    if (btnStop) btnStop.hidden = !uiState.cameraActive;
    if (streamBadge) {
      streamBadge.textContent = uiState.cameraReady
        ? t('modules.ocr.camera.streamReady', { width: uiState.streamWidth, height: uiState.streamHeight })
        : t('modules.ocr.camera.streamWaiting');
    }

    // Status & banners
    const statusEl = q('#cam-status');
    const errBanner = q('#cam-error-banner');
    const warnBanner = q('#cam-warning-banner');
    if (statusEl) statusEl.textContent = uiState.statusMsg;
    if (errBanner) {
      errBanner.hidden = !uiState.errorMsg;
      errBanner.textContent = uiState.errorMsg;
    }
    const effectiveWarning = uiState.warningMsg || (state.warnings.length > 0 ? state.warnings.join(' ') : '');
    if (warnBanner) {
      warnBanner.hidden = !effectiveWarning;
      warnBanner.textContent = effectiveWarning;
    }

    // Workspace visibility (shown only after capture is confirmed!)
    const workspace = q('#cam-workspace');
    if (workspace) workspace.hidden = !hasCapture || hasStaged;

    // Preview switcher + explicit pane visibility sync (Split View, Captured Image View, Text View)
    const grid = q('#cam-preview-grid');
    const imagePane = q('#cam-image-preview-pane');
    const textPane = q('#cam-text-preview-pane');
    if (grid) grid.setAttribute('data-view-mode', uiState.previewMode);
    if (imagePane) imagePane.hidden = uiState.previewMode === 'text';
    if (textPane) textPane.hidden = uiState.previewMode === 'image';
    for (const mode of ['split', 'image', 'text']) {
      const tabBtn = q(`#cam-view-${mode}`);
      if (tabBtn) tabBtn.setAttribute('aria-selected', uiState.previewMode === mode ? 'true' : 'false');
    }

    // Captured Image Preview Pane
    const imgEl = q('#cam-captured-img');
    const metaEl = q('#cam-image-meta');
    const langSelect = q('#cam-ocr-lang');
    const btnRunOcr = q('#cam-btn-run-ocr');
    const btnRetake = q('#cam-btn-retake');
    const btnRotate = q('#cam-btn-rotate');
    const btnClearCapture = q('#cam-btn-clear-capture');

    if (langSelect) {
      langSelect.value = uiState.language;
      langSelect.disabled = isBusy;
    }
    if (btnRunOcr) btnRunOcr.disabled = !hasCapture || isBusy;
    if (btnRetake) btnRetake.disabled = !hasCapture || isBusy;
    if (btnRotate) btnRotate.disabled = !hasCapture || isBusy;
    if (btnClearCapture) btnClearCapture.disabled = !hasCapture || isBusy;

    if (hasCapture && activePage) {
      if (imgEl) {
        if (!activePage.previewUrl && activePage.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          try {
            activePage.previewUrl = URL.createObjectURL(activePage.blob);
          } catch {}
        }
        if (activePage.previewUrl) {
          if (imgEl.getAttribute?.('src') !== activePage.previewUrl) {
            imgEl.src = activePage.previewUrl;
          }
          imgEl.hidden = false;
        } else {
          imgEl.removeAttribute?.('src');
          imgEl.hidden = true;
        }
        imgEl.style.transform = activePage.rotation ? `rotate(${activePage.rotation}deg)` : '';
      }
      if (metaEl) {
        const mime = activePage.mimeType || 'image';
        const sizeLabel = formatBytes(activePage.sizeBytes || activePage.blob?.size || 0);
        const rotLabel = activePage.rotation ? ` • ${activePage.rotation}°` : '';
        metaEl.textContent = `${activePage.width} × ${activePage.height} px • ${mime} • ${sizeLabel}${rotLabel}`;
      }
    } else if (imgEl) {
      imgEl.removeAttribute('src');
      imgEl.hidden = true;
    }

    // Multi-page strip (rendered safely via DOM nodes, never innerHTML with untrusted data)
    const pagesStrip = q('#cam-pages-list');
    if (pagesStrip) {
      pagesStrip.hidden = pages.length <= 1;
      pagesStrip.textContent = '';
      if (pages.length > 1) {
        pages.forEach((pg, idx) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = `ocr-btn cam-page-chip${pg.id === activePage?.id ? ' ocr-btn-primary' : ''}`;
          chip.setAttribute('data-cam-select', pg.id);
          chip.textContent = `${t('modules.ocr.camera.pageLabel', { index: idx + 1 })} (${pg.width}×${pg.height})`;
          pagesStrip.appendChild(chip);
        });
      }
    }

    // Recognized Text Preview Pane
    const ocrStatusText = q('#cam-ocr-status-text');
    const ocrPct = q('#cam-ocr-progress-pct');
    const ocrTrack = q('#cam-ocr-progress-track');
    const ocrBar = q('#cam-ocr-progress-bar');
    const ocrMsg = q('#cam-ocr-progress-msg');
    const ocrMetrics = q('#cam-ocr-metrics');
    const textModeNote = q('#cam-text-mode-note');
    const textArea = q('#cam-ocr-text');
    const btnCopy = q('#cam-btn-copy');
    const btnRerun = q('#cam-btn-rerun-ocr');
    const btnToggleRaw = q('#cam-btn-toggle-raw');
    const btnRestore = q('#cam-btn-restore-text');
    const btnClear = q('#cam-btn-clear');

    if (ocrStatusText) ocrStatusText.textContent = t(mapOcrStatusKey(state.ocrStatus));
    if (ocrPct) ocrPct.textContent = `${uiState.progressPct}%`;
    if (ocrTrack) ocrTrack.setAttribute('aria-valuenow', String(uiState.progressPct));
    if (ocrBar) ocrBar.style.width = `${uiState.progressPct}%`;
    if (ocrMsg) ocrMsg.textContent = uiState.progressMsg;

    const hasOcrRan = state.ocrStatus !== CAMERA_OCR_STATUS.IDLE;
    if (ocrMetrics) {
      if (hasOcrRan && state.ocrConfidence !== null) {
        ocrMetrics.textContent = t('modules.ocr.image.confidence', {
          value: state.ocrConfidence ?? 0,
          ms: state.ocrDurationMs ?? 0
        });
      } else {
        ocrMetrics.textContent = '';
      }
    }

    const canInspectRaw = Boolean(
      hasOcrRan &&
      state.rawText.trim().length > 0 &&
      (state.hasUncertainText || state.rawText.trim() !== state.processedText.trim())
    );
    const isEdited = state.editedText !== null && state.editedText !== state.processedText;

    if (textArea) {
      const displayVal = (uiState.showRawOcr && canInspectRaw) ? state.rawText : state.previewText;
      if (textArea.value !== displayVal) {
        textArea.value = displayVal;
      }
      textArea.readOnly = uiState.showRawOcr || uiState.busyOcr || !hasOcrRan;
    }

    if (textModeNote) {
      if (uiState.showRawOcr && canInspectRaw) {
        textModeNote.hidden = false;
        textModeNote.textContent = t('modules.ocr.camera.viewingRawNote');
      } else if (isEdited) {
        textModeNote.hidden = false;
        textModeNote.textContent = t('modules.ocr.camera.editedTextNote');
      } else {
        textModeNote.hidden = true;
        textModeNote.textContent = '';
      }
    }

    const activeTextForCopy = (uiState.showRawOcr && canInspectRaw) ? state.rawText : state.previewText;
    if (btnCopy) {
      btnCopy.disabled = !activeTextForCopy || activeTextForCopy.trim().length === 0;
      btnCopy.textContent = uiState.copied ? t('modules.ocr.common.copiedBtn') : t('modules.ocr.common.copyBtn');
    }
    if (btnRerun) btnRerun.disabled = !hasCapture || isBusy;
    if (btnToggleRaw) {
      btnToggleRaw.hidden = !canInspectRaw;
      btnToggleRaw.textContent = uiState.showRawOcr
        ? t('modules.ocr.common.hideRawBtn')
        : t('modules.ocr.common.toggleRawBtn');
    }
    if (btnRestore) btnRestore.hidden = !isEdited || uiState.showRawOcr;
    if (btnClear) btnClear.disabled = isBusy;

    // Export Bar (Word .docx & Text PDF .pdf — Excel removed from F4 Camera Scan UI)
    const exportHint = q('#cam-export-hint');
    const btnExWord = q('#cam-export-word');
    const btnExPdf = q('#cam-export-pdf');
    const btnRetryExport = q('#cam-btn-retry-export');
    const canExport = exportReadiness.ready && !isBusy;

    if (btnExWord) btnExWord.disabled = !canExport;
    if (btnExPdf) btnExPdf.disabled = !canExport;
    if (btnRetryExport) {
      btnRetryExport.hidden = !(exportReadiness.ready && uiState.lastExportFormat && uiState.exportCanRetry);
      btnRetryExport.disabled = isBusy;
    }
    if (exportHint) {
      exportHint.textContent = exportReadiness.ready
        ? t('modules.ocr.camera.exportReadyHint')
        : (exportReadiness.reason || '');
    }
  }

  async function decodeFileToFrame(file) {
    if (!file || typeof file.size !== 'number' || file.size <= 0) {
      const err = new Error('Tệp ảnh rỗng hoặc không hợp lệ.');
      err.code = 'CAMERA_EMPTY_CAPTURE';
      throw err;
    }
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
      const err = new Error('Trình duyệt không hỗ trợ giải mã ảnh cục bộ.');
      err.code = 'CAMERA_UNSUPPORTED';
      throw err;
    }

    let bmp = null;
    const c = document.createElement('canvas');
    try {
      try {
        bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        bmp = await createImageBitmap(file);
      }
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const imgData = ctx.getImageData(0, 0, bmp.width, bmp.height);
      const validation = validateCapturedFrame({
        blob: file,
        rgba: imgData.data,
        width: bmp.width,
        height: bmp.height,
        requireBlob: true
      });
      return {
        blob: file,
        rgba: imgData.data,
        width: validation.width,
        height: validation.height,
        mimeType: validation.mimeType,
        sizeBytes: validation.sizeBytes
      };
    } finally {
      if (bmp && typeof bmp.close === 'function') {
        try { bmp.close(); } catch {}
      }
      c.width = 0;
      c.height = 0;
    }
  }

  async function handleRunOcr() {
    if (uiState.busyOcr || uiState.busyExport) return;
    const activePage = session.getActivePage();
    if (!activePage) {
      uiState.errorMsg = t('modules.ocr.camera.noCaptureError');
      syncDom();
      return;
    }

    uiState.busyOcr = true;
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    uiState.copied = false;
    uiState.showRawOcr = false;
    uiState.progressPct = 5;
    uiState.progressMsg = t('modules.ocr.common.statusProcessing');
    syncDom();

    try {
      await session.recognizeAllPages({
        language: uiState.language,
        onProgress: (ev) => {
          const pageFraction = typeof ev?.progress === 'number' ? ev.progress : 0;
          const total = ev?.pageCount || 1;
          const idx = ev?.pageIndex || 0;
          const overall = Math.round(((idx + pageFraction) / total) * 100);
          uiState.progressPct = Math.max(uiState.progressPct, Math.min(99, overall));
          uiState.progressMsg = ev?.message || '';
          syncDom();
        }
      });
      uiState.progressPct = 100;
      uiState.progressMsg = '';
      const st = session.getInspectableState();
      uiState.statusMsg = st.ocrStatus === CAMERA_OCR_STATUS.NO_TEXT
        ? t('modules.ocr.common.classNoText')
        : t('modules.ocr.camera.ocrCompletedStatus');
    } catch (err) {
      uiState.errorMsg = err?.message || String(err);
      uiState.progressPct = 0;
      uiState.progressMsg = '';
    } finally {
      uiState.busyOcr = false;
      syncDom();
    }
  }

  async function handleExport(format, { isRetry = false } = {}) {
    if (uiState.busyOcr || uiState.busyExport) return;
    const readiness = session.getExportReadiness();
    if (!readiness.ready) {
      uiState.errorMsg = readiness.reason;
      syncDom();
      return;
    }

    const targetFormat = format || uiState.lastExportFormat || 'word';
    uiState.lastExportFormat = targetFormat;
    uiState.busyExport = true;
    uiState.errorMsg = '';
    uiState.statusMsg = isRetry ? t('export.retrying') : t(`modules.ocr.camera.exporting_${targetFormat}`);
    syncDom();

    const artifactKey = targetFormat === 'word' ? 'f4_camera_word' : 'f4_camera_pdf';
    const rev = typeof session.getRevision === 'function' ? session.getRevision() : 0;
    const fingerprint = targetFormat === 'word'
      ? `rev_${rev}_${uiState.language}_word`
      : `rev_${rev}_${uiState.language}_pdf_txt`;

    const runConversionWithoutAutoDownload = async () => {
      if (targetFormat === 'word') {
        const built = await session.exportToWord({
          language: uiState.language,
          autoDownload: false,
          onProgress: (_, m) => { uiState.statusMsg = m; syncDom(); }
        });
        return { blob: built.docxBlob, filename: built.filename, format: 'docx', sourceFingerprint: fingerprint };
      }
      const built = await session.exportToPdf({
        language: uiState.language,
        embedOriginalImage: false,
        autoDownload: false,
        onProgress: (_, m) => { uiState.statusMsg = m; syncDom(); }
      });
      return { blob: built.pdfBlob, bytes: built.pdfBytes, filename: built.filename, format: 'pdf', sourceFingerprint: fingerprint };
    };

    mobileExportManager.registerRetryProducer(artifactKey, runConversionWithoutAutoDownload, fingerprint);

    try {
      const reusable = mobileExportManager.getReusableArtifact(artifactKey, fingerprint);
      let delivery = null;
      let filename = reusable?.filename || '';

      if (isRetry) {
        delivery = await mobileExportManager.retryExport({
          artifactKey,
          sourceFingerprint: fingerprint,
          retryProducer: runConversionWithoutAutoDownload,
          fallbackDownloadMgr: session.downloadMgr,
          throwOnError: true,
          onStatusChange: (_, m) => { if (m) { uiState.statusMsg = m; syncDom(); } }
        });
        filename = delivery?.filename || delivery?.record?.filename || filename;
      } else if (reusable) {
        delivery = await mobileExportManager.deliverOrReuseArtifact({
          artifactKey,
          sourceFingerprint: fingerprint,
          record: reusable,
          retryProducer: runConversionWithoutAutoDownload,
          fallbackDownloadMgr: session.downloadMgr,
          onStatusChange: (_, m) => { if (m) { uiState.statusMsg = m; syncDom(); } }
        });
        filename = delivery?.filename || reusable.filename;
      } else {
        const res = targetFormat === 'word'
          ? await session.exportToWord({
              language: uiState.language,
              onProgress: (_, m) => { uiState.statusMsg = m; syncDom(); }
            })
          : await session.exportToPdf({
              language: uiState.language,
              embedOriginalImage: false,
              onProgress: (_, m) => { uiState.statusMsg = m; syncDom(); }
            });
        delivery = res?.exportDelivery || null;
        filename = res?.filename || filename;
      }

      uiState.exportCanRetry = shouldShowInlineRetry(delivery);
      if (delivery?.status === 'EXPORT_FAILED') {
        uiState.errorMsg = delivery.message || t('export.failed');
      } else if (delivery?.restrictedWebView) {
        uiState.warningMsg = delivery.message;
        uiState.statusMsg = delivery.message;
      } else {
        uiState.statusMsg = delivery?.message
          ? `${filename} — ${delivery.message}`
          : t('modules.ocr.camera.exportSuccessStatus', { filename });
      }
    } catch (err) {
      uiState.exportCanRetry = true;
      uiState.errorMsg = err?.message || String(err);
    } finally {
      uiState.busyExport = false;
      syncDom();
    }
  }

  function bindEvents(container) {
    unmount();
    rootEl = container?.querySelector?.('#ocr-panel-camera') || container;
    if (!rootEl || typeof rootEl.querySelector !== 'function') return () => {};
    ac = new AbortController();
    const { signal } = ac;
    const q = (sel) => rootEl.querySelector(sel);

    const videoEl = q('#cam-video');
    const stagingWrapEl = q('#cam-staging-wrap');

    const clearStagedFrame = () => {
      if (uiState.stagedFrame?.previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(uiState.stagedFrame.previewUrl); } catch {}
      }
      uiState.stagedFrame = null;
    };

    const commitCapturedFrame = (frame) => {
      if (uiState.retakePending) {
        session.replaceActivePage(frame);
        uiState.retakePending = false;
      } else {
        session.addPage(frame);
      }
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.statusMsg = t('modules.ocr.camera.capturedStatus', {
        count: session.getPages().length,
        width: frame.width,
        height: frame.height
      });
    };

    const startCameraStream = async () => {
      if (uiState.cameraStarting) return;
      clearStagedFrame();
      uiState.cameraStarting = true;
      uiState.errorMsg = '';
      uiState.statusMsg = t('modules.ocr.camera.startingCamera');
      syncDom();
      try {
        const info = await camera.start(videoEl);
        uiState.cameraActive = true;
        uiState.cameraReady = Boolean(info.ready);
        uiState.streamWidth = info.width || 0;
        uiState.streamHeight = info.height || 0;
        uiState.statusMsg = t('modules.ocr.camera.cameraReadyStatus');
      } catch (err) {
        uiState.cameraActive = false;
        uiState.cameraReady = false;
        uiState.errorMsg = err?.message || String(err);
        uiState.statusMsg = '';
      } finally {
        uiState.cameraStarting = false;
        syncDom();
      }
    };

    q('#cam-dropzone')?.addEventListener('click', (e) => {
      if (e.target?.closest?.('#cam-btn-choose-photo') || e.target?.closest?.('#cam-btn-start')) return;
      uiState.selectionOpen = true;
      syncDom();
    }, { signal });

    q('#cam-dropzone')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        uiState.selectionOpen = true;
        syncDom();
      }
    }, { signal });

    q('#cam-btn-start')?.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      return startCameraStream();
    }, { signal });

    q('#cam-btn-capture')?.addEventListener('click', async () => {
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.copied = false;
      uiState.showRawOcr = false;
      try {
        const frame = await camera.captureFrame();
        camera.stop();
        uiState.cameraActive = false;
        uiState.cameraReady = false;

        // If #cam-staging-wrap exists in DOM, require explicit "Xác nhận" before committing to OCR workspace!
        if (stagingWrapEl) {
          clearStagedFrame();
          let previewUrl = '';
          if (frame.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            try { previewUrl = URL.createObjectURL(frame.blob); } catch {}
          }
          uiState.stagedFrame = { ...frame, previewUrl };
          uiState.statusMsg = t('modules.ocr.camera.stagingReviewHint');
        } else {
          commitCapturedFrame(frame);
        }
      } catch (err) {
        uiState.errorMsg = err?.message || String(err);
      }
      syncDom();
    }, { signal });

    q('#cam-btn-confirm-capture')?.addEventListener('click', () => {
      if (!uiState.stagedFrame) return;
      const frame = { ...uiState.stagedFrame };
      delete frame.previewUrl;
      clearStagedFrame();
      commitCapturedFrame(frame);
      syncDom();
    }, { signal });

    q('#cam-btn-staging-retake')?.addEventListener('click', () => {
      clearStagedFrame();
      return startCameraStream();
    }, { signal });

    q('#cam-btn-stop')?.addEventListener('click', () => {
      camera.stop();
      uiState.cameraActive = false;
      uiState.cameraReady = false;
      uiState.streamWidth = 0;
      uiState.streamHeight = 0;
      uiState.statusMsg = t('modules.ocr.camera.cameraStoppedStatus');
      syncDom();
    }, { signal });

    const fileFallbackInput = q('#cam-file-fallback');
    q('#cam-btn-choose-photo')?.addEventListener('click', () => {
      if (uiState.busyOcr || uiState.busyExport) return;
      uiState.retakePending = false;
      fileFallbackInput?.click();
    }, { signal });

    q('#cam-btn-replace-photo')?.addEventListener('click', () => {
      if (uiState.busyOcr || uiState.busyExport) return;
      uiState.retakePending = true;
      fileFallbackInput?.click();
    }, { signal });

    fileFallbackInput?.addEventListener('change', async (e) => {
      const seq = ++fileSelectionSeq;
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.copied = false;
      uiState.showRawOcr = false;
      const files = Array.from(e.target?.files || []);
      try { e.target.value = ''; } catch {}
      if (files.length === 0) return;

      for (const file of files) {
        try {
          const frame = await decodeFileToFrame(file);
          if (seq !== fileSelectionSeq) return; // Suppress stale async decode
          if (uiState.retakePending) {
            session.replaceActivePage(frame);
            uiState.retakePending = false;
          } else {
            session.addPage(frame);
          }
          uiState.progressPct = 0;
          uiState.progressMsg = '';
        } catch (err) {
          if (seq !== fileSelectionSeq) return;
          uiState.errorMsg = err?.message || String(err);
        }
      }
      if (seq !== fileSelectionSeq) return;
      if (!uiState.errorMsg) {
        const pg = session.getActivePage();
        uiState.statusMsg = t('modules.ocr.camera.capturedStatus', {
          count: session.getPages().length,
          width: pg?.width || 0,
          height: pg?.height || 0
        });
      }
      syncDom();
    }, { signal });

    // Preview mode switcher tabs
    for (const mode of ['split', 'image', 'text']) {
      q(`#cam-view-${mode}`)?.addEventListener('click', () => {
        uiState.previewMode = mode;
        syncDom();
      }, { signal });
    }

    // Multi-page chip selection
    q('#cam-pages-list')?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-cam-select]');
      if (!btn) return;
      session.setActivePage(btn.getAttribute('data-cam-select'));
      uiState.showRawOcr = false;
      uiState.copied = false;
      syncDom();
    }, { signal });

    // Language selector (strictly 'vie' | 'eng')
    q('#cam-ocr-lang')?.addEventListener('change', (e) => {
      const val = e.target?.value;
      if (val === 'vie' || val === 'eng') {
        uiState.language = val;
      }
    }, { signal });

    q('#cam-btn-run-ocr')?.addEventListener('click', () => handleRunOcr(), { signal });
    q('#cam-btn-rerun-ocr')?.addEventListener('click', () => handleRunOcr(), { signal });

    q('#cam-btn-retake')?.addEventListener('click', async () => {
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.copied = false;
      uiState.showRawOcr = false;
      uiState.retakePending = true;
      uiState.statusMsg = t('modules.ocr.camera.retakeReadyStatus');
      if (!uiState.cameraActive && camera.isLiveCameraSupported()) {
        try {
          uiState.cameraStarting = true;
          syncDom();
          const info = await camera.start(videoEl);
          uiState.cameraActive = true;
          uiState.cameraReady = Boolean(info.ready);
          uiState.streamWidth = info.width || 0;
          uiState.streamHeight = info.height || 0;
        } catch (err) {
          uiState.errorMsg = err?.message || String(err);
        } finally {
          uiState.cameraStarting = false;
        }
      }
      syncDom();
    }, { signal });

    q('#cam-btn-rotate')?.addEventListener('click', () => {
      const active = session.getActivePage();
      if (!active) return;
      session.rotatePage(active.id, 90);
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.showRawOcr = false;
      uiState.statusMsg = t('modules.ocr.camera.rotatedStatus', { deg: active.rotation });
      syncDom();
    }, { signal });

    q('#cam-btn-clear-capture')?.addEventListener('click', () => {
      const active = session.getActivePage();
      if (active) session.deletePage(active.id);
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.showRawOcr = false;
      uiState.copied = false;
      uiState.retakePending = false;
      uiState.statusMsg = t('modules.ocr.camera.clearedStatus');
      syncDom();
    }, { signal });

    q('#cam-btn-clear')?.addEventListener('click', () => {
      session.clearSession();
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.showRawOcr = false;
      uiState.copied = false;
      uiState.retakePending = false;
      uiState.statusMsg = t('modules.ocr.camera.clearedStatus');
      syncDom();
    }, { signal });

    q('#cam-ocr-text')?.addEventListener('input', (e) => {
      if (uiState.showRawOcr) return;
      const active = session.getActivePage();
      if (!active) return;
      session.setEditedText(active.id, e.target?.value ?? '');
      uiState.copied = false;
      syncDom();
    }, { signal });

    q('#cam-btn-copy')?.addEventListener('click', async () => {
      const st = session.getInspectableState();
      const textToCopy = uiState.showRawOcr ? st.rawText : st.previewText;
      if (!textToCopy || textToCopy.trim().length === 0) return;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(textToCopy);
        }
        uiState.copied = true;
        syncDom();
      } catch {
        uiState.errorMsg = t('modules.ocr.common.copyFailed');
        syncDom();
      }
    }, { signal });

    q('#cam-btn-toggle-raw')?.addEventListener('click', () => {
      uiState.showRawOcr = !uiState.showRawOcr;
      syncDom();
    }, { signal });

    q('#cam-btn-restore-text')?.addEventListener('click', () => {
      const active = session.getActivePage();
      if (!active) return;
      session.restoreProcessedText(active.id);
      uiState.copied = false;
      syncDom();
    }, { signal });

    q('#cam-export-word')?.addEventListener('click', () => handleExport('word'), { signal });
    q('#cam-export-pdf')?.addEventListener('click', () => handleExport('pdf'), { signal });
    q('#cam-btn-retry-export')?.addEventListener('click', () => handleExport(uiState.lastExportFormat || 'word', { isRetry: true }), { signal });

    syncDom();
    return () => unmount();
  }

  /**
   * Releases live camera hardware tracks and detaches DOM listeners when leaving the tab.
   * Preserves captured session data across OCR Studio tab switches.
   */
  function unmount() {
    camera.stop();
    if (uiState.stagedFrame?.previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(uiState.stagedFrame.previewUrl); } catch {}
    }
    uiState.stagedFrame = null;
    uiState.selectionOpen = false;
    uiState.cameraActive = false;
    uiState.cameraReady = false;
    uiState.cameraStarting = false;
    uiState.streamWidth = 0;
    uiState.streamHeight = 0;
    if (ac) {
      ac.abort();
      ac = null;
    }
    rootEl = null;
  }

  /**
   * Full teardown when leaving OCR Studio completely (stops camera & revokes all Blob URLs).
   */
  function dispose() {
    unmount();
    session.clearSession();
  }

  return {
    renderHtml,
    bindEvents,
    unmount,
    dispose,
    getUiState: () => ({ ...uiState, inspectable: session.getInspectableState() }),
    getSession: () => session,
    getCamera: () => camera
  };
}
