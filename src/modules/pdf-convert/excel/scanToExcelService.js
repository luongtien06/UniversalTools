/**
 * Universal Tools - F3 Scanned Images / Files -> Excel Service (Gate 3C)
 *
 * Accepts PNG/JPEG/WebP images or scanned/native PDFs, runs pure-JS preprocessing
 * (contrast normalization, Bradley adaptive binarization, morphological H/V line detection),
 * local Tesseract.js 7 OCR (`vie+eng`), unified table structure reconstruction, and lazy
 * ExcelJS 4.4.0 styled editable XLSX generation.
 *
 * Strictly separates OCR confidence from table-structure confidence and reports
 * low-confidence cells (< 75%) for user review without ever exporting screenshots as tables.
 */

import { downloadManager } from '../../../core/DownloadManager.js';
import { mobileExportManager, buildExportFilename } from '../../../shared/export/mobileExportManager.js';
import { ExecutionContext } from '../../../shared/lifecycle/executionContext.js';
import { loadPdfDocument } from '../../pdf/pdfEngine.js';
import { renderPageToImageBlob } from '../shared/imageRenderPipeline.js';
import { parsePageRange } from '../shared/pageRangeParser.js';
import {
  rgbaToGrayscale,
  normalizeContrast,
  adaptiveBinarize,
  extractVisualRulingLines
} from '../../../shared/vision/imagePreprocessor.js';
import { detectTablesOnPage } from './tableDetectionEngine.js';
import { reconstructTableGrid, areTablesContinuous, mergeContinuousTables } from './tableStructureAnalyzer.js';
import { buildStyledXlsxWorkbook } from './styledXlsxWorkbookBuilder.js';
import { ExcelConversionError, EXCEL_ERROR_CODES } from './excelConversionErrors.js';

/**
 * Reconstructs structured table models from an RGBA image + OCR word boxes.
 * Exported for deterministic unit & benchmark testing as well as F4 Camera -> Excel reuse.
 */
export function reconstructTablesFromScannedPage({
  rgba,
  width,
  height,
  ocrWords = [],
  pageNumber = 1
}) {
  const gray = normalizeContrast(rgbaToGrayscale(rgba, width, height));
  const bin = adaptiveBinarize(gray, width, height);
  const { horizontalLines, verticalLines } = extractVisualRulingLines(bin, width, height);

  const textItems = ocrWords
    .filter((w) => w && String(w.text || '').trim().length > 0)
    .map((w) => ({
      str: String(w.text).normalize('NFC').trim(),
      x: w.bbox?.x0 ?? w.x ?? 0,
      y: w.bbox?.y0 ?? w.y ?? 0,
      width: Math.max(4, (w.bbox?.x1 ?? (w.x + (w.width || 10))) - (w.bbox?.x0 ?? w.x ?? 0)),
      height: Math.max(8, (w.bbox?.y1 ?? (w.y + (w.height || 12))) - (w.bbox?.y0 ?? w.y ?? 0)),
      fontSize: Math.max(8, Math.round(((w.bbox?.y1 ?? 12) - (w.bbox?.y0 ?? 0)) * 0.75)),
      ocrConfidence: typeof w.confidence === 'number' ? w.confidence : 90
    }));

  const pageData = {
    pageNumber,
    width,
    height,
    rotation: 0,
    textItems,
    horizontalLines,
    verticalLines,
    totalTextChars: textItems.reduce((s, it) => s + it.str.length, 0)
  };

  const detected = detectTablesOnPage(pageData);
  const tables = [];

  for (const desc of detected) {
    const structured = reconstructTableGrid(desc);
    // Attach per-cell mean OCR confidence cleanly
    let confSum = 0;
    let confCount = 0;
    for (const row of structured.grid) {
      for (const cell of row) {
        if (cell.items && cell.items.length > 0) {
          const avg = cell.items.reduce((s, it) => s + (it.ocrConfidence ?? 90), 0) / cell.items.length;
          cell.ocrConfidence = Number(avg.toFixed(1));
          confSum += avg;
          confCount++;
        } else {
          cell.ocrConfidence = null;
        }
      }
    }
    structured.meanOcrConfidence = confCount > 0 ? Number((confSum / confCount).toFixed(1)) : null;
    tables.push(structured);
  }

  return tables;
}

