/**
 * Universal Tools - Browser-Only Excel (.xlsx) -> Searchable PDF Service (Gate E — F4)
 *
 * Reuses existing dependencies and services exclusively (zero new dependencies):
 *  - `excelWorkbookParser.js` (`exceljs@4.4.0` via `exceljsLoader.js` + `magicBytes.js`)
 *  - Lazy `pdf-lib@1.17.1` + `@pdf-lib/fontkit@1.1.1`
 *  - SHA-256 verified local SIL OFL 1.1 Vietnamese fonts (`Be Vietnam Pro` 4 styles)
 *    via `src/shared/fonts/fontAssetManager.js`
 *  - `src/shared/export/mobileExportManager.js` + `src/core/DownloadManager.js`
 *  - `src/shared/lifecycle/executionContext.js`
 *
 * Produces genuine, searchable, Unicode NFC Vietnamese/English vector PDFs with
 * worksheet titles, borders, background fills, merged cells, automatic Portrait/Landscape
 * orientation, horizontal column banding for ultra-wide sheets, multi-page pagination,
 * and repeated header rows.
 */

import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager, buildExportFilename } from '../../shared/export/mobileExportManager.js';
import { ExecutionContext } from '../../shared/lifecycle/executionContext.js';
import { loadVerifiedFontFamily } from '../../shared/fonts/fontAssetManager.js';
import { detectMagicBytes } from '../../utils/magicBytes.js';
import { parseExcelWorkbook } from './excelWorkbookParser.js';
import {
  EXCEL_ERROR_CODES,
  ExcelConversionError
} from './excelConversionErrors.js';

const PDF_MIME = 'application/pdf';

const A4_PORTRAIT = Object.freeze({ width: 595.28, height: 841.89 });
const A4_LANDSCAPE = Object.freeze({ width: 841.89, height: 595.28 });
const PAGE_MARGIN = 36; // 0.5 inch
const HEADER_BAND_HEIGHT = 34;
const FOOTER_BAND_HEIGHT = 20;
const CELL_PAD_X = 4;
const CELL_PAD_Y = 3.5;
const MIN_READABLE_COL_WIDTH = 44; // Never crush columns below readable width

function hexToRgb(hex, rgbFn, fallback = [0.06, 0.09, 0.16]) {
  if (!hex || !/^[0-9A-Fa-f]{6}$/.test(hex)) {
    return rgbFn(fallback[0], fallback[1], fallback[2]);
  }
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  return rgbFn(r, g, b);
}

function selectEmbeddedFont(fonts, style) {
  const bold = Boolean(style?.bold);
  const italic = Boolean(style?.italic);
  if (bold && italic) return fonts.boldItalic;
  if (bold) return fonts.bold;
  if (italic) return fonts.italic;
  return fonts.regular;
}

/**
 * Safely wraps text to fit inside `maxWidth` points, including breaking long
 * unbroken words/numbers so cell content never clips or overlaps adjacent cells.
 */
