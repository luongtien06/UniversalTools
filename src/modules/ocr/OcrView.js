/**
 * Universal Tools - OCR Studio Container View (WP-2.3.5 Gate 4)
 * Single OCR Studio page (#/ocr) with two isolated workflow tabs:
 *   1. Image OCR (OcrImagePanel -> lazy ocrImageWorkflowService)
 *   2. PDF Scan OCR (OcrPdfPanel -> lazy ocrPdfWorkflowService)
 *
 * Strictly zero static imports of Tesseract.js, PDF.js, or workflow services.
 */

import { t } from '../../i18n/index.js';
import { createImagePanelController } from './ui/OcrImagePanel.js';
import { createPdfPanelController } from './ui/OcrPdfPanel.js';
import { createCameraPanelController } from '../camera/CameraScanPanel.js';

let cssLoaded = false;

function ensureOcrStudioCss() {
  if (cssLoaded || typeof window === 'undefined') return;
  cssLoaded = true;
  import('../../styles/ocr-studio.css').catch(() => {});
}

export function createOcrStudioController(options = {}) {
  const imagePanel = createImagePanelController({
    loadService: options.loadImageService,
    cameraController: options.imageCameraController,
    isSecureContextFn: options.isSecureContextFn
  });
  const pdfPanel = createPdfPanelController({ loadService: options.loadPdfService });
  const cameraPanel = createCameraPanelController({
    cameraController: options.cameraController
  });

  let activeTab = 'image'; // 'image' | 'pdf' | 'camera'
  let activeCleanup = null;

  function syncTabFromHash() {
    if (typeof window === 'undefined' || !window.location?.hash) return;
    const queryIdx = window.location.hash.indexOf('?');
    if (queryIdx === -1) return;
    const params = new URLSearchParams(window.location.hash.slice(queryIdx + 1));
    const tab = params.get('tab');
    if (tab === 'image' || tab === 'pdf' || tab === 'camera') {
      activeTab = tab;
    }
  }

  function renderView() {
    syncTabFromHash();
    return `
      <div class="page-container ocr-studio" id="ocr-studio-root">
        <header class="ocr-header">
          <div>
            <h1 class="ocr-header-title">${t('modules.ocr.title')}</h1>
            <p class="ocr-header-desc">${t('modules.ocr.desc')}</p>
          </div>
          <span class="ocr-privacy-pill">${t('modules.ocr.common.privacyNote')}</span>
        </header>

        <div
          class="ocr-tablist"
          role="tablist"
          aria-label="${t('modules.ocr.common.tabsLabel')}"
        >
          <button
            type="button"
            id="ocr-tab-image"
            class="ocr-tab"
            role="tab"
            aria-selected="${activeTab === 'image' ? 'true' : 'false'}"
            aria-controls="ocr-panel-image"
            tabindex="${activeTab === 'image' ? '0' : '-1'}"
          >
            ${t('modules.ocr.common.tabImage')}
          </button>
          <button
            type="button"
            id="ocr-tab-pdf"
            class="ocr-tab"
            role="tab"
            aria-selected="${activeTab === 'pdf' ? 'true' : 'false'}"
            aria-controls="ocr-panel-pdf"
            tabindex="${activeTab === 'pdf' ? '0' : '-1'}"
          >
            ${t('modules.ocr.common.tabPdf')}
          </button>
          <button
            type="button"
            id="ocr-tab-camera"
            class="ocr-tab"
            role="tab"
            aria-selected="${activeTab === 'camera' ? 'true' : 'false'}"
            aria-controls="ocr-panel-camera"
            tabindex="${activeTab === 'camera' ? '0' : '-1'}"
          >
            ${t('modules.ocr.common.tabCamera')}
          </button>
        </div>

        ${imagePanel.renderHtml(activeTab !== 'image')}
        ${pdfPanel.renderHtml(activeTab !== 'pdf')}
        ${cameraPanel.renderHtml(activeTab !== 'camera')}
      </div>
    `;
  }

  function applyTabState(root, nextTab) {
    activeTab = nextTab === 'pdf' ? 'pdf' : (nextTab === 'camera' ? 'camera' : 'image');
    const tabImage = root.querySelector('#ocr-tab-image');
    const tabPdf = root.querySelector('#ocr-tab-pdf');
    const tabCamera = root.querySelector('#ocr-tab-camera');
    const panelImage = root.querySelector('#ocr-panel-image');
    const panelPdf = root.querySelector('#ocr-panel-pdf');
    const panelCamera = root.querySelector('#ocr-panel-camera');

    const isImg = activeTab === 'image';
    const isPdf = activeTab === 'pdf';
    const isCam = activeTab === 'camera';

    if (tabImage) { tabImage.setAttribute('aria-selected', isImg ? 'true' : 'false'); tabImage.setAttribute('tabindex', isImg ? '0' : '-1'); }
    if (tabPdf) { tabPdf.setAttribute('aria-selected', isPdf ? 'true' : 'false'); tabPdf.setAttribute('tabindex', isPdf ? '0' : '-1'); }
    if (tabCamera) { tabCamera.setAttribute('aria-selected', isCam ? 'true' : 'false'); tabCamera.setAttribute('tabindex', isCam ? '0' : '-1'); }
    if (panelImage) panelImage.hidden = !isImg;
    if (panelPdf) panelPdf.hidden = !isPdf;
    if (panelCamera) panelCamera.hidden = !isCam;
    if (!isImg) {
      imagePanel.stopCamera?.();
    }
    if (isCam) {
      cameraPanel.bindEvents(root);
    } else {
      cameraPanel.unmount();
    }
  }

  function bindEvents(root = null) {
    ensureOcrStudioCss();

    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    const container = root || (typeof document !== 'undefined' ? document.getElementById('ocr-studio-root') : null);
    if (!container) return () => {};

    const ac = new AbortController();
    const { signal } = ac;

    const tabImage = container.querySelector('#ocr-tab-image');
    const tabPdf = container.querySelector('#ocr-tab-pdf');
    const tabCamera = container.querySelector('#ocr-tab-camera');

    tabImage?.addEventListener('click', () => applyTabState(container, 'image'), { signal });
    tabPdf?.addEventListener('click', () => applyTabState(container, 'pdf'), { signal });
    tabCamera?.addEventListener('click', () => applyTabState(container, 'camera'), { signal });

    const tabOrder = ['image', 'pdf', 'camera'];
    const tabEls = { image: tabImage, pdf: tabPdf, camera: tabCamera };
    const onTabKeyDown = (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const curIdx = tabOrder.indexOf(activeTab);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const next = tabOrder[(curIdx + delta + tabOrder.length) % tabOrder.length];
        applyTabState(container, next);
        tabEls[next]?.focus?.();
      }
    };

    tabImage?.addEventListener('keydown', onTabKeyDown, { signal });
    tabPdf?.addEventListener('keydown', onTabKeyDown, { signal });
    tabCamera?.addEventListener('keydown', onTabKeyDown, { signal });

    const cleanupImage = imagePanel.bindEvents(container);
    const cleanupPdf = pdfPanel.bindEvents(container);
    applyTabState(container, activeTab);

    activeCleanup = () => {
      ac.abort();
      cleanupImage?.();
      cleanupPdf?.();
      cameraPanel.unmount();
    };

    return activeCleanup;
  }

  function unmount() {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
    imagePanel.unmount();
    pdfPanel.unmount();
    cameraPanel.unmount();
  }

  return {
    renderView,
    bindEvents,
    unmount,
    getActiveTab: () => activeTab,
    getImageUiState: () => imagePanel.getUiState(),
    getPdfUiState: () => pdfPanel.getUiState(),
    getCameraUiState: () => cameraPanel.getUiState()
  };
}

const defaultOcrStudio = createOcrStudioController();

export function renderOcrView() {
  return defaultOcrStudio.renderView();
}

export function bindOcrEvents(root = null) {
  return defaultOcrStudio.bindEvents(root);
}

export function unmountOcrView() {
  defaultOcrStudio.unmount();
}
