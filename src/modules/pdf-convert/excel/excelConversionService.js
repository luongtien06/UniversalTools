/**
 * Universal Tools - Excel Conversion Service (WP-2.3.3)
 * Orchestrates end-to-end PDF to Excel (.xlsx) extraction and conversion workflow,
 * integrating TaskManager, DownloadManager, ErrorHandler, TableDetectionEngine,
 * TableStructureAnalyzer, TableNormalizationService, and XLSXWorkbookBuilder.
 */

import { taskManager } from '../../../core/TaskManager.js';
import { downloadManager } from '../../../core/DownloadManager.js';
import { mobileExportManager, buildExportFilename } from '../../../shared/export/mobileExportManager.js';
import { errorHandler } from '../../../core/ErrorHandler.js';
import { loadPdfDocument } from '../../pdf/pdfEngine.js';
import { parsePageRange } from '../shared/pageRangeParser.js';
import { extractPageData } from './pdfTableExtractor.js';
import { detectTablesOnPage } from './tableDetectionEngine.js';
import { reconstructTableGrid, areTablesContinuous, mergeContinuousTables } from './tableStructureAnalyzer.js';
import { normalizeTableGrid } from './tableNormalizationService.js';
import { buildXlsxWorkbook } from './xlsxWorkbookBuilder.js';
import { ExcelConversionError, EXCEL_ERROR_CODES } from './excelConversionErrors.js';

class ExcelConversionService {
  constructor() {
    this.activeTasks = new Map(); // taskId -> { cancellationSignal, doc }
  }

  /**
   * Converts tables inside a PDF file/buffer to an Excel (.xlsx) spreadsheet.
   * 
   * @param {Object} options
   * @param {ArrayBuffer|Uint8Array|File|Blob} options.source - PDF source data
   * @param {string} [options.sourceFileName='document.pdf'] - Source file name
   * @param {string} [options.pageRange='all'] - Page range (e.g. "all", "1", "1-5", "2,4,6")
   * @param {boolean} [options.autoDownload=true] - Trigger direct download via DownloadManager
   * @param {Function} [options.onProgress] - Callback (percent, message)
   * @returns {Promise<{ xlsxBlob: Blob, filename: string, tableCount: number, pageCount: number, size: number, taskId: string }>}
   */
  async convertPdfToExcel({
    source,
    sourceFileName = 'document.pdf',
    pageRange = 'all',
    autoDownload = true,
    onProgress = null
  }) {
    if (!source) {
      throw new ExcelConversionError(
        EXCEL_ERROR_CODES.PDF_INVALID_FILE,
        'Thiếu dữ liệu tệp PDF nguồn.'
      );
    }

    // 1. Register task with TaskManager
    const task = taskManager.createTask({
      moduleId: 'pdf',
      action: 'PDF_TO_EXCEL',
      inputFile: { name: sourceFileName, size: source.size || source.byteLength || 0 },
      options: { pageRange }
    });

    const cancellationSignal = {
      cancelled: false
    };

    task.cancelHandler = () => {
      this.cancelTask(task.id);
    };

    this.activeTasks.set(task.id, { cancellationSignal, doc: null });

    const reportProgress = (percent, message) => {
      taskManager.updateProgress(task.id, percent, message);
      if (typeof onProgress === 'function') {
        try {
          onProgress(percent, message);
        } catch {}
      }
    };

    reportProgress(5, 'Đang chuẩn bị tệp PDF...');

    let doc = null;
    const detectedTableModels = [];
    let totalExtractedChars = 0;

    try {
      // 2. Normalize and check source buffer
      let buffer = source;
      if (typeof Blob !== 'undefined' && source instanceof Blob) {
        buffer = await source.arrayBuffer();
      }

      if (!buffer || buffer.byteLength === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.PDF_INVALID_FILE,
          'Tệp PDF rỗng (0 bytes).'
        );
      }

      // Check PDF magic bytes (%PDF-)
      const magicBytes = new Uint8Array(buffer.slice(0, 5));
      const magicStr = String.fromCharCode(...magicBytes);
      if (magicStr !== '%PDF-') {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.PDF_CORRUPTED,
          'Cấu trúc tệp PDF không hợp lệ hoặc đã bị hỏng.'
        );
      }

      if (cancellationSignal.cancelled) {
        throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
      }

      // 3. Load PDF Document via PDF Engine
      reportProgress(10, 'Đang nạp cấu trúc tài liệu PDF...');
      try {
        doc = await loadPdfDocument(buffer);
        const active = this.activeTasks.get(task.id);
        if (active) active.doc = doc;
      } catch (err) {
        if (err.code === 'PASSWORD_REQUIRED') {
          throw new ExcelConversionError(EXCEL_ERROR_CODES.PDF_PASSWORD_REQUIRED, null, null, err);
        }
        if (err.code === 'INVALID_PDF' || err.code === 'LOAD_ERROR') {
          throw new ExcelConversionError(EXCEL_ERROR_CODES.PDF_CORRUPTED, null, null, err);
        }
        throw err;
      }

      if (cancellationSignal.cancelled) {
        throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
      }

