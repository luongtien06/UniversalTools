/**
 * Universal Tools - Shared PDF Viewer Component (WP-2.1)
 * High-performance, responsive, accessible, zero-backend PDF Viewer with
 * thumbnail rail, page navigation, responsive zoom, and memory-safe lifecycle.
 */

import { loadPdfDocument, PdfEngineError } from '../modules/pdf/pdfEngine.js';
import { t } from '../i18n/index.js';

export class PdfViewer {
  constructor(container, options = {}) {
    if (!container) {
      throw new Error('PdfViewer requires a valid DOM container element.');
    }
    this.container = container;
    this.options = options;

    // State
    this.pdfDoc = null;
    this.currentPage = 1;
    this.numPages = 0;
    this.currentScale = 1.0;
    this.zoomMode = 'fit-width'; // 'fit-width' | 'fit-page' | 'manual'
    this.isRailOpen = typeof window !== 'undefined' ? window.innerWidth > 768 : true; // Open on desktop, collapsed on mobile
    this.fileMetadata = null;
    this.source = null;
    this.isRendering = false;
    this.thumbnailsRendered = new Set();
    this.destroyed = false;

    // Bound handlers for cleanup
    this._handleKeyDown = this._handleKeyDown.bind(this);
    this._handleResize = this._handleResize.bind(this);

    // DOM references
    this.dom = {};
  }

  /**
   * Loads and displays a PDF from ArrayBuffer, Uint8Array, or URL.
   */
  async load(source, fileMetadata = null, loadOptions = {}) {
    this.source = source;
    this.fileMetadata = fileMetadata;
    this.destroyed = false;

    // Render skeleton UI
    this._renderSkeleton();
    this._showLoading(true);

    try {
      this.pdfDoc = await loadPdfDocument(source, {
        ...loadOptions,
        onPasswordRequired: (callback, reason) => {
          this._showPasswordPrompt(callback, reason);
        }
      });

      this.numPages = this.pdfDoc.numPages;
      this.currentPage = 1;

      // Extract metadata
      const meta = await this.pdfDoc.getMetadata();
      const docTitle = this.fileMetadata?.name || meta.title || 'Tài liệu PDF';
      if (this.dom.title) {
        this.dom.title.textContent = docTitle;
        this.dom.title.title = docTitle;
      }
      if (this.dom.totalPages) {
        this.dom.totalPages.textContent = `/ ${this.numPages}`;
      }

      // Build thumbnail rail
      this._buildThumbnailRail();

      // Initial page render
      await this.setZoom(this.zoomMode, false);
      await this._renderCurrentPage();

      // Lazy render visible thumbnails in background
      this._scheduleThumbnailRenders();

      this._showLoading(false);

      if (typeof this.options.onDocumentLoaded === 'function') {
        this.options.onDocumentLoaded({
          numPages: this.numPages,
          metadata: meta
        });
      }
    } catch (err) {
      this._showLoading(false);
      this._showError(err);
      if (typeof this.options.onError === 'function') {
        this.options.onError(err);
      }
    }
  }

  /**
   * Navigates to a specific page (1-based index).
   */
  async goToPage(pageNumber) {
    if (this.destroyed || !this.pdfDoc) return;
    const target = Math.max(1, Math.min(this.numPages, pageNumber));
    if (target === this.currentPage && this.dom.canvas) return;

    this.currentPage = target;
    this._updateToolbarState();
    this._updateActiveThumbnail();

    await this._renderCurrentPage();

    if (typeof this.options.onPageChange === 'function') {
      this.options.onPageChange(this.currentPage, this.numPages);
    }
  }

  async nextPage() {
    if (this.currentPage < this.numPages) {
      await this.goToPage(this.currentPage + 1);
    }
  }

  async prevPage() {
    if (this.currentPage > 1) {
      await this.goToPage(this.currentPage - 1);
    }
  }

  /**
   * Sets zoom mode or scale.
   * @param {'fit-width'|'fit-page'|number} modeOrScale
   * @param {boolean} reRender - Whether to re-render page immediately
   */
  async setZoom(modeOrScale, reRender = true) {
    if (this.destroyed || !this.pdfDoc) return;

    if (typeof modeOrScale === 'number') {
      this.zoomMode = 'manual';
      this.currentScale = Math.max(0.25, Math.min(4.0, modeOrScale));
    } else if (modeOrScale === 'fit-width' || modeOrScale === 'fit-page') {
      this.zoomMode = modeOrScale;
      await this._calculateResponsiveScale();
    }

    if (this.dom.zoomSelect) {
      if (this.zoomMode === 'manual') {
        this.dom.zoomSelect.value = `${Math.round(this.currentScale * 100)}%`;
      } else {
        this.dom.zoomSelect.value = this.zoomMode;
      }
    }

    if (reRender) {
      await this._renderCurrentPage();
    }
  }

