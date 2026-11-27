/**
 * Universal Tools - OCR Workflow Errors (WP-2.3.5 Gate 2)
 * Workflow-level error codes and safe ErrorHandler normalization.
 * Preserves WP-2.3.4 OcrError codes untouched.
 */

import { errorHandler } from '../../../core/ErrorHandler.js';
import {
  OCR_ERROR_CODES,
  OcrError,
  sanitizeOcrErrorMessage
} from '../engine/ocrErrors.js';

export const OCR_WORKFLOW_ERROR_CODES = Object.freeze({
  OCR_WORKFLOW_BUSY: 'OCR_WORKFLOW_BUSY',
  OCR_NO_FILE_SELECTED: 'OCR_NO_FILE_SELECTED',
  OCR_IMAGE_EXPORT_FAILED: 'OCR_IMAGE_EXPORT_FAILED',
  OCR_CLIPBOARD_FAILED: 'OCR_CLIPBOARD_FAILED'
});

const WORKFLOW_MESSAGES = Object.freeze({
  [OCR_WORKFLOW_ERROR_CODES.OCR_WORKFLOW_BUSY]: 'Đang có tác vụ OCR khác chạy. Vui lòng chờ hoàn tất hoặc hủy trước khi chạy mới.',
  [OCR_WORKFLOW_ERROR_CODES.OCR_NO_FILE_SELECTED]: 'Chưa có tệp ảnh hợp lệ được chọn để nhận diện OCR.',
  [OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED]: 'Không thể xuất tệp văn bản TXT từ kết quả OCR.',
  [OCR_WORKFLOW_ERROR_CODES.OCR_CLIPBOARD_FAILED]: 'Không thể sao chép văn bản OCR vào bộ nhớ tạm.'
});

export class OcrWorkflowError extends Error {
  /**
   * @param {string} code - One of OCR_WORKFLOW_ERROR_CODES
   * @param {string} [detail]
   * @param {Object} [meta]
   */
  constructor(code, detail = '', meta = {}) {
    const safeCode = OCR_WORKFLOW_ERROR_CODES[code] || OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED;
    const baseMsg = WORKFLOW_MESSAGES[safeCode];
    const safeDetail = detail ? sanitizeOcrErrorMessage(detail) : '';
    super(safeDetail ? `${baseMsg} (${safeDetail})` : baseMsg);
    this.name = 'OcrWorkflowError';
    this.code = safeCode;
    this.meta = { ...meta };
  }
}

/**
 * Normalizes any error thrown inside an OCR workflow and reports non-cancellation
 * errors via Core ErrorHandler without leaking local paths or stack traces.
 * @param {unknown} err
 * @param {string} [fallbackCode]
 * @param {string} [context]
 * @param {Object} [errHandlerImpl]
 * @returns {OcrError|OcrWorkflowError}
 */
export function normalizeWorkflowError(
  err,
  fallbackCode = OCR_ERROR_CODES.OCR_RECOGNITION_FAILED,
  context = 'OCR Workflow',
  errHandlerImpl = errorHandler
) {
  if (err instanceof OcrError || err instanceof OcrWorkflowError) {
    if (err.code !== OCR_ERROR_CODES.OCR_TASK_CANCELLED && err instanceof OcrWorkflowError) {
      errHandlerImpl?.handle?.(err, context);
    }
    return err;
  }

  const wrapped = new OcrError(fallbackCode, err instanceof Error ? err.message : String(err || ''));
  errHandlerImpl?.handle?.(wrapped, context);
  return wrapped;
}
