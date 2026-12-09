/**
 * Universal Tools - Browser-Only Excel (.xlsx) -> Editable Word (.docx) Service (Gate D — F3)
 *
 * Reuses existing dependencies only:
 *  - `excelWorkbookParser.js` (`exceljs@4.4.0` via `exceljsLoader.js` + `magicBytes.js`)
 *  - Lazy dynamic `import('docx')` (`docx@9.15.4`)
 *  - `src/shared/export/mobileExportManager.js` + `src/core/DownloadManager.js`
 *  - `src/shared/lifecycle/executionContext.js`
 *
 * Produces genuine editable OpenXML Word (.docx) documents with native headings,
 * paragraphs, tables, merged cells (columnSpan/rowSpan), cell shading, borders,
 * text formatting, proportional column widths, row heights, and automatic
 * Portrait/Landscape orientation per worksheet.
 */

import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager, buildExportFilename } from '../../shared/export/mobileExportManager.js';
import { ExecutionContext } from '../../shared/lifecycle/executionContext.js';
import { detectMagicBytes } from '../../utils/magicBytes.js';
import { parseExcelWorkbook } from './excelWorkbookParser.js';
import {
  EXCEL_ERROR_CODES,
  ExcelConversionError
} from './excelConversionErrors.js';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Standard A4 geometry in twips (1 inch = 1440 twips, 1 pt = 20 twips)
const A4_PORTRAIT_WIDTH = 11906;
const A4_PORTRAIT_HEIGHT = 16838;
const MARGIN_TWIPS = 720; // 0.5 inch margins for comfortable table room

function mapBorderStyle(excelStyle, BorderStyle) {
  switch (excelStyle) {
    case 'medium':
    case 'thick':
      return { style: BorderStyle.SINGLE, size: excelStyle === 'thick' ? 12 : 8 };
    case 'dashed':
    case 'mediumdashed':
      return { style: BorderStyle.DASHED, size: 4 };
    case 'dotted':
    case 'hair':
      return { style: BorderStyle.DOTTED, size: 4 };
    case 'double':
      return { style: BorderStyle.DOUBLE, size: 6 };
    case 'thin':
    default:
      return { style: BorderStyle.SINGLE, size: 4 };
  }
}

function buildCellBorders(bordersObj, BorderStyle) {
  const defaultBorder = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
  const mapSide = (side) => {
    if (!side) return defaultBorder;
    const mapped = mapBorderStyle(side.style, BorderStyle);
    return {
      style: mapped.style,
      size: mapped.size,
      color: side.colorHex || '94A3B8'
    };
  };
  return {
    top: mapSide(bordersObj?.top),
    bottom: mapSide(bordersObj?.bottom),
    left: mapSide(bordersObj?.left),
    right: mapSide(bordersObj?.right)
  };
}

function mapHorizontalAlign(align, AlignmentType) {
  switch (align) {
    case 'center':
      return AlignmentType.CENTER;
    case 'right':
      return AlignmentType.RIGHT;
    case 'justify':
      return AlignmentType.JUSTIFIED;
    case 'left':
    default:
      return AlignmentType.LEFT;
  }
}

function mapVerticalAlign(align, VerticalAlign) {
  switch (align) {
    case 'top':
      return VerticalAlign.TOP;
    case 'bottom':
      return VerticalAlign.BOTTOM;
    case 'middle':
    case 'center':
    default:
      return VerticalAlign.CENTER;
  }
}

function computeColumnWidthsTwips(colWidthsChars, usableWidthTwips) {
  const count = Math.max(1, colWidthsChars.length);
  const raw = colWidthsChars.map((w) => Math.max(4, Number(w) || 10));
  const totalChars = raw.reduce((acc, v) => acc + v, 0) || count * 10;

  // Enforce a readable minimum width per column when possible
  const minColTwips = Math.min(600, Math.floor(usableWidthTwips / count));
  const widths = raw.map((w) => Math.max(minColTwips, Math.round((w / totalChars) * usableWidthTwips)));

  // Normalize sum to match usableWidthTwips cleanly
  const sum = widths.reduce((a, b) => a + b, 0);
  if (sum > 0 && sum !== usableWidthTwips) {
    const scale = usableWidthTwips / sum;
    let running = 0;
    for (let i = 0; i < widths.length; i++) {
      if (i === widths.length - 1) {
        widths[i] = Math.max(240, usableWidthTwips - running);
      } else {
        widths[i] = Math.max(240, Math.round(widths[i] * scale));
        running += widths[i];
      }
    }
  }
  return widths;
}

