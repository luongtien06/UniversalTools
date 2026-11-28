/**
 * Universal Tools - Image OCR Workflow Service (WP-2.3.5 Gate 2)
 * Orchestrates PNG/JPEG/WEBP validation, FileManager preview lifecycle,
 * OcrEngineService execution, monotonic progress, cancellation, retry,
 * and UTF-8 TXT export without modifying any M1 Core Service or WP-2.3.4 engine file.
 */

import { fileManager } from '../../../core/FileManager.js';
import { downloadManager } from '../../../core/DownloadManager.js';
import { errorHandler } from '../../../core/ErrorHandler.js';
import { ocrEngineService } from '../engine/OcrEngineService.js';
import { ocrAssetManager } from '../engine/OcrAssetManager.js';
import { normalizeLanguages } from '../engine/OcrWorkerAdapter.js';
import { OCR_ERROR_CODES, OcrError } from '../engine/ocrErrors.js';
import { preprocessImageForOcr, mapBboxToOriginal } from '../engine/ocrImagePreprocessor.js';
import {
  classifyOcrResult,
  filterOcrArtifactsFromBlocks,
  scoreOcrCandidate,
  OCR_RESULT_CLASSIFICATION
} from '../engine/ocrResultClassifier.js';
import {
  OCR_WORKFLOW_ERROR_CODES,
  OcrWorkflowError,
  normalizeWorkflowError
} from './ocrWorkflowErrors.js';
import { exportOcrTextAsTxt, formatImageOcrText } from './ocrTextExporter.js';
import { exportOcrAsPdf } from './ocrPdfExporter.js';

export const IMAGE_OCR_WORKFLOW_STATE = Object.freeze({
  IDLE: 'idle',
  VALIDATING: 'validating',
  READY: 'ready',
  PROCESSING: 'processing',
  CANCELLING: 'cancelling',
  COMPLETED: 'completed',
  COMPLETED_WITH_WARNINGS: 'completed_with_warnings',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
  DISPOSED: 'disposed'
});

export class OcrImageWorkflowService {
  /**
   * @param {Object} [deps] - Injectable dependencies for deterministic testing
   */
  constructor(deps = {}) {
    this.engine = deps.ocrEngineService || ocrEngineService;
    this.assetManager = deps.ocrAssetManager || ocrAssetManager;
    this.fileMgr = deps.fileManager || fileManager;
    this.downloadMgr = deps.downloadManager || downloadManager;
    this.errorMgr = deps.errorHandler || errorHandler;

    this.state = IMAGE_OCR_WORKFLOW_STATE.IDLE;
    this.workflowRunToken = 0;
    this.activeTaskId = null;
    this.managedFileId = null;
    this.selectedFile = null;
    this.selectedFileMeta = null;
    this.lastResult = null;
    this.lastRunOptions = null;
  }

  /**
   * Returns a safe snapshot of current workflow state (no raw binary buffers).
   */
  getState() {
    return {
      state: this.state,
      activeTaskId: this.activeTaskId,
      managedFileId: this.managedFileId,
      fileMeta: this.selectedFileMeta ? { ...this.selectedFileMeta } : null,
      hasResult: this.lastResult !== null
    };
  }

  _setState(nextState, onStateChange) {
    this.state = nextState;
    if (typeof onStateChange === 'function') {
      onStateChange(nextState, this.getState());
    }
  }

