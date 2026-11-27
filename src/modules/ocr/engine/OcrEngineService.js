/**
 * Universal Tools - OCR Engine Service (WP-2.3.4 Gate 2B)
 * Application-facing OCR abstraction isolating Tesseract.js internals,
 * enforcing FIFO queueing, conservative resource limits, TaskManager integration,
 * forced cancellation, and generation-token stale result suppression.
 */

import { taskManager } from '../../../core/TaskManager.js';
import { normalizeUnicode } from '../../pdf-convert/word/pdfTextExtractor.js';
import { OcrAssetManager, ocrAssetManager } from './OcrAssetManager.js';
import { OcrWorkerAdapter, normalizeLanguages } from './OcrWorkerAdapter.js';
import {
  DEFAULT_OCR_LIMITS,
  OCR_SUPPORTED_FORMATS,
  OCR_SUPPORTED_MIME_TYPES,
  OCR_TASK_STATE,
  isLowMemoryOrMobileDevice
} from './ocrConfig.js';
import { OCR_ERROR_CODES, OcrError, reportOcrError } from './ocrErrors.js';

/**
 * Detects image format (png | jpeg | webp) and pixel dimensions from binary header bytes.
 * Works identically in browser and Node.js without silently downscaling or mutating input.
 * @param {Uint8Array} bytes
 * @returns {{ format: string, width: number, height: number } | null}
 */
export function inspectImageHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16..19, height@20..23 (big-endian)
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return { format: 'png', width, height };
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return { format: 'webp', width, height };
    }
    if (chunk === 'VP8L' && bytes.length >= 25) {
      const bits = view.getUint32(21, true);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { format: 'webp', width, height };
    }
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { format: 'webp', width, height };
    }
    return { format: 'webp', width: 0, height: 0 };
  }

  // JPEG: FF D8 FF ... scan SOF0/SOF2 markers (FF C0..C3)
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        return { format: 'jpeg', width, height };
      }
      offset += segLen;
    }
    return { format: 'jpeg', width: 0, height: 0 };
  }

  return null;
}

/**
 * Normalizes vendor Tesseract.js Page output into a stable application-level OcrResult.
 * @param {string} taskId
 * @param {Object} rawResult
 * @param {string[]} languages
 * @param {number} durationMs
 */
export function normalizeOcrResult(taskId, rawResult, languages, durationMs) {
  const page = rawResult?.data || {};
  const rawText = String(page.text || '');
  const text = normalizeUnicode(rawText).trim();
  const confidence = typeof page.confidence === 'number' && !isNaN(page.confidence)
    ? Math.max(0, Math.min(100, Number(page.confidence.toFixed(2))))
    : 0;

  let wordCount = 0;
  let lineCount = 0;
  let paragraphCount = 0;

  const rawBlocks = Array.isArray(page.blocks) ? page.blocks : [];
  const blocks = rawBlocks.map((b, idx) => {
    const paragraphs = (Array.isArray(b.paragraphs) ? b.paragraphs : []).map((p) => {
      paragraphCount += 1;
      const lines = (Array.isArray(p.lines) ? p.lines : []).map((l) => {
        lineCount += 1;
        const words = (Array.isArray(l.words) ? l.words : []).map((w) => {
          wordCount += 1;
          return {
            text: normalizeUnicode(String(w.text || '')),
            confidence: Number(w.confidence || 0),
            bbox: {
              x0: w.bbox?.x0 ?? 0,
              y0: w.bbox?.y0 ?? 0,
              x1: w.bbox?.x1 ?? 0,
              y1: w.bbox?.y1 ?? 0
            }
          };
        });
        return {
          text: normalizeUnicode(String(l.text || '')).trim(),
          confidence: Number(l.confidence || 0),
          bbox: {
            x0: l.bbox?.x0 ?? 0,
            y0: l.bbox?.y0 ?? 0,
            x1: l.bbox?.x1 ?? 0,
            y1: l.bbox?.y1 ?? 0
          },
          words
        };
      });
      return {
        text: normalizeUnicode(String(p.text || '')).trim(),
        confidence: Number(p.confidence || 0),
        bbox: {
          x0: p.bbox?.x0 ?? 0,
          y0: p.bbox?.y0 ?? 0,
          x1: p.bbox?.x1 ?? 0,
          y1: p.bbox?.y1 ?? 0
        },
        lines
      };
    });

    return {
      blockIndex: idx,
      blockType: b.blocktype || 'text',
      text: normalizeUnicode(String(b.text || '')).trim(),
      confidence: Number(b.confidence || 0),
      bbox: {
        x0: b.bbox?.x0 ?? 0,
        y0: b.bbox?.y0 ?? 0,
        x1: b.bbox?.x1 ?? 0,
        y1: b.bbox?.y1 ?? 0
      },
      paragraphs
    };
  });

  if (wordCount === 0 && text.length > 0) {
    wordCount = text.split(/\s+/).filter(Boolean).length;
  }

  return {
    taskId,
    languages: [...languages],
    rawText,
    text,
    confidence,
    blocks,
    hocr: typeof page.hocr === 'string' ? page.hocr : undefined,
    durationMs,
    metrics: {
      characterCount: text.length,
      wordCount,
      lineCount,
      paragraphCount
    }
  };
}

