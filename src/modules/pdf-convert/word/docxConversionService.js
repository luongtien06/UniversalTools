/**
 * Universal Tools - DOCX Conversion Service (Gate 3A — Unified F1 PDF -> Word)
 * Orchestrates PDF -> UT-DocIR -> Editable OpenXML (.docx) using ExecutionContext,
 * pdfRichExtractor (native text, tables, merged cells, borders, shading, images,
 * page geometry, repeating headers/footers), and docxBuilder (`docx@9.15.4`).
 *
 * Preserves 100% backward compatibility with WP-2.3.2 contracts, buffer immutability,
 * TaskManager cancellation, and stale-result suppression.
 */

import { downloadManager } from '../../../core/DownloadManager.js';
import { mobileExportManager, buildExportFilename } from '../../../shared/export/mobileExportManager.js';
import { loadPdfDocument } from '../../pdf/pdfEngine.js';
import { parsePageRange } from '../shared/pageRangeParser.js';
import { ExecutionContext } from '../../../shared/lifecycle/executionContext.js';
import { createDocumentIR, createSectionIR } from '../../../shared/doc-ir/documentIR.js';
import { extractRichPageIR, detectRepeatingHeadersAndFooters } from './pdfRichExtractor.js';
import { buildDocxBlob } from './docxBuilder.js';
import { DocxConversionError, DOCX_ERROR_CODES } from './docxConversionErrors.js';

function computeSectionMargins(pages) {
  const valid = (pages || []).map((p) => p.marginsPt).filter(Boolean);
  if (valid.length === 0) {
    return { top: 54, right: 54, bottom: 54, left: 54 };
  }
  const clampMargin = (v, fallback) => {
    if (!Number.isFinite(v)) return fallback;
    return Math.max(24, Math.min(72, Math.round(v)));
  };
  return {
    top: clampMargin(Math.min(...valid.map((m) => m.top)), 36),
    right: clampMargin(Math.min(...valid.map((m) => m.right)), 36),
    bottom: clampMargin(Math.min(...valid.map((m) => m.bottom)), 36),
    left: clampMargin(Math.min(...valid.map((m) => m.left)), 36)
  };
}

function groupPagesIntoSections(pageIRs, header, footer) {
  if (!pageIRs || pageIRs.length === 0) return [];
  const sections = [];
  let currentGroup = [pageIRs[0]];

  const sameGeometry = (a, b) =>
    Math.abs((a.widthPt || 612) - (b.widthPt || 612)) <= 2 &&
    Math.abs((a.heightPt || 792) - (b.heightPt || 792)) <= 2;

  for (let i = 1; i < pageIRs.length; i++) {
    if (sameGeometry(currentGroup[0], pageIRs[i])) {
      currentGroup.push(pageIRs[i]);
    } else {
      sections.push(
        createSectionIR({
          id: `section_${sections.length + 1}`,
          widthPt: currentGroup[0].widthPt,
          heightPt: currentGroup[0].heightPt,
          marginsPt: computeSectionMargins(currentGroup),
          header,
          footer,
          pages: currentGroup
        })
      );
      currentGroup = [pageIRs[i]];
    }
  }

  sections.push(
    createSectionIR({
      id: `section_${sections.length + 1}`,
      widthPt: currentGroup[0].widthPt,
      heightPt: currentGroup[0].heightPt,
      marginsPt: computeSectionMargins(currentGroup),
      header,
      footer,
      pages: currentGroup
    })
  );

  return sections;
}

class DocxConversionService {
  constructor() {
    this.activeContexts = new Map(); // taskId -> ExecutionContext
  }

