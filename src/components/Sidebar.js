/**
 * Universal Tools - Sidebar Component (Desktop — F1-F4 Focused Scope + Unified Workspace)
 */

import { t } from '../i18n/index.js';

export const SIDEBAR_ROUTES = Object.freeze([
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: '📊' },
  { id: 'pdf', labelKey: 'nav.pdf', icon: '📄' },
  { id: 'document', labelKey: 'nav.document', icon: '📝' },
  { id: 'ocr', labelKey: 'nav.ocr', icon: '🔍' },
  { id: 'workspace', labelKey: 'nav.workspace', icon: '💼' }
]);

export function renderSidebar(activeRoute = 'dashboard') {
  const normalizedActive = activeRoute === 'settings' ? 'workspace' : activeRoute;

  return `
    <aside class="sidebar" aria-label="${t('nav.sidebarLabel')}">
      <div class="sidebar-header">
        <div class="sidebar-logo" aria-hidden="true">
          <svg viewBox="0 0 512 512" width="28" height="28">
            <rect width="512" height="512" rx="128" fill="#6366f1" />
            <circle cx="256" cy="256" r="132" fill="#06b6d4" />
          </svg>
        </div>
        <span class="sidebar-title">${t('header.brandTitle')}</span>
      </div>
      <nav aria-label="${t('nav.sidebarLabel')}" class="sidebar-nav">
        <ul class="nav-links">
          ${SIDEBAR_ROUTES.map((r) => {
            const isActive = normalizedActive === r.id;
            return `
              <li class="nav-item">
                <a
                  class="nav-link ${isActive ? 'active' : ''}"
                  href="#/${r.id}"
                  data-route="${r.id}"
                  ${isActive ? 'aria-current="page"' : ''}
                >
                  <span class="nav-icon" aria-hidden="true">${r.icon}</span>
                  <span class="nav-label">${t(r.labelKey)}</span>
                </a>
              </li>
            `;
          }).join('')}
        </ul>
      </nav>
      <div class="sidebar-footer">
        v1.0.0 • Local PWA
      </div>
    </aside>
  `;
}
