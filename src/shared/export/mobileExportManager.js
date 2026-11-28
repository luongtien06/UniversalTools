/**
 * Universal Tools - Cross-Platform Mobile & Desktop Export Manager (WP-MOBILE-EXPORT-01)
 *
 * 100% browser-only client-side document export & delivery layer for Android Chrome,
 * iOS Safari, installed PWAs, and desktop browsers. Zero external dependencies.
 * Preserves all 8 M1 Core Services untouched (does NOT modify src/core/DownloadManager.js).
 *
 * Solves:
 *  - Expired browser user activation after async DOCX / XLSX / PDF conversion
 *  - Hidden `<a style="display:none">` + synchronous DOM removal ignored on iOS Safari / WebKit
 *  - Missing native Web Share API (`navigator.share` / `navigator.canShare({ files })`) support
 *  - Silent export failures with zero user-visible feedback or duplicate-tap protection
 *  - Safe Object URL lifecycle with explicit cleanup and no premature revocation
 */

export const EXPORT_MIME_TYPES = Object.freeze({
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  txt: 'text/plain;charset=utf-8'
});

export const EXPORT_STATUS = Object.freeze({
  EXPORT_PREPARING: 'EXPORT_PREPARING',
  EXPORT_READY: 'EXPORT_READY',
  EXPORT_DOWNLOADING: 'EXPORT_DOWNLOADING',
  EXPORT_SHARING: 'EXPORT_SHARING',
  EXPORT_SAVED_OR_HANDED_OFF: 'EXPORT_SAVED_OR_HANDED_OFF',
  EXPORT_CANCELLED: 'EXPORT_CANCELLED',
  EXPORT_FAILED: 'EXPORT_FAILED'
});

