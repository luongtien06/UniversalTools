/**
 * Universal Tools - Header Component
 * Contains compact mobile brand title, Online/Offline status badge, Language Toggle, and Theme Toggle.
 * Deduplicates ResourceManager subscription across re-renders.
 */

import { settingsManager } from '../core/SettingsManager.js';
import { resourceManager } from '../core/ResourceManager.js';
import { t } from '../i18n/index.js';

let resourceSubscribed = false;

function updateHeaderStatusPill() {
  if (typeof document === 'undefined') return;
  const pill = document.getElementById('header-status-pill');
  const text = document.getElementById('header-status-text');
  if (!pill || !text) return;

  const state = resourceManager.getOverallState();
  pill.className = `status-pill ${state === 'ONLINE' ? 'online' : state === 'OFFLINE READY' ? 'offline-ready' : 'limited-offline'}`;
  text.textContent = state === 'ONLINE'
    ? t('status.online')
    : state === 'OFFLINE READY'
      ? t('status.offlineReady')
      : t('status.limitedOffline');
}

export function renderHeader() {
  const currentTheme = settingsManager.get('theme');
  const currentLang = settingsManager.get('language');
  const networkState = resourceManager.getOverallState();

  let statusClass = 'online';
  let statusText = t('status.online');

  if (networkState === 'OFFLINE READY') {
    statusClass = 'offline-ready';
    statusText = t('status.offlineReady');
  } else if (networkState === 'LIMITED OFFLINE') {
    statusClass = 'limited-offline';
    statusText = t('status.limitedOffline');
  }

  return `
    <header class="app-header">
      <div class="header-left">
        <a href="#/dashboard" class="header-mobile-brand" aria-label="${t('header.brandTitle')}">
          <svg viewBox="0 0 512 512" width="24" height="24" aria-hidden="true">
            <rect width="512" height="512" rx="128" fill="#6366f1" />
            <circle cx="256" cy="256" r="132" fill="#06b6d4" />
          </svg>
          <span>${t('header.brandTitle')}</span>
        </a>
        <span class="status-pill ${statusClass}" id="header-status-pill">
          <span class="status-dot" aria-hidden="true"></span>
          <span id="header-status-text">${statusText}</span>
        </span>
      </div>
      <div class="header-right">
        <button
          type="button"
          class="btn btn-outline btn-compact"
          id="btn-toggle-lang"
          title="${t('header.toggleLanguage')}"
          aria-label="${t('header.toggleLanguage')}"
        >
          <span>${currentLang === 'vi' ? 'VI' : 'EN'}</span>
        </button>

        <button
          type="button"
          class="btn btn-outline btn-icon"
          id="btn-toggle-theme"
          title="${t('header.toggleTheme')}"
          aria-label="${t('header.toggleTheme')}"
        >
          <span aria-hidden="true">${currentTheme === 'dark' ? '☀️' : '🌙'}</span>
        </button>
      </div>
    </header>
  `;
}

export function bindHeaderEvents() {
  const btnTheme = document.getElementById('btn-toggle-theme');
  if (btnTheme) {
    btnTheme.onclick = async () => {
      await settingsManager.toggleTheme();
      window.dispatchEvent(new CustomEvent('app:render'));
    };
  }

  const btnLang = document.getElementById('btn-toggle-lang');
  if (btnLang) {
    btnLang.onclick = async () => {
      await settingsManager.toggleLanguage();
      window.dispatchEvent(new CustomEvent('app:render'));
    };
  }

  if (!resourceSubscribed) {
    resourceSubscribed = true;
    resourceManager.subscribe(() => {
      updateHeaderStatusPill();
    });
  }
}