  /**
   * Header-first validation via WP-2.3.4 OcrEngineService.validateInput().
   * Never mutates or silently downscales original File/Blob.
   * @param {File|Blob|Uint8Array|ArrayBuffer} file
   * @returns {Promise<{ format: string, width: number, height: number, sizeBytes: number, megapixels: number, fileName: string }>}
   */
  async validateImageFile(file) {
    if (!file) {
      throw new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED);
    }
    const validated = await this.engine.validateInput(file);
    return {
      format: validated.format,
      width: validated.width,
      height: validated.height,
      sizeBytes: validated.sizeBytes,
      megapixels: Number(((validated.width * validated.height) / 1e6).toFixed(2)),
      fileName: validated.fileName
    };
  }

  /**
   * Validates and registers an image file via Core FileManager.
   * Automatically revokes any previously registered preview objectUrl via fileManager.removeFile().
   * @param {File|Blob} file
   * @param {Object} [options]
   */
  async selectImageFile(file, options = {}) {
    if (this.state === IMAGE_OCR_WORKFLOW_STATE.PROCESSING || this.state === IMAGE_OCR_WORKFLOW_STATE.CANCELLING) {
      throw normalizeWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY),
        OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY,
        'Image OCR Select',
        this.errorMgr
      );
    }

    this._setState(IMAGE_OCR_WORKFLOW_STATE.VALIDATING, options.onStateChange);

    try {
      const meta = await this.validateImageFile(file);

      // Release previous managed preview file cleanly
      this._releaseManagedFile();

      let managed = null;
      if (typeof this.fileMgr?.addFile === 'function' && (typeof Blob !== 'undefined' && file instanceof Blob)) {
        managed = await this.fileMgr.addFile(file, meta.fileName);
        this.managedFileId = managed.id;
      }

      this.selectedFile = file;
      this.selectedFileMeta = {
        ...meta,
        objectUrl: managed?.objectUrl || null
      };
      this.lastResult = null;
      this._setState(IMAGE_OCR_WORKFLOW_STATE.READY, options.onStateChange);

      return { ...this.selectedFileMeta, managedFileId: this.managedFileId };
    } catch (err) {
      this._setState(IMAGE_OCR_WORKFLOW_STATE.FAILED, options.onStateChange);
      throw normalizeWorkflowError(err, OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, 'Image OCR Validation', this.errorMgr);
    }
  }

  /**
   * Executes Image OCR on the given file (or currently selected file).
   * Enforces single-flight execution, generation-token stale suppression,
   * and returns an OcrImageResult conforming to WP-2.3.5 Gate 1 contracts.
   *
   * @param {File|Blob|Uint8Array|ArrayBuffer} [file]
   * @param {Object} [options]
   * @param {string|string[]} [options.languages='vie']
   * @param {function} [options.onProgress]
   * @param {function} [options.onTaskCreated]
   * @param {function} [options.onStateChange]
   * @param {Object} [options.pathOverrides]
   * @returns {Promise<Object>} OcrImageResult
   */
  async runImageOcr(file = null, options = {}) {
    if (this.state === IMAGE_OCR_WORKFLOW_STATE.DISPOSED) {
      throw normalizeWorkflowError(
        new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'Image OCR workflow is disposed'),
        OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED,
        'Image OCR',
        this.errorMgr
      );
    }

    if (this.state === IMAGE_OCR_WORKFLOW_STATE.PROCESSING || this.state === IMAGE_OCR_WORKFLOW_STATE.CANCELLING) {
      throw normalizeWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY),
        OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY,
        'Image OCR',
        this.errorMgr
      );
    }

    const targetFile = file || this.selectedFile;
    if (!targetFile) {
      throw normalizeWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED),
        OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED,
        'Image OCR',
        this.errorMgr
      );
    }

    const { langString, langArray } = normalizeLanguages(options.languages || 'vie');
    this.lastRunOptions = { ...options, languages: langString };

    this.workflowRunToken += 1;
    const runToken = this.workflowRunToken;
    this.lastResult = null;
    this._setState(IMAGE_OCR_WORKFLOW_STATE.PROCESSING, options.onStateChange);

    try {
      // Pre-validate image header before dispatching to worker
      const meta = await this.validateImageFile(targetFile);
      if (runToken !== this.workflowRunToken) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale run cancelled during validation');
      }

      // Selective non-destructive preprocessing (never mutates targetFile)
      const tStart = Date.now();
      const prep = options.preprocess === false
        ? {
            workerInput: targetFile,
            preprocessed: false,
            originalWidth: meta.width,
            originalHeight: meta.height,
            outputWidth: meta.width,
            outputHeight: meta.height,
            scale: 1,
            pad: 0,
            appliedDeskewDeg: 0,
            recommendedPsm: 3,
            operations: [],
            quality: null,
            candidates: [],
            decodeMs: 0,
            preprocessMs: 0
          }
        : await preprocessImageForOcr(targetFile);

      if (runToken !== this.workflowRunToken) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale run cancelled during preprocessing');
      }

      const tOcr0 = Date.now();
      const primaryPsm = options.pageSegMode ?? prep.recommendedPsm ?? 3;
      let engineResult = await this.engine.recognize(prep.workerInput, {
        languages: langArray,
        pageSegMode: primaryPsm,
        pathOverrides: options.pathOverrides,
        onTaskCreated: (taskInfo) => {
          if (runToken !== this.workflowRunToken) return;
          this.activeTaskId = taskInfo.taskId;
          if (typeof options.onTaskCreated === 'function') {
            options.onTaskCreated(taskInfo);
          }
        },
        onProgress: (progressEv) => {
          if (runToken !== this.workflowRunToken) return;
          if (typeof options.onProgress === 'function') {
            options.onProgress(progressEv);
          }
        }
      });

      if (runToken !== this.workflowRunToken) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale OCR result suppressed');
      }

      // Map bounding boxes back to original image coordinates if cropped/upscaled/padded
      const remapBlocks = (blocks) => {
        if (
          !prep.preprocessed ||
          (prep.scale === 1 && prep.pad === 0 && !prep.cropOffsetX && !prep.cropOffsetY) ||
          !Array.isArray(blocks)
        ) {
          return Array.isArray(blocks) ? blocks : [];
        }
        const mapMeta = {
          scale: prep.scale,
          pad: prep.pad,
          offsetX: prep.cropOffsetX || 0,
          offsetY: prep.cropOffsetY || 0,
          originalWidth: meta.width,
          originalHeight: meta.height
        };
        return blocks.map((b) => ({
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
        }));
      };

      let mappedBlocks = remapBlocks(engineResult.blocks);
      let artifactReport = filterOcrArtifactsFromBlocks(mappedBlocks, engineResult.text);
      let classified = classifyOcrResult(
        { ...engineResult, blocks: mappedBlocks },
        { imageQuality: prep.quality, artifactReport, locale: options.locale }
      );
      const appliedOperations = Array.isArray(prep.operations) ? [...prep.operations] : [];
      let selectedPsm = primaryPsm;
      let candidateCount = 1;

      // Controlled candidate evaluation for difficult images (Gate C8 / Gate D, max 2 fallback passes)
      const confThreshold = prep.quality?.blurCategory === 'MODERATELY_BLURRED' ? 88 : 82;
      const shouldTryCandidates =
        options.evaluateCandidates !== false &&
        Array.isArray(prep.candidates) &&
        prep.candidates.length > 0 &&
        (classified.classification !== OCR_RESULT_CLASSIFICATION.OCR_SUCCESS || Number(engineResult.confidence || 0) < confThreshold);

      if (shouldTryCandidates) {
        let bestScore = scoreOcrCandidate(engineResult, classified, artifactReport);

        for (const cand of prep.candidates.slice(0, 2)) {
          if (runToken !== this.workflowRunToken) {
            throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale run cancelled during candidate evaluation');
          }
          candidateCount += 1;
          const candPsm = cand.psm ?? primaryPsm;
          const candRes = await this.engine.recognize(cand.workerInput, {
            languages: langArray,
            pageSegMode: candPsm,
            pathOverrides: options.pathOverrides
          });
          if (runToken !== this.workflowRunToken) {
            throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale candidate result suppressed');
          }
          const candBlocks = remapBlocks(candRes.blocks);
          const candArtifacts = filterOcrArtifactsFromBlocks(candBlocks, candRes.text);
          const candCls = classifyOcrResult(
            { ...candRes, blocks: candBlocks },
            { imageQuality: prep.quality, artifactReport: candArtifacts, locale: options.locale }
          );
          const candScore = scoreOcrCandidate(candRes, candCls, candArtifacts);
          if (candScore > bestScore + 2.0) {
            engineResult = candRes;
            mappedBlocks = candBlocks;
            artifactReport = candArtifacts;
            classified = candCls;
            bestScore = candScore;
            selectedPsm = candPsm;
            appliedOperations.push(`selected_candidate:${cand.label}`);
          }
        }
      }

      const ocrMs = Date.now() - tOcr0;
      const formattedText = formatImageOcrText(classified.displayText);
      const unmodifiedRawText = String(engineResult.rawText ?? engineResult.text ?? '');
      const warnings = [...classified.warnings];
      if (formattedText.length === 0 && warnings.length === 0) {
        warnings.push('Không phát hiện văn bản nào trong ảnh đầu vào.');
      }

      const imageResult = {
        taskId: engineResult.taskId,
        sourceFileName: meta.fileName || targetFile.name || 'ocr-image',
        language: langString,
        text: formattedText,
        rawText: unmodifiedRawText,
        processedText: formattedText,
        previewText: formattedText,
        classification: classified.classification,
        isReliable: classified.isReliable,
        hasUncertainText: classified.hasUncertainText,
        qualityStats: classified.stats,
        artifactFilter: artifactReport,
        imageQuality: prep.quality || null,
        blocks: artifactReport?.applied ? artifactReport.filteredBlocks : mappedBlocks,
        imageDimensions: { width: meta.width, height: meta.height },
        preprocessing: {
          applied: prep.preprocessed,
          operations: appliedOperations,
          scale: prep.scale,
          pad: prep.pad,
          appliedDeskewDeg: prep.appliedDeskewDeg || 0,
          outputWidth: prep.outputWidth || meta.width,
          outputHeight: prep.outputHeight || meta.height,
          pageSegMode: selectedPsm,
          candidateCount
        },
        timings: {
          decodeMs: prep.decodeMs || 0,
          preprocessMs: prep.preprocessMs || 0,
          ocrMs,
          totalMs: Date.now() - tStart
        },
        confidence: engineResult.confidence,
        durationMs: engineResult.durationMs,
        metrics: engineResult.metrics,
        completedAt: Date.now(),
        warnings
      };

      this.activeTaskId = null;
      this.lastResult = imageResult;
      const hasQualityWarning =
        warnings.length > 0 ||
        classified.classification !== OCR_RESULT_CLASSIFICATION.OCR_SUCCESS;
      this._setState(
        hasQualityWarning
          ? IMAGE_OCR_WORKFLOW_STATE.COMPLETED_WITH_WARNINGS
          : IMAGE_OCR_WORKFLOW_STATE.COMPLETED,
        options.onStateChange
      );

      return imageResult;
    } catch (err) {
      const isCancelled =
        runToken !== this.workflowRunToken ||
        (err instanceof OcrError && err.code === OCR_ERROR_CODES.OCR_TASK_CANCELLED);

      if (runToken === this.workflowRunToken) {
        this.activeTaskId = null;
      }

      if (isCancelled) {
        if (this.state !== IMAGE_OCR_WORKFLOW_STATE.DISPOSED) {
          this._setState(IMAGE_OCR_WORKFLOW_STATE.CANCELLED, options.onStateChange);
        }
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Image OCR cancelled');
      }

      if (this.state !== IMAGE_OCR_WORKFLOW_STATE.DISPOSED) {
        this._setState(IMAGE_OCR_WORKFLOW_STATE.FAILED, options.onStateChange);
      }
      throw normalizeWorkflowError(err, OCR_ERROR_CODES.OCR_RECOGNITION_FAILED, 'Image OCR', this.errorMgr);
    }
  }

  /**
   * Cancels the currently active Image OCR task and suppresses any stale callbacks/results.
   * @param {string} [taskId]
   * @param {function} [onStateChange]
   * @returns {Promise<boolean>}
   */
  async cancelImageOcr(taskId = null, onStateChange = null) {
    const targetTaskId = taskId || this.activeTaskId;
    if (!targetTaskId && this.state !== IMAGE_OCR_WORKFLOW_STATE.PROCESSING) {
      return false;
    }

    this.workflowRunToken += 1;
    this._setState(IMAGE_OCR_WORKFLOW_STATE.CANCELLING, onStateChange);

    let cancelled = false;
    if (targetTaskId) {
      cancelled = await this.engine.cancelTask(targetTaskId);
    }

    this.activeTaskId = null;
    if (this.state !== IMAGE_OCR_WORKFLOW_STATE.DISPOSED) {
      this._setState(IMAGE_OCR_WORKFLOW_STATE.CANCELLED, onStateChange);
    }
    return cancelled || true;
  }

  /**
   * Retries OCR using the currently selected file and previous options.
   * @param {Object} [overrideOptions]
   */
  async retryImageOcr(overrideOptions = {}) {
    if (!this.selectedFile) {
      throw normalizeWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED),
        OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED,
        'Image OCR Retry',
        this.errorMgr
      );
    }
    return this.runImageOcr(this.selectedFile, {
      ...(this.lastRunOptions || {}),
      ...overrideOptions
    });
  }

  /**
   * Exports the latest (or supplied) OcrImageResult as a UTF-8 .txt file via Core DownloadManager.
   * @param {Object} [result]
   */
  exportResultAsTxt(result = null) {
    const target = result || this.lastResult;
    if (!target || typeof target.text !== 'string') {
      throw normalizeWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'No OCR text available to export'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'Image OCR Export',
        this.errorMgr
      );
    }
    return exportOcrTextAsTxt(target.text, target.sourceFileName, {
      downloadManager: this.downloadMgr
    });
  }

  /**
   * Exports the latest (or supplied) OcrImageResult as a Text PDF (.pdf) containing
   * actual visible, selectable, searchable Unicode NFC Vietnamese PDF text operators.
   * Does NOT embed the original image as a substitute for OCR text unless explicitly
   * requested via options.embedOriginalImage === true.
   * @param {Object} [result]
   * @param {Object} [options]
   */
  async exportResultAsPdf(result = null, options = {}) {
    const target = result || this.lastResult;
    const exportText = (target?.previewText ?? target?.processedText ?? target?.text) ||
      (options.includeRawOnUncertain ? target?.rawText : '') || '';
    if (!target || typeof exportText !== 'string' || exportText.trim().length === 0) {
      throw normalizeWorkflowError(
        new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'No recognized OCR text available for PDF export'),
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'Image OCR PDF Export',
        this.errorMgr
      );
    }

    let imageBytes = null;
    if (options.embedOriginalImage === true) {
      const srcFile = options.sourceFile || this.selectedFile;
      if (srcFile && typeof srcFile.arrayBuffer === 'function') {
        try {
          imageBytes = new Uint8Array(await srcFile.arrayBuffer());
        } catch {
          imageBytes = null;
        }
      } else if (srcFile instanceof Uint8Array) {
        imageBytes = srcFile;
      }
    }

    return exportOcrAsPdf({
      pages: [{
        text: exportText,
        blocks: target.blocks || [],
        imageBytes,
        widthPx: target.imageDimensions?.width || this.selectedFileMeta?.width || 0,
        heightPx: target.imageDimensions?.height || this.selectedFileMeta?.height || 0,
        pageNumber: 1
      }],
      sourceFileName: target.sourceFileName,
      title: target.sourceFileName || 'OCR Text Document',
      autoDownload: options.autoDownload !== false,
      downloadMgr: this.downloadMgr
    });
  }

  /**
   * Checks offline readiness for the requested OCR language(s) via OcrAssetManager.
   * @param {string|string[]} languages
   */
  async checkLanguageReadiness(languages = 'vie') {
    const { langArray } = normalizeLanguages(languages);
    return this.assetManager.checkOfflineReadiness(langArray);
  }

  _releaseManagedFile() {
    if (this.managedFileId && typeof this.fileMgr?.removeFile === 'function') {
      this.fileMgr.removeFile(this.managedFileId);
    }
    this.managedFileId = null;
  }

  /**
   * Clears selected image, releases FileManager preview URL, and drops transient OCR text.
   * Does not dispose the underlying OcrEngineService worker.
   */
  async clear(onStateChange = null) {
    if (this.state === IMAGE_OCR_WORKFLOW_STATE.PROCESSING) {
      await this.cancelImageOcr(null, onStateChange);
    }
    this._releaseManagedFile();
    this.selectedFile = null;
    this.selectedFileMeta = null;
    this.lastResult = null;
    this.lastRunOptions = null;
    this._setState(IMAGE_OCR_WORKFLOW_STATE.IDLE, onStateChange);
  }

  /**
   * Disposes workflow state, cancels any active task, and releases managed preview URLs.
   */
  async dispose() {
    this.workflowRunToken += 1;
    if (this.activeTaskId) {
      await this.engine.cancelTask(this.activeTaskId);
      this.activeTaskId = null;
    }
    this._releaseManagedFile();
    this.selectedFile = null;
    this.selectedFileMeta = null;
    this.lastResult = null;
    this.lastRunOptions = null;
    this.state = IMAGE_OCR_WORKFLOW_STATE.DISPOSED;
  }
}

export const ocrImageWorkflowService = new OcrImageWorkflowService();
