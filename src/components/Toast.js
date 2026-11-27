/**
 * Universal Tools - Floating Toast Notification Component (WP-3.0 Hardened)
 * Uses strictly safe DOM construction (textContent) — zero innerHTML sinks.
 */

import { errorHandler } from '../core/ErrorHandler.js';

let toastSystemInitialized = false;

export function initToastSystem() {
  if (typeof document === 'undefined') return;
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  if (!toastSystemInitialized) {
    toastSystemInitialized = true;
    errorHandler.subscribe(({ severity, message }) => {
      showToast(message, severity);
    });
  }
}

export function showToast(message, type = 'info', duration = 3500) {
  if (typeof document === 'undefined') return null;
  const container = document.getElementById('toast-container');
  if (!container) return null;

  const safeType = type === 'error' || type === 'warning' || type === 'success' ? type : 'info';
  const toast = document.createElement('div');
  toast.className = `toast ${safeType}`;
  toast.setAttribute('role', safeType === 'error' ? 'alert' : 'status');
  toast.setAttribute('aria-live', safeType === 'error' ? 'assertive' : 'polite');

  const iconEl = document.createElement('span');
  iconEl.style.fontSize = '1.1rem';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.textContent = safeType === 'error' ? '⚠️' : safeType === 'success' ? '✅' : 'ℹ️';

  const msgEl = document.createElement('span');
  msgEl.style.flex = '1';
  msgEl.style.fontSize = '0.85rem';
  msgEl.textContent = message === null || message === undefined ? '' : String(message);

  toast.appendChild(iconEl);
  toast.appendChild(msgEl);
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 250);
    }, duration);
  }

  return toast;
}
