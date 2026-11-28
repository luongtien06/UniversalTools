/**
 * Universal Tools - Cross-Platform Mobile & Desktop Export Orchestrator
 * (WP-MOBILE-EXPORT-RM-02 — Capability-Based Delivery, Retry Recovery & Lifecycle Optimization)
 *
 * 100% browser-only client-side document export & delivery layer for Android Chromium,
 * Android PWA / WebView, iOS/iPadOS Safari & WebKit browsers, and desktop browsers.
 * Zero external dependencies. Preserves all 8 M1 Core Services untouched.
 *
 * Core guarantees:
 *  - Explicit 9-state DELIVERY_STATES machine + backward-compatible EXPORT_STATUS constants
 *  - Honest confirmation semantics: opening a share sheet or clicking <a download> is
 *    NEVER reported as saved_confirmed (saveConfirmed=true ONLY after File System Access
 *    Save Picker flushes & closes the file handle on disk)
 *  - Synchronous user-gesture preservation: zero async await between user tap and
 *    navigator.share({ files }) or native <a href="blob:..." download="..."> activation
 *  - Native <a download> control in the mobile Export Sheet (isTrusted user activation)
 *    with files-only Web Share payload ({ files: [file] }) and iOS/WebView fallbacks
 *  - Deterministic retryExport(): validates existing artifact, regenerates fresh Object URL
 *    when expired/revoked, switches delivery route after non-abort share/download failure,
 *    or re-executes conversion via retryProducer when artifact is missing/stale/invalid
 *  - Safe deferred Object URL revocation so browser native download prompts never read
 *    a prematurely revoked blob: URL
 */

export const EXPORT_MIME_TYPES = Object.freeze({
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  txt: 'text/plain;charset=utf-8'
});

export const DELIVERY_STATES = Object.freeze({
  IDLE: 'idle',
  PREPARING: 'preparing',
  READY: 'ready',
  DELIVERING: 'delivering',
  HANDOFF_OPENED: 'handoff_opened',
  SAVED_CONFIRMED: 'saved_confirmed',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
  RETRYING: 'retrying'
});

export const DELIVERY_OUTCOMES = Object.freeze({
  IDLE: 'idle',
  PREPARING: 'preparing',
  CONVERSION_COMPLETED: 'conversion_completed',
  FILE_PREPARED: 'file_prepared',
  BROWSER_DOWNLOAD_INITIATED: 'browser_download_initiated',
  SHARE_SHEET_OPENED: 'share_sheet_opened',
  SHARE_HANDOFF_COMPLETED: 'share_handoff_completed',
  PREVIEW_TAB_OPENED: 'preview_tab_opened',
  SAVE_CONFIRMED: 'save_confirmed',
  USER_CANCELLED: 'user_cancelled',
  FAILED: 'failed',
  RETRYING: 'retrying'
});

export const EXPORT_STATUS = Object.freeze({
  EXPORT_IDLE: 'EXPORT_IDLE',
  EXPORT_PROCESSING: 'EXPORT_PROCESSING',
  EXPORT_READY: 'EXPORT_READY',
  EXPORT_DELIVERING: 'EXPORT_DELIVERING',
  EXPORT_DOWNLOAD_STARTED: 'EXPORT_DOWNLOAD_STARTED',
  EXPORT_SHARE_SHEET_OPENED: 'EXPORT_SHARE_SHEET_OPENED',
  EXPORT_HANDED_OFF: 'EXPORT_HANDED_OFF',
  EXPORT_SAVED_CONFIRMED: 'EXPORT_SAVED_CONFIRMED',
  EXPORT_FAILED: 'EXPORT_FAILED',
  EXPORT_CANCELLED: 'EXPORT_CANCELLED',
  EXPORT_RETRYING: 'EXPORT_RETRYING',
  // Backward-compatible aliases
  EXPORT_PREPARING: 'EXPORT_PROCESSING',
  EXPORT_DOWNLOADING: 'EXPORT_DOWNLOAD_STARTED',
  EXPORT_SHARING: 'EXPORT_SHARE_SHEET_OPENED',
  EXPORT_SAVED_OR_HANDED_OFF: 'EXPORT_HANDED_OFF'
});

export const EXPORT_MESSAGES = Object.freeze({
  vi: Object.freeze({
    idle: 'Sẵn sàng xuất tài liệu.',
    preparing: 'Đang chuẩn bị tệp...',
    delivering: 'Đang chuyển giao tệp tới trình duyệt...',
    retrying: 'Đang thử xuất lại tệp...',
    ready: 'Tệp đã sẵn sàng để tải xuống.',
    downloading: 'Đã bắt đầu tải tệp xuống trình duyệt.',
    sharing: 'Đang mở bảng chia sẻ hệ thống...',
    handedOff: 'Đã chuyển tệp sang bảng chia sẻ của thiết bị.',
    openedPreviewTab: 'Đã mở tệp trong thẻ mới — chạm biểu tượng Chia sẻ và chọn "Lưu vào Tệp".',
    savedConfirmed: 'Đã lưu tệp thành công vào thiết bị.',
    cancelled: 'Đã hủy thao tác xuất tệp.',
    failed: 'Không thể xuất tệp. Vui lòng thử lại.',
    emptyBlob: 'Tệp xuất rỗng hoặc không hợp lệ.',
    invalidSignature: 'Cấu trúc tệp xuất bị lỗi hoặc không đúng định dạng.',
    missingRetrySource: 'Không còn dữ liệu nguồn hợp lệ để xuất lại. Vui lòng thực hiện chuyển đổi lại.',
    restrictedWebView: 'Không thể tải tệp trong trình duyệt này. Hãy mở bằng Chrome hoặc Safari.',
    unsupported: 'Trình duyệt hạn chế tải tự động. Vui lòng bấm "Thử xuất lại" hoặc mở bằng Chrome / Safari.',
    iosFilesGuidance: 'Chạm "Tải về" hoặc "Chia sẻ" rồi chọn "Lưu vào Tệp" (Save to Files).',
    tooLarge: 'Tệp quá lớn hoặc thiết bị không đủ bộ nhớ để hoàn tất xuất.',
    downloadBtn: 'Tải tệp xuống',
    shareBtn: 'Chia sẻ / Lưu vào Tệp',
    retryBtn: 'Thử xuất lại',
    copyUrlBtn: 'Sao chép liên kết trang',
    copiedUrlMsg: 'Đã sao chép liên kết — hãy mở Chrome hoặc Safari và dán địa chỉ này.',
    openBtn: 'Mở tệp',
    closeBtn: 'Đóng'
  }),
  en: Object.freeze({
    idle: 'Ready to export document.',
    preparing: 'Preparing file...',
    delivering: 'Handing off file to browser...',
    retrying: 'Retrying file export...',
    ready: 'File is ready to download.',
    downloading: 'File download initiated in browser.',
    sharing: 'Opening system share sheet...',
    handedOff: 'File handed off to device share sheet.',
    openedPreviewTab: 'Opened file in a new tab — tap Share and choose "Save to Files".',
    savedConfirmed: 'File saved to device.',
    cancelled: 'Export cancelled by user.',
    failed: 'Unable to export file. Please try again.',
    emptyBlob: 'Exported file is empty or invalid.',
    invalidSignature: 'Exported file signature is corrupted or invalid for its format.',
    missingRetrySource: 'Source data is no longer available to retry export. Please run conversion again.',
    restrictedWebView: 'Unable to download file in this in-app browser. Please open in Chrome or Safari.',
    unsupported: 'Automatic download is restricted in this browser. Tap "Retry export" or open in Chrome / Safari.',
    iosFilesGuidance: 'Tap "Download" or "Share", then choose "Save to Files".',
    tooLarge: 'File is too large or device memory is insufficient to complete export.',
    downloadBtn: 'Download file',
    shareBtn: 'Share / Save to Files',
    retryBtn: 'Retry export',
    copyUrlBtn: 'Copy page link',
    copiedUrlMsg: 'Link copied — open Chrome or Safari and paste this address.',
    openBtn: 'Open file',
    closeBtn: 'Close'
  })
});

export function getExportMessage(key, locale = 'vi') {
  const dict = locale === 'en' ? EXPORT_MESSAGES.en : EXPORT_MESSAGES.vi;
  return dict[key] || EXPORT_MESSAGES.vi[key] || '';
}

/**
 * Determines whether an inline retry action should be displayed for an export result.
 * Returns false after successful browser download initiation, share handoff, or confirmed save,
 * and true ONLY when delivery failed, was cancelled, or was blocked by a restricted WebView / gesture gate.
 */
export function shouldShowInlineRetry(delivery) {
  if (!delivery || typeof delivery !== 'object') return false;
  if (delivery.restrictedWebView === true || delivery.requiresExternalBrowser === true) return true;
  return (
    delivery.status === EXPORT_STATUS.EXPORT_FAILED ||
    delivery.status === EXPORT_STATUS.EXPORT_CANCELLED ||
    delivery.status === EXPORT_STATUS.EXPORT_READY
  );
}

function mapStatusToDeliveryState(status) {
  switch (status) {
    case EXPORT_STATUS.EXPORT_IDLE:
      return DELIVERY_STATES.IDLE;
    case EXPORT_STATUS.EXPORT_PROCESSING:
      return DELIVERY_STATES.PREPARING;
    case EXPORT_STATUS.EXPORT_READY:
      return DELIVERY_STATES.READY;
    case EXPORT_STATUS.EXPORT_DELIVERING:
    case EXPORT_STATUS.EXPORT_SHARE_SHEET_OPENED:
      return DELIVERY_STATES.DELIVERING;
    case EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED:
    case EXPORT_STATUS.EXPORT_HANDED_OFF:
      return DELIVERY_STATES.HANDOFF_OPENED;
    case EXPORT_STATUS.EXPORT_SAVED_CONFIRMED:
      return DELIVERY_STATES.SAVED_CONFIRMED;
    case EXPORT_STATUS.EXPORT_CANCELLED:
      return DELIVERY_STATES.CANCELLED;
    case EXPORT_STATUS.EXPORT_RETRYING:
      return DELIVERY_STATES.RETRYING;
    case EXPORT_STATUS.EXPORT_FAILED:
    default:
      return DELIVERY_STATES.FAILED;
  }
}

