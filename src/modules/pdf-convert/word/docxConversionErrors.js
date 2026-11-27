/**
 * Universal Tools - DOCX Conversion Errors (WP-2.3.2)
 * Standardized error classes and error codes for PDF to Word conversion.
 */

export const DOCX_ERROR_CODES = {
  PDF_INVALID_FILE: 'PDF_INVALID_FILE',
  PDF_PASSWORD_PROTECTED: 'PDF_PASSWORD_PROTECTED',
  PDF_CORRUPTED: 'PDF_CORRUPTED',
  PDF_NO_EXTRACTABLE_TEXT: 'PDF_NO_EXTRACTABLE_TEXT',
  PDF_PAGE_RANGE_INVALID: 'PDF_PAGE_RANGE_INVALID',
  DOCX_BUILD_ERROR: 'DOCX_BUILD_ERROR',
  TASK_CANCELLED: 'TASK_CANCELLED',
  OUTPUT_EMPTY: 'OUTPUT_EMPTY'
};

export class DocxConversionError extends Error {
  /**
   * @param {string} code - Error code from DOCX_ERROR_CODES
   * @param {string} message - User-friendly localized error message
   * @param {Error|null} [originalError=null] - Underlying error if any
   */
  constructor(code, message, originalError = null) {
    super(message);
    this.name = 'DocxConversionError';
    this.code = code;
    this.originalError = originalError;
  }
}