function wrapText(text, font, fontSize, maxWidth) {
  const normalized = String(text ?? '').normalize('NFC');
  if (!normalized) return [];
  const safeMax = Math.max(12, maxWidth);
  const paragraphs = normalized.split(/\r?\n/);
  const out = [];

  for (const para of paragraphs) {
    if (para === '') {
      out.push('');
      continue;
    }
    const tokens = para.split(/(\s+)/).filter((t) => t.length > 0);
    let current = '';

    for (const token of tokens) {
      const candidate = current + token;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, fontSize);
      } catch {
        width = candidate.length * fontSize * 0.55;
      }

      if (width <= safeMax) {
        current = candidate;
      } else if (current.trim().length > 0) {
        out.push(current.trimEnd());
        const trimmed = token.trimStart();
        if (!trimmed) {
          current = '';
        } else {
          // Check if single token itself exceeds safeMax
          let tokW = 0;
          try {
            tokW = font.widthOfTextAtSize(trimmed, fontSize);
          } catch {
            tokW = trimmed.length * fontSize * 0.55;
          }
          if (tokW <= safeMax) {
            current = trimmed;
          } else {
            // Hard-wrap long unbroken token by characters
            let chunk = '';
            for (const ch of trimmed) {
              const nextChunk = chunk + ch;
              let cw = 0;
              try {
                cw = font.widthOfTextAtSize(nextChunk, fontSize);
              } catch {
                cw = nextChunk.length * fontSize * 0.55;
              }
              if (cw > safeMax && chunk.length > 0) {
                out.push(chunk);
                chunk = ch;
              } else {
                chunk = nextChunk;
              }
            }
            current = chunk;
          }
        }
      } else {
        // First token on line is already wider than safeMax -> char-wrap
        let chunk = '';
        for (const ch of token.trimStart()) {
          const nextChunk = chunk + ch;
          let cw = 0;
          try {
            cw = font.widthOfTextAtSize(nextChunk, fontSize);
          } catch {
            cw = nextChunk.length * fontSize * 0.55;
          }
          if (cw > safeMax && chunk.length > 0) {
            out.push(chunk);
            chunk = ch;
          } else {
            chunk = nextChunk;
          }
        }
        current = chunk;
      }
    }
    if (current.length > 0) {
      out.push(current.trimEnd());
    }
  }
  return out;
}

/**
 * Splits columns into readable horizontal bands when a worksheet is too wide
 * to fit on a single page without shrinking text below readable size.
 */
function buildColumnBands(colWidthsChars, usableWidth) {
  const estPts = colWidthsChars.map((ch) => Math.max(MIN_READABLE_COL_WIDTH, Math.min(220, (Number(ch) || 10) * 6.2 + 10)));
  const totalEst = estPts.reduce((a, b) => a + b, 0);

  // If all columns fit comfortably when scaled down while staying >= MIN_READABLE_COL_WIDTH
  if (colWidthsChars.length * MIN_READABLE_COL_WIDTH <= usableWidth) {
    const scale = totalEst > usableWidth ? usableWidth / totalEst : Math.min(1.25, usableWidth / Math.max(1, totalEst));
    const widths = estPts.map((w) => Math.max(MIN_READABLE_COL_WIDTH, w * scale));
    const sum = widths.reduce((a, b) => a + b, 0);
    const norm = sum > usableWidth ? widths.map((w) => (w / sum) * usableWidth) : widths;
    return [{
      startCol: 0,
      endCol: colWidthsChars.length - 1,
      colWidths: norm
    }];
  }

  // Ultra-wide worksheet: partition into multiple readable column bands
  const bands = [];
  let start = 0;
  while (start < estPts.length) {
    let end = start;
    let acc = 0;
    while (end < estPts.length) {
      const nextW = Math.min(estPts[end], usableWidth);
      if (end > start && acc + nextW > usableWidth) break;
      acc += nextW;
      end++;
    }
    const slice = estPts.slice(start, end);
    const sliceSum = slice.reduce((a, b) => a + b, 0);
    const scale = sliceSum > 0 ? usableWidth / sliceSum : 1;
    bands.push({
      startCol: start,
      endCol: end - 1,
      colWidths: slice.map((w) => w * scale)
    });
    start = end;
  }
  return bands;
}

function resolveSheetOrientation(sheet, requestedOrientation = 'auto') {
  if (requestedOrientation === 'portrait') return 'portrait';
  if (requestedOrientation === 'landscape') return 'landscape';
  const totalChars = sheet.colWidthsChars.reduce((a, b) => a + b, 0);
  return (sheet.colCount >= 6 || totalChars > 68) ? 'landscape' : 'portrait';
}

