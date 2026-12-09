/**
 * Universal Tools - Browser-Only Excel (.xlsx) Validator & Rich Workbook Parser
 *
 * Uses existing dependencies only:
 *  - `src/utils/magicBytes.js` for OpenXML ZIP Central Directory signature verification
 *  - `src/shared/excel/exceljsLoader.js` for lazy browser-safe `exceljs@4.4.0` loading
 *
 * Extracts worksheet order, cell values (including cached formula results without
 * fabricating recalculated values), number/date formatting, rich text runs, fonts,
 * fills, borders, alignments, merged cell spans, column widths, and row heights.
 */

import { detectMagicBytes } from '../../utils/magicBytes.js';
import { loadExcelJS } from '../../shared/excel/exceljsLoader.js';
import {
  EXCEL_ERROR_CODES,
  EXCEL_LIMITS,
  ExcelConversionError
} from './excelConversionErrors.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Standard Excel theme color palette approximation (Office 2013+ default theme)
const OFFICE_THEME_HEX = [
  'FFFFFF', // 0: lt1 (background 1)
  '000000', // 1: dk1 (text 1)
  'E7E6E6', // 2: lt2
  '44546A', // 3: dk2
  '4472C4', // 4: accent1
  'ED7D31', // 5: accent2
  'A5A5A5', // 6: accent3
  'FFC000', // 7: accent4
  '5B9BD5', // 8: accent5
  '70AD47'  // 9: accent6
];

