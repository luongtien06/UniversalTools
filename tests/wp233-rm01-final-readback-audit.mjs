/**
 * Universal Tools - WP233-RM-01 Final XLSX Readback Verification Audit
 * Generates actual XLSX file using xlsx@0.20.3, deconstructs OpenXML sheet1.xml,
 * and performs deep readback verification with XLSX.read() across all 20 specified items.
 */

import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import jszip from 'jszip';
import { normalizeCellValue } from '../src/modules/pdf-convert/excel/tableNormalizationService.js';
import { buildXlsxWorkbook } from '../src/modules/pdf-convert/excel/xlsxWorkbookBuilder.js';

const auditItems = [
  { raw: '-00125', expType: 's', expVal: '-00125', note: 'Signed leading zero identifier (core defect fix)' },
  { raw: '+00125', expType: 's', expVal: '+00125', note: 'Plus signed leading zero code' },
  { raw: '00125', expType: 's', expVal: '00125', note: 'Unsigned leading zero code' },
  { raw: '00001234', expType: 's', expVal: '00001234', note: 'Multi-zero identifier' },
  { raw: '-000125', expType: 's', expVal: '-000125', note: 'Negative multi-zero code' },
  { raw: '-025.50', expType: 's', expVal: '-025.50', note: 'Negative leading zero decimal code' },
  { raw: '000.25', expType: 's', expVal: '000.25', note: 'Multi-zero decimal identifier' },
  { raw: '0912345678', expType: 's', expVal: '0912345678', note: 'Phone / serial number with leading zero' },
  { raw: '125', expType: 'n', expVal: 125, note: 'Standard integer' },
  { raw: '-25000', expType: 'n', expVal: -25000, note: 'Standard negative integer' },
  { raw: '+25000', expType: 's', expVal: '+25000', note: 'Plus-signed string identifier (formula safe, preserves +)' },
  { raw: '0', expType: 'n', expVal: 0, note: 'Canonical zero integer' },
  { raw: '0.25', expType: 'n', expVal: 0.25, note: 'Canonical decimal' },
  { raw: '-0.25', expType: 'n', expVal: -0.25, note: 'Canonical negative decimal' },
  { raw: '25000000', expType: 'n', expVal: 25000000, note: 'Large integer' },
  { raw: '25,000,000', expType: 'n', expVal: 25000000, note: 'Formatted number with thousands comma' },
  { raw: '15.5%', expType: 'n', expVal: 0.155, note: 'Percentage' },
  { raw: '-2.5%', expType: 'n', expVal: -0.025, note: 'Negative percentage' },
  { raw: '=SUM(A1:A10)', expType: 's', expVal: '=SUM(A1:A10)', note: 'Formula injection equal sign' },
  { raw: '@SUM(A1:A10)', expType: 's', expVal: '@SUM(A1:A10)', note: 'Formula injection at sign' }
];