function measureRowLayout(row, band, fonts, baseFontSize) {
  const cellLayouts = [];
  let maxRowHeight = Number.isFinite(row.heightPt) && row.heightPt > 0
    ? Math.max(16, Math.min(90, row.heightPt))
    : 18;

  for (let c = band.startCol; c <= band.endCol; c++) {
    const cell = row.cells[c];
    if (!cell || cell.mergedCovered) continue;

    const clampedColSpan = Math.min(cell.colSpan || 1, band.endCol - c + 1);
    let cellW = 0;
    for (let k = 0; k < clampedColSpan; k++) {
      cellW += band.colWidths[c - band.startCol + k] || MIN_READABLE_COL_WIDTH;
    }

    const style = cell.style || {};
    const fontSize = Math.max(7.5, Math.min(16, style.fontSizePt ? style.fontSizePt * 0.85 : baseFontSize));
    const font = selectEmbeddedFont(fonts, style);
    const lines = wrapText(cell.text, font, fontSize, cellW - CELL_PAD_X * 2);
    const lineHeight = fontSize * 1.28;
    const neededHeight = Math.max(16, lines.length * lineHeight + CELL_PAD_Y * 2);

    // Only single-row cells expand this individual row height
    if ((cell.rowSpan || 1) <= 1 && neededHeight > maxRowHeight) {
      maxRowHeight = neededHeight;
    }

    cellLayouts.push({
      localCol: c - band.startCol,
      colSpan: clampedColSpan,
      rowSpan: cell.rowSpan || 1,
      width: cellW,
      font,
      fontSize,
      lineHeight,
      lines,
      style
    });
  }

  return {
    height: maxRowHeight,
    cellLayouts
  };
}

function drawCell(page, x, topY, width, height, layout, rgbFn) {
  const bottomY = topY - height;
  const style = layout.style || {};

  // 1. Cell background fill
  if (style.fillHex) {
    page.drawRectangle({
      x,
      y: bottomY,
      width,
      height,
      color: hexToRgb(style.fillHex, rgbFn, [1, 1, 1])
    });
  }

  // 2. Borders (custom or subtle grid line)
  const defaultBorderColor = rgbFn(0.80, 0.84, 0.88);
  const drawSide = (side, x1, y1, x2, y2) => {
    const thickness = side
      ? (side.style === 'thick' ? 1.5 : side.style === 'medium' ? 1.0 : 0.6)
      : 0.45;
    const color = side?.colorHex ? hexToRgb(side.colorHex, rgbFn, [0.58, 0.64, 0.72]) : defaultBorderColor;
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color });
  };

  drawSide(style.borders?.top, x, topY, x + width, topY);
  drawSide(style.borders?.bottom, x, bottomY, x + width, bottomY);
  drawSide(style.borders?.left, x, topY, x, bottomY);
  drawSide(style.borders?.right, x + width, topY, x + width, bottomY);

  // 3. Text lines
  if (!layout.lines || layout.lines.length === 0) return;

  const textColor = style.colorHex
    ? hexToRgb(style.colorHex, rgbFn, [0.06, 0.09, 0.16])
    : rgbFn(0.06, 0.09, 0.16);
  const totalTextHeight = layout.lines.length * layout.lineHeight;

  let startY;
  if (style.vertical === 'top') {
    startY = topY - CELL_PAD_Y - layout.fontSize;
  } else if (style.vertical === 'bottom') {
    startY = bottomY + CELL_PAD_Y + totalTextHeight - layout.lineHeight + (layout.lineHeight - layout.fontSize) * 0.2;
  } else {
    // middle
    const offset = Math.max(CELL_PAD_Y, (height - totalTextHeight) / 2);
    startY = topY - offset - layout.fontSize;
  }

  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i];
    if (!line) continue;
    const drawY = startY - i * layout.lineHeight;
    if (drawY < bottomY + 1) break; // Never overflow below cell boundary

    let lineW = 0;
    try {
      lineW = layout.font.widthOfTextAtSize(line, layout.fontSize);
    } catch {
      lineW = line.length * layout.fontSize * 0.55;
    }

    let drawX = x + CELL_PAD_X;
    if (style.horizontal === 'center') {
      drawX = x + Math.max(CELL_PAD_X, (width - lineW) / 2);
    } else if (style.horizontal === 'right') {
      drawX = x + Math.max(CELL_PAD_X, width - CELL_PAD_X - lineW);
    }

    try {
      page.drawText(line, {
        x: drawX,
        y: drawY,
        size: layout.fontSize,
        font: layout.font,
        color: textColor
      });
    } catch {
      // Fallback: strip unsupported control glyphs while keeping valid Unicode NFC
      const safe = line.replace(/[\u0000-\u001F\u007F]/g, '');
      if (safe) {
        page.drawText(safe, {
          x: drawX,
          y: drawY,
          size: layout.fontSize,
          font: layout.font,
          color: textColor
        });
      }
    }
  }
}