  async zoomIn() {
    await this.setZoom(this.currentScale * 1.25);
  }

  async zoomOut() {
    await this.setZoom(this.currentScale * 0.8);
  }

  /**
   * Toggles thumbnail rail visibility.
   */
  toggleThumbnailRail() {
    this.isRailOpen = !this.isRailOpen;
    if (this.dom.rail) {
      this.dom.rail.classList.toggle('collapsed', !this.isRailOpen);
    }
    if (this.dom.btnToggleRail) {
      this.dom.btnToggleRail.classList.toggle('active', this.isRailOpen);
    }
    // Re-adjust scale if in fit-width mode
    if (this.zoomMode === 'fit-width' || this.zoomMode === 'fit-page') {
      setTimeout(() => this.setZoom(this.zoomMode), 200);
    }
  }

  /**
   * Closes document and completely cleans up resources.
   */
  async destroy() {
    if (this.destroyed) return;
    this.destroyed = true;

    // Remove event listeners
    window.removeEventListener('keydown', this._handleKeyDown);
    window.removeEventListener('resize', this._handleResize);

    // Cancel renders and destroy PDF.js doc
    if (this.pdfDoc) {
      await this.pdfDoc.destroy();
      this.pdfDoc = null;
    }

    // Clean canvas
    if (this.dom.canvas) {
      this.dom.canvas.width = 0;
      this.dom.canvas.height = 0;
    }

    // Clear DOM
    this.container.innerHTML = '';
    this.dom = {};
    this.thumbnailsRendered.clear();

    if (typeof this.options.onClose === 'function') {
      this.options.onClose();
    }
  }

  /* ================= Private Implementation ================= */

  _renderSkeleton() {
    this.container.innerHTML = `
      <div class="pdf-viewer-root">
        <!-- Toolbar -->
        <div class="pdf-viewer-toolbar">
          <div class="pdf-toolbar-group">
            <button class="pdf-toolbar-btn ${this.isRailOpen ? 'active' : ''}" data-action="toggle-rail" title="Thanh trang thu nhỏ (Thumbnails)">
              📑
            </button>
            <button class="pdf-toolbar-btn" data-action="prev-page" title="Trang trước (Phím ←)">
              ◀
            </button>
            <div class="pdf-page-indicator">
              <input type="number" class="pdf-page-input" value="1" min="1" max="1" />
              <span class="pdf-total-pages">/ 1</span>
            </div>
            <button class="pdf-toolbar-btn" data-action="next-page" title="Trang sau (Phím →)">
              ▶
            </button>
          </div>

          <div class="pdf-doc-title">Tài liệu PDF</div>

          <div class="pdf-toolbar-group">
            <button class="pdf-toolbar-btn" data-action="zoom-out" title="Thu nhỏ (-)">
              🔍-
            </button>
            <select class="pdf-zoom-select" title="Tỷ lệ thu phóng">
              <option value="fit-width">Vừa chiều rộng</option>
              <option value="fit-page">Vừa trang</option>
              <option value="50%">50%</option>
              <option value="75%">75%</option>
              <option value="100%">100%</option>
              <option value="125%">125%</option>
              <option value="150%">150%</option>
              <option value="200%">200%</option>
            </select>
            <button class="pdf-toolbar-btn" data-action="zoom-in" title="Phóng to (+)">
              🔍+
            </button>
            <button class="pdf-toolbar-btn" data-action="fit-width" title="Khớp chiều rộng">
              ↔
            </button>
            ${this.options.hideToolbarClose ? '' : `
            <button class="pdf-toolbar-btn" data-action="close" title="Đóng tài liệu">
              ✕
            </button>
            `}
          </div>
        </div>

        <!-- Body -->
        <div class="pdf-viewer-body">
          <div class="pdf-thumbnail-rail ${this.isRailOpen ? '' : 'collapsed'}"></div>
          <div class="pdf-viewport-container">
            <div class="pdf-canvas-wrapper">
              <canvas></canvas>
            </div>
          </div>
        </div>

        <!-- Overlays Container -->
        <div class="pdf-overlay" style="display: none;"></div>
      </div>
    `;

    // Cache DOM elements
    const root = this.container.querySelector('.pdf-viewer-root');
    this.dom.root = root;
    this.dom.title = root.querySelector('.pdf-doc-title');
    this.dom.pageInput = root.querySelector('.pdf-page-input');
    this.dom.totalPages = root.querySelector('.pdf-total-pages');
    this.dom.btnPrev = root.querySelector('[data-action="prev-page"]');
    this.dom.btnNext = root.querySelector('[data-action="next-page"]');
    this.dom.btnToggleRail = root.querySelector('[data-action="toggle-rail"]');
    this.dom.zoomSelect = root.querySelector('.pdf-zoom-select');
    this.dom.rail = root.querySelector('.pdf-thumbnail-rail');
    this.dom.viewport = root.querySelector('.pdf-viewport-container');
    this.dom.canvasWrapper = root.querySelector('.pdf-canvas-wrapper');
    this.dom.canvas = root.querySelector('canvas');
    this.dom.overlay = root.querySelector('.pdf-overlay');

    // Attach DOM Events
    this._bindEvents();
  }

