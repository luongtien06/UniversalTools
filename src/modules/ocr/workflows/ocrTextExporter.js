/**
 * Universal Tools - Shared OCR Text Exporter (WP-2.3.5 Gate 2)
 * Pure in-memory UTF-8 TXT formatting and safe DownloadManager integration.
 * Preserves Vietnamese Unicode NFC diacritics; zero HTML/script/formula evaluation.
 */

import { downloadManager } from '../../../core/DownloadManager.js';
import { mobileExportManager } from '../../../shared/export/mobileExportManager.js';
import { sanitizeOcrErrorMessage } from '../engine/ocrErrors.js';
import { OCR_WORKFLOW_ERROR_CODES, OcrWorkflowError } from './ocrWorkflowErrors.js';

/**
 * Safely normalizes OCR text to Unicode NFC without altering words, stripping valid
 * Vietnamese diacritics, or rearranging canonical combining sequences.
 * - Strips invisible BOM / zero-width characters that can split a base vowel from its combining mark.
 * - Strips invalid C0/DEL control characters (preserving \t, \n, \r).
 * - Collapses accidental adjacent duplicate identical combining marks (e.g. \u0301\u0301 -> \u0301)
 *   while preserving distinct stacked Vietnamese marks (e.g. breve \u0306 + acute \u0301 -> ắ).
 * - Applies canonical Unicode NFC composition.
 * @param {string} text
 * @returns {string}
 */
export function normalizeVietnameseOcrUnicode(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/[\uFEFF\u200B-\u200D\u2060]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/([\u0300-\u036F])\1+/g, '$1')
    .normalize('NFC');
}

/**
 * Inspects an OCR text string for Unicode / diacritic fidelity issues without mutating it.
 * Used for explicit diagnostic reporting rather than silent word substitution.
 * @param {string} text
 */
export function inspectUnicodeFidelity(text) {
  const s = String(text ?? '');
  const replacementCharCount = (s.match(/\uFFFD/g) || []).length;
  const duplicateCombiningCount = (s.match(/([\u0300-\u036F])\1+/g) || []).length;
  const orphanedCombiningCount = (s.match(/(?:^|[\s\p{P}])[\u0300-\u036F]/gu) || []).length;
  return {
    isNfc: s === s.normalize('NFC'),
    replacementCharCount,
    duplicateCombiningCount,
    orphanedCombiningCount,
    hasIssues: replacementCharCount > 0 || duplicateCombiningCount > 0 || orphanedCombiningCount > 0
  };
}

/**
 * Normalizes line breaks to LF (\n), collapses arbitrary excessive horizontal space runs
 * caused by OCR bounding-box gaps, and preserves Unicode NFC text and paragraph breaks.
 * Never alters words, Vietnamese diacritics, or valid symbols (e.g. •).
 * @param {string} text
 * @returns {string}
 */