export const EXPORT_MESSAGES = Object.freeze({
  vi: Object.freeze({
    preparing: 'Đang chuẩn bị tài liệu để xuất...',
    ready: 'Tài liệu đã sẵn sàng để tải xuống hoặc chia sẻ.',
    downloading: 'Đã bắt đầu tải tệp xuống trình duyệt.',
    sharing: 'Đang mở bảng chia sẻ hệ thống...',
    handedOff: 'Đã chuyển tệp sang bảng chia sẻ của thiết bị.',
    cancelled: 'Đã hủy thao tác xuất tệp.',
    failed: 'Không thể xuất tệp. Vui lòng thử lại.',
    emptyBlob: 'Tệp xuất rỗng hoặc không hợp lệ.',
    unsupported: 'Trình duyệt không hỗ trợ tải tự động; hãy chạm nút Tải xuống hoặc Chia sẻ bên dưới.',
    iosFilesGuidance: 'Trên iPhone/iPad: chạm "Chia sẻ / Lưu vào Tệp" rồi chọn "Lưu vào Tệp" (Save to Files).',
    tooLarge: 'Tệp quá lớn hoặc thiết bị không đủ bộ nhớ để hoàn tất xuất.',
    downloadBtn: 'Tải xuống tệp',
    shareBtn: 'Chia sẻ / Lưu vào Tệp',
    openBtn: 'Mở tệp',
    closeBtn: 'Đóng'
  }),
  en: Object.freeze({
    preparing: 'Preparing document for export...',
    ready: 'Document is ready to download or share.',
    downloading: 'File download initiated in browser.',
    sharing: 'Opening system share sheet...',
    handedOff: 'File handed off to device share sheet.',
    cancelled: 'Export cancelled by user.',
    failed: 'Unable to export file. Please try again.',
    emptyBlob: 'Exported file is empty or invalid.',
    unsupported: 'Automatic download is unavailable in this browser; tap Download or Share below.',
    iosFilesGuidance: 'On iPhone/iPad: tap "Share / Save to Files", then choose "Save to Files".',
    tooLarge: 'File is too large or device memory is insufficient to complete export.',
    downloadBtn: 'Download file',
    shareBtn: 'Share / Save to Files',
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
  const trimmed = String(rawName || '').trim();
  const baseOnly = trimmed
    ? trimmed.replace(/[\\/:*?"<>|]+/g, '_').replace(/\.[^/.]+$/, '').trim()
    : fallbackBase;
  const safeBase = baseOnly || fallbackBase;
  return ext ? `${safeBase}.${ext}` : safeBase;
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

  // Ensure Blob carries canonical MIME type without altering underlying bytes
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

    const win = this.env.window ?? (typeof window !== 'undefined' ? window : null);
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('beforeunload', () => this.revokeAll());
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
      revoked: false
    };

    this.activeExports.set(id, record);
    this.purgeExpiredUrls();
    return record;
  }

  /**
   * Triggers DOM-safe anchor download (avoids `display: none` and synchronous DOM removal
   * that cause silent failures on Mobile WebKit / iOS Safari).
   */
  _triggerAnchorDownload(record) {
    const doc = this._getDoc();
    if (!doc || typeof doc.createElement !== 'function' || !doc.body || !record.objectUrl) {
      return false;
    }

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
    }, 1000);

    return true;
  }

  /**
   * Attempts delivery of an already-prepared export record using capability detection.
   * Distinguishes download initiated, share handed off, user cancelled, and ready-for-tap fallback.
   */
  async deliverPreparedExport(record, options = {}) {
    if (!record || record.revoked) {
      throw new Error(getExportMessage('failed', this._getLocale(options.locale)));
    }

    const locale = this._getLocale(options.locale);
    const caps = detectExportCapabilities(this.env);
    const nav = this._getNav();
    const preferShare = Boolean(options.preferShare);
    const userInitiated = options.userInitiated !== false;

    // Strategy 1: Native Web Share Sheet (when explicitly requested or preferred on iOS with active gesture)
    if (preferShare && record.file && caps.canShareFile(record.file)) {
      record.status = EXPORT_STATUS.EXPORT_SHARING;
      options.onStatusChange?.(EXPORT_STATUS.EXPORT_SHARING, getExportMessage('sharing', locale));
      try {
        await nav.share({
          files: [record.file],
          title: record.title || record.filename
        });
        record.status = EXPORT_STATUS.EXPORT_SAVED_OR_HANDED_OFF;
        const msg = getExportMessage('handedOff', locale);
        options.onStatusChange?.(EXPORT_STATUS.EXPORT_SAVED_OR_HANDED_OFF, msg);
        return {
          status: EXPORT_STATUS.EXPORT_SAVED_OR_HANDED_OFF,
          method: 'web_share',
          message: msg,
          record
        };
      } catch (err) {
        if (err?.name === 'AbortError') {
          record.status = EXPORT_STATUS.EXPORT_CANCELLED;
          const msg = getExportMessage('cancelled', locale);
          options.onStatusChange?.(EXPORT_STATUS.EXPORT_CANCELLED, msg);
          return {
            status: EXPORT_STATUS.EXPORT_CANCELLED,
            method: 'web_share',
            message: msg,
            record
          };
        }
        // NotAllowedError (expired user gesture) or transient share error -> fall back cleanly
        if (err?.name === 'NotAllowedError') {
          record.status = EXPORT_STATUS.EXPORT_READY;
          const msg = getExportMessage('unsupported', locale);
          options.onStatusChange?.(EXPORT_STATUS.EXPORT_READY, msg);
          return {
            status: EXPORT_STATUS.EXPORT_READY,
            method: 'user_action_required',
            message: msg,
            record
          };
        }
      }
    }

    // Strategy 2: Anchor download (Desktop & Android Chrome & fallback)
    if (caps.supportsAnchorDownload && (!caps.isIOS || userInitiated)) {
      const ok = this._triggerAnchorDownload(record);
      if (ok) {
        record.status = EXPORT_STATUS.EXPORT_DOWNLOADING;
        const msg = getExportMessage('downloading', locale);
        options.onStatusChange?.(EXPORT_STATUS.EXPORT_DOWNLOADING, msg);
        return {
          status: EXPORT_STATUS.EXPORT_DOWNLOADING,
          method: 'anchor_download',
          message: msg,
          record
        };
      }
    }

    // Strategy 3: Explicit Ready / Manual Action fallback (never fails silently)
    record.status = EXPORT_STATUS.EXPORT_READY;
    const msg = caps.isIOS
      ? getExportMessage('iosFilesGuidance', locale)
      : getExportMessage('unsupported', locale);
    options.onStatusChange?.(EXPORT_STATUS.EXPORT_READY, msg);
    return {
      status: EXPORT_STATUS.EXPORT_READY,
      method: 'ready_sheet_fallback',
      message: msg,
      record
    };
  }

  /**
   * Renders an accessible, Dark/Light-mode-compatible bottom Export Ready sheet in the DOM
   * so mobile users (Android Chrome, iOS Safari, Installed PWA) always receive immediate
   * visible feedback and fresh-user-gesture Download + Share / Save to Files controls.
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

    // Fresh-gesture Download button
    const dlBtn = doc.createElement('button');
    dlBtn.type = 'button';
    dlBtn.id = 'ut-mobile-export-download-btn';
    dlBtn.className = 'btn btn-primary';
    dlBtn.style.cssText = 'padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;';
    dlBtn.textContent = getExportMessage('downloadBtn', locale);
    dlBtn.addEventListener('click', async () => {
      const res = await this.deliverPreparedExport(record, {
        locale,
        preferShare: false,
        userInitiated: true
      });
      statusEl.textContent = res.message;
      options.onStatusChange?.(res.status, res.message);
    });
    actionsEl.appendChild(dlBtn);

    // Fresh-gesture Share / Save to Files button (when supported)
    if (canShare) {
      const shareBtn = doc.createElement('button');
      shareBtn.type = 'button';
      shareBtn.id = 'ut-mobile-export-share-btn';
      shareBtn.className = 'btn btn-secondary';
      shareBtn.style.cssText = 'padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:600;';
      shareBtn.textContent = getExportMessage('shareBtn', locale);
      shareBtn.addEventListener('click', async () => {
        const res = await this.deliverPreparedExport(record, {
          locale,
          preferShare: true,
          userInitiated: true
        });
        statusEl.textContent = res.message;
        options.onStatusChange?.(res.status, res.message);
      });
      actionsEl.appendChild(shareBtn);
    }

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
   * - In non-DOM/mocked Node test environments: delegates to fallbackDownloadMgr when supplied.
   * - On desktop browsers: initiates anchor download immediately.
   * - On mobile browsers (Android Chrome / iOS Safari / PWA) or when user activation expired:
   *   always presents the visible Export Ready Sheet with fresh-gesture Download + Share actions
   *   so tapping Export NEVER produces a silent no-response.
   */
  async exportDocument({
    blob,
    filename,
    format = null,
    title = null,
    locale = null,
    preferShare = false,
    fallbackDownloadMgr = null,
    onStatusChange = null
  } = {}) {
    const resolvedLocale = this._getLocale(locale);
    const record = this.prepareExport({ blob, filename, format, title });
    const caps = detectExportCapabilities(this.env);
    const doc = this._getDoc();

    // Headless / Node.js unit-test environment compatibility (delegates to injected downloadMgr if provided)
    if (!doc || !doc.body) {
      if (fallbackDownloadMgr && typeof fallbackDownloadMgr.downloadBlob === 'function') {
        const ok = fallbackDownloadMgr.downloadBlob(record.blob, record.filename);
        if (!ok) {
          record.status = EXPORT_STATUS.EXPORT_FAILED;
          const err = new Error(getExportMessage('failed', resolvedLocale));
          err.code = 'EXPORT_DELIVERY_FAILED';
          throw err;
        }
        record.status = EXPORT_STATUS.EXPORT_DOWNLOADING;
        const msg = getExportMessage('downloading', resolvedLocale);
        onStatusChange?.(EXPORT_STATUS.EXPORT_DOWNLOADING, msg);
        return {
          status: EXPORT_STATUS.EXPORT_DOWNLOADING,
          method: 'fallback_download_manager',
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
        message: msg,
        filename: record.filename,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        record
      };
    }

    // Mobile / iOS / Standalone PWA / Expired User Activation:
    // Always surface the visible Export Ready Sheet; on Android Chrome with active gesture,
    // also trigger immediate anchor download so standard downloads start right away.
    const gestureExpired = caps.hasUserActivation === false;
    const needsSheet = caps.isMobile || caps.isIOS || caps.isStandalonePwa || gestureExpired || preferShare;

    let delivery = null;
    if (caps.isIOS) {
      // On iOS Safari / iOS PWA: if gesture is still active and file share is supported,
      // attempt native share sheet; always keep Export Ready Sheet visible for Save to Files / retry.
      if (!gestureExpired && record.file && caps.canShareFile(record.file)) {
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
          message: getExportMessage('iosFilesGuidance', resolvedLocale),
          record
        };
        onStatusChange?.(EXPORT_STATUS.EXPORT_READY, delivery.message);
      }
      this.presentExportReadySheet(record, {
        locale: resolvedLocale,
        initialMessage: delivery.message,
        onStatusChange
      });
    } else if (caps.isAndroid || caps.isMobile || caps.isStandalonePwa || gestureExpired) {
      if (!gestureExpired && !preferShare) {
        delivery = await this.deliverPreparedExport(record, {
          locale: resolvedLocale,
          preferShare: false,
          userInitiated: true,
          onStatusChange
        });
      } else {
        delivery = {
          status: EXPORT_STATUS.EXPORT_READY,
          method: 'mobile_ready_sheet',
          message: getExportMessage('ready', resolvedLocale),
          record
        };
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
      message: delivery.message,
      filename: record.filename,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      record
    };
  }

  /**
   * Wraps an asynchronous conversion + export producer with duplicate-tap prevention,
   * immediate EXPORT_PREPARING status, and guaranteed error surfacing (zero silent rejections).
   */
  async runExportTask(taskKey, asyncProducer, options = {}) {
    const key = String(taskKey || 'default_export');
    const locale = this._getLocale(options.locale);
    if (this.inFlightKeys.has(key)) {
      return {
        status: EXPORT_STATUS.EXPORT_PREPARING,
        duplicateBlocked: true,
        message: getExportMessage('preparing', locale)
      };
    }

    this.inFlightKeys.add(key);
    options.onStatusChange?.(EXPORT_STATUS.EXPORT_PREPARING, getExportMessage('preparing', locale));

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
        fallbackDownloadMgr: options.fallbackDownloadMgr,
        onStatusChange: options.onStatusChange
      });
    } catch (err) {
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
  }
}

export const mobileExportManager = new MobileExportManager();
