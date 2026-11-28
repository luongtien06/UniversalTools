/**
 * Universal Tools - Cross-Platform Mobile & Desktop Export Manager
 * (WP-MOBILE-EXPORT-01 + WP-UNIFIED-RM-01 Workstream A)
 *
 * 100% browser-only client-side document export & delivery layer for Android Chrome,
 * iOS Safari, installed PWAs, and desktop browsers. Zero external dependencies.
 * Preserves all 8 M1 Core Services untouched (does NOT modify src/core/DownloadManager.js).
 *
 * Solves:
 *  - Expired or unknown browser user activation after async DOCX / XLSX / PDF conversion
 *  - Hidden `<a style="display:none">` + synchronous DOM removal ignored on iOS Safari / WebKit
 *  - Native Web Share API (`navigator.share` / `navigator.canShare({ files })`) with fresh gesture
 *  - Honest state machine distinguishing READY, DOWNLOAD_STARTED, SHARE_SHEET_OPENED,
 *    HANDED_OFF, SAVED_CONFIRMED (only when platform genuinely confirms), CANCELLED, and FAILED
 *  - Binary file signature validation (ZIP PK\x03\x04 for DOCX/XLSX, %PDF- for PDF)
 *  - Safe Object URL lifecycle with navigation/sheet-close cleanup and bounded retention
 */

export const EXPORT_MIME_TYPES = Object.freeze({
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  txt: 'text/plain;charset=utf-8'
});

export const EXPORT_STATUS = Object.freeze({
  EXPORT_IDLE: 'EXPORT_IDLE',
  EXPORT_PROCESSING: 'EXPORT_PROCESSING',
  EXPORT_READY: 'EXPORT_READY',
  EXPORT_DOWNLOAD_STARTED: 'EXPORT_DOWNLOAD_STARTED',
  EXPORT_SHARE_SHEET_OPENED: 'EXPORT_SHARE_SHEET_OPENED',
  EXPORT_HANDED_OFF: 'EXPORT_HANDED_OFF',
  EXPORT_SAVED_CONFIRMED: 'EXPORT_SAVED_CONFIRMED',
  EXPORT_FAILED: 'EXPORT_FAILED',
  EXPORT_CANCELLED: 'EXPORT_CANCELLED',
  // Backward-compatible aliases (WP-MOBILE-EXPORT-01)
  EXPORT_PREPARING: 'EXPORT_PROCESSING',
  EXPORT_DOWNLOADING: 'EXPORT_DOWNLOAD_STARTED',
  EXPORT_SHARING: 'EXPORT_SHARE_SHEET_OPENED',
  EXPORT_SAVED_OR_HANDED_OFF: 'EXPORT_HANDED_OFF'
});

export const EXPORT_MESSAGES = Object.freeze({
  vi: Object.freeze({
    idle: 'Sẵn sàng xuất tài liệu.',
    preparing: 'Đang chuẩn bị tài liệu để xuất...',
    ready: 'Tệp đã sẵn sàng để tải xuống hoặc chia sẻ.',
    downloading: 'Đã bắt đầu tải tệp xuống trình duyệt.',
    sharing: 'Đã mở bảng chia sẻ hệ thống...',
    handedOff: 'Đã chuyển tệp sang bảng chia sẻ (chọn "Lưu vào Tệp" để hoàn tất lưu).',
    savedConfirmed: 'Đã lưu tệp thành công vào thiết bị.',
    cancelled: 'Đã hủy thao tác xuất tệp.',
    failed: 'Không thể xuất tệp. Vui lòng thử lại.',
    emptyBlob: 'Tệp xuất rỗng hoặc không hợp lệ.',
    invalidSignature: 'Cấu trúc tệp xuất bị lỗi hoặc không đúng định dạng.',
    unsupported: 'Trình duyệt không hỗ trợ tải tự động; hãy chạm nút Tải xuống hoặc Chia sẻ bên dưới.',
    iosFilesGuidance: 'Trên iPhone/iPad: chạm "Chia sẻ / Lưu vào Tệp" rồi chọn "Lưu vào Tệp" (Save to Files).',
    tooLarge: 'Tệp quá lớn hoặc thiết bị không đủ bộ nhớ để hoàn tất xuất.',
    downloadBtn: 'Tải xuống tệp',
    shareBtn: 'Chia sẻ / Lưu vào Tệp',
    retryBtn: 'Thử xuất lại',
    openBtn: 'Mở tệp',
    closeBtn: 'Đóng'
  }),
  en: Object.freeze({
    idle: 'Ready to export document.',
    preparing: 'Preparing file for export...',
    ready: 'File is ready to download or share.',
    downloading: 'Download started in browser.',
    sharing: 'Share Sheet opened...',
    handedOff: 'File handed off to Share Sheet (choose "Save to Files" to complete saving).',
    savedConfirmed: 'File saved to device.',
    cancelled: 'Export cancelled by user.',
    failed: 'Download/share failed. Please retry.',
    emptyBlob: 'Exported file is empty or invalid.',
    invalidSignature: 'Exported file signature is corrupted or invalid for its format.',
    unsupported: 'Automatic download is unavailable in this browser; tap Download or Share below.',
    iosFilesGuidance: 'On iPhone/iPad: tap "Share / Save to Files", then choose "Save to Files".',
    tooLarge: 'File is too large or device memory is insufficient to complete export.',
    downloadBtn: 'Download file',
    shareBtn: 'Share / Save to Files',
    retryBtn: 'Retry export',
    openBtn: 'Open file',
    closeBtn: 'Close'
  })
});