export function formatImageOcrText(text) {
  if (text === null || text === undefined) return '';
  return normalizeVietnameseOcrUnicode(text)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Creates a UTF-8 plain text Blob completely in memory.
 * @param {string} content
 * @returns {Blob}
 */
export function createOcrTextBlob(content) {
  const safeText = formatImageOcrText(content);
  return new Blob([safeText], { type: 'text/plain;charset=utf-8' });
}

/**
 * Exports recognized OCR text as a .txt download via Core DownloadManager.
 * @param {string} text
 * @param {string} [sourceFileName='ocr-output.png']
 * @param {Object} [deps]
 * @returns {{ filename: string, sizeBytes: number, blob: Blob, downloaded: boolean }}
 */
export function exportOcrTextAsTxt(text, sourceFileName = 'ocr-output.png', deps = {}) {
  const dm = deps.downloadManager || downloadManager;
  const formatted = formatImageOcrText(text);
  const blob = createOcrTextBlob(formatted);
  const filename = dm.generateSafeFileName(sourceFileName || 'ocr-output', 'ocr', 'txt');

  const hasBrowserDom = typeof document !== 'undefined' && Boolean(document?.body);
  let downloaded = false;
  let exportDelivery = null;
  let exportDeliveryPromise = null;

  if (hasBrowserDom && !deps.downloadManager) {
    exportDeliveryPromise = mobileExportManager.exportDocument({
      blob,
      filename,
      format: 'txt',
      artifactKey: 'ocr_image_txt',
      fallbackDownloadMgr: dm
    }).then((res) => {
      exportDelivery = res;
      return res;
    });
    // Browser download or Share Sheet handoff is pending — never claim saveConfirmed synchronously
    downloaded = mobileExportManager.getStatus() !== 'EXPORT_FAILED';
  } else {
    downloaded = dm.downloadBlob(blob, filename);
    if (!downloaded) {
      throw new OcrWorkflowError(OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED, 'DownloadManager returned false');
    }
  }

  return {
    filename,
    sizeBytes: blob.size,
    blob,
    downloaded,
    exportDelivery,
    exportDeliveryPromise
  };
}

/**
 * Formats an OcrPdfDocumentResult into predictable UTF-8 LF text with
 * `=== Page N ===` separators and an explicit notice for partial or cancelled exports.
 * Preserves original 1-based page numbers and Unicode NFC Vietnamese diacritics.
 *
 * @param {Object} pdfResult - OcrPdfDocumentResult
 * @param {Object} [options]
 * @param {string} [options.locale='vi']
 * @returns {string}
 */
export function formatPdfOcrText(pdfResult, options = {}) {
  if (!pdfResult || !Array.isArray(pdfResult.pages)) {
    return '';
  }

  const isEn = options.locale === 'en';
  const orderedPages = [...pdfResult.pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const totalSelected = Array.isArray(pdfResult.selectedPages) && pdfResult.selectedPages.length > 0
    ? pdfResult.selectedPages.length
    : orderedPages.length;
  const completedCount = typeof pdfResult.completedPages === 'number'
    ? pdfResult.completedPages
    : orderedPages.filter((p) => p.status === 'completed').length;
  const failedCount = typeof pdfResult.failedPages === 'number'
    ? pdfResult.failedPages
    : orderedPages.filter((p) => p.status === 'failed').length;
  const isIncomplete = Boolean(pdfResult.partial || pdfResult.cancelled || failedCount > 0);

  const sections = [];

  if (isIncomplete) {
    if (isEn) {
      const suffix = pdfResult.cancelled ? ' (cancelled)' : '';
      sections.push(
        `[Warning: Partial result — completed ${completedCount}/${totalSelected} selected pages${suffix}]`
      );
    } else {
      const suffix = pdfResult.cancelled ? ' (đã hủy)' : '';
      sections.push(
        `[Cảnh báo: Kết quả một phần — hoàn tất ${completedCount}/${totalSelected} trang đã chọn${suffix}]`
      );
    }
  }

  for (const page of orderedPages) {
    const header = `=== Page ${page.pageNumber} ===`;
    let body = '';

    if (page.status === 'completed') {
      const normalized = formatImageOcrText(page.text);
      body = normalized.length > 0
        ? normalized
        : (isEn ? '[No recognizable text on this page]' : '[Trang không có văn bản nhận diện được]');
    } else if (page.status === 'failed') {
      const safeErr = sanitizeOcrErrorMessage(page.errorCode || 'OCR_RECOGNITION_FAILED');
      body = isEn
        ? `[OCR error on page ${page.pageNumber}: ${safeErr}]`
        : `[Lỗi OCR trang ${page.pageNumber}: ${safeErr}]`;
    } else if (page.status === 'cancelled') {
      body = isEn
        ? `[Page ${page.pageNumber} was cancelled]`
        : `[Trang ${page.pageNumber} đã bị hủy]`;
    } else {
      body = formatImageOcrText(page.text);
    }

    sections.push(`${header}\n${body}`);
  }

  return sections.join('\n\n').normalize('NFC');
}

/**
 * Exports an OcrPdfDocumentResult as a UTF-8 .txt download via Core DownloadManager.
 * Refuses to export a completely failed/cancelled document with zero completed pages.
 *
 * @param {Object} pdfResult - OcrPdfDocumentResult
 * @param {Object} [deps]
 * @returns {{ filename: string, sizeBytes: number, blob: Blob, downloaded: boolean, isPartial: boolean }}
 */
export function exportPdfOcrResultAsTxt(pdfResult, deps = {}) {
  if (!pdfResult || !Array.isArray(pdfResult.pages) || pdfResult.pages.length === 0) {
    throw new OcrWorkflowError(
      OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
      'No PDF OCR result available to export'
    );
  }

  const completedCount = typeof pdfResult.completedPages === 'number'
    ? pdfResult.completedPages
    : pdfResult.pages.filter((p) => p.status === 'completed').length;
  const failedCount = typeof pdfResult.failedPages === 'number'
    ? pdfResult.failedPages
    : pdfResult.pages.filter((p) => p.status === 'failed').length;

  if (completedCount === 0 && (failedCount > 0 || pdfResult.cancelled)) {
    throw new OcrWorkflowError(
      OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
      'Cannot export a failed or cancelled PDF OCR document with zero completed pages'
    );
  }

  const dm = deps.downloadManager || downloadManager;
  const formatted = formatPdfOcrText(pdfResult, { locale: deps.locale });
  const blob = createOcrTextBlob(formatted);
  const filename = dm.generateSafeFileName(pdfResult.sourceFileName || 'ocr-pdf', 'ocr', 'txt');

  const hasBrowserDom = typeof document !== 'undefined' && Boolean(document?.body);
  let downloaded = false;
  let exportDelivery = null;
  let exportDeliveryPromise = null;

  if (hasBrowserDom && !deps.downloadManager) {
    exportDeliveryPromise = mobileExportManager.exportDocument({
      blob,
      filename,
      format: 'txt',
      locale: deps.locale,
      artifactKey: 'ocr_pdf_txt',
      fallbackDownloadMgr: dm
    }).then((res) => {
      exportDelivery = res;
      return res;
    });
    downloaded = mobileExportManager.getStatus() !== 'EXPORT_FAILED';
  } else {
    downloaded = dm.downloadBlob(blob, filename);
    if (!downloaded) {
      throw new OcrWorkflowError(
        OCR_WORKFLOW_ERROR_CODES.OCR_IMAGE_EXPORT_FAILED,
        'DownloadManager returned false'
      );
    }
  }

  return {
    filename,
    sizeBytes: blob.size,
    blob,
    downloaded,
    exportDelivery,
    exportDeliveryPromise,
    isPartial: Boolean(pdfResult.partial || pdfResult.cancelled || failedCount > 0)
  };
}