      // 4. Resolve Page Range
      let targetPages;
      try {
        const parsedRange = parsePageRange(pageRange, doc.numPages);
        targetPages = parsedRange.pages;
      } catch (err) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.PDF_PAGE_RANGE_INVALID,
          err.message,
          { requestedRange: pageRange, totalPages: doc.numPages }
        );
      }

      const totalTargetPages = targetPages.length;
      reportProgress(15, `Bắt đầu phân tích bảng trên ${totalTargetPages} trang...`);

      // 5. Extract tables page by page
      for (let i = 0; i < totalTargetPages; i++) {
        if (cancellationSignal.cancelled) {
          throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
        }

        const pageNum = targetPages[i];
        const pageProgress = Math.round(15 + (i / totalTargetPages) * 65);
        reportProgress(pageProgress, `Đang nhận diện bảng trang ${pageNum}/${doc.numPages}...`);

        const page = await doc.getPage(pageNum);
        const pageData = await extractPageData(page);
        totalExtractedChars += pageData.totalTextChars;

        const tablesOnPage = detectTablesOnPage(pageData);

        for (const tblDesc of tablesOnPage) {
          const structuredTable = reconstructTableGrid(tblDesc);
          structuredTable.grid = normalizeTableGrid(structuredTable.grid);
          detectedTableModels.push(structuredTable);
        }
      }

      // 6. Global Digital Text & Table Detection Checks
      if (totalExtractedChars === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.PDF_NO_EXTRACTABLE_TEXT,
          'Tệp PDF này không có lớp văn bản số để trích xuất bảng (tài liệu scan hoặc ảnh chụp). Vui lòng sử dụng công cụ OCR Studio (WP-2.3.4 / WP-2.3.5) để nhận diện chữ.'
        );
      }

      if (detectedTableModels.length === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.PDF_TABLE_NOT_FOUND,
          'Không tìm thấy cấu trúc bảng biểu nào trong các trang PDF đã chọn.'
        );
      }

      if (cancellationSignal.cancelled) {
        throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
      }

      // 7. Multi-page Continuity Merge
      reportProgress(82, 'Đang phân tích tính liên tục của các bảng liên trang...');
      const finalTables = [];
      let currentTable = detectedTableModels[0];

      for (let j = 1; j < detectedTableModels.length; j++) {
        const nextTable = detectedTableModels[j];
        if (areTablesContinuous(currentTable, nextTable)) {
          currentTable = mergeContinuousTables(currentTable, nextTable);
        } else {
          finalTables.push(currentTable);
          currentTable = nextTable;
        }
      }
      finalTables.push(currentTable);

      // 8. Build OpenXML Workbook
      reportProgress(88, 'Đang xây dựng tệp bảng tính Excel (.xlsx)...');
      const baseName = sourceFileName.replace(/\.[^/.]+$/, '');

      const xlsxBuffer = await buildXlsxWorkbook(finalTables, {
        filename: sourceFileName,
        pageRange,
        totalPages: totalTargetPages
      });

      // Cancellation check after write
      if (cancellationSignal.cancelled) {
        throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
      }

      reportProgress(96, 'Đang hoàn thiện tệp Excel...');

      // 9. Create Blob & Trigger Download
      const xlsxBlob = new Blob([xlsxBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });

      const outputFileName = buildExportFilename(baseName, 'converted', 'xlsx', 'document');

      let exportDelivery = null;
      if (autoDownload) {
        exportDelivery = await mobileExportManager.exportDocument({
          blob: xlsxBlob,
          bytes: xlsxBuffer,
          filename: outputFileName,
          format: 'xlsx',
          artifactKey: 'f3_pdf_to_excel',
          sourceFingerprint: `${sourceFileName}:${buffer.byteLength}:${pageRange}`,
          fallbackDownloadMgr: downloadManager
        });
      }

      reportProgress(100, 'Chuyển đổi PDF sang Excel thành công!');

      const totalRows = finalTables.reduce((sum, t) => sum + (t.numRows || 0), 0);
      const totalCols = finalTables.reduce((max, t) => Math.max(max, t.numCols || 0), 0);
      const worksheetCount = finalTables.length + 1; // Tables + Extraction_Info metadata sheet

      const result = {
        xlsxBlob,
        filename: outputFileName,
        tableCount: finalTables.length,
        pageCount: totalTargetPages,
        size: xlsxBlob.size,
        taskId: task.id,
        totalRows,
        totalCols,
        worksheetCount,
        exportDelivery
      };

      taskManager.completeTask(task.id, {
        outputFile: { name: outputFileName, size: xlsxBlob.size },
        result
      });

      return result;
    } catch (error) {
      if (cancellationSignal.cancelled) {
        taskManager.cancelTask(task.id);
        const cancelErr = new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
        throw cancelErr;
      }

      const normalizedErr = (error instanceof ExcelConversionError)
        ? error
        : new ExcelConversionError(
            EXCEL_ERROR_CODES.XLSX_BUILD_FAILED,
            `Lỗi chuyển đổi PDF sang Excel: ${error.message}`,
            { originalError: error }
          );

      taskManager.failTask(task.id, normalizedErr.message);
      errorHandler.handle(normalizedErr, 'PDF to Excel');
      throw normalizedErr;
    } finally {
      this.activeTasks.delete(task.id);
      if (doc) {
        try {
          await doc.destroy();
        } catch {}
      }
    }
  }

  /**
   * Cancels an active conversion task safely.
   */
  cancelTask(taskId) {
    const active = this.activeTasks.get(taskId);
    if (!active) return false;

    active.cancellationSignal.cancelled = true;

    if (active.doc) {
      try {
        active.doc.destroy();
      } catch {}
    }

    this.activeTasks.delete(taskId);
    taskManager.cancelTask(taskId);
    return true;
  }
}

export const excelConversionService = new ExcelConversionService();