function applyTintToHex(hex, tint) {
  if (!hex || !Number.isFinite(tint) || tint === 0) return hex;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const adjust = (c) => {
    const val = tint < 0 ? c * (1 + tint) : c + (255 - c) * tint;
    return Math.max(0, Math.min(255, Math.round(val)));
  };
  return [adjust(r), adjust(g), adjust(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export function resolveExcelColorHex(colorObj) {
  if (!colorObj || typeof colorObj !== 'object') return null;
  if (typeof colorObj.argb === 'string') {
    const clean = colorObj.argb.trim().replace(/^#/, '');
    if (/^[0-9A-Fa-f]{8}$/.test(clean)) {
      // Ignore fully transparent ARGB (00xxxxxx)
      if (clean.slice(0, 2) === '00') return null;
      return clean.slice(2).toUpperCase();
    }
    if (/^[0-9A-Fa-f]{6}$/.test(clean)) {
      return clean.toUpperCase();
    }
  }
  if (Number.isInteger(colorObj.theme) && colorObj.theme >= 0 && colorObj.theme < OFFICE_THEME_HEX.length) {
    const base = OFFICE_THEME_HEX[colorObj.theme];
    return applyTintToHex(base, Number(colorObj.tint) || 0);
  }
  return null;
}

/**
 * Parses an A1 cell reference (e.g. "B12") into 1-based { row, col }.
 */
export function parseCellRef(ref) {
  const m = String(ref || '').trim().match(/^\$?([A-Za-z]+)\$?(\d+)$/);
  if (!m) return null;
  const letters = m[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { row: parseInt(m[2], 10), col };
}

/**
 * Parses an A1 merge range (e.g. "A1:C2") into 1-based bounds.
 */
export function parseMergeRange(rangeStr) {
  const parts = String(rangeStr || '').split(':');
  if (parts.length !== 2) return null;
  const start = parseCellRef(parts[0]);
  const end = parseCellRef(parts[1]);
  if (!start || !end) return null;
  return {
    top: Math.min(start.row, end.row),
    left: Math.min(start.col, end.col),
    bottom: Math.max(start.row, end.row),
    right: Math.max(start.col, end.col)
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatExcelDate(date, numFmt = '') {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const y = date.getUTCFullYear();
  const m = pad2(date.getUTCMonth() + 1);
  const d = pad2(date.getUTCDate());
  const hh = pad2(date.getUTCHours());
  const mm = pad2(date.getUTCMinutes());
  const fmt = String(numFmt || '').toLowerCase();

  const hasTime = /h+[:.]m+/.test(fmt) && (date.getUTCHours() !== 0 || date.getUTCMinutes() !== 0);
  let datePart = `${y}-${m}-${d}`;
  if (/^d{1,2}[/-]m{1,2}[/-]y{2,4}/.test(fmt)) {
    datePart = `${d}/${m}/${y}`;
  } else if (/^m{1,2}[/-]d{1,2}[/-]y{2,4}/.test(fmt)) {
    datePart = `${m}/${d}/${y}`;
  }
  return hasTime ? `${datePart} ${hh}:${mm}` : datePart;
}

export function formatExcelNumber(num, numFmt = '') {
  if (!Number.isFinite(num)) return String(num);
  const fmt = String(numFmt || '').trim();
  if (!fmt || fmt.toLowerCase() === 'general') {
    // Avoid ugly floating-point tails like 0.30000000000000004
    return Number.isInteger(num) ? String(num) : String(Number(num.toPrecision(12)));
  }

  // Extract positive section when multi-section format (pos;neg;zero;text)
  const primary = fmt.split(';')[0].replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').trim();

  // Percentage
  if (primary.includes('%')) {
    const decMatch = primary.match(/\.([0#]+)/);
    const decimals = decMatch ? decMatch[1].length : 0;
    return `${(num * 100).toFixed(decimals)}%`;
  }

  // Currency prefix/suffix detection
  let prefix = '';
  let suffix = '';
  if (fmt.includes('$')) prefix = '$';
  else if (fmt.includes('€')) prefix = '€';
  else if (fmt.includes('£')) prefix = '£';
  else if (fmt.includes('₫') || /"VND"/i.test(fmt)) suffix = ' ₫';

  const decMatch = primary.match(/\.([0#]+)/);
  const decimals = decMatch ? decMatch[1].length : 0;
  const hasThousands = primary.includes(',');

  let formatted;
  if (hasThousands) {
    formatted = num.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  } else if (decMatch) {
    formatted = num.toFixed(decimals);
  } else {
    formatted = Number.isInteger(num) ? String(num) : String(Number(num.toPrecision(12)));
  }

  if (num < 0 && prefix) {
    return `-${prefix}${formatted.replace(/^-/, '')}${suffix}`;
  }
  return `${prefix}${formatted}${suffix}`;
}

function extractCellValueAndRuns(cell, stats) {
  const raw = cell?.value;
  const numFmt = cell?.numFmt || '';

  if (raw === null || raw === undefined) {
    return { text: '', valueType: 'empty', runs: null, isFormula: false };
  }

  if (typeof raw === 'string') {
    return { text: raw.normalize('NFC'), valueType: 'string', runs: null, isFormula: false };
  }

  if (typeof raw === 'number') {
    return {
      text: formatExcelNumber(raw, numFmt),
      valueType: 'number',
      runs: null,
      isFormula: false
    };
  }

  if (typeof raw === 'boolean') {
    return { text: raw ? 'TRUE' : 'FALSE', valueType: 'boolean', runs: null, isFormula: false };
  }

  if (raw instanceof Date) {
    return {
      text: formatExcelDate(raw, numFmt),
      valueType: 'date',
      runs: null,
      isFormula: false
    };
  }

  if (typeof raw === 'object') {
    // RichText cell
    if (Array.isArray(raw.richText)) {
      const runs = raw.richText.map((part) => {
        const pf = part.font || {};
        return {
          text: String(part.text || '').normalize('NFC'),
          bold: Boolean(pf.bold),
          italic: Boolean(pf.italic),
          underline: Boolean(pf.underline),
          strike: Boolean(pf.strike),
          fontFamily: pf.name || null,
          fontSizePt: Number.isFinite(pf.size) ? pf.size : null,
          colorHex: resolveExcelColorHex(pf.color)
        };
      });
      const fullText = runs.map((r) => r.text).join('');
      return { text: fullText, valueType: 'richText', runs, isFormula: false };
    }

    // Hyperlink cell
    if ('hyperlink' in raw) {
      const linkText = typeof raw.text === 'string'
        ? raw.text
        : (raw.text?.richText ? raw.text.richText.map((p) => p.text || '').join('') : String(raw.hyperlink || ''));
      return { text: linkText.normalize('NFC'), valueType: 'hyperlink', runs: null, isFormula: false };
    }

    // Formula cell: preserve cached result ONLY; never invent/recalculate values
    if ('formula' in raw || 'sharedFormula' in raw) {
      stats.formulaCellCount += 1;
      const res = raw.result;
      if (res === null || res === undefined) {
        stats.formulaCellsWithoutCache += 1;
        return { text: '', valueType: 'formula_uncached', runs: null, isFormula: true };
      }
      if (res instanceof Date) {
        return { text: formatExcelDate(res, numFmt), valueType: 'date', runs: null, isFormula: true };
      }
      if (typeof res === 'number') {
        return { text: formatExcelNumber(res, numFmt), valueType: 'number', runs: null, isFormula: true };
      }
      if (typeof res === 'boolean') {
        return { text: res ? 'TRUE' : 'FALSE', valueType: 'boolean', runs: null, isFormula: true };
      }
      if (typeof res === 'object' && 'error' in res) {
        return { text: String(res.error || '#ERR'), valueType: 'error', runs: null, isFormula: true };
      }
      return { text: String(res).normalize('NFC'), valueType: 'string', runs: null, isFormula: true };
    }

    // Error value object (e.g. { error: '#DIV/0!' })
    if ('error' in raw) {
      return { text: String(raw.error || '#ERR'), valueType: 'error', runs: null, isFormula: false };
    }
  }

  return { text: String(raw).normalize('NFC'), valueType: 'string', runs: null, isFormula: false };
}

function extractBorderSide(side) {
  if (!side || !side.style) return null;
  return {
    style: String(side.style).toLowerCase(),
    colorHex: resolveExcelColorHex(side.color) || 'CBD5E1'
  };
}

function extractCellStyle(cell, valueType) {
  const font = cell?.font || {};
  const fill = cell?.fill || {};
  const border = cell?.border || {};
  const align = cell?.alignment || {};

  let fillHex = null;
  if (fill.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
    fillHex = resolveExcelColorHex(fill.fgColor) || resolveExcelColorHex(fill.bgColor);
  }

  let horizontal = align.horizontal ? String(align.horizontal).toLowerCase() : null;
  if (!horizontal) {
    horizontal = valueType === 'number' ? 'right' : 'left';
  }

  const vertical = align.vertical ? String(align.vertical).toLowerCase() : 'middle';

  return {
    fontFamily: font.name || 'Calibri',
    fontSizePt: Number.isFinite(font.size) ? Math.max(7, Math.min(48, font.size)) : 10,
    bold: Boolean(font.bold),
    italic: Boolean(font.italic),
    underline: Boolean(font.underline),
    strike: Boolean(font.strike),
    colorHex: resolveExcelColorHex(font.color),
    fillHex,
    borders: {
      top: extractBorderSide(border.top),
      bottom: extractBorderSide(border.bottom),
      left: extractBorderSide(border.left),
      right: extractBorderSide(border.right)
    },
    horizontal,
    vertical,
    wrapText: Boolean(align.wrapText)
  };
}

function hasVisualStyling(style) {
  if (!style) return false;
  return Boolean(
    style.fillHex ||
    style.borders?.top ||
    style.borders?.bottom ||
    style.borders?.left ||
    style.borders?.right
  );
}

/**
 * Normalizes input (File | Blob | ArrayBuffer | Uint8Array) to Uint8Array and validates
 * extension, size, and OpenXML XLSX binary signature.
 */
export async function validateXlsxInput(source, fileName = 'workbook.xlsx') {
  if (!source) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.EMPTY_INPUT,
      'No Excel workbook provided.'
    );
  }

  const name = String(fileName || source.name || 'workbook.xlsx');
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';

  if (ext === 'xls') {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.LEGACY_XLS_UNSUPPORTED,
      'Legacy .xls (BIFF8) format is not supported. Please save the workbook as .xlsx and try again.'
    );
  }

  if (ext && ext !== 'xlsx') {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.UNSUPPORTED_FORMAT,
      `Unsupported file format (.${ext}). Only .xlsx Excel workbooks are supported.`
    );
  }

  let bytes;
  if (source instanceof Uint8Array) {
    bytes = source;
  } else if (source instanceof ArrayBuffer) {
    bytes = new Uint8Array(source);
  } else if (typeof source.arrayBuffer === 'function') {
    bytes = new Uint8Array(await source.arrayBuffer());
  } else if (ArrayBuffer.isView(source)) {
    bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  } else {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.UNSUPPORTED_FORMAT,
      'Unsupported input source type for Excel conversion.'
    );
  }

  if (bytes.byteLength === 0) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.EMPTY_INPUT,
      'The selected Excel file is empty (0 bytes).'
    );
  }

  if (bytes.byteLength > EXCEL_LIMITS.MAX_FILE_BYTES) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.FILE_TOO_LARGE,
      `Excel file exceeds the ${(EXCEL_LIMITS.MAX_FILE_BYTES / (1024 * 1024)).toFixed(0)} MB browser processing limit.`
    );
  }

  // Check OLE2 Compound File header (legacy .xls renamed to .xlsx)
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0xD0 && bytes[1] === 0xCF && bytes[2] === 0x11 && bytes[3] === 0xE0
  ) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.LEGACY_XLS_UNSUPPORTED,
      'This file uses the legacy binary .xls format. Please convert it to .xlsx first.'
    );
  }

  const detected = detectMagicBytes(bytes);
  if (detected !== XLSX_MIME) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK,
      'Invalid or corrupted .xlsx workbook (missing required OpenXML spreadsheet structure).'
    );
  }

  return { bytes, fileName: name };
}

