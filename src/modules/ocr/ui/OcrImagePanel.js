/**
 * Universal Tools - Image & Unified Camera OCR Panel (WP-2.3.5 Gate 4 / WP-MOBILE-UX-RM-01)
 * Strictly lazy-loads ocrImageWorkflowService.js on user action.
 * Zero static imports of workflow services, OcrEngineService, or Tesseract.js.
 * Renders all OCR output strictly via .value / .textContent (never innerHTML).
 *
 * Unified Input & Camera State Machine:
 *   INPUT_SELECTION -> CAMERA_PERMISSION -> LIVE_CAMERA -> CAPTURED_PREVIEW -> CONFIRMED_IMAGE -> OCR_PROCESSING
 */

import { t } from '../../../i18n/index.js';
import { CameraStreamController } from '../../camera/cameraStreamController.js';
import { shouldShowInlineRetry } from '../../../shared/export/mobileExportManager.js';

export const OCR_INPUT_STATES = Object.freeze({
  IDLE: 'IDLE',
  INPUT_SELECTION: 'INPUT_SELECTION',
  CAMERA_PERMISSION: 'CAMERA_PERMISSION',
  LIVE_CAMERA: 'LIVE_CAMERA',
  CAPTURED_PREVIEW: 'CAPTURED_PREVIEW',
  CONFIRMED_IMAGE: 'CONFIRMED_IMAGE',
  OCR_PROCESSING: 'OCR_PROCESSING'
});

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
    case 'cancelled': return 'modules.ocr.common.statusCancelled';
    case 'failed': return 'modules.ocr.common.statusFailed';
    default: return 'modules.ocr.common.statusIdle';
  }
}

