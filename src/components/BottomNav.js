/**
 * Universal Tools - Mobile Bottom Navigation Component (WP-UI-01 Consolidated)
 * Exposes all retained core areas (Dashboard, PDF, Document, OCR, Unified Workspace)
 * without duplicate Workspace/Settings entries.
 */

import { t } from '../i18n/index.js';

export const MOBILE_NAV_ROUTES = Object.freeze([
  { id: 'dashboard', labelKey: 'nav.short.dashboard', icon: '📊' },
  { id: 'pdf', labelKey: 'nav.short.pdf', icon: '📄' },
  { id: 'document', labelKey: 'nav.short.document', icon: '📝' },
  { id: 'ocr', labelKey: 'nav.short.ocr', icon: '🔍' },
  { id: 'workspace', labelKey: 'nav.short.workspace', icon: '💼' }
]);

export function renderBottomNav(activeRoute = 'dashboard') {
  const normalizedActive = activeRoute === 'settings' ? 'workspace' : activeRoute;

  return `
    <nav class="bottom-nav" aria-label="${t('nav.mobileNavLabel')}">
      ${MOBILE_NAV_ROUTES.map((item) => {
        const isActive = normalizedActive === item.id;
        return `
          <a
            class="bottom-nav-item ${isActive ? 'active' : ''}"
            href="#/${item.id}"
            data-route="${item.id}"
            ${isActive ? 'aria-current="page"' : ''}
          >
            <span class="bottom-nav-icon" aria-hidden="true">${item.icon}</span>
            <span class="bottom-nav-label">${t(item.labelKey)}</span>
          </a>
        `;
      }).join('')}
    </nav>
  `;
}
