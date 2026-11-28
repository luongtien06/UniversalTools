/**
 * Universal Tools - PDF Scan OCR Workflow Service (WP-2.3.5 Gate 3)
 * Orchestrates PDF inspection, page-range validation, strict sequential single-page
 * rendering + OCR via existing WP-2.1/WP-2.3.1/WP-2.3.4 APIs, two-level cancellation,
 * partial-result preservation, per-page/document resource cleanup, and UTF-8 TXT export.
 */

import { taskManager } from '../../../core/TaskManager.js';
import { downloadManager } from '../../../core/DownloadManager.js';
import { mobileExportManager } from '../../../shared/export/mobileExportManager.js';
import { errorHandler } from '../../../core/ErrorHandler.js';
import { loadPdfDocument, PdfEngineError } from '../../pdf/pdfEngine.js';
import { parsePageRange } from '../../pdf-convert/shared/pageRangeParser.js';
import {
  ImageConversionError,
  CONVERSION_ERROR_CODES
} from '../../pdf-convert/shared/imageConversionErrors.js';
import {
  renderPageToImageBlob,
  calculateDpiScale,
  MAX_CANVAS_PIXELS
} from '../../pdf-convert/shared/imageRenderPipeline.js';
import { ocrEngineService } from '../engine/OcrEngineService.js';
import { ocrAssetManager } from '../engine/OcrAssetManager.js';
import { normalizeLanguages } from '../engine/OcrWorkerAdapter.js';
import { DEFAULT_OCR_LIMITS, isLowMemoryOrMobileDevice } from '../engine/ocrConfig.js';
import { OCR_ERROR_CODES, OcrError, sanitizeOcrErrorMessage } from '../engine/ocrErrors.js';
import {
  classifyOcrResult,
  filterOcrArtifactsFromBlocks,
  OCR_RESULT_CLASSIFICATION
} from '../engine/ocrResultClassifier.js';
import { preprocessImageForOcr, mapBboxToOriginal } from '../engine/ocrImagePreprocessor.js';
import {
  createDocumentIR,
  createSectionIR,
  createPageIR,
  createParagraphBlock,
  PROVENANCE_METHOD
} from '../../../shared/doc-ir/documentIR.js';
import { buildDocxBlob } from '../../pdf-convert/word/docxBuilder.js';
import {
  OCR_WORKFLOW_ERROR_CODES,
  OcrWorkflowError,
  normalizeWorkflowError
} from './ocrWorkflowErrors.js';
import {
  formatImageOcrText,
  formatPdfOcrText,
  exportPdfOcrResultAsTxt
} from './ocrTextExporter.js';
import { exportOcrAsPdf } from './ocrPdfExporter.js';

export const PDF_OCR_WORKFLOW_STATE = Object.freeze({
  IDLE: 'idle',
  VALIDATING: 'validating',
  READY: 'ready',
  PROCESSING: 'processing',
  CANCELLING: 'cancelling',
  COMPLETED: 'completed',
  COMPLETED_WITH_WARNINGS: 'completed_with_warnings',
  PARTIAL: 'partial',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
  DISPOSED: 'disposed'
});

export const PDF_OCR_DEFAULTS = Object.freeze({
  desktopDpi: 200,
  mobileDpi: 150,
  maxCanvasPixels: MAX_CANVAS_PIXELS,
  maxDesktopOcrPixels: DEFAULT_OCR_LIMITS.maxDesktopPixels,
  maxMobileOcrPixels: DEFAULT_OCR_LIMITS.maxMobilePixels,
  maxImageEdge: DEFAULT_OCR_LIMITS.maxImageDimension,
  desktopSoftPageWarning: 20,
  mobileSoftPageWarning: 10
});

const SUPPORTED_PRIMARY_LANGUAGES = new Set(['vie', 'eng']);

/**
 * Checks whether raw bytes contain the "%PDF-" header within the first 1024 bytes.
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
function hasPdfSignature(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 5) return false;
  const limit = Math.min(bytes.byteLength - 4, 1024);
  for (let i = 0; i < limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts an immutable copy of PDF bytes without mutating or detaching caller's buffer.
 * @param {File|Blob|Uint8Array|ArrayBuffer} source
 * @returns {Promise<{ bytes: Uint8Array, fileName: string, sizeBytes: number }>}
 */
async function extractImmutablePdfBytes(source) {
  if (!source) {
    throw new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED);
  }

  let rawBytes = null;
  let fileName = 'document.pdf';

  if (source instanceof Uint8Array || (typeof Buffer !== 'undefined' && Buffer.isBuffer(source))) {
    const copy = new Uint8Array(source.byteLength);
    copy.set(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
    rawBytes = copy;
  } else if (source instanceof ArrayBuffer) {
    rawBytes = new Uint8Array(source.slice(0));
  } else if (typeof source.arrayBuffer === 'function') {
    fileName = source.name || fileName;
    const ab = await source.arrayBuffer();
    rawBytes = new Uint8Array(ab.slice(0));
  } else {
    throw new ImageConversionError(CONVERSION_ERROR_CODES.PDF_INVALID_FILE);
  }

  if (rawBytes.byteLength === 0) {
    throw new ImageConversionError(CONVERSION_ERROR_CODES.PDF_EMPTY_FILE);
  }

  if (!hasPdfSignature(rawBytes)) {
    throw new ImageConversionError(CONVERSION_ERROR_CODES.PDF_INVALID_FILE);
  }

  return {
    bytes: rawBytes,
    fileName,
    sizeBytes: rawBytes.byteLength
  };
}

/**
 * Maps PDF.js / PdfEngineError / ImageConversionError into clean normalized error objects
 * without exposing local filesystem paths or stack traces.
 */
