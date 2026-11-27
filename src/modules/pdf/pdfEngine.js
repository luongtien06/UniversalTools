/**
 * Universal Tools - PDF Engine (WP-2.1)
 * Encapsulates PDF.js loading, worker configuration, document lifecycle,
 * page rendering, metadata extraction, password handling, and cancellation.
 */

let pdfjsInstance = null;
let workerConfigured = false;

/**
 * Lazily loads the pdfjs-dist library and configures the worker.
 * Ensures pdfjs-dist is NEVER loaded on initial application launch.
 */
export async function getPdfjs() {
  if (pdfjsInstance) {
    return pdfjsInstance;
  }

  // Dynamic import isolates pdfjs-dist into a separate chunk
  pdfjsInstance = await import('pdfjs-dist');

  // Configure worker in browser environment
  if (typeof window !== 'undefined' && !workerConfigured) {
    try {
      // Vite ?url import creates a separate bundled asset in dist/assets/
      const workerUrlModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsInstance.GlobalWorkerOptions.workerSrc = workerUrlModule.default;
      workerConfigured = true;
    } catch {
      // Fallback
      pdfjsInstance.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      workerConfigured = true;
    }
  }

  return pdfjsInstance;
}

/**
 * Custom error types for PDF processing
 */
export class PdfEngineError extends Error {
  constructor(message, code, originalError = null) {
    super(message);
    this.name = 'PdfEngineError';
    this.code = code; // e.g. 'PASSWORD_REQUIRED', 'INVALID_PDF', 'RENDER_CANCELLED', 'LOAD_ERROR'
    this.originalError = originalError;
  }
}

/**
 * Loads a PDF document from an ArrayBuffer, Uint8Array, or URL.
 * Supports password authentication callback or password parameter.
 * 
 * @param {ArrayBuffer|Uint8Array|string} source - Document data or URL
 * @param {Object} options - Additional options { password, onPasswordRequired }
 * @returns {Promise<PdfDocumentWrapper>}
 */
