/**
 * Universal Tools - Focused Document Conversion Homepage (WP-UT-PRODUCT-CONSOLIDATION-RM-01)
 * Exposes exactly four browser-only document conversion functions:
 *  F1: PDF -> Word (.docx)
 *  F2: Word (.docx) -> PDF
 *  F3: Excel (.xlsx) -> Word (.docx)
 *  F4: Excel (.xlsx) -> PDF
 */

import { t } from '../../i18n/index.js';

export const DASHBOARD_PRIMARY_FUNCTIONS = Object.freeze([
  {
    id: 'f1',
    href: '#/pdf',
    icon: '📄',
    formatBadge: '.PDF → .DOCX',
    titleKey: 'dashboard.functions.f1Title',
    descKey: 'dashboard.functions.f1Desc',
    selectHintKey: 'dashboard.functions.f1Hint'
  },
  {
    id: 'f2',
    href: '#/document',
    icon: '📝',
    formatBadge: '.DOCX → .PDF',
    titleKey: 'dashboard.functions.f2Title',
    descKey: 'dashboard.functions.f2Desc',
    selectHintKey: 'dashboard.functions.f2Hint'
  },
  {
    id: 'f3',
    href: '#/excel-to-word',
    icon: '📗',
    formatBadge: '.XLSX → .DOCX',
    titleKey: 'dashboard.functions.f3Title',
    descKey: 'dashboard.functions.f3Desc',
    selectHintKey: 'dashboard.functions.f3Hint'
  },
  {
    id: 'f4',
    href: '#/excel-to-pdf',
    icon: '📕',
    formatBadge: '.XLSX → .PDF',
    titleKey: 'dashboard.functions.f4Title',
    descKey: 'dashboard.functions.f4Desc',
    selectHintKey: 'dashboard.functions.f4Hint'
  }
]);

export async function renderDashboard() {
  return `
    <div class="page-container dashboard-minimal" id="dashboard-root">
      <header class="dashboard-intro">
        <h1 class="page-title">${t('app.title')}</h1>
        <p class="dashboard-intro-desc">${t('dashboard.introDesc')}</p>
        <p class="dashboard-local-note">
          <span aria-hidden="true">🔒</span>
          <span>${t('dashboard.localNote')}</span>
        </p>
      </header>

      <section class="dashboard-functions" aria-label="${t('dashboard.functionsHeading')}">
        <div class="dashboard-functions-grid" id="dashboard-functions-grid">
          ${DASHBOARD_PRIMARY_FUNCTIONS.map((fn) => `
            <a
              href="${fn.href}"
              class="function-card"
              data-function="${fn.id}"
            >
              <div class="function-card-head">
                <span class="function-card-icon" aria-hidden="true">${fn.icon}</span>
                <h2 class="function-card-title">${t(fn.titleKey)}</h2>
                <span class="function-card-badge">${fn.formatBadge}</span>
              </div>
              <p class="function-card-desc">${t(fn.descKey)}</p>
              <p class="function-card-hint">${t(fn.selectHintKey)}</p>
              <span class="function-card-cta">
                ${t('dashboard.openAction')} <span aria-hidden="true">→</span>
              </span>
            </a>
          `).join('')}
        </div>
      </section>
    </div>
  `;
}

export function bindDashboardEvents() {
  // Primary function cards use standard hash navigation links; no redundant listeners required.
}
