/**
 * Universal Tools - OCR Error Categories & Normalization (WP-2.3.4 Gate 2B)
 * Bridges OCR engine errors into Core ErrorHandler without leaking
 * filesystem paths, usernames, raw binaries, or vendor stack traces.
 */

import { errorHandler } from '../../../core/ErrorHandler.js';

export const OCR_ERROR_CODES = Object.freeze({
  OCR_ASSET_MISSING: 'OCR_ASSET_MISSING',
  OCR_ASSET_HASH_MISMATCH: 'OCR_ASSET_HASH_MISMATCH',
  OCR_ASSET_CORRUPTED: 'OCR_ASSET_CORRUPTED',
  OCR_ASSET_OFFLINE_UNAVAILABLE: 'OCR_ASSET_OFFLINE_UNAVAILABLE',
  OCR_WORKER_INIT_FAILED: 'OCR_WORKER_INIT_FAILED',
  OCR_LANGUAGE_LOAD_FAILED: 'OCR_LANGUAGE_LOAD_FAILED',
  OCR_INPUT_UNSUPPORTED: 'OCR_INPUT_UNSUPPORTED',
  OCR_INPUT_TOO_LARGE: 'OCR_INPUT_TOO_LARGE',
  OCR_QUEUE_FULL: 'OCR_QUEUE_FULL',
  OCR_TASK_CANCELLED: 'OCR_TASK_CANCELLED',
  OCR_RECOGNITION_FAILED: 'OCR_RECOGNITION_FAILED'
});

const USER_MESSAGES = Object.freeze({
  [OCR_ERROR_CODES.OCR_ASSET_MISSING]: 'Thiếu tài nguyên OCR cục bộ bắt buộc.',
  [OCR_ERROR_CODES.OCR_ASSET_HASH_MISMATCH]: 'Mã kiểm tra toàn vẹn SHA-256 của tài nguyên OCR không khớp.',
  [OCR_ERROR_CODES.OCR_ASSET_CORRUPTED]: 'Tài nguyên hoặc mô hình ngôn ngữ OCR bị hỏng.',
  [OCR_ERROR_CODES.OCR_ASSET_OFFLINE_UNAVAILABLE]: 'Tài nguyên OCR chưa sẵn sàng ngoại tuyến. Vui lòng kết nối mạng để xác minh và lưu đệm.',
  [OCR_ERROR_CODES.OCR_WORKER_INIT_FAILED]: 'Không thể khởi tạo tiến trình nền OCR (Web Worker).',
  [OCR_ERROR_CODES.OCR_LANGUAGE_LOAD_FAILED]: 'Không thể nạp mô hình ngôn ngữ OCR được yêu cầu.',
  [OCR_ERROR_CODES.OCR_INPUT_UNSUPPORTED]: 'Định dạng ảnh đầu vào không được hỗ trợ (chỉ hỗ trợ PNG, JPEG, WEBP).',
  [OCR_ERROR_CODES.OCR_INPUT_TOO_LARGE]: 'Kích thước ảnh vượt quá giới hạn tài nguyên an toàn của OCR.',
  [OCR_ERROR_CODES.OCR_QUEUE_FULL]: 'Hàng đợi xử lý OCR đã đầy. Vui lòng chờ tác vụ hiện tại hoàn tất.',
  [OCR_ERROR_CODES.OCR_TASK_CANCELLED]: 'Tác vụ OCR đã bị hủy.',
  [OCR_ERROR_CODES.OCR_RECOGNITION_FAILED]: 'Quá trình nhận diện văn bản OCR thất bại.'
});

/**
 * Strips local filesystem paths, file:// URIs, and multiline stack traces.
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeOcrErrorMessage(raw) {
  if (!raw) return 'Lỗi xử lý OCR không xác định.';
  const firstLine = String(raw).split(/\r?\n/)[0];
  return firstLine
    .replace(/file:\/\/\/[^\s)]+/gi, '[LocalAsset]')
    .replace(/[A-Za-z]:\\[^\s:)]+/g, '[LocalPath]')
    .replace(/\/(Users|home|var|tmp|etc)\/[^\s:)]+/gi, '[LocalPath]')
    .trim();
}

export class OcrError extends Error {
  /**
   * @param {string} code - One of OCR_ERROR_CODES
   * @param {string} [detail] - Safe diagnostic detail
   * @param {Object} [meta] - Non-sensitive metadata
   */
  constructor(code, detail = '', meta = {}) {
    const safeCode = OCR_ERROR_CODES[code] || OCR_ERROR_CODES.OCR_RECOGNITION_FAILED;
    const baseMsg = USER_MESSAGES[safeCode] || USER_MESSAGES.OCR_RECOGNITION_FAILED;
    const safeDetail = detail ? sanitizeOcrErrorMessage(detail) : '';
    super(safeDetail ? `${baseMsg} (${safeDetail})` : baseMsg);
    this.name = 'OcrError';
    this.code = safeCode;
    this.meta = { ...meta };
  }
}

/**
 * Reports an OCR error through the existing Core ErrorHandler public API.
 * @param {unknown} err
 * @param {string} [fallbackCode]
 * @param {string} [context]
 * @returns {OcrError}
 */
export function reportOcrError(err, fallbackCode = OCR_ERROR_CODES.OCR_RECOGNITION_FAILED, context = 'OCR Engine') {
  const ocrErr = err instanceof OcrError
    ? err
    : new OcrError(fallbackCode, err instanceof Error ? err.message : String(err || ''));

  // Do not spam errorHandler toast on intentional user cancellation
  if (ocrErr.code !== OCR_ERROR_CODES.OCR_TASK_CANCELLED) {
    errorHandler.handle(ocrErr, context);
  }
  return ocrErr;
}