export class ExcelToPdfService {
  constructor() {
    this.activeExecutions = new Map();
  }

  cancelTask(taskId) {
    const ctx = this.activeExecutions.get(taskId);
    if (ctx) {
      ctx.cancel();
      this.activeExecutions.delete(taskId);
    }
  }

  /**
   * Reuses F3 workbook parser for metadata & preview inspection.
   */
  async inspectWorkbook(source, fileName = 'workbook.xlsx') {
    return parseExcelWorkbook(source, fileName);
  }

  /**
   * Converts an .xlsx workbook into a genuine searchable multi-page PDF Blob.
   */
  async convertExcelToPdf({
    source,
    parsedWorkbook = null,
    sourceFileName = 'workbook.xlsx',
    selectedSheetNames = null,
    orientation = 'auto',
    autoDownload = true,
    onProgress = () => {},
    taskId = null,
    signal = null
  } = {}) {
    const execCtx = new ExecutionContext({
      moduleId: 'excel-to-pdf',
      action: 'convert-excel-to-pdf',
      inputFile: { name: sourceFileName },
      onProgress
    });
    const effectiveTaskId = taskId || execCtx.taskId;
    this.activeExecutions.set(effectiveTaskId, execCtx);

    const checkCancelled = () => {
      if (execCtx.cancelled || signal?.aborted) {
        execCtx.cancel();
        throw new ExcelConversionError(EXCEL_ERROR_CODES.CANCELLED, 'Conversion was cancelled.');
      }
    };

    try {
      execCtx.reportProgress(10, 'Validating Excel workbook...');
      checkCancelled();

      const workbookData = parsedWorkbook || await parseExcelWorkbook(source, sourceFileName);
      checkCancelled();

      if (workbookData.nonEmptySheetCount === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.EMPTY_WORKBOOK,
          'All worksheets in this workbook are empty. Nothing to convert.'
        );
      }

      // Filter sheets while strictly preserving workbook order
      let targetSheets;
      if (Array.isArray(selectedSheetNames)) {
        if (selectedSheetNames.length === 0) {
          throw new ExcelConversionError(
            EXCEL_ERROR_CODES.NO_SHEETS_SELECTED,
            'Please select at least one non-empty worksheet to convert.'
          );
        }
        const allowed = new Set(selectedSheetNames);
        targetSheets = workbookData.sheets.filter((s) => !s.isEmpty && allowed.has(s.name));
        if (targetSheets.length === 0) {
          throw new ExcelConversionError(
            EXCEL_ERROR_CODES.EMPTY_WORKBOOK,
            'The selected worksheets are empty. Please select at least one worksheet containing data.'
          );
        }
      } else {
        targetSheets = workbookData.sheets.filter((s) => !s.isEmpty);
      }

      const skippedEmptyCount = workbookData.sheets.filter((s) => s.isEmpty).length;

      execCtx.reportProgress(25, 'Loading PDF engine and Vietnamese fonts...');
      checkCancelled();

      const [{ PDFDocument, rgb }, fontkitMod, fontBytes] = await Promise.all([
        import('pdf-lib'),
        import('@pdf-lib/fontkit'),
        loadVerifiedFontFamily('be-vietnam-pro')
      ]);
      checkCancelled();

      const fontkit = fontkitMod.default || fontkitMod;
      const pdfDoc = await PDFDocument.create();
      pdfDoc.registerFontkit(fontkit);

      const docTitle = workbookData.fileName.replace(/\.xlsx$/i, '');
      pdfDoc.setTitle(docTitle);
      pdfDoc.setCreator('Universal Tools');
      pdfDoc.setProducer('Universal Tools (Browser-Only PDF Engine)');

      const fonts = {
        regular: await pdfDoc.embedFont(fontBytes.regular, { subset: true }),
        bold: await pdfDoc.embedFont(fontBytes.bold, { subset: true }),
        italic: await pdfDoc.embedFont(fontBytes.italic, { subset: true }),
        boldItalic: await pdfDoc.embedFont(fontBytes.boldItalic, { subset: true })
      };

      const pageMetaList = []; // { page, sheetName, pageWidth, pageHeight }
      const orientationsUsed = [];
      let totalRows = 0;

      for (let sIdx = 0; sIdx < targetSheets.length; sIdx++) {
        checkCancelled();
        const sheet = targetSheets[sIdx];
        totalRows += sheet.rowCount;
        const pct = 35 + Math.round(((sIdx + 1) / targetSheets.length) * 45);
        execCtx.reportProgress(pct, `Rendering worksheet "${sheet.name}" (${sIdx + 1}/${targetSheets.length})...`);

        const sheetOrient = resolveSheetOrientation(sheet, orientation);
        orientationsUsed.push({ sheet: sheet.name, orientation: sheetOrient });

        const pageDim = sheetOrient === 'landscape' ? A4_LANDSCAPE : A4_PORTRAIT;
        const usableWidth = pageDim.width - PAGE_MARGIN * 2;
        const contentTopY = pageDim.height - PAGE_MARGIN - HEADER_BAND_HEIGHT;
        const contentBottomY = PAGE_MARGIN + FOOTER_BAND_HEIGHT;
        const bands = buildColumnBands(sheet.colWidthsChars, usableWidth);
        const baseFontSize = sheet.colCount >= 10 ? 8 : 9;

        for (let bIdx = 0; bIdx < bands.length; bIdx++) {
          const band = bands[bIdx];
          const colOffsets = [];
          let cx = PAGE_MARGIN;
          for (const w of band.colWidths) {
            colOffsets.push(cx);
            cx += w;
          }

          // Pre-measure every row in this band
          const measuredRows = sheet.rows.map((r) => measureRowLayout(r, band, fonts, baseFontSize));
          const canRepeatHeader = sheet.rows.length > 1 &&
            !sheet.rows[0].cells.some((c) => !c.mergedCovered && (c.rowSpan || 1) > 1);
          const headerRowLayout = canRepeatHeader ? measuredRows[0] : null;

          const startNewPage = () => {
            const page = pdfDoc.addPage([pageDim.width, pageDim.height]);
            // Title + worksheet heading banner
            const bandLabel = bands.length > 1 ? ` (${bIdx + 1}/${bands.length})` : '';
            const headingText = `${sheet.name}${bandLabel}`;
            page.drawText(headingText, {
              x: PAGE_MARGIN,
              y: pageDim.height - PAGE_MARGIN - 14,
              size: 13,
              font: fonts.bold,
              color: rgb(0.06, 0.09, 0.16)
            });
            page.drawText(docTitle, {
              x: PAGE_MARGIN,
              y: pageDim.height - PAGE_MARGIN - 26,
              size: 8,
              font: fonts.regular,
              color: rgb(0.39, 0.45, 0.55)
            });
            page.drawLine({
              start: { x: PAGE_MARGIN, y: contentTopY + 4 },
              end: { x: pageDim.width - PAGE_MARGIN, y: contentTopY + 4 },
              thickness: 0.75,
              color: rgb(0.75, 0.80, 0.86)
            });
            pageMetaList.push({ page, sheetName: sheet.name, pageWidth: pageDim.width });
            return { page, cursorY: contentTopY };
          };

          // Paginate rows cleanly
          let { page, cursorY } = startNewPage();
          let pageRowStart = 0;
          let rIdx = 0;

          while (rIdx < measuredRows.length) {
            checkCancelled();
            const rowLayout = measuredRows[rIdx];

            // If row doesn't fit on current page and we already placed at least 1 row, advance page
            if (cursorY - rowLayout.height < contentBottomY && rIdx > pageRowStart) {
              ({ page, cursorY } = startNewPage());
              pageRowStart = rIdx;
              // Repeat header row on continuation pages
              if (headerRowLayout && rIdx > 0 && cursorY - headerRowLayout.height >= contentBottomY) {
                for (const cl of headerRowLayout.cellLayouts) {
                  drawCell(page, colOffsets[cl.localCol], cursorY, cl.width, headerRowLayout.height, cl, rgb);
                }
                cursorY -= headerRowLayout.height;
              }
            }

            // Compute total height available for rowSpan cells on current page
            for (const cl of rowLayout.cellLayouts) {
              let drawH = rowLayout.height;
              if (cl.rowSpan > 1) {
                let spannedH = rowLayout.height;
                for (let k = 1; k < cl.rowSpan && (rIdx + k) < measuredRows.length; k++) {
                  const nextH = measuredRows[rIdx + k].height;
                  if (cursorY - (spannedH + nextH) < contentBottomY) break;
                  spannedH += nextH;
                }
                drawH = spannedH;
              }
              drawCell(page, colOffsets[cl.localCol], cursorY, cl.width, drawH, cl, rgb);
            }

            cursorY -= rowLayout.height;
            rIdx++;
          }
        }
      }

      // Stamp consistent page footers
      const totalPages = pageMetaList.length;
      for (let i = 0; i < totalPages; i++) {
        const meta = pageMetaList[i];
        const footerText = `${meta.sheetName}  •  ${i + 1} / ${totalPages}`;
        meta.page.drawText(footerText, {
          x: PAGE_MARGIN,
          y: PAGE_MARGIN - 12,
          size: 8,
          font: fonts.regular,
          color: rgb(0.45, 0.50, 0.58)
        });
      }

      execCtx.reportProgress(88, 'Finalizing PDF document...');
      checkCancelled();

      const pdfBytes = await pdfDoc.save();
      const bytes = new Uint8Array(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);

      if (detectMagicBytes(bytes) !== PDF_MIME || bytes.byteLength === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.CONVERSION_FAILED,
          'Generated PDF failed binary signature verification.'
        );
      }

