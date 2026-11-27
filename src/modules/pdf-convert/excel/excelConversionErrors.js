/**
 * Universal Tools - Excel Conversion Error Codes & Error Hierarchy
 * WP-2.3.3: PDF to Excel (.xlsx)
 */

export const EXCEL_ERROR_CODES = Object.freeze({
  PDF_NO_EXTRACTABLE_TEXT: 'PDF_NO_EXTRACTABLE_TEXT',
  PDF_TABLE_NOT_FOUND: 'PDF_TABLE_NOT_FOUND',
  PDF_TABLE_LOW_CONFIDENCE: 'PDF_TABLE_LOW_CONFIDENCE',
  PDF_TABLE_STRUCTURE_INVALID: 'PDF_TABLE_STRUCTURE_INVALID',
  PDF_PAGE_RANGE_INVALID: 'PDF_PAGE_RANGE_INVALID',
  PDF_PASSWORD_REQUIRED: 'PDF_PASSWORD_REQUIRED',
  PDF_CORRUPTED: 'PDF_CORRUPTED',
  PDF_INVALID_FILE: 'PDF_INVALID_FILE',
  XLSX_BUILD_FAILED: 'XLSX_BUILD_FAILED',
  XLSX_EXPORT_FAILED: 'XLSX_EXPORT_FAILED',
  TASK_CANCELLED: 'TASK_CANCELLED',
  RESOURCE_LIMIT_EXCEEDED: 'RESOURCE_LIMIT_EXCEEDED',
  TASK_STALE_RESULT: 'TASK_STALE_RESULT'
});

export const EXCEL_ERROR_MESSAGES = Object.freeze({
  [EXCEL_ERROR_CODES.PDF_NO_EXTRACTABLE_TEXT]: {
    vi: 'Tệp PDF này không có lớp văn bản số để trích xuất bảng (tài liệu scan hoặc ảnh chụp). Vui lòng sử dụng công cụ OCR (WP-2.3.4 / WP-2.3.5) để nhận diện bảng.',
    en: 'This PDF has no extractable digital text layer (scanned document or image-only). Please use OCR Studio (WP-2.3.4 / WP-2.3.5) to recognize tables.'
  },
  [EXCEL_ERROR_CODES.PDF_TABLE_NOT_FOUND]: {
    vi: 'Không tìm thấy cấu trúc bảng biểu nào trong các trang PDF đã chọn.',
    en: 'No tabular structures found in the selected PDF pages.'
  },
  [EXCEL_ERROR_CODES.PDF_TABLE_LOW_CONFIDENCE]: {
    vi: 'Cấu trúc bảng phát hiện có độ tin cậy quá thấp để xuất ra bảng tính tin cậy.',
    en: 'Detected table structure has low confidence score and cannot be reliably exported.'
  },
  [EXCEL_ERROR_CODES.PDF_TABLE_STRUCTURE_INVALID]: {
    vi: 'Cấu trúc hàng và cột của bảng không hợp lệ hoặc bị xung đột hình học.',
    en: 'Table row and column structure is invalid or has severe geometric conflicts.'
  },
  [EXCEL_ERROR_CODES.PDF_PAGE_RANGE_INVALID]: {
    vi: 'Khoảng trang yêu cầu không hợp lệ hoặc vượt quá tổng số trang.',
    en: 'Selected page range is invalid or out of bounds.'
  },
  [EXCEL_ERROR_CODES.PDF_PASSWORD_REQUIRED]: {
    vi: 'Tài liệu PDF được bảo vệ bằng mật khẩu. Vui lòng mở khóa trước khi trích xuất bảng.',
    en: 'PDF document is password-protected. Please unlock before extracting tables.'
  },
  [EXCEL_ERROR_CODES.PDF_CORRUPTED]: {
    vi: 'Cấu trúc tệp PDF không hợp lệ hoặc đã bị hỏng.',
    en: 'PDF file structure is invalid or corrupted.'
  },
  [EXCEL_ERROR_CODES.PDF_INVALID_FILE]: {
    vi: 'Tệp PDF rỗng (0 bytes) hoặc không đúng định dạng dữ liệu.',
    en: 'PDF file is empty (0 bytes) or invalid format.'
  },
  [EXCEL_ERROR_CODES.XLSX_BUILD_FAILED]: {
    vi: 'Quá trình khởi tạo sổ làm việc Excel (OpenXML) thất bại.',
    en: 'Failed to construct Excel OpenXML workbook.'
  },
  [EXCEL_ERROR_CODES.XLSX_EXPORT_FAILED]: {
    vi: 'Lỗi trong quá trình đóng gói nhị phân tập tin .xlsx.',
    en: 'Failed to export binary .xlsx spreadsheet.'
  },
  [EXCEL_ERROR_CODES.TASK_CANCELLED]: {
    vi: 'Quá trình chuyển đổi PDF sang Excel đã bị hủy bởi người dùng.',
    en: 'PDF to Excel conversion was cancelled by user.'
  },
  [EXCEL_ERROR_CODES.RESOURCE_LIMIT_EXCEEDED]: {
    vi: 'Bảng biểu vượt quá giới hạn tối đa của Microsoft Excel (1,048,576 hàng hoặc 16,384 cột).',
    en: 'Table exceeds Microsoft Excel limits (1,048,576 rows or 16,384 columns).'
  },
  [EXCEL_ERROR_CODES.TASK_STALE_RESULT]: {
    vi: 'Kết quả xử lý bị hủy bỏ do tác vụ đã bị ngắt.',
    en: 'Processing result was discarded because task was cancelled.'
  }
});

export class ExcelConversionError extends Error {
  constructor(code, customMessage = null, context = null, originalError = null) {
    const defaultMsg = EXCEL_ERROR_MESSAGES[code]?.vi || code;
    super(customMessage || defaultMsg);
    this.name = 'ExcelConversionError';
    this.code = code;
    this.context = context || {};
    this.originalError = originalError;
    this.recoverable = [
      EXCEL_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
      EXCEL_ERROR_CODES.PDF_PASSWORD_REQUIRED,
      EXCEL_ERROR_CODES.PDF_TABLE_NOT_FOUND
    ].includes(code);
    this.userFacingMessageVi = EXCEL_ERROR_MESSAGES[code]?.vi || this.message;
    this.userFacingMessageEn = EXCEL_ERROR_MESSAGES[code]?.en || this.message;
  }
}
