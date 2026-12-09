/**
 * Universal Tools - Excel Conversion Error Codes & Custom Error Class
 * Shared foundation for browser-only Excel (.xlsx) conversion workflows.
 */

export const EXCEL_ERROR_CODES = Object.freeze({
  EMPTY_INPUT: 'EXCEL_EMPTY_INPUT',
  UNSUPPORTED_FORMAT: 'EXCEL_UNSUPPORTED_FORMAT',
  LEGACY_XLS_UNSUPPORTED: 'EXCEL_LEGACY_XLS_UNSUPPORTED',
  FILE_TOO_LARGE: 'EXCEL_FILE_TOO_LARGE',
  CORRUPTED_WORKBOOK: 'EXCEL_CORRUPTED_WORKBOOK',
  EMPTY_WORKBOOK: 'EXCEL_EMPTY_WORKBOOK',
  NO_SHEETS_SELECTED: 'EXCEL_NO_SHEETS_SELECTED',
  CANCELLED: 'EXCEL_CANCELLED',
  CONVERSION_FAILED: 'EXCEL_CONVERSION_FAILED'
});

export const EXCEL_LIMITS = Object.freeze({
  MAX_FILE_BYTES: 25 * 1024 * 1024, // 25 MB safe browser memory bound
  MAX_SHEETS: 100,
  MAX_ROWS_PER_SHEET: 5000,
  MAX_COLS_PER_SHEET: 100,
  PREVIEW_MAX_ROWS: 25,
  PREVIEW_MAX_COLS: 12
});

export class ExcelConversionError extends Error {
  constructor(code, message, details = null) {
    super(message || code);
    this.name = 'ExcelConversionError';
    this.code = code || EXCEL_ERROR_CODES.CONVERSION_FAILED;
    this.details = details;
  }
}