async function runAudit() {
  console.log('======================================================================');
  console.log('  WP233-RM-01 FINAL XLSX READBACK AUDIT & OPENXML VERIFICATION');
  console.log('======================================================================\n');

  // 1. Build table structure for xlsxWorkbookBuilder
  const testRows = auditItems.map(item => {
    const norm = normalizeCellValue(item.raw);
    return [{
      rawText: item.raw,
      value: norm.v,
      type: norm.t,
      format: norm.z || null
    }];
  });

  const tables = [{
    id: 'remediation_table',
    pageNumber: 1,
    type: 'ruling_grid',
    grid: testRows,
    merges: []
  }];

  // 2. Generate actual XLSX binary
  const xlsxBuf = await buildXlsxWorkbook(tables, { filename: 'rm01-readback-audit.pdf' });
  const buffer = Buffer.from(xlsxBuf);

  fs.writeFileSync('tests/rm01_audit_output.xlsx', buffer);
  console.log(`[Workbook] Generated XLSX file size: ${buffer.length} bytes\n`);

  // 3. Deconstruct OpenXML ZIP
  const zip = await jszip.loadAsync(buffer);
  const sheetXmlFile = zip.file('xl/worksheets/sheet1.xml');
  if (!sheetXmlFile) {
    throw new Error('xl/worksheets/sheet1.xml not found in XLSX!');
  }
  const sheetXml = await sheetXmlFile.async('string');

  console.log('--- 2. OPENXML WORKSHEET (sheet1.xml) PARSING ---');
  // Check for any <f> tags in entire sheet
  const hasFormulaTag = /<f\b[^>]*>/i.test(sheetXml);
  console.log(`Global sheet <f> formula tag check: ${hasFormulaTag ? 'FOUND (DANGER)' : 'NONE (100% SECURE)'}`);

  // Extract cell nodes: <c r="A1" ...>...</c>
  const cellRegex = /<c\s+r="([A-Z0-9]+)"([^>]*)>(.*?)<\/c>/gs;
  const cellNodes = {};
  let match;
  while ((match = cellRegex.exec(sheetXml)) !== null) {
    const r = match[1];
    const attrs = match[2];
    const body = match[3];

    // Determine type attribute
    const typeMatch = /t="([^"]+)"/.exec(attrs);
    const cellType = typeMatch ? typeMatch[1] : 'n (implicit numeric)';

    // Extract <v> value
    const valMatch = /<v>([^<]*)<\/v>/.exec(body);
    const storedVal = valMatch ? valMatch[1] : '';

    // Check for inner <f>
    const innerF = /<f\b/.test(body);

    cellNodes[r] = {
      r,
      cellType,
      storedVal,
      innerF,
      rawXml: match[0]
    };
  }

  // 4. XLSX.read() Readback
  console.log('\n--- 3. XLSX.READ() IN-MEMORY PARSING ---');
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];

  // 5. Build comprehensive verification table
  console.log('\n--- 4. FULL TRACEABILITY & COMPARISON TABLE ---\n');
  const results = [];
  let allPass = true;

  auditItems.forEach((item, idx) => {
    const cellRef = `A${idx + 1}`;
    const xmlInfo = cellNodes[cellRef] || { cellType: 'MISSING', storedVal: 'MISSING', innerF: false };
    const readCell = sheet[cellRef];

    const readVal = readCell ? readCell.v : undefined;
    const readType = readCell ? readCell.t : undefined;
    const formatted = readCell ? readCell.w : undefined;

    // Checks
    const typePass = readType === item.expType;
    const valPass = readVal === item.expVal;
    const noFormulaTag = !xmlInfo.innerF;
    const noApostrophe = typeof readVal === 'string' ? !readVal.startsWith("'") : true;

    const pass = typePass && valPass && noFormulaTag && noApostrophe;
    if (!pass) allPass = false;

    results.push({
      ref: cellRef,
      source: item.raw,
      expType: item.expType,
      expVal: item.expVal,
      xmlType: xmlInfo.cellType,
      xmlVal: xmlInfo.storedVal,
      hasF: xmlInfo.innerF,
      readType: readType,
      readVal: readVal,
      formatted: formatted,
      noApostrophe: noApostrophe,
      pass: pass,
      note: item.note
    });

    const statusMark = pass ? '✔ PASS' : '✖ FAIL';
    console.log(`[${statusMark}] ${cellRef}: Source "${item.raw}" | XML stored: "${xmlInfo.storedVal}" (t=${xmlInfo.cellType}) | Readback: ${JSON.stringify(readVal)} (t=${readType})`);
  });

  // 6. Explicit Focus Verifications
  console.log('\n--- 5. MANDATORY OWNER AUDIT TARGETS ---');
  const cellA1 = results.find(r => r.source === '-00125');
  console.log(`Target 1: '-00125' preserved? -> Stored: "${cellA1.readVal}" (type: ${cellA1.readType}) -> ${cellA1.readVal === '-00125' && cellA1.readType === 's' ? 'PASS' : 'FAIL'}`);

  const cellA10 = results.find(r => r.source === '-25000');
  console.log(`Target 2: '-25000' is negative number? -> Stored: ${cellA10.readVal} (type: ${cellA10.readType}) -> ${cellA10.readVal === -25000 && cellA10.readType === 'n' ? 'PASS' : 'FAIL'}`);

  const cellA19 = results.find(r => r.source === '=SUM(A1:A10)');
  console.log(`Target 3: '=SUM(A1:A10)' harmless text string? -> Stored: "${cellA19.readVal}" (type: ${cellA19.readType}, has <f>: ${cellA19.hasF}) -> ${cellA19.readVal === '=SUM(A1:A10)' && cellA19.readType === 's' && !cellA19.hasF ? 'PASS' : 'FAIL'}`);

  const cellA20 = results.find(r => r.source === '@SUM(A1:A10)');
  console.log(`Target 4: '@SUM(A1:A10)' harmless text string? -> Stored: "${cellA20.readVal}" (type: ${cellA20.readType}, has <f>: ${cellA20.hasF}) -> ${cellA20.readVal === '@SUM(A1:A10)' && cellA20.readType === 's' && !cellA20.hasF ? 'PASS' : 'FAIL'}`);

  console.log('\n======================================================================');
  if (allPass && !hasFormulaTag) {
    console.log('  FINAL VERDICT: READBACK PASS – READY FOR GATE 7 REVIEW');
  } else {
    console.log('  FINAL VERDICT: READBACK FAIL – NOT READY FOR GATE 7 REVIEW');
  }
  console.log('======================================================================\n');

  // Output json summary for report generation
  fs.writeFileSync('tests/rm01_audit_summary.json', JSON.stringify({ results, allPass, hasFormulaTag }, null, 2));
}

runAudit().catch(err => {
  console.error('Audit execution error:', err);
  process.exit(1);
});
