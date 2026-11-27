/**
 * Universal Tools - XLSX Workbook Builder (WP-2.3.3)
 * Uses SheetJS 0.20.3 via dynamic import to construct pure in-memory OpenXML XLSX workbooks
 * with multi-sheet support, merged cell ranges (!merges), auto-fit column widths,
 * metadata info sheet, and strict sanitization.
 */

import { ExcelConversionError, EXCEL_ERROR_CODES } from './excelConversionErrors.js';

let xlsxInstance = null;

/**
 * Lazily loads SheetJS library to ensure zero leak into initial entry bundle.
 */
export async function getXlsx() {
  if (xlsxInstance) return xlsxInstance;
  xlsxInstance = await import('xlsx');
  return xlsxInstance;
}

/**
 * Sanitizes worksheet name to comply with Microsoft Excel constraints:
 * - Max 31 characters
 * - No characters in [ \ / ? * [ ] : ]
 * - Non-empty
 */
export function sanitizeSheetName(name, fallback = 'Table') {
  if (!name || typeof name !== 'string') return fallback;
  let clean = name.replace(/[\\/?*[\]:]/g, '_').trim();
  if (clean.length === 0) clean = fallback;
  if (clean.length > 31) clean = clean.substring(0, 31);
  return clean;
}

/**
 * Builds an XLSX workbook ArrayBuffer from an array of structured tables.
 * 
 * @param {Object[]} tables - Array of normalized table objects
 * @param {Object} metadata - Conversion metadata
 * @returns {Promise<ArrayBuffer>} Binary XLSX ArrayBuffer
 */
export async function buildXlsxWorkbook(tables, metadata = {}) {
  const XLSX = await getXlsx();

  try {
    const wb = XLSX.utils.book_new();
    const usedSheetNames = new Set();

    // 1. BUILD WORKSHEETS FOR EACH TABLE
    for (let tIdx = 0; tIdx < tables.length; tIdx++) {
      const table = tables[tIdx];
      const grid = table.grid || [];
      if (grid.length === 0) continue;

      const numRows = grid.length;
      const numCols = Math.max(...grid.map(row => row.length));

      // Worksheet object
      const ws = {};

      // Column widths tracker
      const colMaxChars = new Array(numCols).fill(10);

      // Populate cells
      for (let r = 0; r < numRows; r++) {
        const row = grid[r];
        for (let c = 0; c < row.length; c++) {
          const cell = row[c];
          const cellRef = XLSX.utils.encode_cell({ r, c });

          const val = cell.value !== undefined ? cell.value : (cell.text || '');
          const type = cell.type || (typeof val === 'number' ? 'n' : 's');

          const cellObj = {
            v: val,
            t: type
          };

          if (cell.format) {
            cellObj.z = cell.format;
          }

          ws[cellRef] = cellObj;

          // Update column width estimate
          const strLen = String(val).length;
          colMaxChars[c] = Math.max(colMaxChars[c], strLen + 3);
        }
      }

      // Range specification
      ws['!ref'] = XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: numRows - 1, c: numCols - 1 }
      });

      // Column widths (wch in characters)
      ws['!cols'] = colMaxChars.map(len => ({ wch: Math.min(len, 60) }));

      // Merges
      if (table.merges && table.merges.length > 0) {
        ws['!merges'] = table.merges;
      }

      // Generate unique sheet name
      let baseName = sanitizeSheetName(
        table.isMultiPage
          ? `Pages_${table.pageNumber}-${table.endPageNumber}_T${tIdx + 1}`
          : `Page_${table.pageNumber}_Table_${tIdx + 1}`
      );

      let sheetName = baseName;
      let counter = 1;
      while (usedSheetNames.has(sheetName.toLowerCase())) {
        const suffix = `_${counter++}`;
        sheetName = baseName.substring(0, 31 - suffix.length) + suffix;
      }
      usedSheetNames.add(sheetName.toLowerCase());

      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    }

    // 2. APPEND EXTRACTION_INFO WORKSHEET
    const infoRows = [
      ['UNIVERSAL TOOLS – EXTRACTION INFO', ''],
      ['Source PDF', metadata.filename || 'document.pdf'],
      ['Extraction Timestamp', new Date().toISOString()],
      ['Page Range', metadata.pageRange || 'All'],
      ['Total Pages Processed', metadata.totalPages || 1],
      ['Detected Tables', tables.length],
      ['Exported Worksheets', wb.SheetNames.length],
      ['Architecture', 'Zero Backend | 100% Client-Side PWA'],
      ['Engine Version', `SheetJS ${XLSX.version || '0.20.3'}`],
      ['', ''],
      ['NOTES & DISCLAIMERS', ''],
      ['1. Digital Text Extraction', 'Table contents were extracted from the digital text layer.'],
      ['2. Scanned Documents', 'Scanned/image-only PDFs require OCR Studio (WP-2.3.4 / WP-2.3.5).'],
      ['3. Formatting Preservation', 'Cell types, numbers, percentages, and merged cells are preserved.']
    ];

    const infoWs = XLSX.utils.aoa_to_sheet(infoRows);
    infoWs['!cols'] = [{ wch: 25 }, { wch: 60 }];
    XLSX.utils.book_append_sheet(wb, infoWs, 'Extraction_Info');

    // 3. WRITE BINARY ARRAYBUFFER
    const outArray = XLSX.write(wb, {
      bookType: 'xlsx',
      type: 'array'
    });

    return outArray;
  } catch (err) {
    throw new ExcelConversionError(
      EXCEL_ERROR_CODES.XLSX_BUILD_FAILED,
      `Không thể tạo tập tin Excel: ${err.message}`,
      { originalError: err }
    );
  }
}
