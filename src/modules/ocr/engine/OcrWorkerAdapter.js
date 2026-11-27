/**
 * Universal Tools - OCR Worker Adapter (WP-2.3.4 Gate 2B)
 * Wraps Tesseract.js v7.0.0 with strict local-only runtime assets,
 * workerBlobURL: false, cacheMethod: 'none', 1-worker concurrency,
 * forced termination, and lazy recreation.
 */

import { ocrAssetManager } from './OcrAssetManager.js';
import { OCR_SUPPORTED_LANGUAGES } from './ocrConfig.js';
import { OCR_ERROR_CODES, OcrError } from './ocrErrors.js';

const OEM_LSTM_ONLY = 1;

/**
 * Normalizes and validates language specification into a sorted '+'-joined string.
 * @param {string|string[]} languages
 * @returns {{ langString: string, langArray: string[] }}
 */
export function normalizeLanguages(languages = 'eng') {
  const rawList = Array.isArray(languages)
    ? languages
    : String(languages || '').split('+');

  const cleaned = Array.from(new Set(
    rawList.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
  ));

  if (cleaned.length === 0) {
    throw new OcrError(OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED, 'No OCR language specified');
  }

  for (const lang of cleaned) {
    if (!OCR_SUPPORTED_LANGUAGES.includes(lang)) {
      throw new OcrError(OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED, `Unsupported OCR language: ${lang}`);
    }
  }

  return {
    langString: cleaned.join('+'),
    langArray: cleaned
  };
}

export class OcrWorkerAdapter {
  /**
   * @param {Object} [deps]
   */
  constructor(deps = {}) {
    this.assetManager = deps.assetManager || ocrAssetManager;
    this.createWorkerImpl = deps.createWorkerImpl || null; // Lazy dynamic import if null
    this.worker = null;
    this.loadedLangs = null;
    this.status = 'idle'; // idle | loading | ready | processing | cancelling | terminated | error
    this.activeProgressCallback = null;
    this.activeGeneration = 0;
    this.maxWorkers = 1; // Strictly 1 worker enforced regardless of WorkerManager desktop heuristics
    this.workerCreationCount = 0;
    this.lastWorkerOptions = null;
    this._hasCustomParams = false;
  }

  /**
   * Lazily imports Tesseract.js createWorker so it stays out of initial bundle.
   */
  async _resolveCreateWorker() {
    if (typeof this.createWorkerImpl === 'function') {
      return this.createWorkerImpl;
    }
    const mod = await import('tesseract.js');
    return mod.createWorker || mod.default?.createWorker;
  }

  /**
   * Returns current worker adapter status.
   */
  getStatus() {
    return {
      status: this.status,
      hasWorker: this.worker !== null,
      loadedLanguages: this.loadedLangs ? [...this.loadedLangs] : [],
      maxWorkers: this.maxWorkers,
      workerCreationCount: this.workerCreationCount
    };
  }

  /**
   * Builds strict local-only Tesseract.js v7.0.0 WorkerOptions.
   * @param {number} generation
   * @param {Object} [overridePaths]
   */
  _buildWorkerOptions(generation, overridePaths = {}) {
    const runtimePaths = this.assetManager.getRuntimePaths();
    const workerPath = overridePaths.workerPath || runtimePaths.workerPath;
    const corePath = overridePaths.corePath || runtimePaths.corePath;
    const langPath = overridePaths.langPath || runtimePaths.langPath;

    // Guard against any remote CDN leakage
    for (const [key, val] of Object.entries({ workerPath, corePath, langPath })) {
      if (typeof val === 'string' && (/^https?:\/\//i.test(val) || val.startsWith('//'))) {
        throw new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, `Remote CDN path rejected for ${key}`);
      }
    }

    return {
      workerPath,
      corePath,
      langPath,
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: true,
      logger: (msg) => {
        if (generation !== this.activeGeneration) return; // Suppress stale worker progress
        if (typeof this.activeProgressCallback === 'function') {
          this.activeProgressCallback(msg);
        }
      },
      errorHandler: (err) => {
        if (generation !== this.activeGeneration) return; // Suppress late errors from terminated worker
        // Handled through promise rejection
        return err;
      }
    };
  }