  /**
   * Converts a PDF file/buffer to an editable Microsoft Word (.docx) file.
   */
  async convertPdfToDocx({
    source,
    sourceFileName = 'document.pdf',
    pageRange = 'all',
    autoDownload = true,
    detectTables = true,
    extractImages = true,
    detectHeadersFooters = true,
    onProgress = null
  }) {
    if (!source) {
      throw new DocxConversionError(
        DOCX_ERROR_CODES.PDF_INVALID_FILE,
        'Thiếu dữ liệu tệp PDF nguồn.'
      );
    }

    const ctx = new ExecutionContext({
      moduleId: 'pdf',
      action: 'PDF_TO_DOCX',
      inputFile: { name: sourceFileName, size: source.size || source.byteLength || 0 },
      taskOptions: { pageRange, detectTables, extractImages },
      onProgress
    });

    this.activeContexts.set(ctx.taskId, ctx);
    ctx.reportProgress(5, 'Đang chuẩn bị tệp PDF...');

    const pageIRs = [];
    const allDiagnostics = [];
    const fontRegistry = new Map();
    let totalExtractedChars = 0;

    try {
      // 1. Safe ArrayBuffer extraction (Buffer Immutability)
      let arrayBufferSource = null;
      if (typeof source.arrayBuffer === 'function') {
        arrayBufferSource = await source.arrayBuffer();
      } else if (source instanceof ArrayBuffer) {
        arrayBufferSource = source.slice(0);
      } else if (source instanceof Uint8Array || (typeof Buffer !== 'undefined' && Buffer.isBuffer(source))) {
        arrayBufferSource = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
      } else {
        throw new DocxConversionError(
          DOCX_ERROR_CODES.PDF_INVALID_FILE,
          'Dữ liệu nguồn PDF không tương thích.'
        );
      }

      if (!arrayBufferSource || arrayBufferSource.byteLength === 0) {
        throw new DocxConversionError(
          DOCX_ERROR_CODES.PDF_INVALID_FILE,
          'Tệp PDF rỗng (0 bytes).'
        );
      }

      if (ctx.cancelled) {
        throw new DocxConversionError(DOCX_ERROR_CODES.TASK_CANCELLED, 'Tác vụ đã bị hủy bởi người dùng.');
      }

      ctx.reportProgress(10, 'Đang phân tích cấu trúc tài liệu PDF...');

      // 2. Load PDF Document via PDF Engine
      let doc = null;
      try {
        doc = await loadPdfDocument(arrayBufferSource);
        ctx.trackResource(doc);
      } catch (loadErr) {
        if (loadErr.code === 'PASSWORD_REQUIRED') {
          throw new DocxConversionError(
            DOCX_ERROR_CODES.PDF_PASSWORD_PROTECTED,
            'Tài liệu PDF được bảo vệ bằng mật khẩu. Vui lòng mở khóa trước khi chuyển đổi.',
            loadErr
          );
        }
        if (loadErr.code === 'INVALID_PDF' || loadErr.code === 'INVALID_SOURCE') {
          throw new DocxConversionError(
            DOCX_ERROR_CODES.PDF_CORRUPTED,
            'Cấu trúc tệp PDF không hợp lệ hoặc đã bị hỏng.',
            loadErr
          );
        }
        throw new DocxConversionError(
          DOCX_ERROR_CODES.PDF_INVALID_FILE,
          `Không thể mở tệp PDF: ${loadErr.message}`,
          loadErr
        );
      }

      // 3. Resolve page range
      const totalPages = doc.numPages;
      let targetPages = [];
      try {
        targetPages = parsePageRange(pageRange, totalPages).pages;
      } catch (rangeErr) {
        throw new DocxConversionError(
          DOCX_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          rangeErr.message || 'Khoảng trang yêu cầu không hợp lệ.',
          rangeErr
        );
      }

      ctx.reportProgress(15, `Đang phân tích ${targetPages.length} trang PDF (văn bản, bảng biểu, hình ảnh)...`);

      // 4. Sequential page extraction into canonical UT-DocIR PageIRs
      for (let i = 0; i < targetPages.length; i++) {
        if (ctx.cancelled) {
          throw new DocxConversionError(DOCX_ERROR_CODES.TASK_CANCELLED, 'Tác vụ đã bị hủy bởi người dùng.');
        }

        const pageNum = targetPages[i];
        const percent = Math.round(15 + ((i + 1) / targetPages.length) * 55); // 15% -> 70%
        ctx.reportProgress(percent, `Đang phân tích cấu trúc trang ${pageNum}/${totalPages}...`);

        const page = await doc.getPage(pageNum);
        try {
          const { pageIR, diagnostics, fontMap } = await extractRichPageIR(page, {
            detectTables,
            extractImages
          });
          pageIRs.push(pageIR);
          totalExtractedChars += pageIR.charCount;
          if (diagnostics.length > 0) allDiagnostics.push(...diagnostics);
          for (const [k, v] of fontMap.entries()) {
            if (!fontRegistry.has(k)) fontRegistry.set(k, v);
          }
        } finally {
          if (typeof page.cleanup === 'function') {
            try { page.cleanup(); } catch {}
          }
        }
      }

      // 5. Reject 100% zero-text scanned PDFs with OCR Studio guidance
      if (totalExtractedChars === 0) {
        throw new DocxConversionError(
          DOCX_ERROR_CODES.PDF_NO_EXTRACTABLE_TEXT,
          'Tệp PDF này không có lớp văn bản số để trích xuất (tài liệu scan hoặc ảnh chụp). Vui lòng sử dụng công cụ OCR (WP-2.3.4 / WP-2.3.5) để nhận diện chữ.'
        );
      }

      if (ctx.cancelled) {
        throw new DocxConversionError(DOCX_ERROR_CODES.TASK_CANCELLED, 'Tác vụ đã bị hủy bởi người dùng.');
      }

      // 6. Cross-page repeating Header/Footer detection & Section grouping
      const { header, footer } = detectHeadersFooters
        ? detectRepeatingHeadersAndFooters(pageIRs)
        : { header: null, footer: null };

      const sections = groupPagesIntoSections(pageIRs, header, footer);

      const documentIR = createDocumentIR({
        title: sourceFileName.replace(/\.pdf$/i, ''),
        creator: 'Universal Tools',
        sourceFormat: pageIRs.some((p) => p.charCount === 0) ? 'pdf_hybrid' : 'pdf_native',
        sections,
        fonts: Array.from(fontRegistry.values()),
        diagnostics: allDiagnostics
      });

      ctx.reportProgress(75, 'Đang tạo cấu trúc văn bản Microsoft Word (.docx)...');

      // 7. Build editable OpenXML DOCX from DocumentIR
      const docxBlob = await buildDocxBlob(documentIR, {
        title: sourceFileName.replace(/\.pdf$/i, ''),
        creator: 'Universal Tools'
      });

      // 8. Stale Result Suppression
      if (ctx.cancelled) {
        throw new DocxConversionError(DOCX_ERROR_CODES.TASK_CANCELLED, 'Tác vụ đã bị hủy bởi người dùng.');
      }

      ctx.reportProgress(92, 'Đang hoàn tất đóng gói tệp DOCX...');

      // 9. Consolidated NFC-safe filename & mobile-safe delivery
      const outputFileName = buildExportFilename(sourceFileName, 'converted', 'docx', 'document');

      let exportDelivery = null;
      if (autoDownload) {
        exportDelivery = await mobileExportManager.exportDocument({
          blob: docxBlob,
          filename: outputFileName,
          format: 'docx',
          artifactKey: 'f1_pdf_to_word',
          sourceFingerprint: `${sourceFileName}:${arrayBufferSource.byteLength}:${pageRange}`,
          fallbackDownloadMgr: downloadManager
        });
      }

      // 10. Compute transparent structural metrics
      const textPagesCount = pageIRs.filter((p) => p.charCount > 0).length;
      const noTextPagesCount = pageIRs.length - textPagesCount;
      let tableCount = 0;
      let mergedCellCount = 0;
      let imageCount = 0;
      let diagramCount = 0;
      let paragraphCount = 0;
      for (const p of pageIRs) {
        for (const b of p.blocks) {
          if (b.kind === 'table') {
            tableCount++;
            mergedCellCount += (b.merges || []).length;
          } else if (b.kind === 'image') {
            imageCount++;
            if (b.diagramMeta?.kind === 'vector_diagram') diagramCount++;
          } else {
            paragraphCount++;
          }
        }
      }

      const structuralSummary = {
        sectionCount: sections.length,
        paragraphCount,
        tableCount,
        mergedCellCount,
        imageCount,
        diagramCount,
        hasHeader: Boolean(header),
        hasFooter: Boolean(footer),
        rasterFallbackPages: 0,
        substitutedFonts: Array.from(fontRegistry.values()).filter((f) => f.substituted).length,
        diagnostics: allDiagnostics
      };

      ctx.reportProgress(100, 'Chuyển đổi PDF sang Word thành công!');
      ctx.complete({
        filename: outputFileName,
        pageCount: targetPages.length,
        textPagesCount,
        noTextPagesCount,
        totalChars: totalExtractedChars,
        size: docxBlob.size,
        structuralSummary
      });

      return {
        docxBlob,
        filename: outputFileName,
        pageCount: targetPages.length,
        textPagesCount,
        noTextPagesCount,
        totalChars: totalExtractedChars,
        size: docxBlob.size,
        taskId: ctx.taskId,
        structuralSummary,
        exportDelivery
      };
    } catch (error) {
      if (ctx.cancelled || error.code === DOCX_ERROR_CODES.TASK_CANCELLED) {
        ctx.cancel();
        ctx.fail(error, 'PDF to Word');
        throw new DocxConversionError(DOCX_ERROR_CODES.TASK_CANCELLED, 'Tác vụ đã bị hủy bởi người dùng.', error);
      }
      ctx.fail(error, 'PDF to Word');
      throw error;
    } finally {
      await ctx.disposeAll();
      this.activeContexts.delete(ctx.taskId);
    }
  }

  /**
   * Cancels an active conversion task safely.
   */
  cancelTask(taskId) {
    const ctx = this.activeContexts.get(taskId);
    if (ctx) {
      ctx.cancel();
      ctx.disposeAll();
    }
  }
}

export const docxConversionService = new DocxConversionService();
export default docxConversionService;
