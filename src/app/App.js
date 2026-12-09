/**
 * Universal Tools - Main App Component (F1-F4 Scoped + WP-3.0 Lifecycle Hardened + WP-UI-01 Unified Workspace)
 */

import { Router } from './router.js';
import { t } from '../i18n/index.js';
import { renderSidebar } from '../components/Sidebar.js';
import { renderHeader, bindHeaderEvents } from '../components/Header.js';
import { renderBottomNav } from '../components/BottomNav.js';

import { renderDashboard, bindDashboardEvents } from '../modules/dashboard/DashboardView.js';
import { renderPdfView, bindPdfEvents } from '../modules/pdf/PdfView.js';
import { renderDocumentView, bindDocumentEvents, unmountDocumentView } from '../modules/document/DocumentView.js';
import { renderExcelToWordView, bindExcelToWordEvents, unmountExcelToWordView } from '../modules/excel/ExcelToWordView.js';
import { renderExcelToPdfView, bindExcelToPdfEvents, unmountExcelToPdfView } from '../modules/excel/ExcelToPdfView.js';

export class App {
  constructor(options = {}) {
    this.root = options.root || (typeof document !== 'undefined' ? document.getElementById('app-root') : null);
    this.router = null;
    this.activeRouteId = null;
    this.activeRouteCleanup = null;
    this.renderGeneration = 0;
    this.routes = options.routes || {
      dashboard: { render: renderDashboard, bind: bindDashboardEvents },
      pdf: { render: renderPdfView, bind: bindPdfEvents },
      document: { render: renderDocumentView, bind: bindDocumentEvents, unmount: unmountDocumentView },
      'excel-to-word': { render: renderExcelToWordView, bind: bindExcelToWordEvents, unmount: unmountExcelToWordView },
      'excel-to-pdf': { render: renderExcelToPdfView, bind: bindExcelToPdfEvents, unmount: unmountExcelToPdfView }
    };
  }

  init() {
    this.router = new Router(this.routes);

    window.addEventListener('app:render', () => {
      this.renderCurrentView();
    });

    this.router.init((route, navMeta = {}) => {
      this.renderCurrentView(route, navMeta);
    });
  }

  unmountActiveRoute() {
    if (typeof this.activeRouteCleanup === 'function') {
      try {
        this.activeRouteCleanup();
      } catch (err) {
        console.warn('[App] Route cleanup error:', err);
      }
      this.activeRouteCleanup = null;
    }

    if (this.activeRouteId) {
      const prevConfig = this.routes[this.activeRouteId];
      this.activeRouteId = null;
      if (typeof prevConfig?.unmount === 'function') {
        try {
          prevConfig.unmount();
        } catch (err) {
          console.warn('[App] Route unmount error:', err);
        }
      }
    }
  }

  async renderCurrentView(routeId = null, navMeta = {}) {
    const requestedRoute = routeId || (this.router ? this.router.getRoute() : 'dashboard');
    const activeRoute = requestedRoute === 'settings' ? 'workspace' : requestedRoute;
    const routeConfig = this.routes[activeRoute] || this.routes.dashboard;

    this.renderGeneration += 1;
    const token = this.renderGeneration;

    this.unmountActiveRoute();

    const viewHtml = await routeConfig.render();

    if (token !== this.renderGeneration || !this.root) {
      return false;
    }

    this.root.innerHTML = `
      <a class="skip-link" href="#main-content">${t('nav.skipToContent')}</a>
      ${renderSidebar(activeRoute)}
      <div class="main-wrapper">
        ${renderHeader(activeRoute)}
        <main id="main-content" tabindex="-1" style="flex:1;">
          ${viewHtml}
        </main>
      </div>
      ${renderBottomNav(activeRoute)}
    `;

    this.activeRouteId = activeRoute;

    bindHeaderEvents();

    if (typeof routeConfig.bind === 'function') {
      const cleanup = routeConfig.bind();
      if (typeof cleanup === 'function') {
        this.activeRouteCleanup = cleanup;
      }
    }

    const focusSection = navMeta?.focusSection || (requestedRoute === 'settings' ? 'workspace-preferences' : null);
    if (focusSection && typeof document !== 'undefined') {
      const targetEl = document.getElementById(focusSection);
      if (targetEl && typeof targetEl.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    return true;
  }
}