function normalizePdfWorkflowError(err, fallbackCode, context, errHandlerImpl) {
  if (err instanceof OcrError || err instanceof OcrWorkflowError) {
    if (err.code !== OCR_ERROR_CODES.OCR_TASK_CANCELLED && err instanceof OcrWorkflowError) {
      errHandlerImpl?.handle?.(err, context);
    }
    return err;
  }

  if (err instanceof ImageConversionError) {
    const sanitized = new ImageConversionError(
      err.code,
      sanitizeOcrErrorMessage(err.message),
      null
    );
    if (sanitized.code !== CONVERSION_ERROR_CODES.TASK_CANCELLED) {
      errHandlerImpl?.handle?.(sanitized, context);
    }
    return sanitized;
  }

  if (err instanceof PdfEngineError) {
    let mappedCode = CONVERSION_ERROR_CODES.PDF_LOAD_FAILED;
    if (err.code === 'PASSWORD_REQUIRED') {
      mappedCode = CONVERSION_ERROR_CODES.PDF_PASSWORD_REQUIRED;
    } else if (err.code === 'INVALID_PDF' || err.code === 'INVALID_SOURCE') {
      mappedCode = CONVERSION_ERROR_CODES.PDF_INVALID_FILE;
    } else if (err.code === 'RENDER_CANCELLED') {
      mappedCode = CONVERSION_ERROR_CODES.TASK_CANCELLED;
    } else if (err.code === 'RENDER_ERROR') {
      mappedCode = CONVERSION_ERROR_CODES.PDF_RENDER_FAILED;
    }
    const mapped = new ImageConversionError(mappedCode, sanitizeOcrErrorMessage(err.message), null);
    if (mapped.code !== CONVERSION_ERROR_CODES.TASK_CANCELLED) {
      errHandlerImpl?.handle?.(mapped, context);
    }
    return mapped;
  }

  return normalizeWorkflowError(err, fallbackCode, context, errHandlerImpl);
}

export class OcrPdfWorkflowService {
  /**
   * @param {Object} [deps] - Injectable dependencies for deterministic testing
   */
  constructor(deps = {}) {
    this.engine = deps.ocrEngineService || ocrEngineService;
    this.assetManager = deps.ocrAssetManager || ocrAssetManager;
    this.taskMgr = deps.taskManager || taskManager;
    this.downloadMgr = deps.downloadManager || downloadManager;
    this.errorMgr = deps.errorHandler || errorHandler;
    this.loadPdf = deps.loadPdfDocument || loadPdfDocument;
    this.parseRange = deps.parsePageRange || parsePageRange;
    this.renderPage = deps.renderPageToImageBlob || renderPageToImageBlob;
    this.isMobileFn = deps.isMobileFn || isLowMemoryOrMobileDevice;

    this.state = PDF_OCR_WORKFLOW_STATE.IDLE;
    this.workflowRunToken = 0;
    this.activeParentTaskId = null;
    this.activeOcrTaskId = null;
    this.activeCancellationSignal = null;

    this.selectedFile = null;
    this.selectedPdfMeta = null;
    this.lastResult = null;
    this.lastRunOptions = null;
  }

  /**
   * Returns a safe snapshot of current PDF OCR workflow state (no raw binary buffers or full OCR text).
   */
  getState() {
    return {
      state: this.state,
      activeParentTaskId: this.activeParentTaskId,
      activeOcrTaskId: this.activeOcrTaskId,
      pdfMeta: this.selectedPdfMeta ? { ...this.selectedPdfMeta } : null,
      hasResult: this.lastResult !== null,
      isPartial: Boolean(this.lastResult?.partial)
    };
  }

  /**
   * Computes active DPI and effective pixel limit for the current device profile.
   * Effective limit is always min(canvas limit, OCR pixel limit): Desktop 16.7 MP, Mobile 12 MP.
   */
  getPolicyLimits() {
    const isMobile = Boolean(this.isMobileFn());
    const defaultDpi = isMobile ? PDF_OCR_DEFAULTS.mobileDpi : PDF_OCR_DEFAULTS.desktopDpi;
    const ocrPixelLimit = isMobile
      ? PDF_OCR_DEFAULTS.maxMobileOcrPixels
      : PDF_OCR_DEFAULTS.maxDesktopOcrPixels;
    const effectiveMaxPixels = Math.min(PDF_OCR_DEFAULTS.maxCanvasPixels, ocrPixelLimit);
    const softPageWarning = isMobile
      ? PDF_OCR_DEFAULTS.mobileSoftPageWarning
      : PDF_OCR_DEFAULTS.desktopSoftPageWarning;

    return {
      isMobile,
      defaultDpi,
      ocrPixelLimit,
      canvasPixelLimit: PDF_OCR_DEFAULTS.maxCanvasPixels,
      effectiveMaxPixels,
      maxImageEdge: PDF_OCR_DEFAULTS.maxImageEdge,
      softPageWarning
    };
  }

  _setState(nextState, onStateChange) {
    this.state = nextState;
    if (typeof onStateChange === 'function') {
      onStateChange(nextState, this.getState());
    }
  }