export class OcrEngineService {
  /**
   * @param {Object} [options]
   */
  constructor(options = {}) {
    this.limits = { ...DEFAULT_OCR_LIMITS, ...(options.limits || {}) };
    this.assetManager = options.assetManager || ocrAssetManager;
    this.adapter = options.workerAdapter || new OcrWorkerAdapter({ assetManager: this.assetManager });
    this.taskMgr = options.taskManager || taskManager;
    this.isMobileFn = options.isMobileFn || isLowMemoryOrMobileDevice;
    this.skipAssetVerification = Boolean(options.skipAssetVerification);

    this.generationToken = 0;
    this.queue = []; // FIFO queue of pending tasks
    this.activeTask = null; // Currently executing task record
    this.taskRecords = new Map(); // taskId -> OCR application task state
    this.status = 'idle'; // idle | initializing | ready | processing | cancelling | disposed
  }

  /**
   * Returns current engine status and queue depth.
   */
  getStatus() {
    const adapterStatus = this.adapter.getStatus();
    return {
      status: this.status,
      activeTaskId: this.activeTask?.taskId || null,
      queueLength: this.queue.length,
      generationToken: this.generationToken,
      loadedLanguages: adapterStatus.loadedLanguages,
      hasWorker: adapterStatus.hasWorker,
      limits: { ...this.limits }
    };
  }

  /**
   * Returns an application-level OCR task record by ID.
   * @param {string} taskId
   */
  getTaskState(taskId) {
    const rec = this.taskRecords.get(taskId);
    return rec ? { ...rec } : null;
  }

  /**
   * Explicitly initializes the OCR engine for the requested languages.
   * @param {Object} [options]
   * @param {string|string[]} [options.languages='eng']
   */
  async initialize(options = {}) {
    const { langArray } = normalizeLanguages(options.languages || 'eng');

    if (!this.skipAssetVerification) {
      for (const lang of langArray) {
        await this.assetManager.ensureLanguageModel(lang);
      }
    }

    this.status = 'initializing';
    this.generationToken += 1;
    const gen = this.generationToken;

    try {
      const res = await this.adapter.initialize(langArray, {
        generation: gen,
        pathOverrides: options.pathOverrides
      });
      if (gen === this.generationToken) {
        this.status = 'ready';
      }
      return res;
    } catch (err) {
      this.status = 'idle';
      throw reportOcrError(err, OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'OCR Initialize');
    }
  }