/**
 * Parses an .xlsx workbook into a normalized, style-preserving in-memory model.
 * Preserves exact worksheet order and reports unsupported/uncached formula stats.
 */
export async function parseExcelWorkbook(source, fileName = 'workbook.xlsx') {
  const { bytes, fileName: safeName } = await validateXlsxInput(source, fileName);

  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();

  try {
    // Pass clean ArrayBuffer slice to avoid offset issues across Node/browser buffers
    const cleanAb = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    await workbook.xlsx.load(cleanAb);
  } catch (err) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.CORRUPTED_WORKBOOK,
      `Failed to read .xlsx workbook: ${err?.message || 'corrupted or encrypted archive'}`
    );
  }

  const rawSheets = Array.isArray(workbook.worksheets) ? workbook.worksheets : [];
  if (rawSheets.length === 0) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.EMPTY_WORKBOOK,
      'The Excel workbook contains no worksheets.'
    );
  }

  const stats = {
    formulaCellCount: 0,
    formulaCellsWithoutCache: 0,
    truncatedSheets: []
  };

  const sheets = [];
  const sheetLimit = Math.min(rawSheets.length, EXCEL_LIMITS.MAX_SHEETS);

  for (let sIdx = 0; sIdx < sheetLimit; sIdx++) {
    const ws = rawSheets[sIdx];
    const sheetName = String(ws.name || `Sheet ${sIdx + 1}`).normalize('NFC');

    // Collect merged cell ranges
    const rawMerges = Array.isArray(ws.model?.merges) ? ws.model.merges : [];
    const mergeMap = new Map(); // "r,c" -> { rowSpan, colSpan }
    const coveredSet = new Set(); // "r,c"
    let maxMergeRow = 0;
    let maxMergeCol = 0;

    for (const mStr of rawMerges) {
      const m = parseMergeRange(mStr);
      if (!m) continue;
      const clampedBottom = Math.min(m.bottom, EXCEL_LIMITS.MAX_ROWS_PER_SHEET);
      const clampedRight = Math.min(m.right, EXCEL_LIMITS.MAX_COLS_PER_SHEET);
      if (m.top > clampedBottom || m.left > clampedRight) continue;
      mergeMap.set(`${m.top},${m.left}`, {
        rowSpan: clampedBottom - m.top + 1,
        colSpan: clampedRight - m.left + 1
      });
      maxMergeRow = Math.max(maxMergeRow, clampedBottom);
      maxMergeCol = Math.max(maxMergeCol, clampedRight);
      for (let r = m.top; r <= clampedBottom; r++) {
        for (let c = m.left; c <= clampedRight; c++) {
          if (r !== m.top || c !== m.left) {
            coveredSet.add(`${r},${c}`);
          }
        }
      }
    }

    // Determine effective non-empty bounding box
    const rawRowCount = Math.min(ws.rowCount || 0, EXCEL_LIMITS.MAX_ROWS_PER_SHEET);
    const rawColCount = Math.min(ws.columnCount || 0, EXCEL_LIMITS.MAX_COLS_PER_SHEET);
    if ((ws.rowCount || 0) > EXCEL_LIMITS.MAX_ROWS_PER_SHEET || (ws.columnCount || 0) > EXCEL_LIMITS.MAX_COLS_PER_SHEET) {
      stats.truncatedSheets.push(sheetName);
    }

    let minRow = Infinity;
    let maxRow = 0;
    let minCol = Infinity;
    let maxCol = 0;

    const scanMaxRow = Math.max(rawRowCount, maxMergeRow);
    const scanMaxCol = Math.max(rawColCount, maxMergeCol);

    for (let r = 1; r <= scanMaxRow; r++) {
      const rowObj = ws.getRow(r);
      for (let c = 1; c <= scanMaxCol; c++) {
        const cell = rowObj.getCell(c);
        const val = cell?.value;
        const hasVal = val !== null && val !== undefined && String(val).length > 0;
        const style = hasVal ? null : extractCellStyle(cell, 'empty');
        if (hasVal || (style && hasVisualStyling(style))) {
          if (r < minRow) minRow = r;
          if (r > maxRow) maxRow = r;
          if (c < minCol) minCol = c;
          if (c > maxCol) maxCol = c;
        }
      }
    }

    if (maxRow === 0 || maxCol === 0) {
      sheets.push({
        index: sIdx,
        name: sheetName,
        isEmpty: true,
        rowCount: 0,
        colCount: 0,
        colWidthsChars: [],
        rows: []
      });
      continue;
    }

    // Include start from row 1 / col 1 if content begins near origin, or preserve exact bounding box
    const startRow = minRow;
    const startCol = minCol;
    const rowCount = maxRow - startRow + 1;
    const colCount = maxCol - startCol + 1;

    // Extract column widths (in Excel character units, default ~10)
    const colWidthsChars = [];
    for (let c = startCol; c <= maxCol; c++) {
      const colObj = ws.getColumn(c);
      const w = Number.isFinite(colObj?.width) && colObj.width > 0 ? colObj.width : 10;
      colWidthsChars.push(Math.max(4, Math.min(60, w)));
    }

    const rows = [];
    for (let r = startRow; r <= maxRow; r++) {
      const rowObj = ws.getRow(r);
      const heightPt = Number.isFinite(rowObj?.height) && rowObj.height > 0
        ? Math.max(12, Math.min(200, rowObj.height))
        : null;
      const cells = [];

      for (let c = startCol; c <= maxCol; c++) {
        const key = `${r},${c}`;
        if (coveredSet.has(key)) {
          cells.push({
            colIndex: c - startCol,
            mergedCovered: true,
            text: '',
            valueType: 'empty',
            runs: null,
            rowSpan: 1,
            colSpan: 1,
            style: null
          });
          continue;
        }

        const cell = rowObj.getCell(c);
        const extracted = extractCellValueAndRuns(cell, stats);
        const style = extractCellStyle(cell, extracted.valueType);
        const merge = mergeMap.get(key);

        cells.push({
          colIndex: c - startCol,
          mergedCovered: false,
          text: extracted.text,
          valueType: extracted.valueType,
          runs: extracted.runs,
          isFormula: extracted.isFormula,
          rowSpan: merge ? Math.min(merge.rowSpan, maxRow - r + 1) : 1,
          colSpan: merge ? Math.min(merge.colSpan, maxCol - c + 1) : 1,
          style
        });
      }

      rows.push({
        rowIndex: r - startRow,
        excelRowNumber: r,
        heightPt,
        cells
      });
    }

    sheets.push({
      index: sIdx,
      name: sheetName,
      isEmpty: false,
      rowCount,
      colCount,
      colWidthsChars,
      rows
    });
  }

  const nonEmptySheets = sheets.filter((s) => !s.isEmpty);
  return {
    fileName: safeName,
    byteLength: bytes.byteLength,
    sheetCount: sheets.length,
    nonEmptySheetCount: nonEmptySheets.length,
    sheets,
    stats
  };
}
