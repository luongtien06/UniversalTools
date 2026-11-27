/**
 * Universal Tools - Document Studio View (F2: Word -> PDF)
 * Hosts isolated DOCX Preview -> Browser-native Print/PDF (pinned docx-preview@0.4.1).
 * Zero static imports of docx-preview or heavy conversion services.
 */

import { t } from '../../i18n/index.js';
import { createDocxPreviewPanelController } from './ui/DocxPreviewPanel.js';

let cssLoaded = false;
function ensureDocumentStudioCss() {
  if (cssLoaded || typeof window === 'undefined') return;
  cssLoaded = true;
  import('../../styles/document-studio.css').catch(() => {});
}

export function createDocumentStudioController(options = {}) {
  const docxPreviewPanel = createDocxPreviewPanelController({ loadService: options.loadDocxPreviewService });
  let activeCleanup = null;

  function renderView() {
    return `
      <div class="page-container doc-studio" id="doc-studio-root">
        <header class="doc-header">
          <div>
            <h1 class="doc-header-title">${t('modules.document.title')}</h1>
            <p class="doc-header-desc">${t('modules.document.desc')}</p>
          </div>
          <span class="doc-privacy-pill">${t('modules.document.privacyNote')}</span>
        </header>

        ${docxPreviewPanel.renderHtml()}
      </div>
    `;
  }

  function bindEvents(root = null) {
    ensureDocumentStudioCss();
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
    const container = root || (typeof document !== 'undefined' ? document.getElementById('doc-studio-root') : null);
    if (!container) return () => {};

    const cleanupPrev = docxPreviewPanel.bindEvents(container);
    activeCleanup = () => { cleanupPrev?.(); };
    return activeCleanup;
  }

  function unmount() {
    if (activeCleanup) { activeCleanup(); activeCleanup = null; }
    docxPreviewPanel.unmount();
  }

  return {
    renderView,
    bindEvents,
    unmount,
    getDocxPreviewUiState: () => docxPreviewPanel.getUiState()
  };
}

const defaultDocumentStudio = createDocumentStudioController();

export function renderDocumentView() {
  return defaultDocumentStudio.renderView();
}

export function bindDocumentEvents(root = null) {
  return defaultDocumentStudio.bindEvents(root);
}

export function unmountDocumentView() {
  defaultDocumentStudio.unmount();
}
