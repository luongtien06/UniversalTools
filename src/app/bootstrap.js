/**
 * Universal Tools - Application Bootstrap
 * Initializes storage, settings, i18n, service worker, and resource manager.
 */

import { storageManager } from '../core/StorageManager.js';
import { settingsManager } from '../core/SettingsManager.js';
import { resourceManager } from '../core/ResourceManager.js';
import { initI18n } from '../i18n/index.js';
import { initToastSystem } from '../components/Toast.js';

export async function bootstrap() {
  console.log('[Bootstrap] Initializing Universal Tools v1.0.0 (Milestone 1)...');

  // 1. Storage Manager (IndexedDB)
  await storageManager.init();

  // 2. Settings Manager (Theme & Language)
  await settingsManager.init();

  // 3. i18n Engine
  initI18n();

  // 4. Toast System
  initToastSystem();

  // 5. Resource Manager (Cache inspection)
  await resourceManager.init();

  // 6. Service Worker Registration (PWA)
  registerServiceWorker();

  console.log('[Bootstrap] Universal Tools initialized successfully.');
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    const doRegister = () => {
      const swUrl = './sw.js';
      navigator.serviceWorker.register(swUrl, { scope: './' })
        .then((registration) => {
          console.log('[PWA] Service Worker registered successfully with scope:', registration.scope);

          registration.onupdatefound = () => {
            const installingWorker = registration.installing;
            if (installingWorker) {
              installingWorker.onstatechange = () => {
                if (installingWorker.state === 'installed') {
                  if (navigator.serviceWorker.controller) {
                    console.log('[PWA] New version available! Content updated in background.');
                  } else {
                    console.log('[PWA] Content is cached for offline use.');
                  }
                }
              };
            }
          };
        })
        .catch((err) => {
          console.warn('[PWA] Service Worker registration failed:', err);
        });
    };

    if (document.readyState === 'complete') {
      doRegister();
    } else {
      window.addEventListener('load', doRegister, { once: true });
    }
  }
}
