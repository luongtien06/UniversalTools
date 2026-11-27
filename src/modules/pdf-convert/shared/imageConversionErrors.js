/**
/**
 * Universal Tools - PDF to Image Conversion Errors
 * Standardized error codes and error wrapper class
 */

export const CONVERSION_ERROR_CODES = {
  PDF_INVALID_FILE: 'PDF_INVALID_FILE',
  PDF_EMPTY_FILE: 'PDF_EMPTY_FILE',
  PDF_LOAD_FAILED: 'PDF_LOAD_FAILED',
  PDF_PASSWORD_REQUIRED: 'PDF_PASSWORD_REQUIRED',
  PDF_RENDER_FAILED: 'PDF_RENDER_FAILED',
  PDF_PAGE_RANGE_INVALID: 'PDF_PAGE_RANGE_INVALID',
  PDF_CANVAS_LIMIT_EXCEEDED: 'PDF_CANVAS_LIMIT_EXCEEDED',
  PDF_BLOB_CREATION_FAILED: 'PDF_BLOB_CREATION_FAILED',
  ZIP_GENERATION_FAILED: 'ZIP_GENERATION_FAILED',
  ZIP_VALIDATION_FAILED: 'ZIP_VALIDATION_FAILED',
  TASK_CANCELLED: 'TASK_CANCELLED',
  RESOURCE_LIMIT_EXCEEDED: 'RESOURCE_LIMIT_EXCEEDED',
  UNKNOWN_ERROR: 'UNKNOWN_ERROR'
};

export const ERROR_MESSAGES_VI = {
  [CONVERSION_ERROR_CODES.PDF_INVALID_FILE]: 'Tệp tin không phải là định dạng PDF hợp lệ.',
  [CONVERSION_ERROR_CODES.PDF_EMPTY_FILE]: 'Tệp PDF rỗng (dung lượng 0 byte).',
  [CONVERSION_ERROR_CODES.PDF_LOAD_FAILED]: 'Không thể nạp hoặc phân tích cấu trúc tệp PDF.',
  [CONVERSION_ERROR_CODES.PDF_PASSWORD_REQUIRED]: 'Tệp PDF được bảo vệ bằng mật khẩu. Vui lòng mở khóa trước.',
  [CONVERSION_ERROR_CODES.PDF_RENDER_FAILED]: 'Lỗi khi kết xuất trang PDF lên Canvas.',
  [CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID]: 'Khoảng trang yêu cầu không hợp lệ hoặc vượt quá số trang của tài liệu.',
  [CONVERSION_ERROR_CODES.PDF_CANVAS_LIMIT_EXCEEDED]: 'Kích thước điểm ảnh Canvas vượt quá giới hạn an toàn của phần cứng (16.7 triệu pixels). Vui lòng giảm DPI.',
  [CONVERSION_ERROR_CODES.PDF_BLOB_CREATION_FAILED]: 'Không thể tạo ảnh Blob từ dữ liệu Canvas.',
  [CONVERSION_ERROR_CODES.ZIP_GENERATION_FAILED]: 'Lỗi khi đóng gói nén tệp ZIP.',
  [CONVERSION_ERROR_CODES.ZIP_VALIDATION_FAILED]: 'Tệp ZIP đầu ra không đạt tiêu chuẩn tính toàn vẹn.',
  [CONVERSION_ERROR_CODES.TASK_CANCELLED]: 'Tác vụ chuyển đổi đã được người dùng hủy.',
  [CONVERSION_ERROR_CODES.RESOURCE_LIMIT_EXCEEDED]: 'Tác vụ vượt quá giới hạn tài nguyên cho phép.',
  [CONVERSION_ERROR_CODES.UNKNOWN_ERROR]: 'Đã xảy ra lỗi không xác định trong quá trình xử lý.'
};

export class ImageConversionError extends Error {
  constructor(code, customMessage = null, originalError = null) {
    const defaultMsg = ERROR_MESSAGES_VI[code] || ERROR_MESSAGES_VI[CONVERSION_ERROR_CODES.UNKNOWN_ERROR];
    super(customMessage || defaultMsg);
    this.name = 'ImageConversionError';
    this.code = code;
    this.originalError = originalError;
  }
}