export function createImagePanelController(options = {}) {
  const loadService = options.loadService || (async () => {
    const mod = await import('../workflows/ocrImageWorkflowService.js');
    return mod.ocrImageWorkflowService;
  });

  const isSecureContextFn = options.isSecureContextFn || (() => {
    if (typeof window !== 'undefined' && typeof window.isSecureContext === 'boolean') {
      return window.isSecureContext;
    }
    return true;
  });

  const camera = options.cameraController || new CameraStreamController({
    onStreamStopped: () => {
      if (uiState.inputFlowState === OCR_INPUT_STATES.LIVE_CAMERA) {
        uiState.cameraStreamWidth = 0;
        uiState.cameraStreamHeight = 0;
        syncDom(activeMountToken);
      }
    }
  });

  const uiState = {
    service: null,
    workflowState: 'idle',
    inputFlowState: OCR_INPUT_STATES.IDLE,
    cameraStreamWidth: 0,
    cameraStreamHeight: 0,
    language: 'vie',
    fileMeta: null,
    progressPct: 0,
    progressMsg: '',
    result: null,
    showRawUncertain: false,
    errorMsg: '',
    warningMsg: '',
    copied: false,
    lastExportKind: null,
    canRetryExport: false
  };

  let stagedCapture = null; // { blob, width, height, mimeType, sizeBytes, previewUrl }
  let activeMountToken = 0;
  let selectionSeq = 0;
  let activeRoot = null;
  let activeCleanup = null;

  async function ensureService() {
    if (!uiState.service) {
      uiState.service = await loadService();
    }
    return uiState.service;
  }

  function revokeStagedPreviewUrl() {
    if (stagedCapture?.previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(stagedCapture.previewUrl);
      } catch {}
    }
    stagedCapture = null;
  }

  function stopCamera({ resetToSelection = false } = {}) {
    camera.stop();
    uiState.cameraStreamWidth = 0;
    uiState.cameraStreamHeight = 0;
    revokeStagedPreviewUrl();
    if (resetToSelection) {
      uiState.inputFlowState = uiState.fileMeta
        ? OCR_INPUT_STATES.CONFIRMED_IMAGE
        : OCR_INPUT_STATES.INPUT_SELECTION;
    } else if (
      uiState.inputFlowState === OCR_INPUT_STATES.CAMERA_PERMISSION ||
      uiState.inputFlowState === OCR_INPUT_STATES.LIVE_CAMERA ||
      uiState.inputFlowState === OCR_INPUT_STATES.CAPTURED_PREVIEW
    ) {
      uiState.inputFlowState = uiState.fileMeta
        ? OCR_INPUT_STATES.CONFIRMED_IMAGE
        : OCR_INPUT_STATES.IDLE;
    }
  }

  function renderHtml(hidden = false) {
    return `
      <section
        id="ocr-panel-image"
        class="ocr-panel"
        role="tabpanel"
        aria-labelledby="ocr-tab-image"
        ${hidden ? 'hidden' : ''}
      >
        <div class="ocr-card">
          <h2 class="ocr-panel-title">${t('modules.ocr.image.title')}</h2>
          <p class="ocr-panel-desc">${t('modules.ocr.image.desc')}</p>

          <input
            id="ocr-img-file-input"
            class="ocr-file-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            aria-label="${t('modules.ocr.image.chooseFileBtn')}"
          />
          <input
            id="ocr-img-camera-fallback-input"
            class="ocr-file-input"
            type="file"
            accept="image/*"
            capture="environment"
            aria-label="${t('modules.ocr.image.enableCameraBtn')}"
          />

          <div
            id="ocr-img-dropzone"
            class="ocr-dropzone ocr-dropzone-unified"
            role="button"
            tabindex="0"
            aria-expanded="false"
            aria-label="${t('modules.ocr.image.dropzoneLabel')}"
          >
            <p class="ocr-dropzone-label">${t('modules.ocr.image.dropzoneLabel')}</p>
            <p class="ocr-dropzone-hint">${t('modules.ocr.image.dropzoneHint')}</p>

            <div id="ocr-img-input-selection" class="ocr-input-selection" hidden>
              <p class="ocr-input-selection-prompt">${t('modules.ocr.image.inputSelectionPrompt')}</p>
              <div class="ocr-input-selection-actions">
                <button type="button" id="ocr-img-select-btn" class="ocr-btn ocr-btn-primary">
                  ${t('modules.ocr.image.chooseFileBtn')}
                </button>
                <button type="button" id="ocr-img-camera-btn" class="ocr-btn">
                  ${t('modules.ocr.image.enableCameraBtn')}
                </button>
              </div>
            </div>
          </div>

          <div id="ocr-img-camera-stage" class="ocr-camera-stage" hidden>
            <div id="ocr-img-live-wrap" class="cam-video-wrap" hidden>
              <div class="cam-video-header">
                <span id="ocr-img-camera-badge" class="cam-stream-badge">${t('modules.ocr.camera.streamWaiting')}</span>
              </div>
              <video id="ocr-img-camera-video" class="cam-video" autoplay playsinline muted></video>
              <div class="ocr-actions ocr-camera-stage-actions">
                <button type="button" id="ocr-img-capture-btn" class="ocr-btn ocr-btn-primary" disabled>
                  ${t('modules.ocr.image.capturePhotoBtn')}
                </button>
                <button type="button" id="ocr-img-camera-cancel-btn" class="ocr-btn">
                  ${t('actions.cancel')}
                </button>
              </div>
            </div>

            <div id="ocr-img-captured-wrap" class="ocr-captured-review" hidden>
              <p class="ocr-meta-text">${t('modules.ocr.image.capturedReviewHint')}</p>
              <div class="ocr-preview-stage">
                <img id="ocr-img-captured-preview" class="ocr-preview-img" alt="${t('modules.ocr.image.capturedAlt')}" hidden />
              </div>
              <div class="ocr-actions ocr-camera-stage-actions">
                <button type="button" id="ocr-img-confirm-btn" class="ocr-btn ocr-btn-primary">
                  ${t('modules.ocr.image.confirmPhotoBtn')}
                </button>
                <button type="button" id="ocr-img-retake-btn" class="ocr-btn">
                  ${t('modules.ocr.image.retakePhotoBtn')}
                </button>
                <button type="button" id="ocr-img-capture-cancel-btn" class="ocr-btn">
                  ${t('actions.cancel')}
                </button>
              </div>
            </div>
          </div>

          <div id="ocr-img-preview-row" class="ocr-preview-row" hidden>
            <div class="ocr-meta-text ocr-preview-meta">
              <div>
                <div id="ocr-img-file-info" class="ocr-meta-primary"></div>
                <div id="ocr-img-dimensions"></div>
              </div>
              <button type="button" id="ocr-img-replace-btn" class="ocr-btn">
                ${t('modules.ocr.image.replaceFileBtn')}
              </button>
            </div>
            <div class="ocr-preview-stage">
              <img id="ocr-img-preview" class="ocr-preview-img" alt="${t('modules.ocr.image.previewAlt')}" hidden />
            </div>
          </div>

          <div class="ocr-controls-grid">
            <div class="ocr-field">
              <label for="ocr-img-lang" class="ocr-label">${t('modules.ocr.common.languageLabel')}</label>
              <select id="ocr-img-lang" class="ocr-select">
                <option value="vie" ${uiState.language === 'vie' ? 'selected' : ''}>${t('modules.ocr.common.langVie')}</option>
                <option value="eng" ${uiState.language === 'eng' ? 'selected' : ''}>${t('modules.ocr.common.langEng')}</option>
              </select>
            </div>
          </div>

          <div class="ocr-actions">
            <button type="button" id="ocr-img-start-btn" class="ocr-btn ocr-btn-primary" disabled>
              ${t('modules.ocr.common.startBtn')}
            </button>
            <button type="button" id="ocr-img-cancel-btn" class="ocr-btn ocr-btn-danger" hidden>
              ${t('modules.ocr.common.cancelBtn')}
            </button>
            <button type="button" id="ocr-img-retry-btn" class="ocr-btn" hidden>
              ${t('modules.ocr.common.retryBtn')}
            </button>
            <button type="button" id="ocr-img-clear-btn" class="ocr-btn" hidden>
              ${t('modules.ocr.common.clearBtn')}
            </button>
          </div>
        </div>

        <div class="ocr-status-box" aria-live="polite">
          <div class="ocr-status-header">
            <span id="ocr-img-status-text">${t(mapStatusKey(uiState.workflowState))}</span>
            <span id="ocr-img-progress-pct">${uiState.progressPct}%</span>
          </div>
          <div class="ocr-progress-track" role="progressbar" aria-label="${t('modules.ocr.common.progressLabel')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${uiState.progressPct}" id="ocr-img-progress-track">
            <div id="ocr-img-progress-bar" class="ocr-progress-bar" style="width: ${uiState.progressPct}%;"></div>
          </div>
          <div id="ocr-img-progress-msg" class="ocr-meta-text"></div>
        </div>

        <div id="ocr-img-error-banner" class="ocr-banner ocr-banner-error" role="alert" hidden></div>
        <div id="ocr-img-warning-banner" class="ocr-banner ocr-banner-warning" role="status" hidden></div>

        <div id="ocr-img-result-card" class="ocr-card" hidden>
          <div class="ocr-status-header" style="margin-bottom: 0.65rem;">
            <label for="ocr-img-result-text" class="ocr-panel-title" style="margin-bottom: 0;">${t('modules.ocr.common.resultTitle')}</label>
            <span id="ocr-img-result-metrics" class="ocr-meta-text"></span>
          </div>
          <textarea
            id="ocr-img-result-text"
            class="ocr-textarea"
            readonly
            placeholder="${t('modules.ocr.common.resultPlaceholder')}"
          ></textarea>
          <div class="ocr-actions">
            <button type="button" id="ocr-img-toggle-raw-btn" class="ocr-btn" hidden>
              ${t('modules.ocr.common.toggleRawBtn')}
            </button>
            <button type="button" id="ocr-img-copy-btn" class="ocr-btn">
              ${t('modules.ocr.common.copyBtn')}
            </button>
            <button type="button" id="ocr-img-export-btn" class="ocr-btn ocr-btn-primary">
              ${t('modules.ocr.common.exportTxtBtn')}
            </button>
            <button type="button" id="ocr-img-export-pdf-btn" class="ocr-btn">
              ${t('modules.ocr.common.exportPdfBtn')}
            </button>
            <button type="button" id="ocr-img-export-retry-btn" class="ocr-btn" hidden>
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

    const previewRow = q('#ocr-img-preview-row');
    const previewImg = q('#ocr-img-preview');
    const fileInfoEl = q('#ocr-img-file-info');
    const dimsEl = q('#ocr-img-dimensions');
    const langSelect = q('#ocr-img-lang');
    const startBtn = q('#ocr-img-start-btn');
    const cancelBtn = q('#ocr-img-cancel-btn');
    const retryBtn = q('#ocr-img-retry-btn');
    const clearBtn = q('#ocr-img-clear-btn');
    const statusText = q('#ocr-img-status-text');
    const progressPct = q('#ocr-img-progress-pct');
    const progressTrack = q('#ocr-img-progress-track');
    const progressBar = q('#ocr-img-progress-bar');
    const progressMsg = q('#ocr-img-progress-msg');
    const errBanner = q('#ocr-img-error-banner');
    const warnBanner = q('#ocr-img-warning-banner');
    const resultCard = q('#ocr-img-result-card');
    const resultTextarea = q('#ocr-img-result-text');
    const resultMetrics = q('#ocr-img-result-metrics');
    const copyBtn = q('#ocr-img-copy-btn');

    const isBusy = uiState.workflowState === 'validating' || uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling';
    const hasFile = Boolean(uiState.fileMeta);
    const hasResult = Boolean(uiState.result);

    const isLiveCamera =
      uiState.inputFlowState === OCR_INPUT_STATES.CAMERA_PERMISSION ||
      uiState.inputFlowState === OCR_INPUT_STATES.LIVE_CAMERA;
    const isCapturedPreview = uiState.inputFlowState === OCR_INPUT_STATES.CAPTURED_PREVIEW;
    const isCameraStageActive = isLiveCamera || isCapturedPreview;
    const isSelectionOpen = uiState.inputFlowState === OCR_INPUT_STATES.INPUT_SELECTION;

    if (langSelect) {
      langSelect.value = uiState.language;
      langSelect.disabled = isBusy || isCameraStageActive;
    }

    const dropzone = q('#ocr-img-dropzone');
    const inputSelection = q('#ocr-img-input-selection');
    const cameraStage = q('#ocr-img-camera-stage');
    const liveWrap = q('#ocr-img-live-wrap');
    const cameraBadge = q('#ocr-img-camera-badge');
    const captureBtn = q('#ocr-img-capture-btn');
    const capturedWrap = q('#ocr-img-captured-wrap');
    const capturedImg = q('#ocr-img-captured-preview');
    const replaceBtn = q('#ocr-img-replace-btn');

    if (dropzone) {
      dropzone.hidden = hasFile;
      dropzone.classList?.toggle?.('ocr-dropzone-stage-hidden', isCameraStageActive);
      dropzone.setAttribute?.('aria-expanded', isSelectionOpen ? 'true' : 'false');
    }
    if (inputSelection) {
      inputSelection.hidden = !isSelectionOpen || isCameraStageActive;
    }
    if (cameraStage) {
      cameraStage.hidden = !isCameraStageActive;
    }
    if (liveWrap) {
      liveWrap.hidden = !isLiveCamera;
    }
    if (cameraBadge) {
      cameraBadge.textContent = uiState.inputFlowState === OCR_INPUT_STATES.LIVE_CAMERA
        ? t('modules.ocr.camera.streamReady', { width: uiState.cameraStreamWidth, height: uiState.cameraStreamHeight })
        : t('modules.ocr.image.cameraStartingMsg');
    }
    if (captureBtn) {
      captureBtn.disabled = uiState.inputFlowState !== OCR_INPUT_STATES.LIVE_CAMERA || isBusy;
    }
    if (capturedWrap) {
      capturedWrap.hidden = !isCapturedPreview;
    }
    if (capturedImg) {
      if (isCapturedPreview && stagedCapture?.previewUrl) {
        if (capturedImg.src !== stagedCapture.previewUrl) {
          capturedImg.src = stagedCapture.previewUrl;
        }
        capturedImg.hidden = false;
      } else {
        capturedImg.removeAttribute?.('src');
        capturedImg.hidden = true;
      }
    }

    if (replaceBtn) {
      replaceBtn.disabled = isBusy;
    }

    if (previewRow) {
      previewRow.hidden = !hasFile || isCameraStageActive;
      if (hasFile && !isCameraStageActive) {
        if (previewImg) {
          if (uiState.fileMeta.objectUrl) {
            if (previewImg.src !== uiState.fileMeta.objectUrl) {
              previewImg.src = uiState.fileMeta.objectUrl;
            }
            previewImg.hidden = false;
          } else {
            previewImg.removeAttribute?.('src');
            previewImg.hidden = true;
          }
        }
        if (fileInfoEl) {
          fileInfoEl.textContent = t('modules.ocr.common.fileInfo', {
            name: uiState.fileMeta.fileName || 'image',
            size: formatBytes(uiState.fileMeta.sizeBytes)
          });
        }
        if (dimsEl) {
          dimsEl.textContent = t('modules.ocr.image.metaDimensions', {
            width: uiState.fileMeta.width,
            height: uiState.fileMeta.height,
            mp: uiState.fileMeta.megapixels
          });
        }
      } else {
        if (previewImg) {
          previewImg.removeAttribute?.('src');
          previewImg.hidden = true;
        }
        if (fileInfoEl) fileInfoEl.textContent = '';
        if (dimsEl) dimsEl.textContent = '';
      }
    }

    const selectBtn = q('#ocr-img-select-btn');
    const cameraBtn = q('#ocr-img-camera-btn');
    if (selectBtn) selectBtn.disabled = isBusy;
    if (cameraBtn) cameraBtn.disabled = isBusy || uiState.inputFlowState === OCR_INPUT_STATES.CAMERA_PERMISSION;
    if (startBtn) startBtn.disabled = !hasFile || isBusy || isCameraStageActive;
    if (cancelBtn) cancelBtn.hidden = uiState.workflowState !== 'processing';
    if (retryBtn) retryBtn.hidden = !(hasFile && !isCameraStageActive && (uiState.workflowState === 'failed' || uiState.workflowState === 'cancelled'));
    if (clearBtn) clearBtn.hidden = !(hasFile || hasResult || uiState.errorMsg);

    if (statusText) statusText.textContent = t(mapStatusKey(uiState.workflowState));
    if (progressPct) progressPct.textContent = `${uiState.progressPct}%`;
    if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(uiState.progressPct));
    if (progressBar) progressBar.style.width = `${uiState.progressPct}%`;
    if (progressMsg) progressMsg.textContent = uiState.progressMsg;

    if (errBanner) {
      errBanner.hidden = !uiState.errorMsg;
      errBanner.textContent = uiState.errorMsg;
    }
    if (warnBanner) {
      warnBanner.hidden = !uiState.warningMsg;
      warnBanner.textContent = uiState.warningMsg;
    }

    if (resultCard) {
      resultCard.hidden = !hasResult;
      if (hasResult) {
        const cls = uiState.result.classification || 'OCR_SUCCESS';
        const rawText = uiState.result.rawText ?? uiState.result.text ?? '';
        const displayText = uiState.result.previewText ?? uiState.result.processedText ?? uiState.result.text ?? '';
        const canInspectRaw = Boolean(uiState.result.hasUncertainText && rawText.trim().length > 0 && displayText !== rawText.trim());
        const shownText = (canInspectRaw && uiState.showRawUncertain) ? rawText : displayText;

        if (resultTextarea) resultTextarea.value = shownText;

        const toggleRawBtn = q('#ocr-img-toggle-raw-btn');
        const exportRetryBtn = q('#ocr-img-export-retry-btn');
        if (exportRetryBtn) {
          exportRetryBtn.hidden = !(uiState.lastExportKind && uiState.canRetryExport);
        }
        if (toggleRawBtn) {
          toggleRawBtn.hidden = !canInspectRaw;
          toggleRawBtn.textContent = uiState.showRawUncertain
            ? t('modules.ocr.common.hideRawBtn')
            : t('modules.ocr.common.toggleRawBtn');
        }

        if (resultMetrics) {
          const classLabelKey = cls === 'IMAGE_QUALITY_INSUFFICIENT'
            ? 'modules.ocr.common.classQualityInsufficient'
            : cls === 'NO_TEXT_DETECTED'
              ? 'modules.ocr.common.classNoText'
              : cls === 'LOW_CONFIDENCE'
                ? 'modules.ocr.common.classLowConfidence'
                : cls === 'OCR_PARTIAL'
                  ? 'modules.ocr.common.classPartial'
                  : 'modules.ocr.common.classSuccess';
          const baseMetrics = t('modules.ocr.image.confidence', {
            value: uiState.result.confidence ?? 0,
            ms: uiState.result.durationMs ?? 0
          });
          resultMetrics.textContent = `${t(classLabelKey)} • ${baseMetrics}`;
        }
      }
    }

    if (copyBtn) {
      copyBtn.textContent = uiState.copied
        ? t('modules.ocr.common.copiedBtn')
        : t('modules.ocr.common.copyBtn');
    }
  }

  async function handleFileSelection(file, mountToken) {
    if (!file) return;
    const seq = ++selectionSeq;
    stopCamera();
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    uiState.copied = false;

    const svc = await ensureService();
    if (seq !== selectionSeq || mountToken !== activeMountToken) return;
    try {
      const meta = await svc.selectImageFile(file, {
        onStateChange: (nextState) => {
          if (seq !== selectionSeq || mountToken !== activeMountToken) return;
          uiState.workflowState = nextState;
          syncDom(mountToken);
        }
      });
      if (seq !== selectionSeq || mountToken !== activeMountToken) return;
      uiState.fileMeta = meta;
      uiState.inputFlowState = OCR_INPUT_STATES.CONFIRMED_IMAGE;
      uiState.result = null;
      uiState.showRawUncertain = false;
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.canRetryExport = false;
      syncDom(mountToken);
    } catch (err) {
      if (seq !== selectionSeq || mountToken !== activeMountToken) return;
      uiState.errorMsg = err?.message || String(err);
      const snap = svc.getState();
      if (snap.fileMeta) {
        uiState.fileMeta = snap.fileMeta;
        uiState.inputFlowState = OCR_INPUT_STATES.CONFIRMED_IMAGE;
      } else {
        uiState.fileMeta = null;
        uiState.inputFlowState = OCR_INPUT_STATES.INPUT_SELECTION;
      }
      syncDom(mountToken);
    }
  }

  async function startLiveCameraFlow(videoEl, fallbackInput, mountToken) {
    const isBusy = uiState.workflowState === 'validating' || uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling';
    if (isBusy || uiState.inputFlowState === OCR_INPUT_STATES.CAMERA_PERMISSION) return;

    revokeStagedPreviewUrl();
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    uiState.inputFlowState = OCR_INPUT_STATES.CAMERA_PERMISSION;
    uiState.progressMsg = t('modules.ocr.image.cameraStartingMsg');
    syncDom(mountToken);

    if (!isSecureContextFn()) {
      uiState.inputFlowState = uiState.fileMeta ? OCR_INPUT_STATES.CONFIRMED_IMAGE : OCR_INPUT_STATES.INPUT_SELECTION;
      uiState.progressMsg = '';
      uiState.warningMsg = t('modules.ocr.image.insecureCameraMsg');
      syncDom(mountToken);
      return;
    }

    if (!camera.isLiveCameraSupported()) {
      uiState.inputFlowState = uiState.fileMeta ? OCR_INPUT_STATES.CONFIRMED_IMAGE : OCR_INPUT_STATES.INPUT_SELECTION;
      uiState.progressMsg = '';
      uiState.warningMsg = t('modules.ocr.image.unsupportedCameraMsg');
      syncDom(mountToken);
      fallbackInput?.click?.();
      return;
    }

    try {
      const info = await camera.start(videoEl);
      if (mountToken !== activeMountToken) {
        camera.stop();
        return;
      }
      uiState.cameraStreamWidth = info.width || 0;
      uiState.cameraStreamHeight = info.height || 0;
      uiState.inputFlowState = OCR_INPUT_STATES.LIVE_CAMERA;
      uiState.progressMsg = t('modules.ocr.image.cameraLiveHint');
      syncDom(mountToken);
    } catch (err) {
      camera.stop();
      if (mountToken !== activeMountToken) return;
      uiState.inputFlowState = uiState.fileMeta ? OCR_INPUT_STATES.CONFIRMED_IMAGE : OCR_INPUT_STATES.INPUT_SELECTION;
      uiState.progressMsg = '';
      uiState.errorMsg = err?.message || String(err);
      syncDom(mountToken);
    }
  }

  async function handleCapturePhoto(mountToken) {
    if (uiState.inputFlowState !== OCR_INPUT_STATES.LIVE_CAMERA) return;
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    try {
      const frame = await camera.captureFrame();
      // Stop live camera tracks immediately while user inspects captured photo
      camera.stop();
      revokeStagedPreviewUrl();

      let previewUrl = '';
      if (frame.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          previewUrl = URL.createObjectURL(frame.blob);
        } catch {}
      }

      stagedCapture = {
        blob: frame.blob,
        width: frame.width,
        height: frame.height,
        mimeType: frame.mimeType || 'image/png',
        sizeBytes: frame.sizeBytes || frame.blob?.size || 0,
        previewUrl
      };
      uiState.inputFlowState = OCR_INPUT_STATES.CAPTURED_PREVIEW;
      uiState.progressMsg = t('modules.ocr.image.capturedReviewHint');
    } catch (err) {
      uiState.errorMsg = err?.message || String(err);
    }
    syncDom(mountToken);
  }

  async function handleConfirmCapturedPhoto(mountToken) {
    if (uiState.inputFlowState !== OCR_INPUT_STATES.CAPTURED_PREVIEW || !stagedCapture?.blob) return;
    const { blob, mimeType } = stagedCapture;
    const ext = mimeType === 'image/jpeg' ? 'jpg' : (mimeType === 'image/webp' ? 'webp' : 'png');
    const fileName = `camera_capture_${Date.now()}.${ext}`;
    let confirmedFile = blob;
    if (typeof File === 'function') {
      try {
        confirmedFile = new File([blob], fileName, { type: mimeType, lastModified: Date.now() });
      } catch {
        confirmedFile = blob;
        try { confirmedFile.name = fileName; } catch {}
      }
    } else {
      try { confirmedFile.name = fileName; } catch {}
    }

    revokeStagedPreviewUrl();
    await handleFileSelection(confirmedFile, mountToken);
  }

  async function handleStartOrRetry(isRetry, mountToken) {
    if (uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling') {
      return;
    }
    if (
      uiState.inputFlowState === OCR_INPUT_STATES.LIVE_CAMERA ||
      uiState.inputFlowState === OCR_INPUT_STATES.CAPTURED_PREVIEW ||
      uiState.inputFlowState === OCR_INPUT_STATES.CAMERA_PERMISSION
    ) {
      return;
    }
    uiState.errorMsg = '';
    uiState.warningMsg = '';
    uiState.copied = false;
    uiState.progressPct = 0;
    uiState.progressMsg = '';
    uiState.inputFlowState = OCR_INPUT_STATES.OCR_PROCESSING;
    syncDom(mountToken);

    const svc = await ensureService();
    const runOpts = {
      languages: uiState.language,
      onStateChange: (nextState) => {
        uiState.workflowState = nextState;
        if (nextState === 'processing') {
          uiState.inputFlowState = OCR_INPUT_STATES.OCR_PROCESSING;
        }
        syncDom(mountToken);
      },
      onProgress: (ev) => {
        const pct = Math.round((ev?.progress || 0) * 100);
        uiState.progressPct = Math.max(uiState.progressPct, Math.min(100, pct));
        uiState.progressMsg = ev?.message || '';
        syncDom(mountToken);
      }
    };

    try {
      const res = isRetry
        ? await svc.retryImageOcr(runOpts)
        : await svc.runImageOcr(null, runOpts);

      uiState.result = res;
      uiState.inputFlowState = OCR_INPUT_STATES.CONFIRMED_IMAGE;
      uiState.progressPct = 100;
      uiState.warningMsg = Array.isArray(res.warnings) && res.warnings.length > 0
        ? res.warnings.join(' ')
        : '';
      syncDom(mountToken);
    } catch (err) {
      uiState.inputFlowState = uiState.fileMeta ? OCR_INPUT_STATES.CONFIRMED_IMAGE : OCR_INPUT_STATES.IDLE;
      if (err?.code === 'OCR_TASK_CANCELLED') {
        uiState.workflowState = 'cancelled';
        uiState.errorMsg = '';
      } else {
        uiState.errorMsg = err?.message || String(err);
      }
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

    const dropzone = q('#ocr-img-dropzone');
    const inputSelection = q('#ocr-img-input-selection');
    const selectBtn = q('#ocr-img-select-btn');
    const cameraBtn = q('#ocr-img-camera-btn');
    const replaceBtn = q('#ocr-img-replace-btn');
    const fileInput = q('#ocr-img-file-input');
    const cameraFallbackInput = q('#ocr-img-camera-fallback-input');
    const videoEl = q('#ocr-img-camera-video');
    const captureBtn = q('#ocr-img-capture-btn');
    const retakeBtn = q('#ocr-img-retake-btn');
    const confirmBtn = q('#ocr-img-confirm-btn');
    const cameraCancelBtn = q('#ocr-img-camera-cancel-btn');
    const captureCancelBtn = q('#ocr-img-capture-cancel-btn');
    const langSelect = q('#ocr-img-lang');
    const startBtn = q('#ocr-img-start-btn');
    const cancelBtn = q('#ocr-img-cancel-btn');
    const retryBtn = q('#ocr-img-retry-btn');
    const clearBtn = q('#ocr-img-clear-btn');
    const copyBtn = q('#ocr-img-copy-btn');
    const exportBtn = q('#ocr-img-export-btn');
    const exportPdfBtn = q('#ocr-img-export-pdf-btn');
    const exportRetryBtn = q('#ocr-img-export-retry-btn');
    const toggleRawBtn = q('#ocr-img-toggle-raw-btn');

    const openFilePicker = () => {
      const isBusy = uiState.workflowState === 'validating' || uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling';
      if (isBusy || !fileInput) return;
      fileInput.click();
    };

    const revealInputSelection = () => {
      const isBusy = uiState.workflowState === 'validating' || uiState.workflowState === 'processing' || uiState.workflowState === 'cancelling';
      if (isBusy) return;
      // Fallback for legacy minimal DOM mocks that omit #ocr-img-input-selection
      if (!inputSelection) {
        openFilePicker();
        return;
      }
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.inputFlowState = OCR_INPUT_STATES.INPUT_SELECTION;
      syncDom(mountToken);
    };

    // Prevent synthetic fileInput.click() from bubbling back up to dropzone and re-triggering click
    fileInput?.addEventListener('click', (e) => {
      e.stopPropagation();
    }, { signal });

    cameraFallbackInput?.addEventListener('click', (e) => {
      e.stopPropagation();
    }, { signal });

    selectBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      openFilePicker();
    }, { signal });

    cameraBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      return startLiveCameraFlow(videoEl, cameraFallbackInput, mountToken);
    }, { signal });

    replaceBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      // Reveal unified file / camera choice when replacing an existing image
      if (inputSelection) {
        uiState.fileMeta = null;
        uiState.inputFlowState = OCR_INPUT_STATES.INPUT_SELECTION;
        syncDom(mountToken);
      } else {
        openFilePicker();
      }
    }, { signal });

    dropzone?.addEventListener('click', (e) => {
      if (
        e.target === fileInput ||
        e.target === cameraFallbackInput ||
        e.target?.closest?.('#ocr-img-select-btn') ||
        e.target?.closest?.('#ocr-img-camera-btn')
      ) {
        return;
      }
      revealInputSelection();
    }, { signal });

    dropzone?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        revealInputSelection();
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
      if (file) handleFileSelection(file, mountToken);
    }, { signal });

    fileInput?.addEventListener('change', (e) => {
      const file = e.target?.files?.[0];
      try { e.target.value = ''; } catch {}
      if (file) return handleFileSelection(file, mountToken);
    }, { signal });

    cameraFallbackInput?.addEventListener('change', (e) => {
      const file = e.target?.files?.[0];
      try { e.target.value = ''; } catch {}
      if (file) return handleFileSelection(file, mountToken);
    }, { signal });

    captureBtn?.addEventListener('click', () => handleCapturePhoto(mountToken), { signal });
    retakeBtn?.addEventListener('click', () => startLiveCameraFlow(videoEl, cameraFallbackInput, mountToken), { signal });
    confirmBtn?.addEventListener('click', () => handleConfirmCapturedPhoto(mountToken), { signal });

    const onCancelCameraFlow = () => {
      const snap = uiState.service?.getState?.();
      if (!uiState.fileMeta && snap?.fileMeta) {
        uiState.fileMeta = snap.fileMeta;
      }
      stopCamera({ resetToSelection: !uiState.fileMeta });
      uiState.progressMsg = '';
      syncDom(mountToken);
    };
    cameraCancelBtn?.addEventListener('click', onCancelCameraFlow, { signal });
    captureCancelBtn?.addEventListener('click', onCancelCameraFlow, { signal });

    langSelect?.addEventListener('change', (e) => {
      const val = e.target?.value;
      if (val === 'vie' || val === 'eng') {
        uiState.language = val;
      }
    }, { signal });

    startBtn?.addEventListener('click', () => handleStartOrRetry(false, mountToken), { signal });
    retryBtn?.addEventListener('click', () => handleStartOrRetry(true, mountToken), { signal });

    cancelBtn?.addEventListener('click', async () => {
      if (!uiState.service) return;
      await uiState.service.cancelImageOcr(null, (nextState) => {
        uiState.workflowState = nextState;
        syncDom(mountToken);
      });
    }, { signal });

    clearBtn?.addEventListener('click', async () => {
      stopCamera();
      if (uiState.service) {
        await uiState.service.clear((nextState) => {
          uiState.workflowState = nextState;
        });
      }
      uiState.workflowState = 'idle';
      uiState.inputFlowState = OCR_INPUT_STATES.IDLE;
      uiState.fileMeta = null;
      uiState.result = null;
      uiState.progressPct = 0;
      uiState.progressMsg = '';
      uiState.errorMsg = '';
      uiState.warningMsg = '';
      uiState.copied = false;
      uiState.canRetryExport = false;
      if (fileInput) fileInput.value = '';
      if (cameraFallbackInput) cameraFallbackInput.value = '';
      syncDom(mountToken);
    }, { signal });

    copyBtn?.addEventListener('click', async () => {
      const textToCopy = resultTextarea?.value ?? uiState.result?.previewText ?? uiState.result?.text ?? '';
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

    toggleRawBtn?.addEventListener('click', () => {
      uiState.showRawUncertain = !uiState.showRawUncertain;
      syncDom(mountToken);
    }, { signal });

    const runImageExport = async (kind) => {
      if (!uiState.result) return;
      const activeBtn = kind === 'pdf' ? exportPdfBtn : exportBtn;
      if (activeBtn?.disabled) return;
      if (activeBtn) activeBtn.disabled = true;
      if (exportRetryBtn) exportRetryBtn.disabled = true;
      uiState.lastExportKind = kind;
      uiState.errorMsg = '';
      uiState.progressMsg = t('export.preparing');
      syncDom(mountToken);
      const svc = await ensureService();
      try {
        if (kind === 'pdf') {
          const res = await svc.exportResultAsPdf(uiState.result, {
            includeRawOnUncertain: uiState.showRawUncertain
          });
          uiState.canRetryExport = shouldShowInlineRetry(res?.exportDelivery);
          uiState.progressMsg = res?.exportDelivery?.message || t('export.downloading');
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

    exportBtn?.addEventListener('click', () => runImageExport('txt'), { signal });
    exportPdfBtn?.addEventListener('click', () => runImageExport('pdf'), { signal });
    exportRetryBtn?.addEventListener('click', () => runImageExport(uiState.lastExportKind || 'txt'), { signal });

    activeCleanup = () => {
      stopCamera();
      ac.abort();
      activeMountToken += 1;
      activeRoot = null;
    };

    syncDom(mountToken);
    return activeCleanup;
  }

  function unmount() {
    stopCamera();
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
  }

  return {
    renderHtml,
    bindEvents,
    stopCamera,
    unmount,
    getUiState: () => ({
      ...uiState,
      hasStagedCapture: Boolean(stagedCapture)
    }),
    getCamera: () => camera
  };
}