  _validateLanguageSelection(languages, allowCombinedLanguages = false) {
    const normalized = normalizeLanguages(languages || 'vie');
    if (normalized.langArray.length > 1 && !allowCombinedLanguages) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED,
        'Chế độ ngôn ngữ kết hợp chưa được bật mặc định; vui lòng chọn riêng "vie" hoặc "eng".'
      );
    }
    for (const lang of normalized.langArray) {
      if (!SUPPORTED_PRIMARY_LANGUAGES.has(lang)) {
        throw new OcrError(
          OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED,
          `Ngôn ngữ OCR không được hỗ trợ: ${lang}`
        );
      }
    }
    return normalized;
  }

  /**
   * Inspects and validates a PDF document for OCR without mutating the source file.
   * Always destroys the temporary PdfDocumentWrapper in finally.
   *
   * @param {File|Blob|Uint8Array|ArrayBuffer} source
   * @param {Object} [options]
   * @param {string} [options.password]
   * @param {string} [options.pageRange]
   * @param {function} [options.onStateChange]
   */
  async inspectPdfForOcr(source, options = {}) {
    if (
      this.state === PDF_OCR_WORKFLOW_STATE.PROCESSING ||
      this.state === PDF_OCR_WORKFLOW_STATE.CANCELLING
    ) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY),
        OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY,
        'PDF OCR Inspect',
        this.errorMgr
      );
    }

    this._setState(PDF_OCR_WORKFLOW_STATE.VALIDATING, options.onStateChange);
    let pdfDoc = null;
    const warnings = [];

    try {
      const { bytes, fileName, sizeBytes } = await extractImmutablePdfBytes(source);
      pdfDoc = await this.loadPdf(bytes, { password: options.password });

      const totalPages = Number(pdfDoc?.numPages || 0);
      if (!Number.isInteger(totalPages) || totalPages < 1) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_EMPTY_FILE,
          'Tài liệu PDF không có trang nào.'
        );
      }

      const metadata = typeof pdfDoc.getMetadata === 'function'
        ? await pdfDoc.getMetadata()
        : { numPages: totalPages, isEncrypted: false };

      const rangeResult = this.parseRange(options.pageRange || 'all', totalPages);
      const policy = this.getPolicyLimits();

      if (rangeResult.count > policy.softPageWarning) {
        warnings.push(
          `Tài liệu có ${rangeResult.count} trang được chọn (khuyến nghị <= ${policy.softPageWarning} trang mỗi lần chạy).`
        );
      }

      const inspection = {
        fileName,
        sizeBytes,
        totalPages,
        metadata: {
          title: metadata?.title || null,
          author: metadata?.author || null,
          pdfFormatVersion: metadata?.pdfFormatVersion || null,
          isEncrypted: Boolean(metadata?.isEncrypted),
          numPages: totalPages
        },
        selectedPages: rangeResult.pages,
        selectedCount: rangeResult.count,
        defaultDpi: policy.defaultDpi,
        effectiveMaxPixels: policy.effectiveMaxPixels,
        maxImageEdge: policy.maxImageEdge,
        warnings
      };

      this.selectedFile = source;
      this.selectedPdfMeta = inspection;
      this.lastResult = null;
      this._setState(PDF_OCR_WORKFLOW_STATE.READY, options.onStateChange);
      return inspection;
    } catch (err) {
      this._setState(PDF_OCR_WORKFLOW_STATE.FAILED, options.onStateChange);
      throw normalizePdfWorkflowError(
        err,
        CONVERSION_ERROR_CODES.PDF_LOAD_FAILED,
        'PDF OCR Inspection',
        this.errorMgr
      );
    } finally {
      if (pdfDoc && typeof pdfDoc.destroy === 'function') {
        try {
          await pdfDoc.destroy();
        } catch {
          // Swallow cleanup error during inspection
        }
      }
    }
  }

  /**
   * Executes strict sequential single-page PDF Scan OCR.
   * - Never accumulates rendered page Blobs in memory.
   * - Calls pdfDoc.destroy() exactly once at whole-workflow termination in finally.
   * - Supports two-level cancellation (PDF renderTask + OcrEngineService.cancelTask).
   * - Preserves completed pages as a structured partial result on cancel or per-page failure.
   *
   * @param {File|Blob|Uint8Array|ArrayBuffer} [source]
   * @param {Object} [options]
   */
  async runPdfOcr(source = null, options = {}) {
    if (this.state === PDF_OCR_WORKFLOW_STATE.DISPOSED) {
      throw normalizePdfWorkflowError(
        new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'PDF OCR workflow is disposed'),
        OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED,
        'PDF OCR',
        this.errorMgr
      );
    }

    if (
      this.state === PDF_OCR_WORKFLOW_STATE.PROCESSING ||
      this.state === PDF_OCR_WORKFLOW_STATE.CANCELLING
    ) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY),
        OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY,
        'PDF OCR',
        this.errorMgr
      );
    }

    const targetFile = source || this.selectedFile;
    if (!targetFile) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED),
        OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED,
        'PDF OCR',
        this.errorMgr
      );
    }

    const policy = this.getPolicyLimits();
    const dpi = options.dpi !== undefined && options.dpi !== null ? Number(options.dpi) : policy.defaultDpi;
    let scale;
    let langInfo;

    try {
      scale = calculateDpiScale(dpi);
      langInfo = this._validateLanguageSelection(
        options.languages || 'vie',
        Boolean(options.allowCombinedLanguages)
      );
    } catch (err) {
      this._setState(PDF_OCR_WORKFLOW_STATE.FAILED, options.onStateChange);
      throw normalizePdfWorkflowError(
        err,
        OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED,
        'PDF OCR Options',
        this.errorMgr
      );
    }

    const startTime = Date.now();
    this.workflowRunToken += 1;
    const runToken = this.workflowRunToken;
    this.lastRunOptions = {
      ...options,
      languages: langInfo.langString,
      dpi
    };
    this.selectedFile = targetFile;
    this.lastResult = null;

    const cancellationSignal = {
      cancelled: false,
      currentRenderTask: null
    };
    this.activeCancellationSignal = cancellationSignal;
    this._setState(PDF_OCR_WORKFLOW_STATE.PROCESSING, options.onStateChange);

    let pdfDoc = null;
    let parentTask = null;
    const docWarnings = [];
    let lastAggregatedPct = 0;

    const emitProgress = (pct, message, extra = {}) => {
      if (runToken !== this.workflowRunToken || cancellationSignal.cancelled) return;
      const clamped = Math.max(lastAggregatedPct, Math.min(99, Math.round(pct)));
      lastAggregatedPct = clamped;
      if (parentTask) {
        this.taskMgr.updateProgress(parentTask.id, clamped, message);
      }
      if (typeof options.onProgress === 'function') {
        options.onProgress({
          taskId: parentTask?.id || null,
          progress: clamped / 100,
          percent: clamped,
          message,
          ...extra
        });
      }
    };

    try {
      // 1. Validate & copy PDF bytes immutably
      const { bytes, fileName, sizeBytes } = await extractImmutablePdfBytes(targetFile);
      pdfDoc = await this.loadPdf(bytes, { password: options.password });

      const totalPages = Number(pdfDoc?.numPages || 0);
      if (!Number.isInteger(totalPages) || totalPages < 1) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_EMPTY_FILE,
          'Tài liệu PDF không có trang nào.'
        );
      }

      // 2. Validate page range BEFORE any rendering or OCR work
      const { pages: selectedPages } = this.parseRange(options.pageRange || 'all', totalPages);

      if (selectedPages.length > policy.softPageWarning) {
        docWarnings.push(
          `Số trang chọn (${selectedPages.length}) vượt ngưỡng khuyến nghị (${policy.softPageWarning} trang).`
        );
      }

      // 3. Register parent TaskManager task (metadata only — never raw blobs or text)
      parentTask = this.taskMgr.createTask({
        moduleId: 'ocr',
        action: 'ocr-pdf-scan',
        inputFile: { name: fileName, size: sizeBytes },
        options: {
          languages: langInfo.langArray,
          dpi,
          selectedPages
        }
      });
      this.activeParentTaskId = parentTask.id;
      parentTask.cancelHandler = () => {
        this.cancelPdfOcr(parentTask.id, options.onStateChange);
      };

      if (typeof options.onTaskCreated === 'function') {
        options.onTaskCreated({
          taskId: parentTask.id,
          totalPages,
          selectedPages: [...selectedPages],
          dpi,
          language: langInfo.langString
        });
      }

      emitProgress(2, `Bắt đầu OCR ${selectedPages.length} trang PDF...`, {
        stage: 'preparing',
        totalSelected: selectedPages.length
      });

      const pageResults = [];
      let completedPages = 0;
      let failedPages = 0;
      let wasCancelled = false;

      const markRemainingCancelled = (startIndex) => {
        wasCancelled = true;
        for (let k = startIndex; k < selectedPages.length; k++) {
          pageResults.push({
            pageNumber: selectedPages[k],
            status: 'cancelled',
            text: '',
            confidence: null,
            durationMs: 0,
            errorCode: null,
            warnings: []
          });
        }
      };

      // 4. Strict sequential single-page render -> OCR -> release loop
      for (let i = 0; i < selectedPages.length; i++) {
        const pageNum = selectedPages[i];

        if (cancellationSignal.cancelled || runToken !== this.workflowRunToken) {
          markRemainingCancelled(i);
          break;
        }

        const pageStart = Date.now();
        const pageBasePct = (i / selectedPages.length) * 100;
        const pageSpanPct = 100 / selectedPages.length;

        emitProgress(
          pageBasePct + pageSpanPct * 0.05,
          `Đang dựng trang ${pageNum} (${i + 1}/${selectedPages.length})...`,
          { stage: 'rendering', pageNumber: pageNum, pageIndex: i + 1, totalSelected: selectedPages.length }
        );

        let rendered = null;
        let pageBlob = null;

        try {
          // 4a. Pre-check page dimensions against effective pixel & edge policy before canvas allocation
          if (typeof pdfDoc.getPageDimensions === 'function') {
            const dims = await pdfDoc.getPageDimensions(pageNum, scale);
            const pw = Math.floor(dims.width);
            const ph = Math.floor(dims.height);
            const totalPx = pw * ph;

            if (pw > policy.maxImageEdge || ph > policy.maxImageEdge) {
              throw new OcrError(
                OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE,
                `Trang ${pageNum} (${pw}x${ph}px) vượt cạnh tối đa ${policy.maxImageEdge}px`
              );
            }
            if (totalPx > policy.effectiveMaxPixels) {
              throw new ImageConversionError(
                CONVERSION_ERROR_CODES.PDF_CANVAS_LIMIT_EXCEEDED,
                `Trang ${pageNum} (${(totalPx / 1e6).toFixed(1)} MP) vượt giới hạn ${(policy.effectiveMaxPixels / 1e6).toFixed(1)} MP`
              );
            }
          }

          if (cancellationSignal.cancelled || runToken !== this.workflowRunToken) {
            markRemainingCancelled(i);
            break;
          }

          // 4b. Render exactly 1 page to transient PNG Blob on solid white background
          rendered = await this.renderPage({
            pdfDoc,
            pageNum,
            format: 'png',
            dpi,
            fillWhiteBackground: true,
            cancellationSignal
          });
          cancellationSignal.currentRenderTask = null;
          pageBlob = rendered?.blob || null;

          if (cancellationSignal.cancelled || runToken !== this.workflowRunToken) {
            markRemainingCancelled(i);
            break;
          }

          if (!pageBlob) {
            throw new ImageConversionError(CONVERSION_ERROR_CODES.PDF_BLOB_CREATION_FAILED);
          }

          emitProgress(
            pageBasePct + pageSpanPct * 0.25,
            `Đang nhận diện OCR trang ${pageNum} (${i + 1}/${selectedPages.length})...`,
            { stage: 'recognizing', pageNumber: pageNum, pageIndex: i + 1, totalSelected: selectedPages.length }
          );

          // 4c. Selective non-destructive preprocessing + OCR on the single transient page Blob
          const prep = options.preprocess === false
            ? { workerInput: pageBlob, preprocessed: false, scale: 1, pad: 0, operations: [] }
            : await preprocessImageForOcr(pageBlob);

          const engineRes = await this.engine.recognize(prep.workerInput, {
            languages: langInfo.langArray,
            pathOverrides: options.pathOverrides,
            onTaskCreated: (ocrTaskInfo) => {
              if (runToken !== this.workflowRunToken || cancellationSignal.cancelled) return;
              this.activeOcrTaskId = ocrTaskInfo.taskId;
            },
            onProgress: (ev) => {
              if (runToken !== this.workflowRunToken || cancellationSignal.cancelled) return;
              const frac = typeof ev?.progress === 'number' ? ev.progress : 0;
              emitProgress(
                pageBasePct + pageSpanPct * (0.25 + frac * 0.7),
                `OCR trang ${pageNum} (${i + 1}/${selectedPages.length})...`,
                { stage: 'recognizing', pageNumber: pageNum, pageIndex: i + 1, totalSelected: selectedPages.length }
              );
            }
          });

          // 4d. Stale guard after async OCR completion
          if (cancellationSignal.cancelled || runToken !== this.workflowRunToken) {
            markRemainingCancelled(i);
            break;
          }

          const remappedBlocks = (prep.preprocessed && (prep.scale !== 1 || prep.pad !== 0 || prep.cropOffsetX || prep.cropOffsetY) && Array.isArray(engineRes.blocks))
            ? engineRes.blocks.map((b) => {
                const mapMeta = {
                  scale: prep.scale,
                  pad: prep.pad,
                  offsetX: prep.cropOffsetX || 0,
                  offsetY: prep.cropOffsetY || 0,
                  originalWidth: rendered?.width || prep.originalWidth || 0,
                  originalHeight: rendered?.height || prep.originalHeight || 0
                };
                return {
                  ...b,
                  bbox: mapBboxToOriginal(b.bbox, mapMeta),
                  paragraphs: (b.paragraphs || []).map((p) => ({
                    ...p,
                    bbox: mapBboxToOriginal(p.bbox, mapMeta),
                    lines: (p.lines || []).map((l) => ({
                      ...l,
                      bbox: mapBboxToOriginal(l.bbox, mapMeta),
                      words: (l.words || []).map((w) => ({
                        ...w,
                        bbox: mapBboxToOriginal(w.bbox, mapMeta)
                      }))
                    }))
                  }))
                };
              })
            : (Array.isArray(engineRes.blocks) ? engineRes.blocks : []);

          const artifactReport = filterOcrArtifactsFromBlocks(remappedBlocks, engineRes.text);
          const classified = classifyOcrResult(
            { ...engineRes, blocks: remappedBlocks },
            { imageQuality: prep.quality || null, artifactReport, locale: options.locale }
          );
          const cleanText = formatImageOcrText(classified.displayText);
          const rawCleanText = formatImageOcrText(classified.rawText);
          const pageWarnings = [...classified.warnings];
          if (cleanText.length === 0 && pageWarnings.length === 0) {
            pageWarnings.push(`Trang ${pageNum} không có văn bản nhận diện được.`);
          }

          const pageResult = {
            pageNumber: pageNum,
            status: 'completed',
            classification: classified.classification,
            isReliable: classified.isReliable,
            hasUncertainText: classified.hasUncertainText,
            text: cleanText,
            rawText: rawCleanText,
            blocks: artifactReport?.applied ? artifactReport.filteredBlocks : remappedBlocks,
            renderedDimensions: {
              width: rendered?.width || 0,
              height: rendered?.height || 0
            },
            qualityStats: classified.stats,
            confidence: engineRes.confidence,
            durationMs: Date.now() - pageStart,
            errorCode: null,
            warnings: pageWarnings
          };

          pageResults.push(pageResult);
          completedPages += 1;

          if (typeof options.onPageComplete === 'function') {
            options.onPageComplete({ ...pageResult });
          }
        } catch (pageErr) {
          const isPageCancelled =
            cancellationSignal.cancelled ||
            runToken !== this.workflowRunToken ||
            (pageErr instanceof OcrError && pageErr.code === OCR_ERROR_CODES.OCR_TASK_CANCELLED) ||
            (pageErr instanceof ImageConversionError && pageErr.code === CONVERSION_ERROR_CODES.TASK_CANCELLED) ||
            (pageErr instanceof PdfEngineError && pageErr.code === 'RENDER_CANCELLED');

          if (isPageCancelled) {
            markRemainingCancelled(i);
            break;
          }

          const normalizedPageErr = normalizePdfWorkflowError(
            pageErr,
            OCR_ERROR_CODES.OCR_RECOGNITION_FAILED,
            `PDF OCR Page ${pageNum}`,
            this.errorMgr
          );

          const failedPageResult = {
            pageNumber: pageNum,
            status: 'failed',
            text: '',
            confidence: null,
            durationMs: Date.now() - pageStart,
            errorCode: normalizedPageErr.code || OCR_ERROR_CODES.OCR_RECOGNITION_FAILED,
            warnings: [sanitizeOcrErrorMessage(normalizedPageErr.message)]
          };

          pageResults.push(failedPageResult);
          failedPages += 1;

          if (typeof options.onPageComplete === 'function') {
            options.onPageComplete({ ...failedPageResult });
          }
        } finally {
          // Strict per-page transient resource release (never retain page Blobs)
          cancellationSignal.currentRenderTask = null;
          pageBlob = null;
          rendered = null;
          if (runToken === this.workflowRunToken) {
            this.activeOcrTaskId = null;
          }
        }
      }

      // 5. Destroy PDF document once at whole-workflow termination (with safe error capture)
      if (pdfDoc && typeof pdfDoc.destroy === 'function') {
        try {
          await pdfDoc.destroy();
        } catch (cleanupErr) {
          docWarnings.push(`Cảnh báo giải phóng tài nguyên PDF: ${sanitizeOcrErrorMessage(cleanupErr?.message)}`);
        } finally {
          pdfDoc = null;
        }
      }

      // Sort strictly by ascending original pageNumber
      pageResults.sort((a, b) => a.pageNumber - b.pageNumber);

      const hasPageWarnings = pageResults.some((p) => p.warnings.length > 0);
      if (wasCancelled) {
        docWarnings.push(`Tác vụ đã bị hủy sau khi hoàn tất ${completedPages}/${selectedPages.length} trang.`);
      }
      if (failedPages > 0) {
        docWarnings.push(`${failedPages}/${selectedPages.length} trang gặp lỗi trong quá trình OCR.`);
      }

      const partial = completedPages > 0 && (failedPages > 0 || wasCancelled);

      // Compute document-level semantic classification
      const completedPageList = pageResults.filter((p) => p.status === 'completed');
      let docClassification = OCR_RESULT_CLASSIFICATION.OCR_FAILED;
      if (completedPageList.length > 0) {
        const allNoText = completedPageList.every((p) => p.classification === OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
        const anyLow = completedPageList.some((p) => p.classification === OCR_RESULT_CLASSIFICATION.LOW_CONFIDENCE);
        const anyPartial = completedPageList.some((p) => p.classification === OCR_RESULT_CLASSIFICATION.OCR_PARTIAL);
        if (allNoText) {
          docClassification = OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED;
        } else if (partial || anyPartial) {
          docClassification = OCR_RESULT_CLASSIFICATION.OCR_PARTIAL;
        } else if (anyLow) {
          docClassification = OCR_RESULT_CLASSIFICATION.LOW_CONFIDENCE;
        } else {
          docClassification = OCR_RESULT_CLASSIFICATION.OCR_SUCCESS;
        }
      }

      const docResult = {
        taskId: parentTask.id,
        sourceFileName: fileName,
        language: langInfo.langString,
        dpi,
        totalPages,
        selectedPages: [...selectedPages],
        completedPages,
        failedPages,
        cancelled: wasCancelled,
        partial,
        classification: docClassification,
        pages: pageResults,
        combinedText: '',
        durationMs: Date.now() - startTime,
        completedAt: Date.now(),
        warnings: docWarnings
      };

      docResult.combinedText = formatPdfOcrText(docResult);

      // Update Core TaskManager (metadata only — never raw OCR text)
      if (wasCancelled) {
        parentTask.cancelHandler = null;
        this.taskMgr.cancelTask(parentTask.id);
      } else if (completedPages === 0 && failedPages > 0) {
        this.taskMgr.failTask(parentTask.id, 'Tất cả các trang PDF được chọn đều OCR thất bại.');
      } else {
        this.taskMgr.completeTask(parentTask.id, {
          name: `${fileName}.ocr.txt`,
          size: docResult.combinedText.length
        });
      }

      this.lastResult = docResult;

      let nextState = PDF_OCR_WORKFLOW_STATE.COMPLETED;
      if (wasCancelled && completedPages === 0) {
        nextState = PDF_OCR_WORKFLOW_STATE.CANCELLED;
      } else if (partial) {
        nextState = PDF_OCR_WORKFLOW_STATE.PARTIAL;
      } else if (completedPages === 0 && failedPages > 0) {
        nextState = PDF_OCR_WORKFLOW_STATE.FAILED;
      } else if (docWarnings.length > 0 || hasPageWarnings) {
        nextState = PDF_OCR_WORKFLOW_STATE.COMPLETED_WITH_WARNINGS;
      }

      if (this.state !== PDF_OCR_WORKFLOW_STATE.DISPOSED) {
        this._setState(nextState, options.onStateChange);
      }

      if (!wasCancelled && typeof options.onProgress === 'function') {
        options.onProgress({
          taskId: parentTask.id,
          progress: 1,
          percent: 100,
          message: partial ? 'Hoàn tất một phần OCR PDF' : 'Hoàn tất OCR PDF',
          stage: 'completed'
        });
      }

      return docResult;
    } catch (docErr) {
      const normalized = normalizePdfWorkflowError(
        docErr,
        CONVERSION_ERROR_CODES.PDF_LOAD_FAILED,
        'PDF OCR',
        this.errorMgr
      );

      if (parentTask) {
        this.taskMgr.failTask(parentTask.id, normalized.message);
      }

      if (this.state !== PDF_OCR_WORKFLOW_STATE.DISPOSED) {
        this._setState(PDF_OCR_WORKFLOW_STATE.FAILED, options.onStateChange);
      }

      throw normalized;
    } finally {
      // Guarantee single pdfDoc.destroy() on fatal load/range errors if not already destroyed
      if (pdfDoc && typeof pdfDoc.destroy === 'function') {
        try {
          await pdfDoc.destroy();
        } catch {
          // Prevent masking primary error during fatal finally cleanup
        }
        pdfDoc = null;
      }

      if (runToken === this.workflowRunToken) {
        this.activeCancellationSignal = null;
        this.activeOcrTaskId = null;
        this.activeParentTaskId = null;
      }
    }
  }

  /**
   * Two-level cancellation:
   * 1. Aborts active PDF.js renderTask and prevents scheduling further pages.
   * 2. Forcefully cancels active OCR task via OcrEngineService.cancelTask().
   *
   * @param {string} [taskId]
   * @param {function} [onStateChange]
   * @returns {Promise<boolean>}
   */
  async cancelPdfOcr(taskId = null, onStateChange = null) {
    const isRunning =
      this.state === PDF_OCR_WORKFLOW_STATE.PROCESSING ||
      this.activeCancellationSignal !== null ||
      this.activeOcrTaskId !== null;

    if (!isRunning) {
      return false;
    }

    if (taskId && this.activeParentTaskId && taskId !== this.activeParentTaskId) {
      return false;
    }

    this.workflowRunToken += 1;
    this._setState(PDF_OCR_WORKFLOW_STATE.CANCELLING, onStateChange);

    // Level 1: Cancel active PDF render task and signal loop stop
    if (this.activeCancellationSignal) {
      this.activeCancellationSignal.cancelled = true;
      const activeRender = this.activeCancellationSignal.currentRenderTask;
      if (activeRender && typeof activeRender.cancel === 'function') {
        try {
          activeRender.cancel();
        } catch {
          // Ignore already settled render task
        }
      }
      this.activeCancellationSignal.currentRenderTask = null;
    }

    // Level 2: Forcefully cancel active OCR engine task
    const ocrTaskId = this.activeOcrTaskId;
    this.activeOcrTaskId = null;
    if (ocrTaskId) {
      try {
        await this.engine.cancelTask(ocrTaskId);
      } catch {
        // Ignore if OCR task already settled
      }
    }

    return true;
  }

  /**
   * Retries eligible failed or cancelled pages from the last PDF OCR run
   * (or retries the previous full selection if no partial result exists).
   * Preserves original 1-based page numbers.
   *
   * @param {Object} [overrideOptions]
   */
  async retryPdfOcr(overrideOptions = {}) {
    if (!this.selectedFile) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED),
        OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED,
        'PDF OCR Retry',
        this.errorMgr
      );
    }

    let retryRange = overrideOptions.pageRange ?? this.lastRunOptions?.pageRange ?? 'all';
    if (!overrideOptions.pageRange && this.lastResult?.pages?.length > 0) {
      const eligiblePages = this.lastResult.pages
        .filter((p) => p.status === 'failed' || p.status === 'cancelled')
        .map((p) => p.pageNumber);
      if (eligiblePages.length > 0) {
        retryRange = eligiblePages.join(',');
      }
    }

    return this.runPdfOcr(this.selectedFile, {
      ...(this.lastRunOptions || {}),
      ...overrideOptions,
      pageRange: retryRange
    });
  }

  /**
   * Exports the latest (or provided) OcrPdfDocumentResult as a UTF-8 .txt file via Core DownloadManager.
   * Rejects completely failed documents with 0 completed pages.
   */
  exportResultAsTxt(result = null, options = {}) {
    const target = result || this.lastResult;
    try {
      return exportPdfOcrResultAsTxt(target, {
        downloadManager: this.downloadMgr,
        locale: options.locale
      });
    } catch (err) {
      throw normalizePdfWorkflowError(
        err,
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR Export',
        this.errorMgr
      );
    }
  }

  /**
   * Exports the latest (or provided) OcrPdfDocumentResult as an editable Word (.docx) document
   * preserving recognized pages, paragraphs, line breaks, reading order, and Vietnamese NFC.
   */
  async exportResultAsDocx(result = null, options = {}) {
    const target = result || this.lastResult;
    if (!target || !Array.isArray(target.pages) || target.pages.length === 0) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'No PDF OCR result available to export'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR Word Export',
        this.errorMgr
      );
    }

    const completedPages = target.pages
      .filter((p) => p.status === 'completed')
      .sort((a, b) => a.pageNumber - b.pageNumber);

    if (completedPages.length === 0) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'Cannot export Word with zero completed OCR pages'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR Word Export',
        this.errorMgr
      );
    }

    const pageIRs = [];
    for (const p of completedPages) {
      const pageText = String(p.text || '').normalize('NFC').trim();
      const lines = pageText.split(/\r?\n/);
      const blocks = [];
      for (let lIdx = 0; lIdx < lines.length; lIdx++) {
        const lineText = lines[lIdx].trim();
        if (!lineText) continue;
        blocks.push(
          createParagraphBlock({
            id: `pdf_ocr_p${p.pageNumber}_${lIdx + 1}`,
            runs: [{ text: lineText, fontFamily: 'Calibri', fontSizePt: 11, bold: false, italic: false, underline: false }],
            provenance: { method: PROVENANCE_METHOD.OCR_RECOGNIZED, confidence: p.confidence ?? null }
          })
        );
      }

      const w = p.renderedDimensions?.width || 0;
      const h = p.renderedDimensions?.height || 0;
      const isLandscape = w > 0 && h > 0 && w > h;
      pageIRs.push(
        createPageIR({
          pageNumber: p.pageNumber,
          widthPt: isLandscape ? 842 : 595,
          heightPt: isLandscape ? 595 : 842,
          isOcrDerived: true,
          meanOcrConfidence: p.confidence ?? null,
          charCount: pageText.length,
          blocks
        })
      );
    }

    const totalChars = pageIRs.reduce((sum, p) => sum + p.charCount, 0);
    if (totalChars === 0) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'Không có văn bản nhận diện khả dụng để xuất sang Word (.docx).'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR Word Export',
        this.errorMgr
      );
    }

    try {
      const title = target.sourceFileName || 'OCR PDF Document';
      const docIR = createDocumentIR({
        title,
        sourceFormat: 'pdf-ocr',
        sections: [createSectionIR({ id: 'section_1', widthPt: 595, heightPt: 842, pages: pageIRs })]
      });

      const docxBlob = await buildDocxBlob(docIR, { title });
      const filename = this.downloadMgr.generateSafeFileName(title, 'ocr', 'docx');
      const autoDownload = options.autoDownload !== false;
      let exportDelivery = null;
      if (autoDownload) {
        exportDelivery = await mobileExportManager.exportDocument({
          blob: docxBlob,
          filename,
          format: 'docx',
          artifactKey: 'ocr_pdf_docx',
          fallbackDownloadMgr: this.downloadMgr
        });
      }
      return {
        docxBlob,
        filename,
        pageCount: pageIRs.length,
        size: docxBlob.size,
        exportDelivery
      };
    } catch (err) {
      throw normalizePdfWorkflowError(
        err,
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR Word Export',
        this.errorMgr
      );
    }
  }

  /**
   * Exports the latest (or provided) OcrPdfDocumentResult as a Text PDF (.pdf)
   * containing visible, selectable, Ctrl+F searchable, copyable Unicode NFC Vietnamese text
   * by default (or Searchable PDF with background image only when options.mode === 'searchable').
   */
  async exportResultAsPdf(result = null, options = {}) {
    const target = result || this.lastResult;
    if (!target || !Array.isArray(target.pages) || target.pages.length === 0) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'No PDF OCR result available to export'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR PDF Export',
        this.errorMgr
      );
    }

    const completedPages = target.pages
      .filter((p) => p.status === 'completed')
      .sort((a, b) => a.pageNumber - b.pageNumber);

    if (completedPages.length === 0) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'Cannot export PDF with zero completed OCR pages'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR PDF Export',
        this.errorMgr
      );
    }

    const hasUsableText = completedPages.some((p) => String(p.text || '').trim().length > 0);
    if (!hasUsableText) {
      throw normalizePdfWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'Không có văn bản nhận diện khả dụng để xuất sang Text PDF.'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR PDF Export',
        this.errorMgr
      );
    }

    let pdfDoc = null;
    try {
      // Default to clean visible Text PDF (options.mode !== 'searchable') so exported PDF
      // never merely reproduces the original scanned page image.
      const wantSearchableBg = options.mode === 'searchable' && Boolean(this.selectedFile);
      if (wantSearchableBg) {
        try {
          const { bytes } = await extractImmutablePdfBytes(this.selectedFile);
          pdfDoc = await this.loadPdf(bytes, { password: this.lastRunOptions?.password });
        } catch {
          pdfDoc = null;
        }
      }

      const exportPages = [];
      for (const p of completedPages) {
        let imageBytes = null;
        let widthPx = p.renderedDimensions?.width || 0;
        let heightPx = p.renderedDimensions?.height || 0;

        if (pdfDoc && typeof document !== 'undefined') {
          try {
            const rendered = await this.renderPage({
              pdfDoc,
              pageNum: p.pageNumber,
              format: 'jpeg',
              dpi: 150,
              fillWhiteBackground: true
            });
            if (rendered?.blob && typeof rendered.blob.arrayBuffer === 'function') {
              imageBytes = new Uint8Array(await rendered.blob.arrayBuffer());
              widthPx = p.renderedDimensions?.width || rendered.width || 0;
              heightPx = p.renderedDimensions?.height || rendered.height || 0;
            }
          } catch {
            imageBytes = null;
          }
        }

        exportPages.push({
          text: p.text || '',
          blocks: p.blocks || [],
          imageBytes,
          widthPx,
          heightPx,
          pageNumber: p.pageNumber
        });
      }

      return await exportOcrAsPdf({
        pages: exportPages,
        sourceFileName: target.sourceFileName,
        title: target.sourceFileName || 'OCR PDF Document',
        autoDownload: options.autoDownload !== false,
        downloadMgr: this.downloadMgr
      });
    } catch (err) {
      throw normalizePdfWorkflowError(
        err,
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'PDF OCR PDF Export',
        this.errorMgr
      );
    } finally {
      if (pdfDoc && typeof pdfDoc.destroy === 'function') {
        try { await pdfDoc.destroy(); } catch {}
      }
    }
  }

  /**
   * Checks offline readiness for the requested OCR language via OcrAssetManager.
   */
  async checkLanguageReadiness(languages = 'vie') {
    const { langArray } = this._validateLanguageSelection(languages, false);
    return this.assetManager.checkOfflineReadiness(langArray);
  }

  /**
   * Clears workflow state and transient OCR text without deleting the source PDF from FileManager
   * and without disposing the shared OcrEngineService worker.
   */
  async clear(onStateChange = null) {
    if (this.state === PDF_OCR_WORKFLOW_STATE.PROCESSING) {
      await this.cancelPdfOcr(null, onStateChange);
    }
    this.selectedFile = null;
    this.selectedPdfMeta = null;
    this.lastResult = null;
    this.lastRunOptions = null;
    this._setState(PDF_OCR_WORKFLOW_STATE.IDLE, onStateChange);
  }

  /**
   * Disposes workflow state and cancels any active PDF OCR task.
   * Never calls FileManager.removeFile() on the source PDF.
   */
  async dispose() {
    if (this.state === PDF_OCR_WORKFLOW_STATE.PROCESSING) {
      await this.cancelPdfOcr();
    }
    this.workflowRunToken += 1;
    this.activeCancellationSignal = null;
    this.activeOcrTaskId = null;
    this.activeParentTaskId = null;
    this.selectedFile = null;
    this.selectedPdfMeta = null;
    this.lastResult = null;
    this.lastRunOptions = null;
    this.state = PDF_OCR_WORKFLOW_STATE.DISPOSED;
  }
}

export const ocrPdfWorkflowService = new OcrPdfWorkflowService();
