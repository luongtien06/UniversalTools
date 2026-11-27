/**
 * Universal Tools - OCR Configuration & Resource Limits (WP-2.3.4 Gate 2B)
 * Conservative configurable policies; NOT a universal guarantee against OOM.
 */

export const OCR_ENGINES_CACHE_NAME = 'universal-tools-engines-v1';

export const OCR_SUPPORTED_LANGUAGES = Object.freeze(['vie', 'eng']);

export const OCR_SUPPORTED_FORMATS = Object.freeze(['png', 'jpeg', 'webp']);

export const OCR_SUPPORTED_MIME_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp'
]);

export const OCR_TASK_STATE = Object.freeze({
  QUEUED: 'QUEUED',
  INITIALIZING: 'INITIALIZING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED'
});

export const OCR_ASSET_STATUS = Object.freeze({
  NOT_INSTALLED: 'NOT_INSTALLED',
  VERIFYING: 'VERIFYING',
  READY: 'READY',
  CORRUPTED: 'CORRUPTED',
  STALE: 'STALE',
  MISSING_OFFLINE: 'MISSING_OFFLINE',
  UNSUPPORTED: 'UNSUPPORTED'
});

export const DEFAULT_OCR_LIMITS = Object.freeze({
  maxWorkers: 1,
  maxActiveTasks: 1,
  maxQueueLength: 10,
  maxImageDimension: 8000,
  maxDesktopPixels: 24_000_000,   // 24 MP
  maxMobilePixels: 12_000_000,    // 12 MP
  autoRecoveryAttempts: 1
});

/**
 * Detects whether the current environment should apply conservative mobile/low-memory limits.
 * @returns {boolean}
 */
export function isLowMemoryOrMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4;
  return isMobile || lowMem;
}