function buildCellParagraphs(cellData, docxModule) {
  const { Paragraph, TextRun, AlignmentType, UnderlineType } = docxModule;
  const style = cellData.style || {};
  const alignment = mapHorizontalAlign(style.horizontal, AlignmentType);
  const baseFont = style.fontFamily || 'Calibri';
  const baseHalfPt = Math.max(14, Math.min(96, Math.round((style.fontSizePt || 10) * 2)));

  // Rich text runs (may contain embedded newlines)
  if (Array.isArray(cellData.runs) && cellData.runs.length > 0) {
    const lineGroups = [[]];
    for (const run of cellData.runs) {
      const parts = String(run.text || '').split(/\r?\n/);
      parts.forEach((part, idx) => {
        if (idx > 0) lineGroups.push([]);
        const opts = {
          text: part,
          font: run.fontFamily || baseFont,
          size: run.fontSizePt ? Math.max(14, Math.min(96, Math.round(run.fontSizePt * 2))) : baseHalfPt,
          bold: Boolean(run.bold || style.bold),
          italics: Boolean(run.italic || style.italic),
          strike: Boolean(run.strike || style.strike)
        };
        if ((run.underline || style.underline) && UnderlineType) {
          opts.underline = { type: UnderlineType.SINGLE };
        }
        const color = run.colorHex || style.colorHex;
        if (color && /^[0-9A-Fa-f]{6}$/.test(color)) {
          opts.color = color;
        }
        lineGroups[lineGroups.length - 1].push(new TextRun(opts));
      });
    }
    return lineGroups.map((runs) => new Paragraph({
      alignment,
      spacing: { before: 20, after: 20, line: 240 },
      children: runs.length > 0 ? runs : [new TextRun({ text: '', font: baseFont, size: baseHalfPt })]
    }));
  }

  // Standard plain text / formatted number / date (supports multiline cell text)
  const lines = String(cellData.text ?? '').split(/\r?\n/);
  return lines.map((lineText) => {
    const opts = {
      text: lineText,
      font: baseFont,
      size: baseHalfPt,
      bold: Boolean(style.bold),
      italics: Boolean(style.italic),
      strike: Boolean(style.strike)
    };
    if (style.underline && UnderlineType) {
      opts.underline = { type: UnderlineType.SINGLE };
    }
    if (style.colorHex && /^[0-9A-Fa-f]{6}$/.test(style.colorHex)) {
      opts.color = style.colorHex;
    }
    return new Paragraph({
      alignment,
      spacing: { before: 20, after: 20, line: 240 },
      children: [new TextRun(opts)]
    });
  });
}