      const pdfBlob = new Blob([bytes], { type: PDF_MIME });
      const filename = buildExportFilename(workbookData.fileName, 'converted', 'pdf', 'spreadsheet');

      let exportDelivery = null;
      if (autoDownload) {
        execCtx.reportProgress(95, 'Preparing file delivery...');
        exportDelivery = await mobileExportManager.exportDocument({
          blob: pdfBlob,
          filename,
          format: 'pdf',
          artifactKey: 'f4_excel_to_pdf',
          sourceFingerprint: `${workbookData.fileName}:${workbookData.byteLength}:${orientation}:${targetSheets.map((s) => s.name).join('|')}`,
          fallbackDownloadMgr: downloadManager
        });
      }

      execCtx.reportProgress(100, 'Conversion completed.');
      execCtx.complete({ name: filename, size: bytes.byteLength, mimeType: PDF_MIME });

      return {
        pdfBlob,
        bytes,
        filename,
        size: bytes.byteLength,
        mimeType: PDF_MIME,
        pageCount: totalPages,
        sheetCount: targetSheets.length,
        sheetNames: targetSheets.map((s) => s.name),
        skippedEmptyCount,
        totalRows,
        orientationsUsed,
        formulaCellCount: workbookData.stats.formulaCellCount,
        formulaCellsWithoutCache: workbookData.stats.formulaCellsWithoutCache,
        truncatedSheets: workbookData.stats.truncatedSheets,
        exportDelivery
      };
    } catch (err) {
      const wrapped = err instanceof ExcelConversionError
        ? err
        : new ExcelConversionError(
            EXCEL_ERROR_CODES.CONVERSION_FAILED,
            err?.message || 'Unexpected error during Excel to PDF conversion.'
          );
      execCtx.fail(wrapped, 'Excel → PDF');
      throw wrapped;
    } finally {
      await execCtx.disposeAll();
      this.activeExecutions.delete(effectiveTaskId);
    }
  }
}

export const excelToPdfService = new ExcelToPdfService();