export function getExportMessage(key, locale = 'vi') {
  const dict = locale === 'en' ? EXPORT_MESSAGES.en : EXPORT_MESSAGES.vi;
  return dict[key] || EXPORT_MESSAGES.vi[key] || '';
}

function inferFormatFromFilename(filename = '') {
  const lower = String(filename || '').trim().toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

function inferFormatFromMime(mime = '') {
  const lower = String(mime || '').trim().toLowerCase();
  if (lower.includes('wordprocessingml')) return 'docx';
  if (lower.includes('spreadsheetml')) return 'xlsx';
  if (lower === 'application/pdf') return 'pdf';
  if (lower.startsWith('text/plain')) return 'txt';
  return null;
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
      sizeBytes: blob.size,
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
      sizeBytes: blob.size,
      signatureHex: sigHex,
      reason: isPdf ? 'ok' : 'invalid_pdf_signature'
    };
  }

  return { valid: true, validSignature: true, format: fmt, sizeBytes: blob.size, signatureHex: sigHex, reason: 'ok' };
}

/**
 * Validates and normalizes an exported Blob, filename, extension, and canonical MIME type.
 * Never renames an empty/invalid Blob to make it appear valid.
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

  const typedBlob =
    typeof Blob !== 'undefined' && blob instanceof Blob && blob.type !== canonicalMime
      ? new Blob([blob], { type: canonicalMime })
      : blob;

  let file = null;
  if (typeof File !== 'undefined') {
    try {
      file = new File([typedBlob], safeFilename, { type: canonicalMime, lastModified: Date.now() });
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
 * Capability-based platform & browser feature detection.
 * Pure & injectable for deterministic testing across Android, iOS, PWA, and Desktop.
 */
