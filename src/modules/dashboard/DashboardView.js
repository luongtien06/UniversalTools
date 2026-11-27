/**
 * Universal Tools - Minimal Dashboard View (WP-UI-02 Gate B)
 * Displays only the concise application introduction and the four primary
 * document-processing functions (F1–F4).
 */

import { t } from '../../i18n/index.js';

export const DASHBOARD_PRIMARY_FUNCTIONS = Object.freeze([
  {
    id: 'f1',
    href: '#/pdf?tool=to-word',
    icon: '📄',
    titleKey: 'dashboard.functions.f1Title',
    descKey: 'dashboard.functions.f1Desc'
  },
  {
    id: 'f2',
    href: '#/document',
    icon: '📝',
    titleKey: 'dashboard.functions.f2Title',
    descKey: 'dashboard.functions.f2Desc'
  },
  {
    id: 'f3',
    href: '#/pdf?tool=to-excel',
    icon: '📊',
    titleKey: 'dashboard.functions.f3Title',
    descKey: 'dashboard.functions.f3Desc'
  },
  {
    id: 'f4',
    href: '#/ocr?tab=camera',
    icon: '📷',
    titleKey: 'dashboard.functions.f4Title',
    descKey: 'dashboard.functions.f4Desc'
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
              </div>
              <p class="function-card-desc">${t(fn.descKey)}</p>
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