function buildWorksheetSection(sheet, docxModule) {
  const {
    Paragraph,
    TextRun,
    HeadingLevel,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
    ShadingType,
    VerticalAlign,
    HeightRule,
    PageOrientation
  } = docxModule;

  // Choose Landscape automatically for wide worksheets (>= 7 cols or estimated > 75 chars)
  const totalChars = sheet.colWidthsChars.reduce((a, b) => a + b, 0);
  const useLandscape = sheet.colCount >= 7 || totalChars > 75;
  const pageWidth = useLandscape ? A4_PORTRAIT_HEIGHT : A4_PORTRAIT_WIDTH;
  const pageHeight = useLandscape ? A4_PORTRAIT_WIDTH : A4_PORTRAIT_HEIGHT;
  const usableWidthTwips = pageWidth - MARGIN_TWIPS * 2;
  const colWidthsTwips = computeColumnWidthsTwips(sheet.colWidthsChars, usableWidthTwips);

  // Heading paragraph for worksheet name
  const headingPara = new Paragraph({
    heading: HeadingLevel.HEADING_1,
    keepNext: true,
    spacing: { before: 120, after: 120 },
    children: [
      new TextRun({
        text: sheet.name,
        bold: true,
        font: 'Calibri',
        size: 28
      })
    ]
  });

  const tableRows = [];
  for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
    const row = sheet.rows[rIdx];
    const rowCells = [];

    for (let cIdx = 0; cIdx < row.cells.length; cIdx++) {
      const cell = row.cells[cIdx];
      if (cell.mergedCovered) continue;

      // Compute combined width for horizontal span
      let spanWidth = 0;
      for (let k = 0; k < cell.colSpan && (cIdx + k) < colWidthsTwips.length; k++) {
        spanWidth += colWidthsTwips[cIdx + k];
      }
      if (spanWidth <= 0) spanWidth = colWidthsTwips[cIdx] || 1000;

      const cellOpts = {
        width: { size: spanWidth, type: WidthType.DXA },
        borders: buildCellBorders(cell.style?.borders, BorderStyle),
        verticalAlign: mapVerticalAlign(cell.style?.vertical, VerticalAlign),
        margins: { top: 60, bottom: 60, left: 90, right: 90 },
        children: buildCellParagraphs(cell, docxModule)
      };

      if (cell.colSpan > 1) {
        cellOpts.columnSpan = cell.colSpan;
      }
      if (cell.rowSpan > 1) {
        cellOpts.rowSpan = cell.rowSpan;
      }
      if (cell.style?.fillHex && /^[0-9A-Fa-f]{6}$/.test(cell.style.fillHex)) {
        cellOpts.shading = {
          type: ShadingType.CLEAR,
          color: 'auto',
          fill: cell.style.fillHex
        };
      }

      rowCells.push(new TableCell(cellOpts));
    }

    if (rowCells.length === 0) continue;

    const rowOpts = {
      children: rowCells,
      cantSplit: true
    };
    // Repeat first row as header across page breaks when it does not span multiple rows
    if (rIdx === 0 && !row.cells.some((c) => !c.mergedCovered && c.rowSpan > 1)) {
      rowOpts.tableHeader = true;
    }
    if (Number.isFinite(row.heightPt) && row.heightPt > 0 && HeightRule) {
      rowOpts.height = {
        value: Math.round(row.heightPt * 20),
        rule: HeightRule.ATLEAST
      };
    }

    tableRows.push(new TableRow(rowOpts));
  }

  const children = [headingPara];
  if (tableRows.length > 0) {
    children.push(
      new Table({
        width: { size: usableWidthTwips, type: WidthType.DXA },
        columnWidths: colWidthsTwips,
        rows: tableRows
      })
    );
  }

  return {
    properties: {
      page: {
        size: {
          width: pageWidth,
          height: pageHeight,
          orientation: useLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT
        },
        margin: {
          top: MARGIN_TWIPS,
          bottom: MARGIN_TWIPS,
          left: MARGIN_TWIPS,
          right: MARGIN_TWIPS
        }
      }
    },
    children
  };
}

async function packDocxToUint8Array(doc, Packer) {
  if (typeof Packer.toBlob === 'function' && typeof Blob !== 'undefined') {
    const blob = await Packer.toBlob(doc);
    if (typeof blob.arrayBuffer === 'function') {
      const ab = await blob.arrayBuffer();
      return { blob, bytes: new Uint8Array(ab) };
    }
  }
  if (typeof Packer.toBuffer === 'function') {
    const buf = await Packer.toBuffer(doc);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const blob = new Blob([bytes], { type: DOCX_MIME });
    return { blob, bytes };
  }
  throw new ExcelConversionError(
    EXCEL_ERROR_CODES.CONVERSION_FAILED,
    'DOCX Packer does not expose toBlob or toBuffer.'
  );
}

export class ExcelToWordService {
  constructor() {
    this.activeExecutions = new Map();
  }

  cancelTask(taskId) {
    const ctx = this.activeExecutions.get(taskId);
    if (ctx) {
      ctx.cancel('User cancelled Excel to Word conversion');
      this.activeExecutions.delete(taskId);
    }
  }