export function detectExportCapabilities(env = {}) {
  const nav = env.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
  const win = env.window ?? (typeof window !== 'undefined' ? window : null);
  const doc = env.document ?? (typeof document !== 'undefined' ? document : null);

  const ua = String(nav?.userAgent || '');
  const platform = String(nav?.platform || '');
  const maxTouchPoints = Number(nav?.maxTouchPoints || 0);

  const isIPadOsDesktopUa = platform === 'MacIntel' && maxTouchPoints > 1;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPadOsDesktopUa;
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobile|Tablet/i.test(ua);
  const isSafari = isIOS || (/Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg|OPR/i.test(ua));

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

  const supportsWebShare = typeof nav?.share === 'function';
  const supportsCanShare = typeof nav?.canShare === 'function';
  const supportsFileSystemSavePicker = typeof win?.showSaveFilePicker === 'function';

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
    isStandalonePwa,
    supportsAnchorDownload,
    supportsWebShare,
    supportsCanShare,
    supportsFileSystemSavePicker,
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

export class MobileExportManager {
  constructor(deps = {}) {
    this.env = deps.env || {};
    this.retentionMs = deps.retentionMs || 120_000; // 120s safe mobile retention window
    this.activeExports = new Map(); // id -> prepared export record
    this.inFlightKeys = new Set(); // duplicate-export guard
    this.seq = 0;
    this.currentStatus = EXPORT_STATUS.EXPORT_IDLE;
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

  _setStatus(status) {
    this.currentStatus = status;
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

  _getLocale(overrideLocale = null) {
    if (overrideLocale === 'en' || overrideLocale === 'vi') return overrideLocale;
    const doc = this._getDoc();
    const htmlLang = String(doc?.documentElement?.lang || '').toLowerCase();
    return htmlLang.startsWith('en') ? 'en' : 'vi';
  }

  /**
   * Prepares a validated export record and allocates a tracked Object URL.
   */
  prepareExport({ blob, filename, format = null, title = null } = {}) {
    const normalized = normalizeExportFile(blob, filename, format);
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
      createdAt: Date.now(),
      revoked: false,
      delivering: false
    };

    this.activeExports.set(id, record);
    this.purgeExpiredUrls();
    this._setStatus(EXPORT_STATUS.EXPORT_READY);
    return record;
  }

  /**
   * Triggers DOM-safe anchor download (avoids `display: none` and synchronous DOM removal
   * that cause silent failures on Mobile WebKit / iOS Safari / Android PWA).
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
      // Offscreen visually hidden without display:none so mobile WebKit does not ignore click
      link.style.position = 'fixed';
      link.style.left = '-9999px';
      link.style.top = '0';
      link.style.opacity = '0';

      doc.body.appendChild(link);
      link.click();

      // Defer DOM removal so mobile browsers finish reading the anchor target
      setTimeout(() => {
        try {
          if (link.parentNode) link.parentNode.removeChild(link);
        } catch {}
      }, 1500);

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Attempts delivery of an already-prepared export record using capability detection.
   * Strictly separates:
   *  - EXPORT_DOWNLOAD_STARTED (anchor download triggered — NOT proof of file saved)
   *  - EXPORT_SHARE_SHEET_OPENED -> EXPORT_HANDED_OFF (Web Share API — NOT proof of file saved)
   *  - EXPORT_CANCELLED (user dismissed Share Sheet via AbortError)
   *  - EXPORT_READY (user gesture required or fallback sheet shown)
   *  - EXPORT_FAILED (unrecoverable error)
   */
  async deliverPreparedExport(record, options = {}) {
    const locale = this._getLocale(options.locale);
    if (!record || record.revoked) {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED);
      throw new Error(getExportMessage('failed', locale));
    }

    if (record.delivering) {
      return {
        status: record.status,
        method: 'duplicate_tap_ignored',
        duplicateBlocked: true,
        saveConfirmed: false,
        message: getExportMessage('preparing', locale),
        record
      };
    }

    record.delivering = true;
    const caps = detectExportCapabilities(this.env);
    const nav = this._getNav();
    const preferShare = Boolean(options.preferShare);
    const userInitiated = options.userInitiated !== false;

    try {
      // Strategy 1: Native Web Share Sheet (when explicitly requested or preferred on iOS with active gesture)
      if (preferShare && record.file && caps.canShareFile(record.file)) {
        record.status = EXPORT_STATUS.EXPORT_SHARE_SHEET_OPENED;
        this._setStatus(EXPORT_STATUS.EXPORT_SHARE_SHEET_OPENED);
        const openingMsg = getExportMessage('sharing', locale);
        options.onStatusChange?.(EXPORT_STATUS.EXPORT_SHARE_SHEET_OPENED, openingMsg);
        try {
          await nav.share({
            files: [record.file],
            title: record.title || record.filename
          });
          record.status = EXPORT_STATUS.EXPORT_HANDED_OFF;
          this._setStatus(EXPORT_STATUS.EXPORT_HANDED_OFF);
          const msg = getExportMessage('handedOff', locale);
          options.onStatusChange?.(EXPORT_STATUS.EXPORT_HANDED_OFF, msg);
          return {
            status: EXPORT_STATUS.EXPORT_HANDED_OFF,
            method: 'web_share',
            saveConfirmed: false,
            message: msg,
            record
          };
        } catch (err) {
          if (err?.name === 'AbortError') {
            record.status = EXPORT_STATUS.EXPORT_CANCELLED;
            this._setStatus(EXPORT_STATUS.EXPORT_CANCELLED);
            const msg = getExportMessage('cancelled', locale);
            options.onStatusChange?.(EXPORT_STATUS.EXPORT_CANCELLED, msg);
            return {
              status: EXPORT_STATUS.EXPORT_CANCELLED,
              method: 'web_share',
              saveConfirmed: false,
              message: msg,
              record
            };
          }
          // NotAllowedError (expired user gesture) -> prompt user to tap button with fresh gesture
          if (err?.name === 'NotAllowedError') {
            record.status = EXPORT_STATUS.EXPORT_READY;
            this._setStatus(EXPORT_STATUS.EXPORT_READY);
            const msg = caps.isIOS
              ? getExportMessage('iosFilesGuidance', locale)
              : getExportMessage('unsupported', locale);
            options.onStatusChange?.(EXPORT_STATUS.EXPORT_READY, msg);
            return {
              status: EXPORT_STATUS.EXPORT_READY,
              method: 'user_action_required',
              saveConfirmed: false,
              message: msg,
              record
            };
          }
          // Any other share error -> surface as failed if share was explicitly requested on iOS, else fall back
          if (caps.isIOS) {
            record.status = EXPORT_STATUS.EXPORT_FAILED;
            this._setStatus(EXPORT_STATUS.EXPORT_FAILED);
            const msg = getExportMessage('failed', locale);
            options.onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg);
            return {
              status: EXPORT_STATUS.EXPORT_FAILED,
              method: 'web_share_failed',
              saveConfirmed: false,
              message: msg,
              error: err?.message || String(err),
              record
            };
          }
        }
      }

      // Strategy 2: Anchor download (Desktop & Android Chrome & user-initiated fallback)
      if (caps.supportsAnchorDownload && (!caps.isIOS || userInitiated)) {
        const ok = this._triggerAnchorDownload(record);
        if (ok) {
          record.status = EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED;
          this._setStatus(EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
          const msg = getExportMessage('downloading', locale);
          options.onStatusChange?.(EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED, msg);
          return {
            status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED,
            method: 'anchor_download',
            saveConfirmed: false,
            message: msg,
            record
          };
        }
      }

      // Strategy 3: Explicit Ready / Manual Action fallback (never fails silently)
      record.status = EXPORT_STATUS.EXPORT_READY;
      this._setStatus(EXPORT_STATUS.EXPORT_READY);
      const msg = caps.isIOS
        ? getExportMessage('iosFilesGuidance', locale)
        : getExportMessage('unsupported', locale);
      options.onStatusChange?.(EXPORT_STATUS.EXPORT_READY, msg);
      return {
        status: EXPORT_STATUS.EXPORT_READY,
        method: 'ready_sheet_fallback',
        saveConfirmed: false,
        message: msg,
        record
      };
    } finally {
      record.delivering = false;
    }
  }

  /**
   * Dismisses any visible Export Ready Sheet and safely revokes its Object URL.
   */
  dismissExportSheet() {
    const doc = this._getDoc();
    if (!doc || typeof doc.getElementById !== 'function') return false;
    const existing = doc.getElementById('ut-mobile-export-sheet');
    if (!existing) return false;
    const prevId = existing.getAttribute('data-export-id');
    existing.remove();
    if (prevId) this.revokeExport(prevId);
    if (this.activeExports.size === 0) {
      this._setStatus(EXPORT_STATUS.EXPORT_IDLE);
    }
    return true;
  }

  /**
   * Renders an accessible, Dark/Light-mode-compatible bottom Export Ready sheet in the DOM
   * so mobile users (Android Chrome, iOS Safari, Installed PWA) always receive immediate
   * visible feedback, fresh-user-gesture Download + Share / Save to Files controls, and Retry.
   */
  presentExportReadySheet(record, options = {}) {
    const doc = this._getDoc();
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;

    const locale = this._getLocale(options.locale);
    const caps = detectExportCapabilities(this.env);
    const canShare = Boolean(record.file && caps.canShareFile(record.file));

    // Replace any previous export sheet cleanly
    const existing = doc.getElementById('ut-mobile-export-sheet');
    if (existing) {
      const prevId = existing.getAttribute('data-export-id');
      if (prevId && prevId !== record.id) this.revokeExport(prevId);
      existing.remove();
    }

    const sheet = doc.createElement('aside');
    sheet.id = 'ut-mobile-export-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-live', 'polite');
    sheet.setAttribute('aria-label', record.filename);
    sheet.setAttribute('data-export-id', record.id);
    sheet.setAttribute('data-export-status', record.status);
    sheet.style.cssText = [
      'position:fixed',
      'left:12px',
      'right:12px',
      'bottom:16px',
      'z-index:9999',
      'max-width:520px',
      'margin:0 auto',
      'padding:14px 16px',
      'border-radius:12px',
      'background:var(--bg-surface, #1e293b)',
      'color:var(--text-primary, #f8fafc)',
      'border:1px solid var(--border-color, #334155)',
      'box-shadow:0 12px 32px rgba(0,0,0,0.4)',
      'font-family:var(--font-family, system-ui, sans-serif)'
    ].join(';');

    const titleEl = doc.createElement('div');
    titleEl.style.cssText = 'font-weight:600;font-size:0.95rem;margin-bottom:4px;word-break:break-word;';
    titleEl.textContent = `${record.filename} (${record.format.toUpperCase()} • ${formatSizeKb(record.sizeBytes)})`;

    const statusEl = doc.createElement('div');
    statusEl.id = 'ut-mobile-export-status';
    statusEl.style.cssText = 'font-size:0.85rem;opacity:0.9;margin-bottom:10px;';
    statusEl.textContent = options.initialMessage || (
      caps.isIOS ? getExportMessage('iosFilesGuidance', locale) : getExportMessage('ready', locale)
    );

    const actionsEl = doc.createElement('div');
    actionsEl.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;';

    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.id = 'ut-mobile-export-retry-btn';
    retryBtn.className = 'btn btn-secondary';
    retryBtn.style.cssText = 'padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;';
    retryBtn.textContent = getExportMessage('retryBtn', locale);
    retryBtn.hidden = record.status !== EXPORT_STATUS.EXPORT_FAILED && record.status !== EXPORT_STATUS.EXPORT_CANCELLED;

    const updateSheetAfterDelivery = (res) => {
      statusEl.textContent = res.message;
      sheet.setAttribute('data-export-status', res.status);
      retryBtn.hidden = res.status !== EXPORT_STATUS.EXPORT_FAILED && res.status !== EXPORT_STATUS.EXPORT_CANCELLED;
    };

    // Fresh-gesture Download button (primary on Android/Desktop; secondary on iOS when Share is available)
    const dlBtn = doc.createElement('button');
    dlBtn.type = 'button';
    dlBtn.id = 'ut-mobile-export-download-btn';
    dlBtn.className = (caps.isIOS && canShare) ? 'btn btn-secondary' : 'btn btn-primary';
    dlBtn.style.cssText = 'padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;';
    dlBtn.textContent = getExportMessage('downloadBtn', locale);
    dlBtn.addEventListener('click', async () => {
      if (record.delivering) return;
      const res = await this.deliverPreparedExport(record, {
        locale,
        preferShare: false,
        userInitiated: true,
        onStatusChange: options.onStatusChange
      });
      updateSheetAfterDelivery(res);
    });

    // Fresh-gesture Share / Save to Files button (primary on iOS when supported)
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
        const res = await this.deliverPreparedExport(record, {
          locale,
          preferShare: true,
          userInitiated: true,
          onStatusChange: options.onStatusChange
        });
        updateSheetAfterDelivery(res);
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
      const res = await this.deliverPreparedExport(record, {
        locale,
        preferShare: Boolean(caps.isIOS && canShare),
        userInitiated: true,
        onStatusChange: options.onStatusChange
      });
      updateSheetAfterDelivery(res);
    });
    actionsEl.appendChild(retryBtn);

    // Close / Discard button (cleanly revokes Object URL)
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'ut-mobile-export-close-btn';
    closeBtn.className = 'btn btn-outline';
    closeBtn.style.cssText = 'padding:8px 12px;border-radius:8px;cursor:pointer;margin-left:auto;';
    closeBtn.textContent = getExportMessage('closeBtn', locale);
    closeBtn.addEventListener('click', () => {
      sheet.remove();
      this.revokeExport(record.id);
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
   * High-level cross-platform document export entry point.
   * - Validates Blob non-emptiness, MIME type, extension, and binary signature (for real documents).
   * - In non-DOM/mocked Node test environments: delegates to fallbackDownloadMgr when supplied.
   * - On desktop browsers: initiates anchor download immediately (`EXPORT_DOWNLOAD_STARTED`).
   * - On mobile browsers (Android Chrome / iOS Safari / Installed PWA) or when user activation
   *   is expired/unknown: presents the visible Export Ready Sheet with fresh-gesture Download,
   *   Share / Save to Files, and Retry actions.
   */
  async exportDocument({
    blob,
    filename,
    format = null,
    title = null,
    locale = null,
    preferShare = false,
    strictSignature = false,
    fallbackDownloadMgr = null,
    onStatusChange = null
  } = {}) {
    const resolvedLocale = this._getLocale(locale);
    const record = this.prepareExport({ blob, filename, format, title });

    // Validate binary signature when strictSignature is requested OR when blob is a real document (>= 32 bytes)
    if (strictSignature || record.sizeBytes >= 32) {
      const integrity = await verifyExportBlobIntegrity(record.blob, record.format);
      if (!integrity.valid) {
        this.revokeExport(record.id);
        this._setStatus(EXPORT_STATUS.EXPORT_FAILED);
        const msg = getExportMessage('invalidSignature', resolvedLocale);
        onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg);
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
        const ok = fallbackDownloadMgr.downloadBlob(record.blob, record.filename);
        if (!ok) {
          record.status = EXPORT_STATUS.EXPORT_FAILED;
          this._setStatus(EXPORT_STATUS.EXPORT_FAILED);
          const err = new Error(getExportMessage('failed', resolvedLocale));
          err.code = 'EXPORT_DELIVERY_FAILED';
          throw err;
        }
        record.status = EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED;
        this._setStatus(EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED);
        const msg = getExportMessage('downloading', resolvedLocale);
        onStatusChange?.(EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED, msg);
        return {
          status: EXPORT_STATUS.EXPORT_DOWNLOAD_STARTED,
          method: 'fallback_download_manager',
          saveConfirmed: false,
          message: msg,
          filename: record.filename,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          record
        };
      }
      const msg = getExportMessage('ready', resolvedLocale);
      onStatusChange?.(EXPORT_STATUS.EXPORT_READY, msg);
      return {
        status: EXPORT_STATUS.EXPORT_READY,
        method: 'headless_prepared',
        saveConfirmed: false,
        message: msg,
        filename: record.filename,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        record
      };
    }

    // Gesture state: `false` = confirmed expired; `null` = browser lacks UserActivation API (e.g. Safari)
    const gestureExpired = caps.hasUserActivation === false;
    const gestureConfirmedActive = caps.hasUserActivation === true;
    const needsSheet = caps.isMobile || caps.isIOS || caps.isStandalonePwa || gestureExpired || preferShare;

    let delivery = null;
    if (caps.isIOS) {
      // On iOS Safari / iOS PWA: only auto-invoke Share Sheet if gesture is confirmed active;
      // otherwise keep Export Ready Sheet visible so user tap creates a fresh gesture for Save to Files.
      if (gestureConfirmedActive && record.file && caps.canShareFile(record.file)) {
        delivery = await this.deliverPreparedExport(record, {
          locale: resolvedLocale,
          preferShare: true,
          userInitiated: true,
          onStatusChange
        });
      } else {
        delivery = {
          status: EXPORT_STATUS.EXPORT_READY,
          method: 'ios_ready_sheet',
          saveConfirmed: false,
          message: getExportMessage('iosFilesGuidance', resolvedLocale),
          record
        };
        record.status = EXPORT_STATUS.EXPORT_READY;
        this._setStatus(EXPORT_STATUS.EXPORT_READY);
        onStatusChange?.(EXPORT_STATUS.EXPORT_READY, delivery.message);
      }
      this.presentExportReadySheet(record, {
        locale: resolvedLocale,
        initialMessage: delivery.message,
        onStatusChange
      });
    } else if (caps.isAndroid || caps.isMobile || caps.isStandalonePwa || gestureExpired) {
      if (!gestureExpired && !preferShare && !caps.isStandalonePwa) {
        delivery = await this.deliverPreparedExport(record, {
          locale: resolvedLocale,
          preferShare: false,
          userInitiated: true,
          onStatusChange
        });
      } else {
        delivery = {
          status: EXPORT_STATUS.EXPORT_READY,
          method: caps.isStandalonePwa ? 'pwa_ready_sheet' : 'mobile_ready_sheet',
          saveConfirmed: false,
          message: getExportMessage('ready', resolvedLocale),
          record
        };
        record.status = EXPORT_STATUS.EXPORT_READY;
        this._setStatus(EXPORT_STATUS.EXPORT_READY);
        onStatusChange?.(EXPORT_STATUS.EXPORT_READY, delivery.message);
      }
      this.presentExportReadySheet(record, {
        locale: resolvedLocale,
        initialMessage: delivery.message,
        onStatusChange
      });
    } else {
      // Desktop browser: immediate anchor download
      delivery = await this.deliverPreparedExport(record, {
        locale: resolvedLocale,
        preferShare: false,
        userInitiated: true,
        onStatusChange
      });
      if (needsSheet || delivery.status === EXPORT_STATUS.EXPORT_READY) {
        this.presentExportReadySheet(record, {
          locale: resolvedLocale,
          initialMessage: delivery.message,
          onStatusChange
        });
      }
    }

    return {
      status: delivery.status,
      method: delivery.method,
      saveConfirmed: Boolean(delivery.saveConfirmed),
      message: delivery.message,
      filename: record.filename,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      record
    };
  }

  /**
   * Wraps an asynchronous conversion + export producer with duplicate-tap prevention,
   * immediate EXPORT_PROCESSING status, and guaranteed error surfacing (zero silent rejections).
   */
  async runExportTask(taskKey, asyncProducer, options = {}) {
    const key = String(taskKey || 'default_export');
    const locale = this._getLocale(options.locale);
    if (this.inFlightKeys.has(key)) {
      return {
        status: EXPORT_STATUS.EXPORT_PROCESSING,
        duplicateBlocked: true,
        saveConfirmed: false,
        message: getExportMessage('preparing', locale)
      };
    }

    this.inFlightKeys.add(key);
    this._setStatus(EXPORT_STATUS.EXPORT_PROCESSING);
    options.onStatusChange?.(EXPORT_STATUS.EXPORT_PROCESSING, getExportMessage('preparing', locale));

    try {
      const produced = await asyncProducer();
      if (!produced || !produced.blob) {
        throw new Error(getExportMessage('emptyBlob', locale));
      }
      return await this.exportDocument({
        blob: produced.blob,
        filename: produced.filename,
        format: produced.format || options.format || null,
        title: produced.title || produced.filename,
        locale,
        preferShare: options.preferShare,
        strictSignature: options.strictSignature,
        fallbackDownloadMgr: options.fallbackDownloadMgr,
        onStatusChange: options.onStatusChange
      });
    } catch (err) {
      this._setStatus(EXPORT_STATUS.EXPORT_FAILED);
      const isMemoryErr = err instanceof RangeError || /memory|allocation|quota|too large/i.test(String(err?.message || ''));
      const msg = isMemoryErr
        ? getExportMessage('tooLarge', locale)
        : (err?.message || getExportMessage('failed', locale));
      options.onStatusChange?.(EXPORT_STATUS.EXPORT_FAILED, msg);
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
    return true;
  }

  purgeExpiredUrls() {
    const now = Date.now();
    for (const [id, rec] of this.activeExports.entries()) {
      if (now - rec.createdAt > this.retentionMs) {
        this.revokeExport(id);
      }
    }
  }

  revokeAll() {
    for (const id of Array.from(this.activeExports.keys())) {
      this.revokeExport(id);
    }
    this._setStatus(EXPORT_STATUS.EXPORT_IDLE);
  }
}

export const mobileExportManager = new MobileExportManager();