async function decodeImageBlobToRgba(blob) {
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    try {
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return { rgba: imgData.data, width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  throw new ExcelConversionError(
    EXCEL_ERROR_CODES.PDF_INVALID_FILE,
    'Browser Canvas/ImageBitmap decoding is required to decode image files.'
  );
}

class ScanToExcelService {
  constructor() {
    this.activeContexts = new Map();
  }

  /**
   * Converts scanned image(s), pre-decoded RGBA pages, or scanned PDF pages into a styled editable XLSX.
   */
  async convertScanToExcel({
    source = null,
    pages = null, // Optional array of { rgba, width, height, blob, pageNumber } (used by F4 Camera & tests)
    sourceFileName = 'scanned-table',
    pageRange = 'all',
    languages = ['vie', 'eng'],
    locale = 'auto',
    autoDownload = true,
    ocrRecognizeFn = null,
    onProgress = null
  }) {
    if (!source && (!Array.isArray(pages) || pages.length === 0)) {
      throw new ExcelConversionError(EXCEL_ERROR_CODES.PDF_INVALID_FILE, 'Thiếu dữ liệu ảnh hoặc tệp PDF nguồn.');
    }

    const ctx = new ExecutionContext({
      moduleId: 'ocr',
      action: 'SCAN_TO_EXCEL',
      inputFile: { name: sourceFileName, size: source?.size || source?.byteLength || 0 },
      taskOptions: { pageRange, languages, locale },
      onProgress
    });
    this.activeContexts.set(ctx.taskId, ctx);

    try {
      ctx.reportProgress(5, 'Đang chuẩn bị dữ liệu đầu vào...');

      let pageInputs = [];
      if (Array.isArray(pages) && pages.length > 0) {
        pageInputs = pages;
      } else {
        const isPdf = (source.type === 'application/pdf') || /\.pdf$/i.test(sourceFileName);
        if (isPdf) {
          const buf = typeof source.arrayBuffer === 'function' ? await source.arrayBuffer() : source;
          const doc = await loadPdfDocument(buf);
          ctx.trackResource(doc);
          const targetPages = parsePageRange(pageRange, doc.numPages).pages;
          for (let i = 0; i < targetPages.length; i++) {
            if (ctx.cancelled) throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
            const pNum = targetPages[i];
            ctx.reportProgress(Math.round(10 + (i / targetPages.length) * 25), `Đang kết xuất trang PDF ${pNum}/${doc.numPages}...`);
            const rendered = await renderPageToImageBlob({ pdfDoc: doc, pageNum: pNum, format: 'png', dpi: 200 });
            const decoded = await decodeImageBlobToRgba(rendered.blob);
            pageInputs.push({ ...decoded, blob: rendered.blob, pageNumber: pNum });
          }
        } else {
          const blob = source instanceof Blob ? source : new Blob([source], { type: 'image/png' });
          const decoded = await decodeImageBlobToRgba(blob);
          pageInputs.push({ ...decoded, blob, pageNumber: 1 });
        }
      }

      // Acquire OCR recognizer (lazy local Tesseract.js 7 OcrEngineService unless injected)
      let recognize = ocrRecognizeFn;
      if (!recognize) {
        const ocrMod = await import('../../ocr/engine/OcrEngineService.js');
        const engine = ocrMod.ocrEngineService || new ocrMod.OcrEngineService();
        recognize = async (pageInput) => {
          const res = await engine.recognize(pageInput.blob, { languages });
          const words = [];
          for (const b of (res.blocks || [])) {
            for (const p of (b.paragraphs || [])) {
              for (const l of (p.lines || [])) {
                for (const w of (l.words || [])) words.push(w);
              }
            }
          }
          return { words, confidence: res.confidence };
        };
      }

      const detectedTables = [];
      for (let i = 0; i < pageInputs.length; i++) {
        if (ctx.cancelled) throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);
        const pg = pageInputs[i];
        ctx.reportProgress(Math.round(35 + (i / pageInputs.length) * 45), `Đang nhận diện OCR & cấu trúc bảng trang ${pg.pageNumber || i + 1}...`);
        const ocrOut = await recognize(pg);
        const pageTables = reconstructTablesFromScannedPage({
          rgba: pg.rgba,
          width: pg.width,
          height: pg.height,
          ocrWords: ocrOut.words || [],
          pageNumber: pg.pageNumber || i + 1
        });
        detectedTables.push(...pageTables);
      }

      if (detectedTables.length === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.PDF_TABLE_NOT_FOUND,
          'Không nhận diện được cấu trúc bảng biểu rõ ràng từ tài liệu scan.'
        );
      }

      // Merge continuous multi-page tables
      const finalTables = [];
      let cur = detectedTables[0];
      for (let j = 1; j < detectedTables.length; j++) {
        if (areTablesContinuous(cur, detectedTables[j])) {
          cur = mergeContinuousTables(cur, detectedTables[j]);
        } else {
          finalTables.push(cur);
          cur = detectedTables[j];
        }
      }
      finalTables.push(cur);

      // Compute separate OCR confidence & Structure confidence + low-confidence cell warnings
      const lowConfidenceCells = [];
      let ocrSum = 0;
      let ocrCount = 0;
      let structSum = 0;

      for (let tIdx = 0; tIdx < finalTables.length; tIdx++) {
        const tbl = finalTables[tIdx];
        structSum += tbl.confidence ?? 0.8;
        for (let r = 0; r < tbl.grid.length; r++) {
          for (let c = 0; c < tbl.grid[r].length; c++) {
            const cell = tbl.grid[r][c];
            if (typeof cell.ocrConfidence === 'number') {
              ocrSum += cell.ocrConfidence;
              ocrCount++;
              if (cell.ocrConfidence < 75 && String(cell.text || '').trim().length > 0) {
                lowConfidenceCells.push({
                  tableIndex: tIdx,
                  row: r + 1,
                  col: c + 1,
                  text: cell.text,
                  confidence: cell.ocrConfidence
                });
              }
            }
          }
        }
      }

      const meanOcrConfidence = ocrCount > 0 ? Number((ocrSum / ocrCount).toFixed(1)) : null;
      const meanStructureConfidence = Number(((structSum / finalTables.length) * 100).toFixed(1));

      if (ctx.cancelled) throw new ExcelConversionError(EXCEL_ERROR_CODES.TASK_CANCELLED);

      ctx.reportProgress(88, 'Đang xuất bảng tính Excel có định dạng (.xlsx)...');
      const xlsxBytes = await buildStyledXlsxWorkbook(finalTables, {
        filename: sourceFileName,
        locale,
        meanOcrConfidence,
        meanStructureConfidence,
        lowConfidenceCount: lowConfidenceCells.length
      });

      const xlsxBlob = new Blob([xlsxBytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });

      const outputFileName = buildExportFilename(sourceFileName, 'excel', 'xlsx', 'scanned_table');

      let exportDelivery = null;
      if (autoDownload) {
        exportDelivery = await mobileExportManager.exportDocument({
          blob: xlsxBlob,
          bytes: xlsxBytes,
          filename: outputFileName,
          format: 'xlsx',
          artifactKey: 'f3_scan_to_excel',
          sourceFingerprint: `${sourceFileName}:${pageInputs.length}:${pageRange}`,
          fallbackDownloadMgr: downloadManager
        });
      }

      const result = {
        xlsxBlob,
        xlsxBytes,
        filename: outputFileName,
        tableCount: finalTables.length,
        pageCount: pageInputs.length,
        size: xlsxBlob.size,
        taskId: ctx.taskId,
        meanOcrConfidence,
        meanStructureConfidence,
        lowConfidenceCells,
        reviewRequired: lowConfidenceCells.length > 0,
        exportDelivery
      };

      ctx.reportProgress(100, 'Chuyển đổi Scan sang Excel thành công!');
      ctx.complete({ filename: outputFileName, tableCount: finalTables.length, size: xlsxBlob.size });
      return result;
    } catch (err) {
      ctx.fail(err, 'Scan to Excel');
      throw err;
    } finally {
      await ctx.disposeAll();
      this.activeContexts.delete(ctx.taskId);
    }
  }

  cancelTask(taskId) {
    const ctx = this.activeContexts.get(taskId);
    if (ctx) ctx.cancel();
  }
}

export const scanToExcelService = new ScanToExcelService();
export default scanToExcelService;
