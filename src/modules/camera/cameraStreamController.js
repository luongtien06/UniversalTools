/**
 * Universal Tools - F4 Camera Stream Controller (WP-F4-RM-01 Gate B)
 * Requests camera permission ONLY when user explicitly starts capture.
 * Enforces rear camera preference with graceful constraint fallback,
 * waits for real video stream readiness (readyState >= 2 & non-zero dimensions),
 * validates captured frames (MIME, size, dimensions, non-blank pixels),
 * and guarantees MediaStreamTrack.stop() cleanup.
 */

export const SUPPORTED_CAPTURE_MIME_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp'
]);

const HAVE_CURRENT_DATA = 2;
const DEFAULT_READY_TIMEOUT_MS = 6000;

/**
 * Checks whether an RGBA buffer represents a completely blank / unrendered frame
 * (all pixels transparent alpha === 0 or completely flat black 0,0,0).
 * Samples up to ~40,000 pixels for O(1) fast validation on high-res frames.
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @returns {{ isBlank: boolean, reason: string | null }}
 */
export function detectBlankRgbaFrame(rgba, width, height) {
  if (!rgba || rgba.length < width * height * 4) {
    return { isBlank: true, reason: 'EMPTY_RGBA_BUFFER' };
  }
  const totalPixels = width * height;
  const step = Math.max(1, Math.floor(Math.sqrt(totalPixels / 40000)));
  let nonZeroAlpha = 0;
  let nonBlackRgb = 0;

  for (let y = 0; y < height; y += step) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += step) {
      const p = rowOff + x * 4;
      const a = rgba[p + 3];
      if (a > 0) {
        nonZeroAlpha += 1;
        if (rgba[p] > 2 || rgba[p + 1] > 2 || rgba[p + 2] > 2) {
          nonBlackRgb += 1;
          // Early exit as soon as we confirm genuine non-blank pixel data
          if (nonZeroAlpha >= 4 && nonBlackRgb >= 4) {
            return { isBlank: false, reason: null };
          }
        }
      }
    }
  }

  if (nonZeroAlpha === 0) {
    return { isBlank: true, reason: 'ALL_TRANSPARENT' };
  }
  if (nonBlackRgb === 0) {
    return { isBlank: true, reason: 'ALL_BLACK' };
  }
  return { isBlank: false, reason: null };
}

/**
 * Validates a captured frame's dimensions, Blob size, MIME type, and RGBA pixel data.
 * Rejects empty, zero-dimension, unsupported-MIME, or blank frames with structured error codes.
 */
export function validateCapturedFrame({ blob, rgba = null, width, height, requireBlob = true } = {}) {
  const w = Number(width || 0);
  const h = Number(height || 0);

  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    const err = new Error('Khung hình chụp không hợp lệ (kích thước 0×0). Vui lòng đợi camera ổn định rồi chụp lại.');
    err.code = 'CAMERA_INVALID_DIMENSIONS';
    throw err;
  }

  if (requireBlob) {
    if (!blob || typeof blob.size !== 'number' || blob.size <= 0) {
      const err = new Error('Ảnh chụp bị rỗng (0 byte). Vui lòng thử chụp lại.');
      err.code = 'CAMERA_EMPTY_CAPTURE';
      throw err;
    }

    const mime = String(blob.type || '').toLowerCase();
    if (!SUPPORTED_CAPTURE_MIME_TYPES.includes(mime)) {
      const err = new Error(`Định dạng ảnh chụp không được hỗ trợ (${mime || 'unknown'}). Chỉ hỗ trợ PNG, JPEG, WEBP.`);
      err.code = 'CAMERA_INVALID_MIME';
      throw err;
    }
  }

  if (rgba) {
    if (rgba.length < w * h * 4) {
      const err = new Error('Dữ liệu điểm ảnh của khung hình không đầy đủ.');
      err.code = 'CAMERA_EMPTY_CAPTURE';
      throw err;
    }
    const blankCheck = detectBlankRgbaFrame(rgba, w, h);
    if (blankCheck.isBlank) {
      const err = new Error('Khung hình chụp bị trống hoặc đen hoàn toàn. Vui lòng kiểm tra camera và chụp lại.');
      err.code = 'CAMERA_BLANK_CAPTURE';
      err.reason = blankCheck.reason;
      throw err;
    }
  }

  return {
    valid: true,
    width: w,
    height: h,
    sizeBytes: blob?.size || 0,
    mimeType: blob?.type ? String(blob.type).toLowerCase() : null
  };
}

export class CameraStreamController {
  constructor(deps = {}) {
    this.mediaDevices = deps.mediaDevices || (typeof navigator !== 'undefined' ? navigator.mediaDevices : null);
    this.createCanvas = deps.createCanvas || (typeof document !== 'undefined' ? () => document.createElement('canvas') : null);
    this.readyTimeoutMs = typeof deps.readyTimeoutMs === 'number' ? deps.readyTimeoutMs : DEFAULT_READY_TIMEOUT_MS;
    this.onStreamStopped = typeof deps.onStreamStopped === 'function' ? deps.onStreamStopped : null;
    this.stream = null;
    this.videoEl = null;
    this.ready = false;
    this.visibilityHandler = null;
  }

