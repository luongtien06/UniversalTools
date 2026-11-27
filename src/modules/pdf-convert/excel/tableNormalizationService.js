/**
 * Universal Tools - Table Normalization Service (WP-2.3.3)
 * Handles data type inference, preserving leading zeroes, negative numbers,
 * currency/decimals, percentages, and preventing Formula Injection without altering raw data.
 */

import { normalizeUnicode } from '../word/pdfTextExtractor.js';

/**
 * Normalizes and infers the precise cell type and value.
 * 
 * @param {string} rawValue - Raw cell text extracted from PDF
 * @returns {{ v: string|number|null, t: string, z?: string }}
 */
export function normalizeCellValue(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return { v: '', t: 's' };
  }

  const str = normalizeUnicode(String(rawValue)).trim();
  if (str === '') {
    return { v: '', t: 's' };
  }

  // 1. LEADING ZERO IDENTIFIERS & NON-CANONICAL NUMERIC STRINGS (WP233-RM-01)
  // Must preserve leading zeroes by explicitly keeping as string type.
  // Matches e.g. "00125", "00001234", "-00125", "-000125", "+00125", "-025.50", "000.25", "0912345678"
  // Does NOT match canonical numbers: "0", "0.25", "-0.25"
  if (/^[+-]?0\d+/.test(str)) {
    return { v: str, t: 's' };
  }

  // 2. PERCENTAGE (e.g. "15.5%", "-2.3%")
  if (/^-?\d+(\.\d+)?%$/.test(str)) {
    const numPart = parseFloat(str.replace('%', ''));
    if (!isNaN(numPart)) {
      return {
        v: numPart / 100,
        t: 'n',
        z: '0.0%'
      };
    }
  }

  // 3. CURRENCY & NUMERIC VALUES (e.g. "1,250,000", "25,000,000.50", "-150.5")
  // Strip standard thousands separators (comma) if followed by 3 digits
  const cleanNumStr = str.replace(/,/g, '');
  if (/^-?\d+(\.\d+)?$/.test(cleanNumStr)) {
    const num = Number(cleanNumStr);
    if (!isNaN(num)) {
      return { v: num, t: 'n' };
    }
  }

  // 4. FORMULA INJECTION PREVENTION
  // If string starts with '=', '+', '-', '@' and is NOT a valid number,
  // ensure it is strictly stored as cell type string ('s') without any formula attribute
  if (/^[=+@-]/.test(str)) {
    return { v: str, t: 's' };
  }

  // 5. STANDARD TEXT
  return { v: str, t: 's' };
}

/**
 * Normalizes all cells in a 2D table grid.
 * 
 * @param {Object[][]} grid - 2D array of cell objects
 * @returns {Object[][]} Normalized 2D cell grid
 */
export function normalizeTableGrid(grid) {
  if (!grid || grid.length === 0) return [];

  const normalized = [];
  for (let r = 0; r < grid.length; r++) {
    const row = [];
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      const norm = normalizeCellValue(cell.text);
      row.push({
        ...cell,
        value: norm.v,
        type: norm.t,
        format: norm.z || null
      });
    }
    normalized.push(row);
  }

  return normalized;
}