  /**
   * Parses workbook metadata and preview rows for UI worksheet selection.
   */
  async inspectWorkbook(source, fileName = 'workbook.xlsx') {
    const parsed = await parseExcelWorkbook(source, fileName);
    return parsed;
  }

  /**
   * Converts an .xlsx workbook (or pre-parsed workbook) to an editable .docx Blob.
   */
  async convertExcelToDocx({
    source,
    parsedWorkbook = null,
    sourceFileName = 'workbook.xlsx',
    selectedSheetNames = null,
    autoDownload = true,
    onProgress = () => {},
    taskId = null,
    signal = null
  } = {}) {
    const execCtx = new ExecutionContext({
      moduleId: 'excel-to-word',
      action: 'convert-excel-to-docx',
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

      execCtx.reportProgress(35, 'Loading Word document generator...');
      checkCancelled();

      const docxModule = await import('docx');
      const { Document, Packer } = docxModule;
      checkCancelled();

      const sections = [];
      let totalRows = 0;
      let totalCells = 0;
      let mergedCellCount = 0;

      for (let i = 0; i < targetSheets.length; i++) {
        checkCancelled();
        const sheet = targetSheets[i];
        const pct = 40 + Math.round(((i + 1) / targetSheets.length) * 40);
        execCtx.reportProgress(pct, `Converting worksheet "${sheet.name}" (${i + 1}/${targetSheets.length})...`);

        totalRows += sheet.rowCount;
        for (const r of sheet.rows) {
          for (const c of r.cells) {
            if (!c.mergedCovered) {
              totalCells += 1;
              if (c.rowSpan > 1 || c.colSpan > 1) mergedCellCount += 1;
            }
          }
        }

        sections.push(buildWorksheetSection(sheet, docxModule));
      }

      execCtx.reportProgress(85, 'Packaging editable Word (.docx) document...');
      checkCancelled();

      const doc = new Document({
        creator: 'Universal Tools',
        title: workbookData.fileName.replace(/\.xlsx$/i, ''),
        description: 'Converted locally from Excel (.xlsx) to editable Word (.docx) via Universal Tools',
        sections
      });

      const { blob: docxBlob, bytes } = await packDocxToUint8Array(doc, Packer);
      checkCancelled();

      // Verify genuine OpenXML DOCX signature
      const detectedOut = detectMagicBytes(bytes);
      if (detectedOut !== DOCX_MIME || bytes.byteLength === 0) {
        throw new ExcelConversionError(
          EXCEL_ERROR_CODES.CONVERSION_FAILED,
          'Generated DOCX failed OpenXML signature validation.'
        );
      }

      const filename = buildExportFilename(workbookData.fileName, 'converted', 'docx', 'spreadsheet');

      let exportDelivery = null;
      if (autoDownload) {
        execCtx.reportProgress(95, 'Preparing file delivery...');
        exportDelivery = await mobileExportManager.exportDocument({
          blob: docxBlob,
          filename,
          format: 'docx',
          artifactKey: 'f3_excel_to_word',
          sourceFingerprint: `${workbookData.fileName}:${workbookData.byteLength}:${targetSheets.map((s) => s.name).join('|')}`,
          fallbackDownloadMgr: downloadManager
        });
      }

      execCtx.reportProgress(100, 'Conversion completed.');
      execCtx.complete({ name: filename, size: bytes.byteLength, mimeType: DOCX_MIME });

      return {
        docxBlob,
        bytes,
        filename,
        size: bytes.byteLength,
        mimeType: DOCX_MIME,
        sheetCount: targetSheets.length,
        sheetNames: targetSheets.map((s) => s.name),
        skippedEmptyCount,
        totalRows,
        totalCells,
        mergedCellCount,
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
            err?.message || 'Unexpected error during Excel to Word conversion.'
          );
      execCtx.fail(wrapped, 'Excel → Word');
      throw wrapped;
    } finally {
      await execCtx.disposeAll();
      this.activeExecutions.delete(effectiveTaskId);
    }
  }
}

export const excelToWordService = new ExcelToWordService();