export async function loadPdfDocument(source, options = {}) {
  const pdfjs = await getPdfjs();

  let loadingTask = null;
  const loadOptions = {
    cMapUrl: './assets/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './assets/pdfjs/standard_fonts/'
  };

  if (typeof source === 'string') {
    loadOptions.url = source;
  } else if (source instanceof ArrayBuffer) {
    loadOptions.data = new Uint8Array(source.slice(0));
  } else if (source instanceof Uint8Array || (typeof Buffer !== 'undefined' && Buffer.isBuffer(source))) {
    // Clone underlying slice to prevent PDF.js from detaching caller's ArrayBuffer
    const copy = new Uint8Array(source.byteLength);
    copy.set(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
    loadOptions.data = copy;
  } else {
    throw new PdfEngineError('Định dạng nguồn PDF không hợp lệ (cần ArrayBuffer, Uint8Array hoặc URL).', 'INVALID_SOURCE');
  }

  if (options.password) {
    loadOptions.password = options.password;
  }

  try {
    loadingTask = pdfjs.getDocument(loadOptions);

    if (typeof options.onPasswordRequired === 'function') {
      loadingTask.onPassword = (callback, reason) => {
        // reason: 1 = NEED_PASSWORD, 2 = INCORRECT_PASSWORD
        options.onPasswordRequired(callback, reason);
      };
    }

    const pdfDoc = await loadingTask.promise;
    return new PdfDocumentWrapper(pdfDoc, loadingTask);
  } catch (error) {
    // Discriminate PDF error types
    const errorMsg = error?.message || '';
    const errorName = error?.name || '';

    if (errorName === 'PasswordException' || errorMsg.includes('password') || errorMsg.includes('Password')) {
      throw new PdfEngineError(
        'Tài liệu PDF được bảo vệ bằng mật khẩu.',
        'PASSWORD_REQUIRED',
        error
      );
    }

    if (errorName === 'InvalidPDFException' || errorMsg.includes('Invalid PDF structure') || errorMsg.includes('PDF header')) {
      throw new PdfEngineError(
        'Cấu trúc tệp PDF không hợp lệ hoặc đã bị hỏng.',
        'INVALID_PDF',
        error
      );
    }

    throw new PdfEngineError(
      `Không thể mở tài liệu PDF: ${errorMsg}`,
      'LOAD_ERROR',
      error
    );
  }
}

/**
 * Wrapper class around PDFDocumentProxy providing lifecycle, metadata,
 * page caching, and safe resource cleanup.
 */
export class PdfDocumentWrapper {
  constructor(pdfDoc, loadingTask) {
    this.pdfDoc = pdfDoc;
    this.loadingTask = loadingTask;
    this.numPages = pdfDoc.numPages;
    this.pageCache = new Map();
    this.activeRenderTasks = new Set();
    this.isDestroyed = false;
  }

  /**
   * Fetches metadata (title, author, creation date, producer, etc.)
   */
  async getMetadata() {
    this._checkDestroyed();
    try {
      const { info, metadata } = await this.pdfDoc.getMetadata();
      return {
        title: info?.Title || null,
        author: info?.Author || null,
        subject: info?.Subject || null,
        creator: info?.Creator || null,
        producer: info?.Producer || null,
        creationDate: info?.CreationDate || null,
        modificationDate: info?.ModDate || null,
        pdfFormatVersion: info?.PDFFormatVersion || null,
        isEncrypted: info?.IsEncrypted || false,
        numPages: this.numPages,
        rawMetadata: metadata ? metadata.getRaw() : null
      };
    } catch {
      return {
        numPages: this.numPages,
        isEncrypted: false
      };
    }
  }

  /**
   * Retrieves a PDFPageProxy by 1-based page number, caching it.
   */
  async getPage(pageNumber) {
    this._checkDestroyed();
    if (pageNumber < 1 || pageNumber > this.numPages) {
      throw new PdfEngineError(`Trang ${pageNumber} vượt quá phạm vi [1, ${this.numPages}].`, 'PAGE_OUT_OF_BOUNDS');
    }

    if (this.pageCache.has(pageNumber)) {
      return this.pageCache.get(pageNumber);
    }

    const page = await this.pdfDoc.getPage(pageNumber);
    this.pageCache.set(pageNumber, page);
    return page;
  }

  /**
   * Gets dimensions (width, height in points) of a specific page.
   */
  async getPageDimensions(pageNumber, scale = 1.0, rotation = 0) {
    const page = await this.getPage(pageNumber);
    const viewport = page.getViewport({ scale, rotation });
    return {
      width: viewport.width,
      height: viewport.height,
      rotation: viewport.rotation
    };
  }

  /**
   * Renders a page onto a target HTML5 canvas element.
   * Supports DPI scaling and task cancellation.
   * 
   * @param {number} pageNumber - 1-based page index
   * @param {HTMLCanvasElement} canvas - Target canvas
   * @param {Object} options - { scale, rotation, dpr }
   * @returns {Promise<{ width: number, height: number, cancel: Function }>}
   */
  async renderPageToCanvas(pageNumber, canvas, options = {}) {
    this._checkDestroyed();
    const page = await this.getPage(pageNumber);

    const scale = options.scale || 1.0;
    const rotation = options.rotation !== undefined ? options.rotation : page.rotate;
    const dpr = options.dpr || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

    // Compute layout viewport (CSS dimensions)
    const viewport = page.getViewport({ scale, rotation });

    // Set canvas internal drawing buffer with DPR for sharp text/rendering
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);

    // Set canvas CSS display dimensions
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new PdfEngineError('Không thể tạo 2D context cho Canvas.', 'CANVAS_CONTEXT_FAILED');
    }

    // Reset transform and apply DPR scale
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const renderContext = {
      canvasContext: ctx,
      viewport: viewport
    };

    const renderTask = page.render(renderContext);
    this.activeRenderTasks.add(renderTask);

    try {
      await renderTask.promise;
      this.activeRenderTasks.delete(renderTask);
      return {
        width: viewport.width,
        height: viewport.height,
        scale: scale,
        rotation: viewport.rotation
      };
    } catch (err) {
      this.activeRenderTasks.delete(renderTask);
      if (err?.name === 'RenderingCancelledException') {
        throw new PdfEngineError('Tác vụ dựng trang đã bị hủy.', 'RENDER_CANCELLED', err);
      }
      throw new PdfEngineError(`Lỗi khi dựng trang ${pageNumber}: ${err?.message}`, 'RENDER_ERROR', err);
    }
  }

  /**
   * Renders a low-resolution thumbnail of a page onto an offscreen canvas
   * or a provided thumbnail canvas.
   * 
   * @param {number} pageNumber - 1-based page index
   * @param {number} maxDimension - Max width or height in pixels (default: 160)
   * @returns {Promise<string>} Data URL or Blob URL of thumbnail
   */
  async renderThumbnail(pageNumber, maxDimension = 160) {
    this._checkDestroyed();
    const page = await this.getPage(pageNumber);
    const unscaledViewport = page.getViewport({ scale: 1.0 });

    const scale = Math.min(
      maxDimension / unscaledViewport.width,
      maxDimension / unscaledViewport.height
    );

    const viewport = page.getViewport({ scale });

    if (typeof document === 'undefined') {
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({
      canvasContext: ctx,
      viewport: viewport
    });

    await renderTask.promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    // Cleanup canvas
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  }

  /**
   * Extracts text content items with bounding boxes and font metadata from a page.
   */
  async extractTextContent(pageNumber) {
    this._checkDestroyed();
    const page = await this.getPage(pageNumber);
    const textContent = await page.getTextContent();
    return textContent;
  }

  /**
   * Cancels all currently running render tasks.
   */
  cancelPendingRenders() {
    for (const task of this.activeRenderTasks) {
      try {
        task.cancel();
      } catch {
        // Ignore already completed/cancelled tasks
      }
    }
    this.activeRenderTasks.clear();
  }

  /**
   * Destroys the document proxy and releases all page caches and render tasks.
   */
  async destroy() {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    this.cancelPendingRenders();

    for (const [, page] of this.pageCache) {
      try {
        page.cleanup();
      } catch {
        // Ignore
      }
    }
    this.pageCache.clear();

    if (this.pdfDoc) {
      try {
        await this.pdfDoc.destroy();
      } catch {
        // Ignore
      }
      this.pdfDoc = null;
    }

    if (this.loadingTask) {
      try {
        await this.loadingTask.destroy();
      } catch {
        // Ignore
      }
      this.loadingTask = null;
    }
  }

  _checkDestroyed() {
    if (this.isDestroyed) {
      throw new PdfEngineError('Tài liệu PDF đã bị đóng hoặc giải phóng.', 'DOCUMENT_DESTROYED');
    }
  }
}