  /**
   * Checks whether live getUserMedia camera streaming is supported.
   */
  isLiveCameraSupported() {
    return Boolean(this.mediaDevices && typeof this.mediaDevices.getUserMedia === 'function');
  }

  /**
   * Waits until an HTMLVideoElement has decoded at least one video frame
   * (readyState >= HAVE_CURRENT_DATA and videoWidth > 0 && videoHeight > 0).
   * @param {HTMLVideoElement} videoEl
   * @param {number} timeoutMs
   */
  async _waitForVideoReady(videoEl, timeoutMs = this.readyTimeoutMs) {
    if (!videoEl) return { width: 0, height: 0 };

    const checkNow = () => {
      const w = Number(videoEl.videoWidth || 0);
      const h = Number(videoEl.videoHeight || 0);
      const rs = typeof videoEl.readyState === 'number' ? videoEl.readyState : HAVE_CURRENT_DATA;
      return w > 0 && h > 0 && rs >= HAVE_CURRENT_DATA;
    };

    if (checkNow()) {
      return { width: Number(videoEl.videoWidth), height: Number(videoEl.videoHeight) };
    }

    // If videoEl is a lightweight mock without event listeners, fail immediately on 0x0
    if (typeof videoEl.addEventListener !== 'function') {
      const err = new Error('Luồng video camera chưa sẵn sàng (kích thước 0×0).');
      err.code = 'CAMERA_VIDEO_NOT_READY';
      throw err;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const events = ['loadedmetadata', 'loadeddata', 'canplay', 'playing', 'resize'];

      const cleanup = () => {
        clearTimeout(timer);
        clearInterval(poller);
        for (const ev of events) {
          try { videoEl.removeEventListener?.(ev, onCheck); } catch {}
        }
      };

      const onCheck = () => {
        if (settled) return;
        if (!this.stream) {
          settled = true;
          cleanup();
          const err = new Error('Camera đã dừng trước khi luồng video sẵn sàng.');
          err.code = 'CAMERA_NOT_ACTIVE';
          reject(err);
          return;
        }
        if (checkNow()) {
          settled = true;
          cleanup();
          resolve({ width: Number(videoEl.videoWidth), height: Number(videoEl.videoHeight) });
        }
      };

      for (const ev of events) {
        videoEl.addEventListener(ev, onCheck);
      }

      const poller = setInterval(onCheck, 50);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        const err = new Error('Luồng video camera không sẵn sàng sau thời gian chờ (kích thước 0×0).');
        err.code = 'CAMERA_VIDEO_NOT_READY';
        reject(err);
      }, Math.max(100, timeoutMs));
    });
  }

  /**
   * Starts rear camera stream ONLY upon explicit user action.
   * Waits for real video readiness before resolving.
   * @param {HTMLVideoElement|null} videoEl
   * @returns {Promise<{ active: boolean, ready: boolean, width: number, height: number }>}
   */
  async start(videoEl) {
    this.stop();

    if (!this.isLiveCameraSupported()) {
      const err = new Error('Trình duyệt không hỗ trợ camera trực tiếp. Vui lòng dùng nút chụp/chọn ảnh từ thiết bị.');
      err.code = 'CAMERA_UNSUPPORTED';
      throw err;
    }

    try {
      let stream;
      try {
        stream = await this.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920, max: 3840 },
            height: { ideal: 1080, max: 2160 }
          },
          audio: false
        });
      } catch (constraintErr) {
        if (constraintErr?.name === 'OverconstrainedError' || constraintErr?.name === 'ConstraintNotSatisfiedError') {
          stream = await this.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw constraintErr;
        }
      }

      this.stream = stream;
      this.videoEl = videoEl || null;
      this.ready = false;

      let resolvedWidth = 0;
      let resolvedHeight = 0;

      if (this.videoEl) {
        this.videoEl.setAttribute?.('playsinline', '');
        this.videoEl.setAttribute?.('muted', '');
        this.videoEl.muted = true;
        this.videoEl.srcObject = stream;
        if (typeof this.videoEl.play === 'function') {
          await this.videoEl.play();
        }
        const dims = await this._waitForVideoReady(this.videoEl, this.readyTimeoutMs);
        resolvedWidth = dims.width;
        resolvedHeight = dims.height;
      } else {
        const track = stream.getVideoTracks?.()[0];
        const settings = track?.getSettings?.() || {};
        resolvedWidth = Number(settings.width || 0);
        resolvedHeight = Number(settings.height || 0);
      }

      if (typeof document !== 'undefined') {
        this.visibilityHandler = () => {
          if (document.hidden) this.stop();
        };
        document.addEventListener('visibilitychange', this.visibilityHandler);
      }

      this.ready = true;
      return {
        active: true,
        ready: true,
        width: resolvedWidth,
        height: resolvedHeight
      };
    } catch (err) {
      this.stop();
      if (err?.code === 'CAMERA_VIDEO_NOT_READY' || err?.code === 'CAMERA_NOT_ACTIVE') {
        throw err;
      }
      const name = err?.name || '';
      const wrapped = new Error(
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'Quyền truy cập camera bị từ chối. Vui lòng cấp quyền hoặc chọn ảnh chụp từ thiết bị.'
          : (name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'Không tìm thấy thiết bị camera. Vui lòng chọn ảnh từ thiết bị.'
            : `Không thể khởi động camera: ${err?.message || err}`)
      );
      wrapped.code = (name === 'NotAllowedError' || name === 'PermissionDeniedError')
        ? 'CAMERA_PERMISSION_DENIED'
        : (name === 'NotFoundError' || name === 'DevicesNotFoundError'
          ? 'CAMERA_NOT_FOUND'
          : 'CAMERA_START_FAILED');
      throw wrapped;
    }
  }

  /**
   * Captures the actual current video frame into a validated PNG Blob + RGBA ImageData,
   * strictly rejecting unready video, zero dimensions, blank frames, or empty Blobs.
   * Disposes temporary canvas immediately in finally.
   */
  async captureFrame(options = {}) {
    if (!this.stream || !this.videoEl) {
      const err = new Error('Camera chưa hoạt động. Vui lòng mở camera trước khi chụp.');
      err.code = 'CAMERA_NOT_ACTIVE';
      throw err;
    }

    if (typeof this.videoEl.readyState === 'number' && this.videoEl.readyState < HAVE_CURRENT_DATA) {
      const err = new Error('Luồng video chưa có dữ liệu khung hình. Vui lòng đợi camera ổn định rồi chụp lại.');
      err.code = 'CAMERA_VIDEO_NOT_READY';
      throw err;
    }

    const w = Number(this.videoEl.videoWidth || 0);
    const h = Number(this.videoEl.videoHeight || 0);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      const err = new Error('Kích thước khung hình video không hợp lệ (0×0). Không thể chụp ảnh.');
      err.code = 'CAMERA_INVALID_DIMENSIONS';
      throw err;
    }

    const canvasFactory = this.createCanvas || (typeof document !== 'undefined' ? () => document.createElement('canvas') : null);
    if (typeof canvasFactory !== 'function') {
      const err = new Error('Môi trường hiện tại không hỗ trợ Canvas để chụp khung hình.');
      err.code = 'CAMERA_UNSUPPORTED';
      throw err;
    }

    const mimeType = SUPPORTED_CAPTURE_MIME_TYPES.includes(options.mimeType)
      ? options.mimeType
      : 'image/png';
    const quality = mimeType === 'image/png' ? undefined : (options.quality ?? 0.94);

    const canvas = canvasFactory();
    canvas.width = w;
    canvas.height = h;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        const err = new Error('Không thể khởi tạo ngữ cảnh 2D Canvas để chụp khung hình.');
        err.code = 'CAMERA_CAPTURE_FAILED';
        throw err;
      }
      ctx.drawImage(this.videoEl, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);

      const blob = await new Promise((resolve, reject) => {
        if (typeof canvas.toBlob !== 'function') {
          reject(new Error('Trình duyệt không hỗ trợ canvas.toBlob'));
          return;
        }
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Không thể tạo tệp ảnh từ khung hình camera.'))),
          mimeType,
          quality
        );
      });

      const validation = validateCapturedFrame({
        blob,
        rgba: imgData.data,
        width: w,
        height: h,
        requireBlob: true
      });

      return {
        blob,
        rgba: imgData.data,
        width: validation.width,
        height: validation.height,
        mimeType: validation.mimeType,
        sizeBytes: validation.sizeBytes,
        capturedAt: Date.now()
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  /**
   * Stops every active MediaStreamTrack and detaches video element (idempotent).
   */
  stop() {
    const wasActive = Boolean(this.stream);
    this.ready = false;

    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.stream) {
      const tracks = typeof this.stream.getTracks === 'function' ? this.stream.getTracks() : [];
      for (const track of tracks) {
        try { track.stop(); } catch {}
      }
      this.stream = null;
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause?.();
        this.videoEl.srcObject = null;
      } catch {}
      this.videoEl = null;
    }

    if (wasActive && this.onStreamStopped) {
      try { this.onStreamStopped(); } catch {}
    }
  }

  isActive() {
    return Boolean(this.stream);
  }

  isReady() {
    if (!this.stream || !this.ready) return false;
    if (!this.videoEl) return true;
    const w = Number(this.videoEl.videoWidth || 0);
    const h = Number(this.videoEl.videoHeight || 0);
    const rs = typeof this.videoEl.readyState === 'number' ? this.videoEl.readyState : HAVE_CURRENT_DATA;
    return w > 0 && h > 0 && rs >= HAVE_CURRENT_DATA;
  }
}
