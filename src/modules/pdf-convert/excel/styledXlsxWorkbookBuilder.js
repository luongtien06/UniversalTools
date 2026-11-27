/**
 * Universal Tools - Styled Editable XLSX Workbook Builder (Gate 3C — F3 & F4)
 * Uses lazy-loaded `exceljs@4.4.0` to emit genuinely editable `.xlsx` workbooks with:
 *  - Typed cells (numbers, percentages, dates, leading-zero strings)
 *  - Strict Formula-Injection Neutralization (never emits executable formulas)
 *  - Merged cells, borders, solid fills, fonts, alignment, wrapText, column widths, row heights
 *  - Low-confidence OCR cell highlighting & transparent Extraction_Info metadata sheet
 */

import { loadExcelJS } from '../../../shared/excel/exceljsLoader.js';
import { normalizeCellValue } from './tableNormalizationService.js';
import { sanitizeSheetName } from './xlsxWorkbookBuilder.js';
import { ExcelConversionError, EXCEL_ERROR_CODES } from './excelConversionErrors.js';

/**
 * Extended locale-aware cell normalization preserving RM-01 leading zeroes & formula-injection guard.
 */
export function normalizeScannedCellValue(rawText, locale = 'auto') {
  const str = String(rawText ?? '').normalize('NFC').trim();
  if (!str) return { value: '', type: 'string', numFmt: null, formulaNeutralized: false };

  // 1. Formula injection guard (always plain string, never formula)
  if (/^[=+@-]/.test(str) && !/^-?\d+([.,]\d+)?%?$/.test(str)) {
    return { value: str, type: 'string', numFmt: '@', formulaNeutralized: true };
  }

  // 2. Leading-zero identifiers (00125, 0912345678)
  if (/^[+-]?0\d+/.test(str)) {
    return { value: str, type: 'string', numFmt: '@', formulaNeutralized: false };
  }

  // 3. Dates (dd/mm/yyyy or yyyy-mm-dd)
  const dmy = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmy) {
    const dt = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    if (!Number.isNaN(dt.getTime())) {
      return { value: dt, type: 'date', numFmt: 'dd/mm/yyyy', formulaNeutralized: false };
    }
  }
  const ymd = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const dt = new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])));
    if (!Number.isNaN(dt.getTime())) {
      return { value: dt, type: 'date', numFmt: 'yyyy-mm-dd', formulaNeutralized: false };
    }
  }

  // 4. Vietnamese thousands/decimal format (e.g. "1.250.000" or "12,5%")
  if (locale === 'vi-VN' || locale === 'auto') {
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(str)) {
      const num = Number(str.replace(/\./g, '').replace(',', '.'));
      if (!Number.isNaN(num)) {
        return { value: num, type: 'number', numFmt: str.includes(',') ? '#,##0.00' : '#,##0', formulaNeutralized: false };
      }
    }
    if (/^-?\d+,\d+%$/.test(str)) {
      const num = parseFloat(str.replace(',', '.').replace('%', ''));
      if (!Number.isNaN(num)) {
        return { value: num / 100, type: 'percentage', numFmt: '0.0%', formulaNeutralized: false };
      }
    }
  }

  // 5. Fallback to existing WP-2.3.3 RM-01 normalizer
  const base = normalizeCellValue(str);
  return {
    value: base.v,
    type: base.t === 'n' ? (base.z === '0.0%' ? 'percentage' : 'number') : 'string',
    numFmt: base.z || (base.t === 'n' ? '#,##0.##' : null),
    formulaNeutralized: false
  };
}

/**
 * Builds a styled, editable `.xlsx` ArrayBuffer using lazy-loaded ExcelJS.
 *
 * @param {Array<Object>} tables - Structured table models { pageNumber, grid, merges, confidence, ocrConfidence, ... }
 * @param {Object} [metadata={}]
 * @returns {Promise<Uint8Array>}
 */