  /**
   * Lazily initializes or reuses the single OCR worker for the requested languages.
   * @param {string|string[]} languages
   * @param {Object} [options]
   */
  async initialize(languages = 'eng', options = {}) {
    const { langString, langArray } = normalizeLanguages(languages);
    const generation = options.generation ?? this.activeGeneration;
    this.activeGeneration = generation;

    // Reuse healthy worker if same languages already loaded
    if (
      this.worker &&
      this.status === 'ready' &&
      this.loadedLangs &&
      this.loadedLangs.join('+') === langString
    ) {
      return { reused: true, languages: [...this.loadedLangs] };
    }

    this.status = 'loading';

    try {
      // If healthy worker exists with different languages, use v7 reinitialize()
      if (this.worker && typeof this.worker.reinitialize === 'function') {
        await this.worker.reinitialize(langString, OEM_LSTM_ONLY);
        if (generation !== this.activeGeneration) {
          throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Cancelled during language reconfiguration');
        }
        this.loadedLangs = langArray;
        this.status = 'ready';
        return { reused: true, reinitialized: true, languages: [...this.loadedLangs] };
      }

      // Lazy worker creation
      const createWorker = await this._resolveCreateWorker();
      if (typeof createWorker !== 'function') {
        throw new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'createWorker unavailable');
      }

      const workerOptions = this._buildWorkerOptions(generation, options.pathOverrides);
      this.lastWorkerOptions = {
        workerPath: workerOptions.workerPath,
        corePath: workerOptions.corePath,
        langPath: workerOptions.langPath,
        workerBlobURL: workerOptions.workerBlobURL,
        cacheMethod: workerOptions.cacheMethod,
        gzip: workerOptions.gzip
      };

      const worker = await createWorker(langString, OEM_LSTM_ONLY, workerOptions);

      // If cancelled while createWorker was resolving, immediately terminate orphan worker
      if (generation !== this.activeGeneration) {
        try {
          await worker.terminate();
        } catch {
          // Ignore cleanup error
        }
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Cancelled during worker initialization');
      }

      this.worker = worker;
      this.loadedLangs = langArray;
      this.workerCreationCount += 1;
      this.status = 'ready';
      return { reused: false, languages: [...this.loadedLangs] };
    } catch (err) {
      if (err instanceof OcrError && err.code === OCR_ERROR_CODES.OCR_TASK_CANCELLED) {
        throw err;
      }
      await this.terminate();
      this.status = 'error';
      if (err instanceof OcrError) throw err;
      throw new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, err?.message || 'Worker init failed');
    }
  }

  /**
   * Executes recognition on the single active worker.
   * @param {any} imageInput
   * @param {Object} [options]
   * @param {function} [onProgress]
   */
  async recognize(imageInput, options = {}, onProgress = null) {
    if (!this.worker || this.status !== 'ready') {
      throw new OcrError(OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED, 'OCR worker is not ready');
    }

    const generation = options.generation ?? this.activeGeneration;
    this.status = 'processing';
    this.activeProgressCallback = onProgress;

    try {
      // Apply baseline DPI + standard interword spacing (0 prevents turning centered/box gaps into excessive spaces)
      const params = {
        user_defined_dpi: String(options.userDefinedDpi || 300),
        preserve_interword_spaces: options.preserveInterwordSpaces ? '1' : '0'
      };
      if (options.pageSegMode !== undefined) {
        params.tessedit_pageseg_mode = String(options.pageSegMode);
        this._hasCustomParams = true;
      } else if (this._hasCustomParams) {
        params.tessedit_pageseg_mode = '3';
      }
      if (options.whitelist !== undefined) {
        params.tessedit_char_whitelist = String(options.whitelist);
        this._hasCustomParams = true;
      } else if (this._hasCustomParams) {
        params.tessedit_char_whitelist = '';
      }
      if (options.blacklist !== undefined) {
        params.tessedit_char_blacklist = String(options.blacklist);
        this._hasCustomParams = true;
      } else if (this._hasCustomParams) {
        params.tessedit_char_blacklist = '';
      }
      if (typeof this.worker.setParameters === 'function') {
        await this.worker.setParameters(params);
        if (options.pageSegMode === undefined && options.whitelist === undefined && options.blacklist === undefined) {
          this._hasCustomParams = false;
        }
      }

      const recognizeOpts = {};
      if (options.rectangle) recognizeOpts.rectangle = options.rectangle;

      const outputFormats = {
        text: true,
        blocks: true,
        hocr: Boolean(options.includeHocr)
      };

      const rawResult = await this.worker.recognize(imageInput, recognizeOpts, outputFormats);

      if (generation !== this.activeGeneration) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Stale recognition suppressed');
      }

      this.status = 'ready';
      this.activeProgressCallback = null;
      return rawResult;
    } catch (err) {
      this.activeProgressCallback = null;
      if (generation !== this.activeGeneration || (err instanceof OcrError && err.code === OCR_ERROR_CODES.OCR_TASK_CANCELLED)) {
        throw new OcrError(OCR_ERROR_CODES.OCR_TASK_CANCELLED, 'Task cancelled during recognition');
      }
      this.status = 'error';
      throw new OcrError(OCR_ERROR_CODES.OCR_RECOGNITION_FAILED, err?.message || 'Recognition failed');
    }
  }

  /**
   * Forcefully terminates the active Web Worker and releases references.
   * Terminated workers are never reused; next call lazily creates a fresh worker.
   */
  async terminate() {
    this.activeProgressCallback = null;
    const w = this.worker;
    this.worker = null;
    this.loadedLangs = null;
    this.status = 'terminated';

    if (w && typeof w.terminate === 'function') {
      try {
        await w.terminate();
      } catch {
        // Swallow terminate errors during forced teardown
      }
    }
  }
}