  _bindEvents() {
    this.dom.btnToggleRail?.addEventListener('click', () => this.toggleThumbnailRail());
    this.dom.btnPrev?.addEventListener('click', () => this.prevPage());
    this.dom.btnNext?.addEventListener('click', () => this.nextPage());

    this.dom.pageInput?.addEventListener('change', (e) => {
      const page = parseInt(e.target.value, 10);
      if (!isNaN(page)) {
        this.goToPage(page);
      }
    });

    this.dom.root.querySelector('[data-action="zoom-in"]')?.addEventListener('click', () => this.zoomIn());
    this.dom.root.querySelector('[data-action="zoom-out"]')?.addEventListener('click', () => this.zoomOut());
    this.dom.root.querySelector('[data-action="fit-width"]')?.addEventListener('click', () => this.setZoom('fit-width'));
    this.dom.root.querySelector('[data-action="close"]')?.addEventListener('click', () => this.destroy());

    this.dom.zoomSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === 'fit-width' || val === 'fit-page') {
        this.setZoom(val);
      } else {
        const pct = parseInt(val, 10);
        if (!isNaN(pct)) {
          this.setZoom(pct / 100);
        }
      }
    });

    window.addEventListener('keydown', this._handleKeyDown);
    window.addEventListener('resize', this._handleResize);
  }

  _handleKeyDown(e) {
    if (this.destroyed || !this.pdfDoc) return;
    // Don't intercept if user is typing in an input field
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      this.prevPage();
    } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      this.nextPage();
    } else if (e.key === '+' || (e.ctrlKey && e.key === '=')) {
      e.preventDefault();
      this.zoomIn();
    } else if (e.key === '-' || (e.ctrlKey && e.key === '-')) {
      e.preventDefault();
      this.zoomOut();
    }
  }

  _handleResize() {
    if (this.destroyed || !this.pdfDoc) return;
    if (this.zoomMode === 'fit-width' || this.zoomMode === 'fit-page') {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = setTimeout(async () => {
        await this._calculateResponsiveScale();
        await this._renderCurrentPage();
      }, 150);
    }
  }

  async _calculateResponsiveScale() {
    if (!this.pdfDoc || !this.dom.viewport) return;
    const pageDims = await this.pdfDoc.getPageDimensions(this.currentPage, 1.0);

    const availableWidth = this.dom.viewport.clientWidth - 48; // Padding margin
    const availableHeight = this.dom.viewport.clientHeight - 48;

    if (this.zoomMode === 'fit-width') {
      this.currentScale = Math.max(0.25, availableWidth / pageDims.width);
    } else if (this.zoomMode === 'fit-page') {
      const scaleW = availableWidth / pageDims.width;
      const scaleH = availableHeight / pageDims.height;
      this.currentScale = Math.max(0.25, Math.min(scaleW, scaleH));
    }
  }

  async _renderCurrentPage() {
    if (this.destroyed || !this.pdfDoc || !this.dom.canvas) return;

    this.isRendering = true;
    this.pdfDoc.cancelPendingRenders();

    try {
      await this.pdfDoc.renderPageToCanvas(this.currentPage, this.dom.canvas, {
        scale: this.currentScale
      });
      this.isRendering = false;
    } catch (err) {
      this.isRendering = false;
      if (err?.code === 'RENDER_CANCELLED') {
        // Normal cancellation when switching pages rapidly
        return;
      }
      this._showError(err);
    }
  }

  _buildThumbnailRail() {
    if (!this.dom.rail) return;
    this.dom.rail.innerHTML = '';
    this.thumbnailsRendered.clear();

    for (let p = 1; p <= this.numPages; p++) {
      const item = document.createElement('div');
      item.className = `pdf-thumbnail-item ${p === this.currentPage ? 'active' : ''}`;
      item.dataset.page = p;
      item.innerHTML = `
        <div class="pdf-thumbnail-preview" id="pdf-thumb-${p}">
          <span style="font-size:0.7rem; color:var(--text-muted);">Trang ${p}</span>
        </div>
        <span class="pdf-thumbnail-label">${p}</span>
      `;
      item.addEventListener('click', () => this.goToPage(p));
      this.dom.rail.appendChild(item);
    }
  }

  _updateActiveThumbnail() {
    if (!this.dom.rail) return;
    const items = this.dom.rail.querySelectorAll('.pdf-thumbnail-item');
    items.forEach((item) => {
      const pageNum = parseInt(item.dataset.page, 10);
      const isActive = pageNum === this.currentPage;
      item.classList.toggle('active', isActive);
      if (isActive) {
        item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }

  _scheduleThumbnailRenders() {
    if (!this.pdfDoc || this.destroyed) return;

    // Render current page thumbnail first, then remaining
    const pagesToRender = [this.currentPage];
    for (let i = 1; i <= Math.min(this.numPages, 10); i++) {
      if (i !== this.currentPage) pagesToRender.push(i);
    }

    const renderNextThumb = async () => {
      if (this.destroyed || pagesToRender.length === 0) return;
      const p = pagesToRender.shift();
      if (!this.thumbnailsRendered.has(p)) {
        try {
          const thumbDataUrl = await this.pdfDoc.renderThumbnail(p, 120);
          const thumbContainer = document.getElementById(`pdf-thumb-${p}`);
          if (thumbContainer && thumbDataUrl) {
            thumbContainer.innerHTML = `<img src="${thumbDataUrl}" alt="Thumbnail ${p}" />`;
          }
          this.thumbnailsRendered.add(p);
        } catch {
          // Ignore background thumbnail render failures
        }
      }
      // Progressive yield
      setTimeout(renderNextThumb, 50);
    };

    renderNextThumb();
  }

  _updateToolbarState() {
    if (this.dom.pageInput) {
      this.dom.pageInput.value = this.currentPage;
      this.dom.pageInput.max = this.numPages;
    }
    if (this.dom.btnPrev) {
      this.dom.btnPrev.disabled = this.currentPage <= 1;
    }
    if (this.dom.btnNext) {
      this.dom.btnNext.disabled = this.currentPage >= this.numPages;
    }
  }

  _showLoading(show = true) {
    if (!this.dom.overlay) return;
    if (show) {
      this.dom.overlay.style.display = 'flex';
      this.dom.overlay.innerHTML = `
        <div class="pdf-spinner"></div>
        <p style="color: #ffffff; font-weight: 500; font-size: 0.95rem;">
          Đang tải và dựng tài liệu PDF...
        </p>
      `;
    } else {
      this.dom.overlay.style.display = 'none';
      this.dom.overlay.innerHTML = '';
    }
  }

  _showPasswordPrompt(callback, reason) {
    if (!this.dom.overlay) return;
    this.dom.overlay.style.display = 'flex';
    const isIncorrect = reason === 2;

    this.dom.overlay.innerHTML = `
      <div class="pdf-password-card">
        <h3>🔒 Tài liệu PDF có mật khẩu</h3>
        <p style="font-size: 0.875rem; color: var(--text-secondary);">
          ${isIncorrect ? '<span style="color: var(--accent-red); font-weight:600;">Mật khẩu không chính xác.</span> Vui lòng nhập lại:' : 'Vui lòng nhập mật khẩu để mở tài liệu:'}
        </p>
        <form id="pdf-pwd-form" style="display:flex; flex-direction:column; gap:0.75rem;">
          <input type="password" class="pdf-password-input" placeholder="Nhập mật khẩu PDF..." required autofocus />
          <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
            <button type="button" class="btn btn-secondary" id="pdf-pwd-cancel">Hủy</button>
            <button type="submit" class="btn btn-primary">Mở tài liệu</button>
          </div>
        </form>
      </div>
    `;

    const form = this.dom.overlay.querySelector('#pdf-pwd-form');
    const input = this.dom.overlay.querySelector('input');
    const btnCancel = this.dom.overlay.querySelector('#pdf-pwd-cancel');

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const pwd = input.value;
      this._showLoading(true);
      callback(pwd);
    });

    btnCancel?.addEventListener('click', () => {
      this.destroy();
    });
  }

  _showError(err) {
    if (!this.dom.overlay) return;
    this.dom.overlay.style.display = 'flex';
    const message = err?.message || 'Không thể mở tài liệu PDF.';

    this.dom.overlay.innerHTML = `
      <div class="pdf-error-card">
        <h3 style="color: var(--accent-red);">⚠️ Lỗi mở tài liệu PDF</h3>
        <p style="font-size: 0.875rem; color: var(--text-secondary); line-height: 1.5;">
          ${message}
        </p>
        <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:0.5rem;">
          <button type="button" class="btn btn-secondary" id="pdf-error-close">Đóng</button>
        </div>
      </div>
    `;

    this.dom.overlay.querySelector('#pdf-error-close')?.addEventListener('click', () => {
      this.destroy();
    });
  }
}