export function inferFormatFromFilename(filename = '') {
  const lower = String(filename || '').trim().toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

export function inferFormatFromMime(mime = '') {
  const lower = String(mime || '').trim().toLowerCase();
  if (lower.includes('wordprocessingml')) return 'docx';
  if (lower.includes('spreadsheetml')) return 'xlsx';
  if (lower === 'application/pdf') return 'pdf';
  if (lower.startsWith('text/plain')) return 'txt';
  return null;
}

/**
 * Consolidated Vietnamese Unicode NFC-preserving filename builder for F1-F4 exports.
 * Replaces duplicated regex sanitizers across Word, Excel, PDF, and Camera services.
 *
 * @param {string} rawSourceName - Original input filename or stem
 * @param {string} [suffix=''] - Optional suffix without leading underscore (e.g. 'converted', 'excel', 'scan')
 * @param {string} [ext=''] - Target extension without dot (e.g. 'docx', 'xlsx', 'pdf', 'txt')
 * @param {string} [fallbackStem='document'] - Fallback stem when input has no valid characters
 * @returns {string}
 */
export function buildExportFilename(rawSourceName, suffix = '', ext = '', fallbackStem = 'document') {
  const normalized = String(rawSourceName || '').normalize('NFC').trim();
  const strippedExt = normalized.replace(/\.[^/.]+$/, '').trim();
  const cleanStem = strippedExt
    .replace(/[^a-zA-Z0-9_\-\u00C0-\u1EF9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '') || fallbackStem;
  const cleanSuffix = String(suffix || '').replace(/^_+|_+$/g, '');
  const cleanExt = String(ext || '').replace(/^\.+/, '').toLowerCase();
  const fullStem = cleanSuffix ? `${cleanStem}_${cleanSuffix}` : cleanStem;
  return cleanExt ? `${fullStem}.${cleanExt}` : fullStem;
}

function sanitizeFilename(rawName, ext) {
  const fallbackBase = 'universal_tools_export';
  const trimmed = String(rawName || '').normalize('NFC').trim();
  const safeRaw = trimmed.replace(/[\\/:*?"<>|\u0000-\u001F]+/g, '_').trim();
  if (!safeRaw) {
    return ext ? `${fallbackBase}.${ext}` : fallbackBase;
  }
  const knownExtRe = /\.(docx|xlsx|pdf|txt)$/i;
  const baseOnly = knownExtRe.test(safeRaw)
    ? safeRaw.replace(knownExtRe, '').trim()
    : safeRaw.replace(/\.+$/, '').trim();
  const safeBase = baseOnly || fallbackBase;
  return ext ? `${safeBase}.${ext}` : safeBase;
}

/**
 * Synchronously validates binary magic-byte signature from an existing Uint8Array / ArrayBuffer.
 * Allows zero-await integrity verification when conversion services already hold raw bytes.
 */
export function verifyExportBytesIntegrity(bytesOrBuffer, expectedFormat = null, totalSize = null) {
  const headBuf = bytesOrBuffer instanceof Uint8Array
    ? bytesOrBuffer
    : (bytesOrBuffer instanceof ArrayBuffer ? new Uint8Array(bytesOrBuffer) : null);

  const sizeBytes = typeof totalSize === 'number' ? totalSize : (headBuf ? headBuf.byteLength : 0);
  if (!headBuf || sizeBytes <= 0 || headBuf.byteLength <= 0) {
    return { valid: false, validSignature: false, format: expectedFormat || 'unknown', sizeBytes: 0, reason: 'empty_blob' };
  }

  const fmt = (expectedFormat && String(expectedFormat).toLowerCase()) || 'bin';
  const sigHex = Array.from(headBuf.slice(0, Math.min(5, headBuf.length)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');

  if (fmt === 'docx' || fmt === 'xlsx') {
    const isZip = headBuf.length >= 4 &&
      headBuf[0] === 0x50 && headBuf[1] === 0x4b &&
      (headBuf[2] === 0x03 || headBuf[2] === 0x05) &&
      (headBuf[3] === 0x04 || headBuf[3] === 0x06);
    return {
      valid: isZip,
      validSignature: isZip,
      format: fmt,
      sizeBytes,
      signatureHex: sigHex,
      reason: isZip ? 'ok' : 'invalid_zip_signature'
    };
  }

  if (fmt === 'pdf') {
    const isPdf = headBuf.length >= 5 &&
      headBuf[0] === 0x25 && headBuf[1] === 0x50 && headBuf[2] === 0x44 &&
      headBuf[3] === 0x46 && headBuf[4] === 0x2d;
    return {
      valid: isPdf,
      validSignature: isPdf,
      format: fmt,
      sizeBytes,
      signatureHex: sigHex,
      reason: isPdf ? 'ok' : 'invalid_pdf_signature'
    };
  }

  return { valid: true, validSignature: true, format: fmt, sizeBytes, signatureHex: sigHex, reason: 'ok' };
}

/**
 * Asynchronously validates binary magic-byte file signature for DOCX, XLSX, PDF, and TXT.
 * DOCX & XLSX must begin with ZIP local header PK\x03\x04 (50 4B 03 04).
 * PDF must begin with %PDF- (25 50 44 46 2D).
 */
export async function verifyExportBlobIntegrity(blob, expectedFormat = null) {
  if (!blob || typeof blob !== 'object' || typeof blob.size !== 'number' || blob.size <= 0) {
    return { valid: false, validSignature: false, format: expectedFormat || 'unknown', sizeBytes: 0, reason: 'empty_blob' };
  }

  const fmt = (expectedFormat && String(expectedFormat).toLowerCase()) || inferFormatFromMime(blob.type) || 'bin';
  if (typeof blob.slice !== 'function' || typeof blob.arrayBuffer !== 'function') {
    return { valid: true, validSignature: true, format: fmt, sizeBytes: blob.size, reason: 'unreadable_mock_blob' };
  }

  const headLen = Math.min(16, blob.size);
  const headBuf = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
  return verifyExportBytesIntegrity(headBuf, fmt, blob.size);
}

/**
 * Checks whether an existing prepared export record still holds a valid, non-empty Blob.
 */
export function isArtifactUsable(record) {
  if (!record || typeof record !== 'object') return false;
  if (!record.blob || typeof record.blob !== 'object') return false;
  if (typeof record.blob.size !== 'number' || record.blob.size <= 0) return false;
  if (!record.filename || typeof record.filename !== 'string') return false;
  if (record.integrityChecked && record.integrityValid === false) return false;
  return true;
}

/**
 * Validates and normalizes an exported Blob, filename, extension, and canonical MIME type.
 * Avoids redundant Blob copying when the input Blob already carries the canonical MIME type.
 */
export function normalizeExportFile(blob, filename = '', expectedFormat = null) {
  if (!blob || typeof blob !== 'object' || typeof blob.size !== 'number' || blob.size <= 0) {
    const err = new Error(getExportMessage('emptyBlob', 'vi'));
    err.code = 'EXPORT_INVALID_BLOB';
    throw err;
  }

  const format =
    (expectedFormat && EXPORT_MIME_TYPES[String(expectedFormat).toLowerCase()]
      ? String(expectedFormat).toLowerCase()
      : null) ||
    inferFormatFromFilename(filename) ||
    inferFormatFromMime(blob.type);

  const canonicalMime = (format && EXPORT_MIME_TYPES[format]) || blob.type || 'application/octet-stream';
  const safeFilename = sanitizeFilename(filename, format || '');

  // Zero-copy reuse when Blob already has the exact canonical MIME type
  const typedBlob =
    typeof Blob !== 'undefined' && blob instanceof Blob && blob.type !== canonicalMime
      ? new Blob([blob], { type: canonicalMime })
      : blob;

  let file = null;
  if (typeof File !== 'undefined') {
    try {
      if (typedBlob instanceof File && typedBlob.name === safeFilename && typedBlob.type === canonicalMime) {
        file = typedBlob;
      } else {
        file = new File([typedBlob], safeFilename, { type: canonicalMime, lastModified: Date.now() });
      }
    } catch {
      file = null;
    }
  }

  return {
    blob: typedBlob,
    file,
    filename: safeFilename,
    format: format || 'bin',
    mimeType: canonicalMime,
    sizeBytes: typedBlob.size
  };
}

/**
 * Capability-first runtime platform & browser feature detection.
 * Evaluates actual DOM / Navigator / URL / File / Share / SavePicker capabilities at runtime,
 * using UA/touch metadata strictly to refine platform workflow selection (never UA-only).
 */
export function detectExportCapabilities(env = {}) {
  const nav = env.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
  const win = env.window ?? (typeof window !== 'undefined' ? window : null);
  const doc = env.document ?? (typeof document !== 'undefined' ? document : null);
  const urlApi = env.URL ?? (typeof URL !== 'undefined' ? URL : null);

  const ua = String(nav?.userAgent || '');
  const platform = String(nav?.platform || '');
  const maxTouchPoints = Number(nav?.maxTouchPoints || 0);

  let hasCoarsePointer = maxTouchPoints > 0;
  try {
    if (!hasCoarsePointer && typeof win?.matchMedia === 'function') {
      hasCoarsePointer = Boolean(win.matchMedia('(pointer: coarse)').matches);
    }
  } catch {
    // Ignore matchMedia errors in partial mocks
  }

  const isIPadOsDesktopUa = platform === 'MacIntel' && maxTouchPoints > 1;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPadOsDesktopUa;
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobile|Tablet/i.test(ua);
  const isIOSNonSafari = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);

  const isZaloWebView = /\bZalo\b|ZaloTheme/i.test(ua);
  const isMessengerWebView = /Messenger|FB_IAB.*MESSENGER|Orca-Android/i.test(ua);
  const isFacebookWebView = !isMessengerWebView && /FBAN|FBAV|FB_IAB/i.test(ua);
  let embeddedApp = null;
  if (isZaloWebView) embeddedApp = 'zalo';
  else if (isMessengerWebView) embeddedApp = 'messenger';
  else if (isFacebookWebView) embeddedApp = 'facebook';
  else if (/Instagram/i.test(ua)) embeddedApp = 'instagram';
  else if (/Line\//i.test(ua)) embeddedApp = 'line';
  else if (/MicroMessenger/i.test(ua)) embeddedApp = 'wechat';
  else if (/TikTok|BytedanceWebview/i.test(ua)) embeddedApp = 'tiktok';
  else if (isAndroid && /;\s*wv\)/i.test(ua)) embeddedApp = 'android_webview';

  const isInAppWebView = Boolean(embeddedApp);
  const isSafari =
    !isInAppWebView &&
    ((isIOS && !isIOSNonSafari && (/Safari/i.test(ua) || isIPadOsDesktopUa)) ||
      (/Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg|OPR/i.test(ua)));

  let isStandalonePwa = false;
  try {
    if (nav?.standalone === true) isStandalonePwa = true;
    else if (typeof win?.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches) {
      isStandalonePwa = true;
    }
  } catch {
    isStandalonePwa = false;
  }

  let supportsAnchorDownload = false;
  if (doc && typeof doc.createElement === 'function') {
    try {
      const a = doc.createElement('a');
      supportsAnchorDownload = 'download' in a;
    } catch {
      supportsAnchorDownload = false;
    }
  }

  const supportsBlobUrl = Boolean(urlApi && typeof urlApi.createObjectURL === 'function');
  const supportsFileReader = typeof (env.FileReader ?? globalThis.FileReader) === 'function';
  const supportsWebShare = typeof nav?.share === 'function';
  const supportsCanShare = typeof nav?.canShare === 'function';
  const supportsFileSystemSavePicker = typeof win?.showSaveFilePicker === 'function';
  const supportsWindowOpen = typeof win?.open === 'function';

  // WKWebView wrappers on iOS (CriOS/FxiOS/EdgiOS/Standalone PWA) & Android WebViews
  // expose `'download' in a === true` on the prototype, yet drop synthetic `blob:` downloads.
  const hasReliableBlobAnchorDownload =
    supportsAnchorDownload &&
    supportsBlobUrl &&
    !isInAppWebView &&
    !(isIOS && (isStandalonePwa || isIOSNonSafari));

  const canShareFile = (file) => {
    if (!supportsWebShare || !file) return false;
    if (!supportsCanShare) return false;
    try {
      return Boolean(nav.canShare({ files: [file] }));
    } catch {
      return false;
    }
  };

  const hasUserActivation =
    typeof nav?.userActivation?.isActive === 'boolean'
      ? nav.userActivation.isActive
      : null;

  return {
    isIOS,
    isAndroid,
    isMobile,
    isSafari,
    isIOSNonSafari,
    isZaloWebView,
    isMessengerWebView,
    embeddedApp,
    isInAppWebView,
    isStandalonePwa,
    hasCoarsePointer,
    supportsBlobUrl,
    supportsFileReader,
    supportsAnchorDownload,
    hasReliableBlobAnchorDownload,
    supportsWebShare,
    supportsCanShare,
    supportsFileSystemSavePicker,
    supportsWindowOpen,
    canShareFile,
    hasUserActivation
  };
}

function formatSizeKb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const MAX_DATA_URL_FALLBACK_BYTES = 1_572_864; // 1.5 MB safe ceiling for base64 data: URL fallback

export class MobileExportManager {
  constructor(deps = {}) {
    this.env = deps.env || {};
    this.retentionMs = deps.retentionMs || 120_000; // 120s safe mobile retention window
    this.downloadConsumeGraceMs = deps.downloadConsumeGraceMs ?? 45_000;
    this.activeExports = new Map(); // id -> prepared export record
    this.artifactsByKey = new Map(); // artifactKey -> { record, sourceFingerprint, retryProducer }
    this.retryProducers = new Map(); // artifactKey -> async producer fn
    this.deferredUrls = new Map(); // objectUrl -> timeout handle
    this.inFlightKeys = new Set(); // duplicate-export guard
    this._retryingKeys = new Set(); // duplicate-retry guard
    this.activeSheetExportId = null;
    this.seq = 0;
    this.currentStatus = EXPORT_STATUS.EXPORT_IDLE;
    this.currentDeliveryState = DELIVERY_STATES.IDLE;
    this.diagnostics = [];
    this._navCleanupBound = false;

    const win = this.env.window ?? (typeof window !== 'undefined' ? window : null);
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('beforeunload', () => this.revokeAll());
      win.addEventListener('pagehide', () => this.revokeAll());
      win.addEventListener('hashchange', () => this.dismissExportSheet());
      win.addEventListener('popstate', () => this.dismissExportSheet());
      this._navCleanupBound = true;
    }
  }

  getStatus() {
    return this.currentStatus;
  }

  getDeliveryState() {
    return this.currentDeliveryState;
  }

  getDiagnostics() {
    return this.diagnostics.slice();
  }

  _recordDiagnostic(event, details = {}) {
    this.diagnostics.push({
      ts: Date.now(),
      event,
      state: this.currentDeliveryState,
      status: this.currentStatus,
      ...details
    });
    if (this.diagnostics.length > 50) {
      this.diagnostics.shift();
    }
  }

  _setStatus(status, record = null, outcome = null) {
    const deliveryState = mapStatusToDeliveryState(status);
    this.currentStatus = status;
    this.currentDeliveryState = deliveryState;
    if (record && typeof record === 'object') {
      record.status = status;
      record.deliveryState = deliveryState;
      if (outcome) record.outcome = outcome;
    }
  }

  _getUrlApi() {
    return this.env.URL ?? (typeof URL !== 'undefined' ? URL : null);
  }

  _getDoc() {
    return this.env.document ?? (typeof document !== 'undefined' ? document : null);
  }

  _getNav() {
    return this.env.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
  }

  _getWin() {
    return this.env.window ?? (typeof window !== 'undefined' ? window : null);
  }

  _getLocale(overrideLocale = null) {
    if (overrideLocale === 'en' || overrideLocale === 'vi') return overrideLocale;
    const doc = this._getDoc();
    const htmlLang = String(doc?.documentElement?.lang || '').toLowerCase();
    return htmlLang.startsWith('en') ? 'en' : 'vi';
  }

  /**
   * Registers or updates a deterministic retry producer for an export channel.
   */
  registerRetryProducer(artifactKey, retryProducer, sourceFingerprint = null) {
    if (!artifactKey || typeof retryProducer !== 'function') return;
    const key = String(artifactKey);
    this.retryProducers.set(key, retryProducer);
    const existing = this.artifactsByKey.get(key);
    if (existing) {
      existing.retryProducer = retryProducer;
      if (sourceFingerprint !== null) existing.sourceFingerprint = sourceFingerprint;
    }
  }

  /**
   * Retrieves a valid cached artifact record for `artifactKey` (matching `sourceFingerprint` when given).
   */
  getReusableArtifact(artifactKey, sourceFingerprint = null) {
    if (!artifactKey) return null;
    const entry = this.artifactsByKey.get(String(artifactKey));
    if (!entry || !isArtifactUsable(entry.record)) return null;
    if (sourceFingerprint !== null && entry.sourceFingerprint !== sourceFingerprint) {
      return null;
    }
    return entry.record;
  }

  /**
   * Invalidates a cached export artifact when the user selects a new file, edits text,
   * changes options, or clears a session — preventing stale artifact delivery.
   */
  invalidateArtifact(artifactKey) {
    if (!artifactKey) return false;
    const key = String(artifactKey);
    const entry = this.artifactsByKey.get(key);
    this.artifactsByKey.delete(key);
    this.retryProducers.delete(key);
    if (entry?.record) {
      if (this.activeSheetExportId === entry.record.id) {
        this.dismissExportSheet();
      } else {
        this._scheduleOrRevokeRecord(entry.record);
      }
      return true;
    }
    return false;
  }

  /**
   * Prepares a validated export record and allocates a tracked Object URL.
   */
  prepareExport({
    blob,
    filename,
    format = null,
    title = null,
    bytes = null,
    artifactKey = null,
    sourceFingerprint = null,
    retryProducer = null
  } = {}) {
    const normalized = normalizeExportFile(blob, filename, format);

    // Synchronous signature verification when raw bytes are already available
    let integrityChecked = false;
    let integrityValid = true;
    if (bytes instanceof Uint8Array || bytes instanceof ArrayBuffer) {
      const check = verifyExportBytesIntegrity(bytes, normalized.format, normalized.sizeBytes);
      integrityChecked = true;
      integrityValid = check.valid;
      if (!check.valid) {
        this._setStatus(EXPORT_STATUS.EXPORT_FAILED);
        const err = new Error(getExportMessage('invalidSignature', this._getLocale()));
        err.code = 'EXPORT_INVALID_SIGNATURE';
        throw err;
      }
    }

    const urlApi = this._getUrlApi();
    let objectUrl = null;
    if (urlApi && typeof urlApi.createObjectURL === 'function') {
      objectUrl = urlApi.createObjectURL(normalized.blob);
    }

    const id = `ut_export_${++this.seq}_${Date.now()}`;
    const record = {
      id,
      ...normalized,
      title: title || normalized.filename,
      objectUrl,
      status: EXPORT_STATUS.EXPORT_READY,
      deliveryState: DELIVERY_STATES.READY,
      outcome: DELIVERY_OUTCOMES.FILE_PREPARED,
      createdAt: Date.now(),
      lastDeliveryAt: 0,
      lastMethod: null,
      lastFailedMethod: null,
      revoked: false,
      delivering: false,
      integrityChecked,
      integrityValid,
      artifactKey: artifactKey ? String(artifactKey) : null,
      sourceFingerprint: sourceFingerprint ?? null,
      retryProducer: typeof retryProducer === 'function' ? retryProducer : null
    };

    this.activeExports.set(id, record);
    if (record.artifactKey) {
      const prevEntry = this.artifactsByKey.get(record.artifactKey);
      if (prevEntry?.record && prevEntry.record.id !== id) {
        this._scheduleOrRevokeRecord(prevEntry.record);
      }
      const effectiveRetry = record.retryProducer || prevEntry?.retryProducer || this.retryProducers.get(record.artifactKey) || null;
      record.retryProducer = effectiveRetry;
      if (effectiveRetry) this.retryProducers.set(record.artifactKey, effectiveRetry);
      this.artifactsByKey.set(record.artifactKey, {
        record,
        sourceFingerprint: record.sourceFingerprint,
        retryProducer: effectiveRetry
      });
    }

    this.purgeExpiredUrls();
    this._setStatus(EXPORT_STATUS.EXPORT_READY, record, DELIVERY_OUTCOMES.FILE_PREPARED);
    this._recordDiagnostic('prepared', { id, filename: record.filename, format: record.format, sizeBytes: record.sizeBytes });
    return record;
  }

  /**
   * Ensures a prepared record has a fresh, unrevoked Object URL and File object synchronously
   * (critical for preserving transient user activation on Download / Share / Retry taps).
   */
  refreshRecordDeliveryHandles(record, { forceNewUrl = false } = {}) {
    if (!isArtifactUsable(record)) {
      const err = new Error(getExportMessage('emptyBlob', this._getLocale()));
      err.code = 'EXPORT_INVALID_BLOB';
      throw err;
    }

    const urlApi = this._getUrlApi();
    const needsNewUrl = forceNewUrl || record.revoked || !record.objectUrl;

    if (needsNewUrl && urlApi && typeof urlApi.createObjectURL === 'function') {
      if (record.objectUrl && !record.revoked) {
        this._deferRevokeUrl(record.objectUrl);
      }
      record.objectUrl = urlApi.createObjectURL(record.blob);
    }

    if (!record.file && typeof File !== 'undefined') {
      try {
        record.file = new File([record.blob], record.filename, {
          type: record.mimeType,
          lastModified: Date.now()
        });
      } catch {
        record.file = null;
      }
    }

    record.revoked = false;
    record.createdAt = Date.now();
    this.activeExports.set(record.id, record);
    return record;
  }

  _deferRevokeUrl(objectUrl, delayMs = this.downloadConsumeGraceMs) {
    if (!objectUrl) return;
    const urlApi = this._getUrlApi();
    if (!urlApi || typeof urlApi.revokeObjectURL !== 'function') return;
    if (this.deferredUrls.has(objectUrl)) return;

    const timer = setTimeout(() => {
      this.deferredUrls.delete(objectUrl);
      try {
        urlApi.revokeObjectURL(objectUrl);
      } catch {}
    }, Math.max(50, delayMs));
    timer?.unref?.();
    this.deferredUrls.set(objectUrl, timer);
  }

  _scheduleOrRevokeRecord(record) {
    if (!record) return;
    const recentlyConsumed =
      record.lastDeliveryAt > 0 &&
      (Date.now() - record.lastDeliveryAt) < this.downloadConsumeGraceMs;

    if (recentlyConsumed && record.objectUrl && !record.revoked) {
      const urlToRevoke = record.objectUrl;
      record.revoked = true;
      this.activeExports.delete(record.id);
      this._deferRevokeUrl(urlToRevoke, this.downloadConsumeGraceMs);
      return;
    }
    this.revokeExport(record.id);
  }

  /**
   * Triggers DOM-safe programmatic anchor download (avoids `display: none` and synchronous
   * DOM removal that cause silent failures on Mobile WebKit / Android browsers).
   */
  _triggerAnchorDownload(record) {
    const doc = this._getDoc();
    if (!doc || typeof doc.createElement !== 'function' || !doc.body || !record.objectUrl) {
      return false;
    }

    try {
      const link = doc.createElement('a');
      link.href = record.objectUrl;
      link.download = record.filename;
      link.rel = 'noopener';
      link.style.position = 'fixed';
      link.style.left = '-9999px';
      link.style.top = '0';
      link.style.opacity = '0';

      doc.body.appendChild(link);
      link.click();

      const cleanupTimer = setTimeout(() => {
        try {
          if (link.parentNode) link.parentNode.removeChild(link);
        } catch {}
      }, 2000);
      cleanupTimer?.unref?.();

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Base64 data: URL download fallback for small payloads (<= 1.5 MB) in restricted
   * mobile WebViews where virtual in-memory `blob:` URLs cannot be read by native DownloadListener.
   */
  _triggerDataUrlDownload(record) {
    const doc = this._getDoc();
    const FileReaderCtor = this.env.FileReader ?? globalThis.FileReader;
    if (
      !doc ||
      !doc.body ||
      typeof doc.createElement !== 'function' ||
      typeof FileReaderCtor !== 'function' ||
      record.sizeBytes > MAX_DATA_URL_FALLBACK_BYTES
    ) {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      try {
        const reader = new FileReaderCtor();
        reader.onload = () => {
          try {
            const dataUrl = typeof reader.result === 'string' ? reader.result : '';
            if (!dataUrl.startsWith('data:')) {
              resolve(false);
              return;
            }
            const link = doc.createElement('a');
            link.href = dataUrl;
            link.download = record.filename;
            link.rel = 'noopener';
            link.style.position = 'fixed';
            link.style.left = '-9999px';
            link.style.opacity = '0';
            doc.body.appendChild(link);
            link.click();
            const tmr = setTimeout(() => {
              try { if (link.parentNode) link.parentNode.removeChild(link); } catch {}
            }, 2000);
            tmr?.unref?.();
            resolve(true);
          } catch {
            resolve(false);
          }
        };
        reader.onerror = () => resolve(false);
        reader.readAsDataURL(record.blob);
      } catch {
        resolve(false);
      }
    });
  }

  /**
   * Opens a PDF/TXT Blob URL in a new browser tab as a last-resort iOS fallback when
   * Web Share API is unavailable (e.g. non-HTTPS local LAN testing on iPhone), allowing
   * the user to tap Safari's built-in Share -> Save to Files.
   */
  _triggerPreviewTabHandoff(record) {
    const win = this._getWin();
    if (!win || typeof win.open !== 'function' || !record.objectUrl) return false;
    try {
      const opened = win.open(record.objectUrl, '_blank', 'noopener');
      return Boolean(opened);
    } catch {
      return false;
    }
  }

  /**
   * Unified status transition, callback emission, and result payload builder.
   */
  _finalizeDeliveryResult(record, { status, outcome, method, message, saveConfirmed = false, error, extra = null }, options = {}) {
    this._setStatus(status, record, outcome);
    const deliveryState = record?.deliveryState || this.currentDeliveryState;
    options.onStatusChange?.(status, message, { deliveryState, outcome, ...(extra || {}) });
    const result = {
      status,
      deliveryState,
      outcome,
      method,
      saveConfirmed: Boolean(saveConfirmed),
      message,
      record,
      ...(extra || {})
    };
    if (error !== undefined) result.error = error;
    return result;
  }

  /**
   * Non-blocking warning payload for embedded browsers (Zalo, Messenger, etc.) that lack
   * native file Web Share and silently drop `blob:` anchor downloads.
   * Preserves the generated Blob in memory while the page remains active.
   */
  _buildRestrictedWebViewWarning(record, caps, locale, options = {}) {
    record.lastFailedMethod = 'in_app_webview_restricted';
    this._recordDiagnostic('restricted_webview_warning', {
      id: record.id,
      embeddedApp: caps.embeddedApp || 'webview'
    });
    return this._finalizeDeliveryResult(record, {
      status: EXPORT_STATUS.EXPORT_READY,
      outcome: DELIVERY_OUTCOMES.FILE_PREPARED,
      method: 'restricted_webview_warning',
      saveConfirmed: false,
      message: getExportMessage('restrictedWebView', locale),
      extra: {
        restrictedWebView: true,
        embeddedApp: caps.embeddedApp || 'webview',
        requiresExternalBrowser: true
      }
    }, options);
  }

  /**
   * Shared fallback for restricted mobile WebViews and iOS non-Safari browsers where
   * virtual `blob:` anchor downloads are silently dropped:
   * - In Zalo / Messenger / social WebViews (unless allowUnverifiedWebViewFallback is set),
   *   never claims a successful download from an untrusted anchor click; surfaces a clear
   *   external-browser warning while keeping the Blob alive in memory.
   * - On iOS non-Safari / HTTP LAN contexts, tries <=1.5 MB `data:` URL or PDF/TXT preview tab.
   */
  async _tryRestrictedBrowserFallback(record, caps, locale, options = {}) {
    if (caps.isInAppWebView && !options.allowUnverifiedWebViewFallback) {
      return this._buildRestrictedWebViewWarning(record, caps, locale, options);
    }
    if (caps.supportsFileReader && record.sizeBytes <= MAX_DATA_URL_FALLBACK_BYTES) {
      const dataOk = await this._triggerDataUrlDownload(record);
      if (dataOk) {
        record.lastDeliveryAt = Date.now();
        record.lastMethod = 'data_url_download';
        record.lastFailedMethod = null;
        this._recordDiagnostic('data_url_download', { id: record.id });
        return this._finalizeDeliveryResult(record, {
          status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED,
          outcome: DELIVERY_OUTCOMES.BROWSER_DOWNLOAD_INITIATED,
          method: 'data_url_download',
          message: getExportMessage('downloading', locale)
        }, options);
      }
    }
    if (caps.isIOS && (record.format === 'pdf' || record.format === 'txt') && this._triggerPreviewTabHandoff(record)) {
      record.lastDeliveryAt = Date.now();
      record.lastMethod = 'preview_tab';
      record.lastFailedMethod = null;
      this._recordDiagnostic('preview_tab_handoff', { id: record.id });
      return this._finalizeDeliveryResult(record, {
        status: EXPORT_STATUS.EXPORT_HANDED_OFF,
        outcome: DELIVERY_OUTCOMES.PREVIEW_TAB_OPENED,
        method: 'preview_tab',
        message: getExportMessage('openedPreviewTab', locale)
      }, options);
    }
    if (caps.isInAppWebView) {
      return this._buildRestrictedWebViewWarning(record, caps, locale, options);
    }
    return null;
  }

  /**
   * Shared headless / injected DownloadManager adapter for non-DOM test & fallback contexts.
   */
  _deliverViaFallbackDownloadMgr(record, fallbackDownloadMgr, locale, onStatusChange, extra = {}) {
    const ok = fallbackDownloadMgr.downloadBlob(record.blob, record.filename);
    if (!ok) {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED, record, DELIVERY_OUTCOMES.FAILED);
      const err = new Error(getExportMessage('failed', locale));
      err.code = 'EXPORT_DELIVERY_FAILED';
      throw err;
    }
    record.lastDeliveryAt = Date.now();
    record.lastMethod = 'fallback_download_manager';
    const base = this._finalizeDeliveryResult(record, {
      status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED,
      outcome: DELIVERY_OUTCOMES.BROWSER_DOWNLOAD_INITIATED,
      method: 'fallback_download_manager',
      message: getExportMessage('downloading', locale)
    }, { onStatusChange });
    return {
      ...base,
      ...extra,
      filename: record.filename,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes
    };
  }

  /**
   * Delivers an already-prepared export record using runtime capability detection.
   * Preserves synchronous execution up to the first browser API invocation (`nav.share` or `<a download>`)
   * so transient mobile user activation is never lost.
   */
  async deliverPreparedExport(record, options = {}) {
    const locale = this._getLocale(options.locale);

    if (!isArtifactUsable(record)) {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED, record, DELIVERY_OUTCOMES.FAILED);
      const err = new Error(getExportMessage('emptyBlob', locale));
      err.code = 'EXPORT_INVALID_BLOB';
      throw err;
    }

    if (record.delivering) {
      return {
        status: record.status,
        deliveryState: record.deliveryState,
        outcome: record.outcome,
        method: 'duplicate_tap_ignored',
        duplicateBlocked: true,
        saveConfirmed: false,
        message: getExportMessage('preparing', locale),
        record
      };
    }

    // Synchronously restore Object URL / File if expired or previously revoked
    this.refreshRecordDeliveryHandles(record, { forceNewUrl: Boolean(options.forceNewUrl) });

    record.delivering = true;
    const caps = detectExportCapabilities(this.env);
    const nav = this._getNav();
    const win = this._getWin();
    const userInitiated = options.userInitiated !== false;
    const viaNativeAnchor = Boolean(options.viaNativeAnchor);
    const canShareCurrentFile = Boolean(record.file && caps.canShareFile(record.file));

    // On iOS Standalone PWA, iOS CriOS/FxiOS/EdgiOS, or In-App WebViews, blob: <a download>
    // is silently dropped by WebKit/WebView; upgrade user-initiated save taps to Web Share when supported.
    const autoUpgradeToShare =
      userInitiated &&
      canShareCurrentFile &&
      !options.disableAutoShareUpgrade &&
      ((caps.isIOS && (caps.isStandalonePwa || caps.isIOSNonSafari)) || caps.isInAppWebView);

    const preferShare = Boolean(options.preferShare || autoUpgradeToShare);

    try {
      // Strategy 1: Native Web Share Sheet (files-only payload to avoid iOS/Android text-stub bug)
      if (preferShare && canShareCurrentFile) {
        this._finalizeDeliveryResult(record, {
          status: EXPORT_STATUS.EXPORT_SHARE_SHEET_OPENED,
          outcome: DELIVERY_OUTCOMES.SHARE_SHEET_OPENED,
          method: 'web_share',
          message: getExportMessage('sharing', locale)
        }, options);

        try {
          await nav.share({ files: [record.file] });
          record.lastDeliveryAt = Date.now();
          record.lastMethod = 'web_share';
          record.lastFailedMethod = null;
          this._recordDiagnostic('web_share_handed_off', { id: record.id });
          return this._finalizeDeliveryResult(record, {
            status: EXPORT_STATUS.EXPORT_HANDED_OFF,
            outcome: DELIVERY_OUTCOMES.SHARE_HANDOFF_COMPLETED,
            method: 'web_share',
            message: getExportMessage('handedOff', locale)
          }, options);
        } catch (err) {
          if (err?.name === 'AbortError') {
            record.lastMethod = 'web_share';
            this._recordDiagnostic('web_share_cancelled', { id: record.id });
            return this._finalizeDeliveryResult(record, {
              status: EXPORT_STATUS.EXPORT_CANCELLED,
              outcome: DELIVERY_OUTCOMES.USER_CANCELLED,
              method: 'web_share',
              message: getExportMessage('cancelled', locale)
            }, options);
          }

          record.lastFailedMethod = 'web_share';
          if (err?.name === 'NotAllowedError') {
            if (!(!caps.isIOS && options.fallbackToDownloadOnShareError && caps.supportsAnchorDownload)) {
              const msg = caps.isIOS ? getExportMessage('iosFilesGuidance', locale) : getExportMessage('unsupported', locale);
              return this._finalizeDeliveryResult(record, {
                status: EXPORT_STATUS.EXPORT_READY,
                outcome: DELIVERY_OUTCOMES.FILE_PREPARED,
                method: 'user_action_required',
                message: msg
              }, options);
            }
          } else if (!options.fallbackToDownloadOnShareError) {
            const errMsg = err?.message || String(err);
            this._recordDiagnostic('web_share_failed', { id: record.id, error: errMsg });
            return this._finalizeDeliveryResult(record, {
              status: EXPORT_STATUS.EXPORT_FAILED,
              outcome: DELIVERY_OUTCOMES.FAILED,
              method: 'web_share_failed',
              message: getExportMessage('failed', locale),
              error: errMsg
            }, options);
          }
        }
      }

      // Strategy 2: File System Access Save Picker (ONLY route that genuinely confirms disk save)
      if (options.useSavePicker === true && caps.supportsFileSystemSavePicker) {
        this._setStatus(EXPORT_STATUS.EXPORT_DELIVERING, record, DELIVERY_OUTCOMES.PREPARING);
        try {
          const handle = await win.showSaveFilePicker({
            suggestedName: record.filename,
            types: [{
              description: record.format.toUpperCase(),
              accept: { [record.mimeType.split(';')[0]]: [`.${record.format}`] }
            }]
          });
          const writable = await handle.createWritable();
          await writable.write(record.blob);
          await writable.close();
          record.lastDeliveryAt = Date.now();
          record.lastMethod = 'file_system_save_picker';
          record.lastFailedMethod = null;
          return this._finalizeDeliveryResult(record, {
            status: EXPORT_STATUS.EXPORT_SAVED_CONFIRMED,
            outcome: DELIVERY_OUTCOMES.SAVE_CONFIRMED,
            method: 'file_system_save_picker',
            saveConfirmed: true,
            message: getExportMessage('savedConfirmed', locale)
          }, options);
        } catch (pickerErr) {
          if (pickerErr?.name === 'AbortError') {
            return this._finalizeDeliveryResult(record, {
              status: EXPORT_STATUS.EXPORT_CANCELLED,
              outcome: DELIVERY_OUTCOMES.USER_CANCELLED,
              method: 'file_system_save_picker',
              message: getExportMessage('cancelled', locale)
            }, options);
          }
          record.lastFailedMethod = 'file_system_save_picker';
        }
      }

      // Strategy 3A: Direct user tap on native <a id="ut-mobile-export-download-btn" href="blob:..." download="...">
      if (viaNativeAnchor && record.objectUrl && caps.supportsAnchorDownload) {
        if (!caps.hasReliableBlobAnchorDownload) {
          const restrictedRes = await this._tryRestrictedBrowserFallback(record, caps, locale, options);
          if (restrictedRes) return restrictedRes;
        }
        record.lastDeliveryAt = Date.now();
        record.lastMethod = 'anchor_download';
        record.lastFailedMethod = null;
        this._recordDiagnostic('native_anchor_download', { id: record.id });
        return this._finalizeDeliveryResult(record, {
          status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED,
          outcome: DELIVERY_OUTCOMES.BROWSER_DOWNLOAD_INITIATED,
          method: 'anchor_download',
          message: getExportMessage('downloading', locale)
        }, options);
      }

      // Strategy 3B: Programmatic anchor download (Desktop & Android Chrome & explicit fallback)
      if (caps.supportsAnchorDownload && (!caps.isIOS || userInitiated)) {
        if (!caps.hasReliableBlobAnchorDownload && userInitiated) {
          const restrictedRes = await this._tryRestrictedBrowserFallback(record, caps, locale, options);
          if (restrictedRes) return restrictedRes;
        }
        if (this._triggerAnchorDownload(record)) {
          record.lastDeliveryAt = Date.now();
          record.lastMethod = 'anchor_download';
          record.lastFailedMethod = null;
          this._recordDiagnostic('programmatic_anchor_download', { id: record.id });
          return this._finalizeDeliveryResult(record, {
            status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED,
            outcome: DELIVERY_OUTCOMES.BROWSER_DOWNLOAD_INITIATED,
            method: 'anchor_download',
            message: getExportMessage('downloading', locale)
          }, options);
        }
        record.lastFailedMethod = 'anchor_download';
      }

      // Strategy 4: If explicitly user-initiated on the sheet and every supported method failed, surface FAILED
      if (options.failIfUnhandled === true) {
        return this._finalizeDeliveryResult(record, {
          status: EXPORT_STATUS.EXPORT_FAILED,
          outcome: DELIVERY_OUTCOMES.FAILED,
          method: 'all_methods_failed',
          message: getExportMessage('failed', locale)
        }, options);
      }

      // Strategy 5: Explicit Ready / Manual Action fallback (never fails silently)
      const msg = caps.isIOS ? getExportMessage('iosFilesGuidance', locale) : getExportMessage('unsupported', locale);
      return this._finalizeDeliveryResult(record, {
        status: EXPORT_STATUS.EXPORT_READY,
        outcome: DELIVERY_OUTCOMES.FILE_PREPARED,
        method: 'ready_sheet_fallback',
        message: msg
      }, options);
    } finally {
      record.delivering = false;
    }
  }

  /**
   * Deterministic Retry Recovery ("Thử xuất lại"):
   *  1. Prevents concurrent duplicate retry operations.
   *  2. Transitions explicitly through `retrying` (DELIVERY_STATES.RETRYING / EXPORT_RETRYING).
   *  3. Validates whether an existing export artifact remains non-empty and structurally intact:
   *     - Valid artifact -> mints a fresh Object URL & File (never reuses a revoked URL!) and
   *       delivers immediately, switching delivery route if the previous route failed.
   *     - Missing, stale, empty, or corrupted artifact -> re-executes `retryProducer` conversion
   *       pipeline automatically without requiring page reload or file reselection.
   */
  async retryExport(options = {}) {
    const locale = this._getLocale(options.locale);
    const artifactKey = options.artifactKey || options.record?.artifactKey || 'default_retry';
    const lockKey = `retry:${artifactKey}`;

    if (this._retryingKeys.has(lockKey) || this.inFlightKeys.has(String(artifactKey)) || options.record?.delivering) {
      return {
        status: this.currentStatus,
        deliveryState: this.currentDeliveryState,
        duplicateBlocked: true,
        saveConfirmed: false,
        reconverted: false,
        message: getExportMessage('retrying', locale),
        record: options.record || null
      };
    }

    this._retryingKeys.add(lockKey);
    const candidateRecord =
      options.record ||
      (options.artifactKey
        ? this.getReusableArtifact(options.artifactKey, options.sourceFingerprint ?? null)
        : (this.activeSheetExportId ? this.activeExports.get(this.activeSheetExportId) : null));

    this._setStatus(EXPORT_STATUS.EXPORT_RETRYING, candidateRecord, DELIVERY_OUTCOMES.RETRYING);
    const retryingMsg = getExportMessage('retrying', locale);
    options.onStatusChange?.(EXPORT_STATUS.EXPORT_RETRYING, retryingMsg, {
      deliveryState: DELIVERY_STATES.RETRYING,
      outcome: DELIVERY_OUTCOMES.RETRYING
    });
    this._recordDiagnostic('retry_started', { artifactKey });

    try {
      let usable = isArtifactUsable(candidateRecord);
      if (usable && !candidateRecord.integrityChecked && candidateRecord.sizeBytes >= 32) {
        const integrity = await verifyExportBlobIntegrity(candidateRecord.blob, candidateRecord.format);
        candidateRecord.integrityChecked = true;
        candidateRecord.integrityValid = integrity.valid;
        usable = integrity.valid;
      }

      // Path A: Valid artifact available -> regenerate fresh URL & deliver (switching route if prior method failed)
      if (usable && !options.forceReconvert) {
        this.refreshRecordDeliveryHandles(candidateRecord, { forceNewUrl: true });
        const caps = detectExportCapabilities(this.env);
        const canShare = Boolean(candidateRecord.file && caps.canShareFile(candidateRecord.file));

        let preferShare = options.preferShare;
        if (typeof preferShare !== 'boolean') {
          if (candidateRecord.lastFailedMethod === 'web_share' && caps.supportsAnchorDownload) {
            preferShare = false;
          } else if (candidateRecord.lastMethod === 'anchor_download' && canShare && caps.isMobile) {
            preferShare = true;
          } else {
            preferShare = Boolean(caps.isIOS && canShare);
          }
        }

        const res = await this.deliverPreparedExport(candidateRecord, {
          locale,
          preferShare,
          userInitiated: true,
          fallbackToDownloadOnShareError: true,
          failIfUnhandled: true,
          onStatusChange: options.onStatusChange
        });

        this._syncMountedSheetWithRecord(candidateRecord, res);
        return { ...res, reconverted: false, reusedArtifact: true };
      }

      // Path B: Artifact absent, revoked without valid Blob, or corrupted -> re-run conversion producer
      const producer =
        options.retryProducer ||
        candidateRecord?.retryProducer ||
        this.retryProducers.get(String(artifactKey)) ||
        null;

      if (typeof producer !== 'function') {
        this._setStatus(EXPORT_STATUS.EXPORT_FAILED, candidateRecord, DELIVERY_OUTCOMES.FAILED);
        const msg = getExportMessage('missingRetrySource', locale);
        options.onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg, {
          deliveryState: DELIVERY_STATES.FAILED,
          outcome: DELIVERY_OUTCOMES.FAILED
        });
        this._recordDiagnostic('retry_missing_source', { artifactKey });
        if (options.throwOnError) {
          const err = new Error(msg);
          err.code = 'EXPORT_RETRY_SOURCE_MISSING';
          throw err;
        }
        return {
          status: EXPORT_STATUS.EXPORT_FAILED,
          deliveryState: DELIVERY_STATES.FAILED,
          outcome: DELIVERY_OUTCOMES.FAILED,
          method: 'retry_missing_source',
          saveConfirmed: false,
          reconverted: false,
          reusedArtifact: false,
          message: msg,
          record: null
        };
      }

      const produced = await producer();
      if (!produced || !produced.blob) {
        const err = new Error(getExportMessage('emptyBlob', locale));
        err.code = 'EXPORT_INVALID_BLOB';
        throw err;
      }

      const exported = await this.exportDocument({
        blob: produced.blob,
        bytes: produced.bytes || null,
        filename: produced.filename,
        format: produced.format || options.format || null,
        title: produced.title || produced.filename,
        locale,
        preferShare: options.preferShare,
        strictSignature: options.strictSignature,
        fallbackDownloadMgr: options.fallbackDownloadMgr,
        artifactKey: String(artifactKey),
        sourceFingerprint: options.sourceFingerprint ?? produced.sourceFingerprint ?? null,
        retryProducer: producer,
        onStatusChange: options.onStatusChange
      });

      return { ...exported, reconverted: true, reusedArtifact: false };
    } catch (err) {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED, candidateRecord, DELIVERY_OUTCOMES.FAILED);
      const isMemoryErr = err instanceof RangeError || /memory|allocation|quota|too large/i.test(String(err?.message || ''));
      const msg = isMemoryErr
        ? getExportMessage('tooLarge', locale)
        : (err?.message || getExportMessage('failed', locale));
      options.onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg, {
        deliveryState: DELIVERY_STATES.FAILED,
        outcome: DELIVERY_OUTCOMES.FAILED
      });
      this._recordDiagnostic('retry_failed', { artifactKey, error: msg });
      if (options.throwOnError) throw err;
      return {
        status: EXPORT_STATUS.EXPORT_FAILED,
        deliveryState: DELIVERY_STATES.FAILED,
        outcome: DELIVERY_OUTCOMES.FAILED,
        method: 'retry_failed',
        saveConfirmed: false,
        reconverted: false,
        reusedArtifact: false,
        message: msg,
        error: msg,
        record: candidateRecord || null
      };
    } finally {
      this._retryingKeys.delete(lockKey);
    }
  }

  _syncMountedSheetWithRecord(record, deliveryRes = null) {
    const doc = this._getDoc();
    if (!doc || typeof doc.getElementById !== 'function' || !record) return;
    const sheet = doc.getElementById('ut-mobile-export-sheet');
    if (!sheet) return;

    sheet.setAttribute('data-export-id', record.id);
    this.activeSheetExportId = record.id;
    const dlEl = doc.getElementById('ut-mobile-export-download-btn');
    if (dlEl && dlEl.tagName === 'A' && record.objectUrl) {
      dlEl.href = record.objectUrl;
      dlEl.download = record.filename;
    }
    if (deliveryRes) {
      sheet.setAttribute('data-export-status', deliveryRes.status);
      sheet.setAttribute('data-delivery-state', deliveryRes.deliveryState || record.deliveryState);
      const statusEl = doc.getElementById('ut-mobile-export-status');
      if (statusEl && deliveryRes.message) statusEl.textContent = deliveryRes.message;
      const retryEl = doc.getElementById('ut-mobile-export-retry-btn');
      if (retryEl) {
        retryEl.hidden = Boolean(deliveryRes.saveConfirmed);
      }
    }
  }

  /**
   * Dismisses any visible Export Ready Sheet and revokes its Object URL cleanly.
   */
  dismissExportSheet({ deferUrlRevocation = false } = {}) {
    const doc = this._getDoc();
    if (!doc || typeof doc.getElementById !== 'function') return false;
    const existing = doc.getElementById('ut-mobile-export-sheet');
    if (!existing) return false;
    const prevId = existing.getAttribute('data-export-id');
    existing.remove();
    this.activeSheetExportId = null;
    if (prevId) {
      const rec = this.activeExports.get(prevId);
      if (deferUrlRevocation && rec) {
        this._scheduleOrRevokeRecord(rec);
      } else {
        this.revokeExport(prevId);
      }
    }
    if (this.activeExports.size === 0) {
      this._setStatus(EXPORT_STATUS.EXPORT_IDLE);
    }
    return true;
  }

  /**
   * Renders an accessible, Dark/Light-mode-compatible bottom Export Sheet in the DOM.
   * Uses a genuine `<a href="blob:..." download="...">` control for trusted native browser
   * downloads alongside a fresh-gesture Web Share button and deterministic "Thử xuất lại".
   */
  presentExportReadySheet(record, options = {}) {
    const doc = this._getDoc();
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;

    const locale = this._getLocale(options.locale);
    const caps = detectExportCapabilities(this.env);
    this.refreshRecordDeliveryHandles(record);
    const canShare = Boolean(record.file && caps.canShareFile(record.file));

    // Replace any previous export sheet without prematurely killing an in-flight download URL
    const existing = doc.getElementById('ut-mobile-export-sheet');
    if (existing) {
      const prevId = existing.getAttribute('data-export-id');
      if (prevId && prevId !== record.id) {
        const prevRec = this.activeExports.get(prevId);
        if (prevRec) this._scheduleOrRevokeRecord(prevRec);
      }
      existing.remove();
    }

    this.activeSheetExportId = record.id;

    const sheet = doc.createElement('aside');
    sheet.id = 'ut-mobile-export-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-live', 'polite');
    sheet.setAttribute('aria-label', record.filename);
    sheet.setAttribute('data-export-id', record.id);
    sheet.setAttribute('data-export-status', record.status);
    sheet.setAttribute('data-delivery-state', record.deliveryState || DELIVERY_STATES.READY);

    // Position above mobile bottom-nav & safe-area inset so edge taps never hit browser chrome
    const bottomOffset = caps.isMobile
      ? 'calc(var(--bottom-nav-height, 62px) + env(safe-area-inset-bottom, 0px) + 12px)'
      : '16px';

    sheet.style.cssText = [
      'position:fixed',
      'left:12px',
      'right:12px',
      `bottom:${bottomOffset}`,
      'z-index:9999',
      'max-width:520px',
      'margin:0 auto',
      'padding:14px 16px',
      'border-radius:12px',
      'background:var(--bg-secondary, #1e293b)',
      'color:var(--text-primary, #f8fafc)',
      'border:1px solid var(--border-color, #334155)',
      'box-shadow:0 12px 32px rgba(0,0,0,0.42)',
      'font-family:var(--font-family, system-ui, sans-serif)'
    ].join(';');

    const titleEl = doc.createElement('div');
    titleEl.style.cssText = 'font-weight:600;font-size:0.95rem;margin-bottom:4px;word-break:break-word;';
    titleEl.textContent = `${record.filename} (${record.format.toUpperCase()} • ${formatSizeKb(record.sizeBytes)})`;

    const statusEl = doc.createElement('div');
    statusEl.id = 'ut-mobile-export-status';
    statusEl.style.cssText = 'font-size:0.85rem;opacity:0.92;margin-bottom:10px;';
    statusEl.textContent = options.initialMessage || (
      (caps.isIOS && canShare) ? getExportMessage('iosFilesGuidance', locale) : getExportMessage('ready', locale)
    );

    const actionsEl = doc.createElement('div');
    actionsEl.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;';

    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.id = 'ut-mobile-export-retry-btn';
    retryBtn.className = 'btn btn-secondary';
    retryBtn.style.cssText = 'padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;';
    retryBtn.textContent = getExportMessage('retryBtn', locale);
    // Visible immediately on FAILED / CANCELLED / DOWNLOAD_STARTED / HANDED_OFF so user can always retry if save did not complete
    retryBtn.hidden = record.status === EXPORT_STATUS.EXPORT_READY || record.status === EXPORT_STATUS.EXPORT_SAVED_CONFIRMED;

    const updateSheetAfterDelivery = (res) => {
      if (!res) return;
      if (res.message) statusEl.textContent = res.message;
      if (res.status) sheet.setAttribute('data-export-status', res.status);
      if (res.deliveryState) sheet.setAttribute('data-delivery-state', res.deliveryState);
      if (res.record?.objectUrl && dlBtn.tagName === 'A') {
        dlBtn.href = res.record.objectUrl;
        dlBtn.download = res.record.filename;
      }
      retryBtn.hidden = Boolean(res.saveConfirmed);
    };

    const handleSheetActionError = (err) => {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED, record, DELIVERY_OUTCOMES.FAILED);
      const msg = err?.message || getExportMessage('failed', locale);
      statusEl.textContent = msg;
      sheet.setAttribute('data-export-status', EXPORT_STATUS.EXPORT_FAILED);
      sheet.setAttribute('data-delivery-state', DELIVERY_STATES.FAILED);
      retryBtn.hidden = false;
      options.onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg, {
        deliveryState: DELIVERY_STATES.FAILED,
        outcome: DELIVERY_OUTCOMES.FAILED
      });
    };

    // Native <a href="blob:..." download="..."> control for genuine trusted browser downloads!
    const useNativeAnchorTag = Boolean(record.objectUrl && caps.supportsAnchorDownload);
    const dlBtn = doc.createElement(useNativeAnchorTag ? 'a' : 'button');
    if (useNativeAnchorTag) {
      dlBtn.href = record.objectUrl;
      dlBtn.download = record.filename;
      dlBtn.rel = 'noopener';
      dlBtn.setAttribute('role', 'button');
    } else {
      dlBtn.type = 'button';
    }
    dlBtn.id = 'ut-mobile-export-download-btn';
    dlBtn.className = (caps.isIOS && canShare) ? 'btn btn-secondary' : 'btn btn-primary';
    dlBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;text-decoration:none;';
    dlBtn.textContent = getExportMessage('downloadBtn', locale);

    dlBtn.addEventListener('click', async (ev) => {
      if (record.delivering) {
        ev?.preventDefault?.();
        return;
      }
      try {
        // Synchronously ensure URL is fresh BEFORE the browser follows native <a href="blob:...">
        this.refreshRecordDeliveryHandles(record);
        if (useNativeAnchorTag && record.objectUrl) {
          dlBtn.href = record.objectUrl;
          dlBtn.download = record.filename;
        }

        // Intercept default anchor navigation ONLY when WebKit/WebView drops blob: downloads
        const shouldInterceptAnchor =
          useNativeAnchorTag && !caps.hasReliableBlobAnchorDownload;
        if (shouldInterceptAnchor) {
          ev?.preventDefault?.();
        }

        const res = await this.deliverPreparedExport(record, {
          locale,
          preferShare: false,
          userInitiated: true,
          viaNativeAnchor: useNativeAnchorTag && !shouldInterceptAnchor,
          failIfUnhandled: true,
          onStatusChange: options.onStatusChange
        });
        updateSheetAfterDelivery(res);
      } catch (err) {
        ev?.preventDefault?.();
        handleSheetActionError(err);
      }
    });

    // Fresh-gesture Share / Save to Files button (primary on iOS & available on Android when MIME is shareable)
    let shareBtn = null;
    if (canShare) {
      shareBtn = doc.createElement('button');
      shareBtn.type = 'button';
      shareBtn.id = 'ut-mobile-export-share-btn';
      shareBtn.className = caps.isIOS ? 'btn btn-primary' : 'btn btn-secondary';
      shareBtn.style.cssText = 'padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;';
      shareBtn.textContent = getExportMessage('shareBtn', locale);
      shareBtn.addEventListener('click', async () => {
        if (record.delivering) return;
        try {
          const res = await this.deliverPreparedExport(record, {
            locale,
            preferShare: true,
            userInitiated: true,
            onStatusChange: options.onStatusChange
          });
          updateSheetAfterDelivery(res);
        } catch (err) {
          handleSheetActionError(err);
        }
      });
    }

    if (caps.isIOS && shareBtn) {
      actionsEl.appendChild(shareBtn);
      actionsEl.appendChild(dlBtn);
    } else {
      actionsEl.appendChild(dlBtn);
      if (shareBtn) actionsEl.appendChild(shareBtn);
    }

    retryBtn.addEventListener('click', async () => {
      if (record.delivering) return;
      retryBtn.disabled = true;
      statusEl.textContent = getExportMessage('retrying', locale);
      sheet.setAttribute('data-export-status', EXPORT_STATUS.EXPORT_RETRYING);
      sheet.setAttribute('data-delivery-state', DELIVERY_STATES.RETRYING);
      try {
        const res = await this.retryExport({
          record,
          artifactKey: record.artifactKey || options.artifactKey || null,
          sourceFingerprint: record.sourceFingerprint ?? options.sourceFingerprint ?? null,
          retryProducer: options.retryProducer || record.retryProducer || null,
          locale,
          onStatusChange: options.onStatusChange
        });
        updateSheetAfterDelivery(res);
      } catch (err) {
        handleSheetActionError(err);
      } finally {
        retryBtn.disabled = false;
      }
    });
    actionsEl.appendChild(retryBtn);

    // Close / Dismiss button (defers URL revocation if a browser download was just initiated!)
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'ut-mobile-export-close-btn';
    closeBtn.className = 'btn btn-outline';
    closeBtn.style.cssText = 'padding:8px 12px;border-radius:8px;cursor:pointer;margin-left:auto;';
    closeBtn.textContent = getExportMessage('closeBtn', locale);
    closeBtn.addEventListener('click', () => {
      sheet.remove();
      if (this.activeSheetExportId === record.id) {
        this.activeSheetExportId = null;
      }
      this._scheduleOrRevokeRecord(record);
      if (this.activeExports.size === 0) {
        this._setStatus(EXPORT_STATUS.EXPORT_IDLE);
      }
    });
    actionsEl.appendChild(closeBtn);

    sheet.appendChild(titleEl);
    sheet.appendChild(statusEl);
    sheet.appendChild(actionsEl);
    doc.body.appendChild(sheet);
    return sheet;
  }

  /**
   * Synchronously delivers an existing valid artifact under a fresh user gesture when available,
   * avoiding redundant conversion and avoiding async Blob reads before browser API invocation.
   */
  async deliverOrReuseArtifact({
    artifactKey,
    sourceFingerprint = null,
    record: explicitRecord = null,
    locale = null,
    preferShare = null,
    showSheet = false,
    retryProducer = null,
    fallbackDownloadMgr = null,
    onStatusChange = null
  } = {}) {
    const resolvedLocale = this._getLocale(locale);
    const cached = explicitRecord && isArtifactUsable(explicitRecord)
      ? explicitRecord
      : this.getReusableArtifact(artifactKey, sourceFingerprint);

    if (retryProducer && artifactKey) {
      this.registerRetryProducer(artifactKey, retryProducer, sourceFingerprint);
    }

    if (!cached) {
      return this.retryExport({
        artifactKey,
        sourceFingerprint,
        retryProducer,
        locale: resolvedLocale,
        preferShare,
        fallbackDownloadMgr,
        throwOnError: true,
        onStatusChange
      });
    }

    const doc = this._getDoc();
    if (!doc || !doc.body) {
      if (fallbackDownloadMgr && typeof fallbackDownloadMgr.downloadBlob === 'function') {
        return this._deliverViaFallbackDownloadMgr(cached, fallbackDownloadMgr, resolvedLocale, onStatusChange, {
          reusedArtifact: true
        });
      }
    }

    this.refreshRecordDeliveryHandles(cached);
    const caps = detectExportCapabilities(this.env);
    const canShare = Boolean(cached.file && caps.canShareFile(cached.file));
    const effectivePreferShare = typeof preferShare === 'boolean'
      ? preferShare
      : Boolean(caps.isIOS && canShare);

    // Invoke delivery synchronously inside the caller's user-gesture event turn!
    const delivery = await this.deliverPreparedExport(cached, {
      locale: resolvedLocale,
      preferShare: effectivePreferShare,
      userInitiated: true,
      fallbackToDownloadOnShareError: true,
      onStatusChange
    });

    if (doc && doc.body) {
      if (showSheet === true) {
        this.presentExportReadySheet(cached, {
          locale: resolvedLocale,
          initialMessage: delivery.message,
          artifactKey,
          sourceFingerprint,
          retryProducer: retryProducer || cached.retryProducer,
          onStatusChange
        });
      } else {
        this.dismissExportSheet({ deferUrlRevocation: true });
      }
    }

    return {
      ...delivery,
      reusedArtifact: true,
      filename: cached.filename,
      mimeType: cached.mimeType,
      sizeBytes: cached.sizeBytes,
      record: cached
    };
  }

  /**
   * High-level cross-platform document export entry point.
   * - Validates Blob non-emptiness, MIME type, extension, and binary signature (sync if bytes given, else async).
   * - Initiates appropriate capability-based delivery directly without mounting a redundant
   *   post-export floating dialog over the conversion page.
   * - In Zalo / Messenger / restricted WebViews without file Web Share, preserves the Blob in memory
   *   and returns a non-blocking inline external-browser warning (`restrictedWebView: true`, `saveConfirmed: false`).
   */
  async exportDocument({
    blob,
    bytes = null,
    filename,
    format = null,
    title = null,
    locale = null,
    preferShare = false,
    showSheet = false,
    strictSignature = false,
    fallbackDownloadMgr = null,
    artifactKey = null,
    sourceFingerprint = null,
    retryProducer = null,
    onStatusChange = null
  } = {}) {
    const resolvedLocale = this._getLocale(locale);
    const record = this.prepareExport({
      blob,
      bytes,
      filename,
      format,
      title,
      artifactKey,
      sourceFingerprint,
      retryProducer
    });

    // Validate binary signature asynchronously only when not already verified synchronously via `bytes`
    if (!record.integrityChecked && (strictSignature || record.sizeBytes >= 32)) {
      const integrity = await verifyExportBlobIntegrity(record.blob, record.format);
      record.integrityChecked = true;
      record.integrityValid = integrity.valid;
      if (!integrity.valid) {
        this.revokeExport(record.id);
        if (artifactKey) this.artifactsByKey.delete(String(artifactKey));
        this._setStatus(EXPORT_STATUS.EXPORT_FAILED, null, DELIVERY_OUTCOMES.FAILED);
        const msg = getExportMessage('invalidSignature', resolvedLocale);
        onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg, {
          deliveryState: DELIVERY_STATES.FAILED,
          outcome: DELIVERY_OUTCOMES.FAILED
        });
        const err = new Error(msg);
        err.code = 'EXPORT_INVALID_SIGNATURE';
        throw err;
      }
    }

    const caps = detectExportCapabilities(this.env);
    const doc = this._getDoc();

    // Headless / Node.js unit-test environment compatibility (delegates to injected downloadMgr if provided)
    if (!doc || !doc.body) {
      if (fallbackDownloadMgr && typeof fallbackDownloadMgr.downloadBlob === 'function') {
        return this._deliverViaFallbackDownloadMgr(record, fallbackDownloadMgr, resolvedLocale, onStatusChange);
      }
      const base = this._finalizeDeliveryResult(record, {
        status: EXPORT_STATUS.EXPORT_READY,
        outcome: DELIVERY_OUTCOMES.FILE_PREPARED,
        method: 'headless_prepared',
        message: getExportMessage('ready', resolvedLocale)
      }, { onStatusChange });
      return {
        ...base,
        filename: record.filename,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes
      };
    }

    const gestureConfirmedActive = caps.hasUserActivation === true;
    const gestureExpired = caps.hasUserActivation === false;
    const canShare = Boolean(record.file && caps.canShareFile(record.file));

    // Dismiss any lingering floating sheet without killing in-flight URLs
    if (!showSheet) {
      this.dismissExportSheet({ deferUrlRevocation: true });
    }

    let delivery = null;
    if (caps.isInAppWebView) {
      // Embedded browsers (Zalo, Messenger, etc.): try Web Share ONLY if capability-confirmed & gesture active;
      // otherwise surface honest inline warning without pretending anchor.click() saved the file.
      if (canShare && !gestureExpired) {
        delivery = await this.deliverPreparedExport(record, {
          locale: resolvedLocale,
          preferShare: true,
          userInitiated: true,
          fallbackToDownloadOnShareError: false,
          onStatusChange
        });
        if (delivery.status === EXPORT_STATUS.EXPORT_READY || delivery.status === EXPORT_STATUS.EXPORT_FAILED) {
          delivery = this._buildRestrictedWebViewWarning(record, caps, resolvedLocale, { onStatusChange });
        }
      } else {
        delivery = this._buildRestrictedWebViewWarning(record, caps, resolvedLocale, { onStatusChange });
      }
    } else if (caps.isIOS) {
      if ((preferShare || gestureConfirmedActive) && canShare) {
        delivery = await this.deliverPreparedExport(record, {
          locale: resolvedLocale,
          preferShare: true,
          userInitiated: true,
          fallbackToDownloadOnShareError: caps.isSafari && !caps.isStandalonePwa,
          onStatusChange
        });
      } else if (caps.isSafari && !caps.isStandalonePwa && caps.supportsAnchorDownload) {
        // iOS Safari 15+ supports native <a download> Download Manager directly
        delivery = await this.deliverPreparedExport(record, {
          locale: resolvedLocale,
          preferShare: false,
          userInitiated: true,
          onStatusChange
        });
      } else {
        const msg = canShare
          ? getExportMessage('iosFilesGuidance', resolvedLocale)
          : getExportMessage('ready', resolvedLocale);
        delivery = this._finalizeDeliveryResult(record, {
          status: EXPORT_STATUS.EXPORT_READY,
          outcome: DELIVERY_OUTCOMES.FILE_PREPARED,
          method: 'ios_inline_ready',
          message: msg
        }, { onStatusChange });
      }
    } else {
      // Normal Android browsers (Chrome / Edge / Samsung / Firefox) & Desktop browsers:
      // initiate anchor download directly with non-blocking inline status and zero floating dialog.
      delivery = await this.deliverPreparedExport(record, {
        locale: resolvedLocale,
        preferShare: Boolean(preferShare && canShare && gestureConfirmedActive),
        userInitiated: true,
        fallbackToDownloadOnShareError: true,
        onStatusChange
      });
    }

    if (showSheet === true) {
      this.presentExportReadySheet(record, {
        locale: resolvedLocale,
        initialMessage: delivery.message,
        artifactKey,
        sourceFingerprint,
        retryProducer,
        onStatusChange
      });
    }

    return {
      status: delivery.status,
      deliveryState: delivery.deliveryState || record.deliveryState,
      outcome: delivery.outcome || record.outcome,
      method: delivery.method,
      saveConfirmed: Boolean(delivery.saveConfirmed),
      restrictedWebView: Boolean(delivery.restrictedWebView),
      embeddedApp: delivery.embeddedApp || null,
      requiresExternalBrowser: Boolean(delivery.requiresExternalBrowser),
      message: delivery.message,
      filename: record.filename,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      record
    };
  }

  /**
   * Wraps an asynchronous conversion + export producer with duplicate-tap prevention,
   * artifact reuse (when `sourceFingerprint` matches a valid prepared artifact),
   * automatic `retryProducer` registration, and guaranteed error surfacing.
   */
  async runExportTask(taskKey, asyncProducer, options = {}) {
    const key = String(taskKey || 'default_export');
    const locale = this._getLocale(options.locale);

    if (this.inFlightKeys.has(key)) {
      return {
        status: EXPORT_STATUS.EXPORT_PROCESSING,
        deliveryState: DELIVERY_STATES.PREPARING,
        outcome: DELIVERY_OUTCOMES.PREPARING,
        duplicateBlocked: true,
        saveConfirmed: false,
        message: getExportMessage('preparing', locale)
      };
    }

    this.registerRetryProducer(key, asyncProducer, options.sourceFingerprint ?? null);

    // Reuse existing valid artifact when requested and fingerprint matches
    if (options.reuseArtifact === true) {
      const existing = this.getReusableArtifact(key, options.sourceFingerprint ?? null);
      if (existing) {
        return this.deliverOrReuseArtifact({
          artifactKey: key,
          sourceFingerprint: options.sourceFingerprint ?? null,
          record: existing,
          locale,
          preferShare: options.preferShare ?? null,
          retryProducer: asyncProducer,
          fallbackDownloadMgr: options.fallbackDownloadMgr,
          onStatusChange: options.onStatusChange
        });
      }
    }

    this.inFlightKeys.add(key);
    this._setStatus(EXPORT_STATUS.EXPORT_PROCESSING, null, DELIVERY_OUTCOMES.PREPARING);
    options.onStatusChange?.(EXPORT_STATUS.EXPORT_PROCESSING, getExportMessage('preparing', locale), {
      deliveryState: DELIVERY_STATES.PREPARING,
      outcome: DELIVERY_OUTCOMES.PREPARING
    });

    try {
      const produced = await asyncProducer();
      if (!produced || !produced.blob) {
        const err = new Error(getExportMessage('emptyBlob', locale));
        err.code = 'EXPORT_INVALID_BLOB';
        throw err;
      }
      return await this.exportDocument({
        blob: produced.blob,
        bytes: produced.bytes || null,
        filename: produced.filename,
        format: produced.format || options.format || null,
        title: produced.title || produced.filename,
        locale,
        preferShare: options.preferShare,
        strictSignature: options.strictSignature,
        fallbackDownloadMgr: options.fallbackDownloadMgr,
        artifactKey: key,
        sourceFingerprint: options.sourceFingerprint ?? produced.sourceFingerprint ?? null,
        retryProducer: asyncProducer,
        onStatusChange: options.onStatusChange
      });
    } catch (err) {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED, null, DELIVERY_OUTCOMES.FAILED);
      const isMemoryErr = err instanceof RangeError || /memory|allocation|quota|too large/i.test(String(err?.message || ''));
      const msg = isMemoryErr
        ? getExportMessage('tooLarge', locale)
        : (err?.message || getExportMessage('failed', locale));
      options.onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg, {
        deliveryState: DELIVERY_STATES.FAILED,
        outcome: DELIVERY_OUTCOMES.FAILED
      });
      this._recordDiagnostic('task_failed', { taskKey: key, error: msg });
      throw err;
    } finally {
      this.inFlightKeys.delete(key);
    }
  }

  revokeExport(id) {
    const rec = this.activeExports.get(id);
    if (!rec) return false;
    const urlApi = this._getUrlApi();
    if (rec.objectUrl && !rec.revoked && urlApi && typeof urlApi.revokeObjectURL === 'function') {
      try { urlApi.revokeObjectURL(rec.objectUrl); } catch {}
    }
    rec.revoked = true;
    this.activeExports.delete(id);
    if (this.activeSheetExportId === id) {
      this.activeSheetExportId = null;
    }
    return true;
  }

  purgeExpiredUrls() {
    const now = Date.now();
    for (const [id, rec] of this.activeExports.entries()) {
      // Never auto-purge the record whose Export Sheet is actively mounted in the DOM
      if (id === this.activeSheetExportId) continue;
      const lastTouch = Math.max(rec.createdAt || 0, rec.lastDeliveryAt || 0);
      if (now - lastTouch > this.retentionMs) {
        this.revokeExport(id);
      }
    }
  }

  revokeAll() {
    const urlApi = this._getUrlApi();
    for (const [deferredUrl, timer] of this.deferredUrls.entries()) {
      clearTimeout(timer);
      if (urlApi && typeof urlApi.revokeObjectURL === 'function') {
        try { urlApi.revokeObjectURL(deferredUrl); } catch {}
      }
    }
    this.deferredUrls.clear();

    for (const id of Array.from(this.activeExports.keys())) {
      this.revokeExport(id);
    }
    this.artifactsByKey.clear();
    this.retryProducers.clear();
    this._setStatus(EXPORT_STATUS.EXPORT_IDLE);
  }
}

export const mobileExportManager = new MobileExportManager();
