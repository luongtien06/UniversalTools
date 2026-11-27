/**
 * Universal Tools - Page Range Parser
 * Parses and validates page range expressions (e.g. "all", "1", "1-5", "1,3,5-7")
 */

import { ImageConversionError, CONVERSION_ERROR_CODES } from './imageConversionErrors.js';

/**
 * Parses a page range string and returns an array of unique 1-based page numbers sorted ascending.
 * 
 * @param {string|null|undefined} input - User page range input
 * @param {number} totalPages - Total number of pages in the PDF document
 * @returns {{ pages: number[], count: number }}
 * @throws {ImageConversionError}
 */
export function parsePageRange(input, totalPages) {
  if (typeof totalPages !== 'number' || totalPages < 1 || !Number.isInteger(totalPages)) {
    throw new ImageConversionError(
      CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
      `Tổng số trang không hợp lệ (${totalPages}).`
    );
  }

  // If input is empty, null, undefined, or "all", select all pages
  if (!input || typeof input !== 'string' || input.trim() === '' || input.trim().toLowerCase() === 'all') {
    const allPages = Array.from({ length: totalPages }, (_, i) => i + 1);
    return { pages: allPages, count: allPages.length };
  }

  const trimmed = input.trim();
  const pageSet = new Set();
  const segments = trimmed.split(',');

  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) {
      throw new ImageConversionError(
        CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
        'Cú pháp khoảng trang không hợp lệ (chứa dấu phẩy thừa hoặc phần tử rỗng).'
      );
    }

    if (segment.includes('-')) {
      const parts = segment.split('-');
      if (parts.length !== 2) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          `Định dạng dải trang không hợp lệ: "${segment}".`
        );
      }

      const startStr = parts[0].trim();
      const endStr = parts[1].trim();

      if (!/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          `Dải trang phải là số nguyên dương: "${segment}".`
        );
      }

      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);

      if (start === 0 || end === 0) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          'Số trang phải bắt đầu từ 1 (không chấp nhận trang 0).'
        );
      }

      if (start > end) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          `Trang bắt đầu (${start}) không được lớn hơn trang kết thúc (${end}).`
        );
      }

      if (end > totalPages) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          `Trang ${end} vượt quá tổng số trang của tài liệu (${totalPages}).`
        );
      }

      for (let p = start; p <= end; p++) {
        pageSet.add(p);
      }
    } else {
      if (!/^\d+$/.test(segment)) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          `Số trang không hợp lệ: "${segment}".`
        );
      }

      const pageNum = parseInt(segment, 10);

      if (pageNum === 0) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          'Số trang phải bắt đầu từ 1 (không chấp nhận trang 0).'
        );
      }

      if (pageNum > totalPages) {
        throw new ImageConversionError(
          CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          `Trang ${pageNum} vượt quá tổng số trang của tài liệu (${totalPages}).`
        );
      }

      pageSet.add(pageNum);
    }
  }

  if (pageSet.size === 0) {
    throw new ImageConversionError(
      CONVERSION_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
      'Không có trang hợp lệ nào được chọn.'
    );
  }

  const sortedPages = Array.from(pageSet).sort((a, b) => a - b);
  return {
    pages: sortedPages,
    count: sortedPages.length
  };
}