  /**
   * Validates image input format (PNG/JPEG/WEBP) and conservative dimension/pixel limits.
   * Never mutates or silently downscales original input.
   * @param {any} input
   * @returns {Promise<{ workerInput: any, width: number, height: number, format: string, fileName: string, sizeBytes: number }>}
   */
  async validateInput(input) {
    if (!input) {
      throw new OcrError(OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, 'Empty input');
    }

    let width = 0;
    let height = 0;
    let format = '';
    let workerInput = input;
    let fileName = 'ocr-input';
    let sizeBytes = 0;

    // Case 1: ImageData or Canvas-like object with explicit dimensions
    if (typeof input === 'object' && typeof input.width === 'number' && typeof input.height === 'number' && !input.arrayBuffer && !(input instanceof Uint8Array)) {
      width = input.width;
      height = input.height;
      format = 'raw-bitmap';
      sizeBytes = width * height * 4;
    } else {
      // Case 2: Binary input (File, Blob, Buffer, Uint8Array, ArrayBuffer)
      let bytes;
      if (input instanceof Uint8Array) {
        bytes = input;
        sizeBytes = bytes.byteLength;
      } else if (input instanceof ArrayBuffer) {
        bytes = new Uint8Array(input);
        sizeBytes = bytes.byteLength;
      } else if (typeof input.arrayBuffer === 'function') {
        if (input.type && !OCR_SUPPORTED_MIME_TYPES.includes(input.type.toLowerCase())) {
          throw new OcrError(OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, `Unsupported MIME type: ${input.type}`);
        }
        fileName = input.name || fileName;
        sizeBytes = input.size || 0;
        bytes = new Uint8Array(await input.arrayBuffer());
      } else {
        throw new OcrError(OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, 'Unsupported input object');
      }

      const header = inspectImageHeader(bytes);
      if (!header || !OCR_SUPPORTED_FORMATS.includes(header.format)) {
        throw new OcrError(OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, 'Only PNG, JPEG, and WEBP image inputs are supported');
      }
      format = header.format;
      width = header.width;
      height = header.height;
    }

    if (width <= 0 || height <= 0) {
      throw new OcrError(OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, 'Invalid or unreadable image dimensions');
    }

    if (width > this.limits.maxImageDimension || height > this.limits.maxImageDimension) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE,
        `Image dimension ${width}x${height} exceeds max ${this.limits.maxImageDimension}px`
      );
    }

    const maxPixels = this.isMobileFn() ? this.limits.maxMobilePixels : this.limits.maxDesktopPixels;
    const totalPixels = width * height;
    if (totalPixels > maxPixels) {
      throw new OcrError(
        OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE,
        `Image pixel count (${(totalPixels / 1e6).toFixed(1)} MP) exceeds limit (${(maxPixels / 1e6).toFixed(0)} MP)`
      );
    }

    return { workerInput, width, height, format, fileName, sizeBytes };
  }

  /**
   * Enqueues and executes an OCR recognition task in strict FIFO order.
   * @param {any} input - PNG/JPEG/WEBP File, Blob, Uint8Array, ArrayBuffer, or Canvas/ImageData
   * @param {Object} [options]
   * @param {string|string[]} [options.languages='eng']
   * @param {function} [options.onProgress]
   * @param {function} [options.onTaskCreated]
   */
  async recognize(input, options = {}) {
    if (this.status === 'disposed') {
      throw new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'OCR engine has been disposed');
    }

    // Validate language & queue capacity before creating TaskManager record
    const { langArray, langString } = normalizeLanguages(options.languages || 'eng');

    if (this.queue.length >= this.limits.maxQueueLength) {
      throw reportOcrError(
        new OcrError(OCR_ERROR_CODES.OCR_QUEUE_FULL, `Queue limit (${this.limits.maxQueueLength}) reached`),
        OCR_ERROR_CODES.OCR_QUEUE_FULL,
        'OCR Queue'
      );
    }

    // Validate input format and conservative pixel limits
    let validated;
    try {
      validated = await this.validateInput(input);
    } catch (err) {
      throw reportOcrError(err, OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED, 'OCR Input Validation');
    }

    // Re-check queue limit after async input validation to prevent concurrent burst overflow
    if (this.queue.length >= this.limits.maxQueueLength) {
      throw reportOcrError(
        new OcrError(OCR_ERROR_CODES.OCR_QUEUE_FULL, `Queue limit (${this.limits.maxQueueLength}) reached`),
        OCR_ERROR_CODES.OCR_QUEUE_FULL,
        'OCR Queue'
      );
    }

    // Register with Core TaskManager (metadata only — never store raw buffers)
    const coreTask = this.taskMgr.createTask({
      moduleId: 'ocr',
      action: `ocr-recognize-${langString}`,
      inputFile: { name: validated.fileName, size: validated.sizeBytes },
      options: { languages: langArray }
    });

    const appRecord = {
      taskId: coreTask.id,
      state: OCR_TASK_STATE.QUEUED,
      progress: 0,
      languages: langArray,
      startedAt: null,
      completedAt: null,
      error: null
    };
    this.taskRecords.set(coreTask.id, appRecord);

    // Wire Core TaskManager cancelHandler -> OcrEngineService.cancelTask()
    coreTask.cancelHandler = () => {
      this.cancelTask(coreTask.id);
    };

    if (typeof options.onTaskCreated === 'function') {
      options.onTaskCreated({ ...appRecord });
    }

    return new Promise((resolve, reject) => {
      const queueEntry = {
        taskId: coreTask.id,
        validated,
        languages: langArray,
        options,
        resolve,
        reject,
        cancelled: false
      };

      this.queue.push(queueEntry);
      this._processNext();
    });
  }

  /**
   * Processes the next FIFO queued task if no active task is running.
   */
  async _processNext() {
    if (this.activeTask || this.queue.length === 0 || this.status === 'disposed') {
      return;
    }

    const entry = this.queue.shift();
    if (entry.cancelled) {
      this._processNext();
      return;
    }

    const { taskId, validated, languages, options, resolve, reject } = entry;
    const appRecord = this.taskRecords.get(taskId);
    const startTime = Date.now();

    this.generationToken += 1;
    const taskGen = this.generationToken;

    this.activeTask = {
      taskId,
      generation: taskGen,
      reject,
      cancelled: false
    };

    let lastProgress = 0;
    const emitProgress = (stage, rawFraction, message) => {
      if (taskGen !== this.generationToken || this.activeTask?.cancelled) return;
      const pct = Math.max(lastProgress, Math.min(99, Math.round(rawFraction * 100)));
      lastProgress = pct;
      appRecord.progress = pct;
      this.taskMgr.updateProgress(taskId, pct, message);
      if (typeof options.onProgress === 'function') {
        options.onProgress({
          taskId,
          stage,
          progress: pct / 100,
          message
        });
      }
    };

    try {
      appRecord.state = OCR_TASK_STATE.INITIALIZING;
      appRecord.startedAt = startTime;
      this.status = 'initializing';
      emitProgress('initializing', 0.05, 'Đang xác minh tài nguyên & khởi tạo OCR...');

      // 1. Verify assets if enabled
      if (!this.skipAssetVerification) {
        for (const lang of languages) {
          if (taskGen !== this.generationToken || this.activeTask?.cancelled) {
            throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Cancelled before asset verification');
          }
          await this.assetManager.ensureLanguageModel(lang);
        }
      }

      // 2. Initialize or reuse single worker
      await this.adapter.initialize(languages, {
        generation: taskGen,
        pathOverrides: options.pathOverrides
      });

      if (taskGen !== this.generationToken || this.activeTask?.cancelled) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Cancelled after initialization');
      }

      // 3. Run recognition
      appRecord.state = OCR_TASK_STATE.RUNNING;
      this.status = 'processing';
      emitProgress('recognizing', 0.15, 'Đang nhận diện văn bản...');

      const rawResult = await this.adapter.recognize(
        validated.workerInput,
        {
          generation: taskGen,
          rectangle: options.rectangle,
          pageSegMode: options.pageSegMode,
          whitelist: options.whitelist,
          blacklist: options.blacklist,
          includeHocr: options.includeHocr
        },
        (vendorMsg) => {
          if (taskGen !== this.generationToken || this.activeTask?.cancelled) return;
          const p = typeof vendorMsg?.progress === 'number' ? vendorMsg.progress : 0;
          const scaled = 0.15 + p * 0.80; // Map 0..1 into 15%..95%
          emitProgress('recognizing', scaled, vendorMsg?.status || 'Đang nhận diện văn bản...');
        }
      );

      // 4. Stale token guard before finalizing
      if (taskGen !== this.generationToken || this.activeTask?.cancelled) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale result suppressed');
      }

      const durationMs = Date.now() - startTime;
      const result = normalizeOcrResult(taskId, rawResult, languages, durationMs);

      appRecord.state = OCR_TASK_STATE.COMPLETED;
      appRecord.progress = 100;
      appRecord.completedAt = Date.now();
      this.status = 'ready';
      this.activeTask = null;

      this.taskMgr.completeTask(taskId, {
        name: `${validated.fileName}.ocr.json`,
        size: result.text.length
      });

      if (typeof options.onProgress === 'function') {
        options.onProgress({
          taskId,
          stage: 'recognizing',
          progress: 1,
          message: 'Hoàn thành nhận diện OCR'
        });
      }

      resolve(result);
    } catch (err) {
      const isCancelled =
        taskGen !== this.generationToken ||
        this.activeTask?.cancelled ||
        (err instanceof OcrError && err.code === OCR_ERROR_CODES.OCR_TASK_CANCELLED);

      if (isCancelled) {
        appRecord.state = OCR_TASK_STATE.CANCELLED;
        appRecord.completedAt = Date.now();
        appRecord.error = null;
        if (this.activeTask?.taskId === taskId) {
          this.activeTask = null;
        }
        if (this.status !== 'disposed') {
          this.status = 'idle';
        }
        const cancelErr = new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED);
        reject(cancelErr);
      } else {
        const ocrErr = reportOcrError(err, OCR_ERROR_CODES.OCR_RECOGNITION_FAILED, 'OCR Recognition');
        appRecord.state = OCR_TASK_STATE.FAILED;
        appRecord.completedAt = Date.now();
        appRecord.error = ocrErr.message;
        if (this.activeTask?.taskId === taskId) {
          this.activeTask = null;
        }
        this.status = 'idle';
        this.taskMgr.failTask(taskId, ocrErr.message);
        reject(ocrErr);
      }
    } finally {
      this._processNext();
    }
  }

  /**
   * Forcefully cancels either a queued task or the currently active task.
   * For active tasks: invalidates generation token and terminates worker immediately.
   * @param {string} taskId
   * @returns {Promise<boolean>}
   */
  async cancelTask(taskId) {
    // 1. Check queued tasks first
    const qIdx = this.queue.findIndex((item) => item.taskId === taskId);
    if (qIdx !== -1) {
      const [entry] = this.queue.splice(qIdx, 1);
      entry.cancelled = true;
      const appRecord = this.taskRecords.get(taskId);
      if (appRecord) {
        appRecord.state = OCR_TASK_STATE.CANCELLED;
        appRecord.completedAt = Date.now();
      }
      const coreTask = this.taskMgr.getTask(taskId);
      if (coreTask && (coreTask.status === 'pending' || coreTask.status === 'processing')) {
        coreTask.cancelHandler = null;
        this.taskMgr.cancelTask(taskId);
      }
      entry.reject(new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Removed from queue'));
      return true;
    }

    // 2. Check active task -> forced cancellation + worker termination
    if (this.activeTask && this.activeTask.taskId === taskId) {
      this.activeTask.cancelled = true;
      this.status = 'cancelling';
      this.generationToken += 1; // Immediately invalidate current generation

      const appRecord = this.taskRecords.get(taskId);
      if (appRecord) {
        appRecord.state = OCR_TASK_STATE.CANCELLED;
        appRecord.completedAt = Date.now();
      }

      const coreTask = this.taskMgr.getTask(taskId);
      if (coreTask && (coreTask.status === 'pending' || coreTask.status === 'processing')) {
        coreTask.cancelHandler = null;
        this.taskMgr.cancelTask(taskId);
      }

      const activeReject = this.activeTask.reject;
      this.activeTask = null;

      await this.adapter.terminate();
      if (this.status !== 'disposed') {
        this.status = 'idle';
      }

      activeReject(new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Active worker terminated'));
      this._processNext();
      return true;
    }

    return false;
  }

  /**
   * Terminates active worker, cancels all queued tasks, and releases resources.
   */
  async dispose() {
    this.status = 'disposed';
    this.generationToken += 1;

    while (this.queue.length > 0) {
      const entry = this.queue.shift();
      entry.cancelled = true;
      const rec = this.taskRecords.get(entry.taskId);
      if (rec) {
        rec.state = OCR_TASK_STATE.CANCELLED;
        rec.completedAt = Date.now();
      }
      entry.reject(new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Engine disposed'));
    }

    if (this.activeTask) {
      this.activeTask.cancelled = true;
      const rec = this.taskRecords.get(this.activeTask.taskId);
      if (rec) {
        rec.state = OCR_TASK_STATE.CANCELLED;
        rec.completedAt = Date.now();
      }
      const activeReject = this.activeTask.reject;
      this.activeTask = null;
      await this.adapter.terminate();
      activeReject(new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Engine disposed'));
    } else {
      await this.adapter.terminate();
    }
  }
}

export const ocrEngineService = new OcrEngineService();
