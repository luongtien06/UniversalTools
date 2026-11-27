/**
 * Universal Tools - Lazy Browser-Safe ExcelJS Loader (Gate 2E)
 * Loads `exceljs@4.4.0` strictly on demand via dynamic import(), using the prebuilt
 * browser bundle (`exceljs/dist/exceljs.min.js`) in browser environments so Vite 6.4.6
 * requires ZERO Node core polyfills and ZERO initial App Shell bundle overhead.
 */

let cachedExcelJS = null;

export async function loadExcelJS() {
  if (cachedExcelJS) return cachedExcelJS;

  if (typeof window !== 'undefined') {
    const mod = await import('exceljs/dist/exceljs.min.js');
    cachedExcelJS = mod.default || mod.ExcelJS || globalThis.ExcelJS || mod;
  } else {
    const mod = await import('exceljs');
    cachedExcelJS = mod.default || mod;
  }

  if (!cachedExcelJS || typeof cachedExcelJS.Workbook !== 'function') {
    throw new Error('Failed to load ExcelJS Workbook constructor');
  }
  return cachedExcelJS;
}