export async function buildStyledXlsxWorkbook(tables, metadata = {}) {
  if (!Array.isArray(tables) || tables.length === 0) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.PDF_TABLE_NOT_FOUND,
      'Không tìm thấy cấu trúc bảng để xuất Excel.'
    );
  }

  try {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Universal Tools (Browser-Only)';
    wb.created = new Date();

    const usedNames = new Set();
    const locale = metadata.locale || 'auto';
    const lowConfThreshold = metadata.lowConfidenceThreshold ?? 75;

    for (let tIdx = 0; tIdx < tables.length; tIdx++) {
      const table = tables[tIdx];
      const grid = table.grid || [];
      if (grid.length === 0) continue;

      const baseName = sanitizeSheetName(
        table.sheetName || `Page_${table.pageNumber || 1}_Table_${tIdx + 1}`
      );
      let sheetName = baseName;
      let suffixNum = 1;
      while (usedNames.has(sheetName.toLowerCase())) {
        const sfx = `_${suffixNum++}`;
        sheetName = baseName.slice(0, 31 - sfx.length) + sfx;
      }
      usedNames.add(sheetName.toLowerCase());

      const ws = wb.addWorksheet(sheetName);
      const numCols = Math.max(1, ...grid.map((r) => r.length));
      const colMaxLens = new Array(numCols).fill(10);

      for (let r = 0; r < grid.length; r++) {
        const row = grid[r];
        const xlRow = ws.getRow(r + 1);
        let maxLines = 1;

        for (let c = 0; c < row.length; c++) {
          const cellData = row[c] || {};
          const xlCell = xlRow.getCell(c + 1);
          const norm = normalizeScannedCellValue(cellData.text ?? cellData.value ?? '', locale);

          // Never emit formulas — always plain typed value
          xlCell.value = norm.value;
          if (norm.numFmt) {
            xlCell.numFmt = norm.numFmt;
          }

          const isHeader = r === (table.headerRowIndex ?? 0);
          const isLowConf = typeof cellData.ocrConfidence === 'number' && cellData.ocrConfidence < lowConfThreshold && String(norm.value).length > 0;

          xlCell.font = {
            name: cellData.fontFamily || 'Arial',
            size: cellData.fontSize || (isHeader ? 11 : 10),
            bold: Boolean(cellData.bold || isHeader),
            italic: Boolean(cellData.italic),
            color: { argb: cellData.textColorArgb || (isHeader ? 'FF1E293B' : 'FF0F172A') }
          };

          if (cellData.fillArgb) {
            xlCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cellData.fillArgb } };
          } else if (isLowConf) {
            xlCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }; // Soft amber review highlight
          } else if (isHeader) {
            xlCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
          }

          const thinBorder = { style: 'thin', color: { argb: 'FF94A3B8' } };
          xlCell.border = { top: thinBorder, left: thinBorder, bottom: thinBorder, right: thinBorder };

          xlCell.alignment = {
            horizontal: cellData.horizontalAlign || (norm.type === 'number' || norm.type === 'percentage' ? 'right' : (isHeader ? 'center' : 'left')),
            vertical: 'middle',
            wrapText: true
          };

          const textStr = String(norm.value ?? '');
          colMaxLens[c] = Math.max(colMaxLens[c], Math.min(48, textStr.length + 4));
          maxLines = Math.max(maxLines, textStr.split('\n').length);
        }

        xlRow.height = Math.max(20, maxLines * 16 + 6);
      }

      // Apply column widths
      for (let c = 0; c < numCols; c++) {
        ws.getColumn(c + 1).width = Math.min(50, Math.max(10, colMaxLens[c]));
      }

      // Apply merged cells
      for (const m of (table.merges || [])) {
        try {
          ws.mergeCells(m.s.r + 1, m.s.c + 1, m.e.r + 1, m.e.c + 1);
        } catch {
          // Ignore overlapping invalid merge descriptors safely
        }
      }
    }

    // Metadata & Confidence Summary Sheet
    const infoWs = wb.addWorksheet('Extraction_Info');
    infoWs.addRows([
      ['UNIVERSAL TOOLS — F3 SCAN TO EXCEL REPORT', ''],
      ['Source File', metadata.filename || 'scan'],
      ['Export Timestamp', new Date().toISOString()],
      ['Tables Reconstructed', tables.length],
      ['Mean OCR Confidence (%)', metadata.meanOcrConfidence ?? 'N/A'],
      ['Mean Table Structure Confidence', metadata.meanStructureConfidence ?? 'N/A'],
      ['Low-Confidence Review Cells (<75%)', metadata.lowConfidenceCount ?? 0],
      ['Engine', 'ExcelJS 4.4.0 (Browser-Only, Formula-Injection Protected)']
    ]);
    infoWs.getColumn(1).width = 34;
    infoWs.getColumn(2).width = 56;
    infoWs.getRow(1).font = { bold: true, size: 12 };

    const rawBuf = await wb.xlsx.writeBuffer();
    return new Uint8Array(rawBuf);
  } catch (err) {
    if (err instanceof ExcelConversionError) throw err;
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.XLSX_BUILD_FAILED,
      `Không thể tạo tệp Excel có định dạng: ${err.message}`,
      { originalError: err }
    );
  }
}
