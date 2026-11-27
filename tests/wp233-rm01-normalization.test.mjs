/**
 * Universal Tools - WP-2.3.3 Remediation WP233-RM-01 Test Suite
 * Validates data integrity and normalization fixes:
 * 1. Leading zeroes preservation across positive, negative, signed, and decimal identifiers
 * 2. Valid numeric parsing for integers, negative numbers, decimals, percentages, and currencies
 * 3. OpenXML XLSX actual file generation, XML structure inspection, and readback via XLSX.read()
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import jszip from 'jszip';
import { normalizeCellValue } from '../src/modules/pdf-convert/excel/tableNormalizationService.js';
import { buildXlsxWorkbook } from '../src/modules/pdf-convert/excel/xlsxWorkbookBuilder.js';

let passed = 0;
let failed = 0;

function assert(desc, condition, details = '') {
  if (condition) {
    passed++;
    console.log(`  ✔ [PASS] ${desc}`);
  } else {
    failed++;
    console.error(`  ✖ [FAIL] ${desc} ${details ? '(' + details + ')' : ''}`);
  }
}

console.log('======================================================================');
console.log('  WP-2.3.3 REMEDIATION WP233-RM-01: NORMALIZATION & DATA INTEGRITY');
console.log('======================================================================\n');

// --------------------------------------------------------------------
// 1. MANDATORY 18 NORMALIZATION TEST CASES
// --------------------------------------------------------------------
console.log('--- 1. MANDATORY 18 NORMALIZATION TEST CASES ---');

const mandatoryCases = [
  { in: '00125', expV: '00125', expT: 's', desc: 'Positive leading zero code' },
  { in: '00001234', expV: '00001234', expT: 's', desc: 'Multi-zero identifier' },
  { in: '-00125', expV: '-00125', expT: 's', desc: 'Negative leading zero code (WP233-RM-01 core fix)' },
  { in: '-000125', expV: '-000125', expT: 's', desc: 'Negative multi-zero code' },
  { in: '+00125', expV: '+00125', expT: 's', desc: 'Plus-signed leading zero code' },
  { in: '-025.50', expV: '-025.50', expT: 's', desc: 'Negative leading zero decimal code' },
  { in: '000.25', expV: '000.25', expT: 's', desc: 'Multi-zero decimal identifier' },
  { in: '125', expV: 125, expT: 'n', desc: 'Standard positive integer' },
  { in: '-25000', expV: -25000, expT: 'n', desc: 'Standard negative integer' },
  { in: '0', expV: 0, expT: 'n', desc: 'Exact zero integer' },
  { in: '0.25', expV: 0.25, expT: 'n', desc: 'Standard decimal starting with 0.' },
  { in: '-0.25', expV: -0.25, expT: 'n', desc: 'Standard negative decimal starting with -0.' },
  { in: '25,000,000', expV: 25000000, expT: 'n', desc: 'Currency with commas' },
  { in: '15.5%', expV: 0.155, expT: 'n', desc: 'Positive percentage' },
  { in: '-2.5%', expV: -0.025, expT: 'n', desc: 'Negative percentage' },
  { in: '=SUM(A1:A10)', expV: '=SUM(A1:A10)', expT: 's', desc: 'Formula Injection equal sign' },
  { in: '+00125', expV: '+00125', expT: 's', desc: 'Formula Injection plus sign' },
  { in: '@SUM(A1:A10)', expV: '@SUM(A1:A10)', expT: 's', desc: 'Formula Injection at sign' }
];

mandatoryCases.forEach((tc, idx) => {
  const res = normalizeCellValue(tc.in);
  const vMatch = (typeof tc.expV === 'number')
    ? (typeof res.v === 'number' && Math.abs(res.v - tc.expV) < 0.0001)
    : (res.v === tc.expV);
  const tMatch = res.t === tc.expT;
  assert(`1.${idx + 1} [${tc.in}] -> ${tc.expV} (${tc.expT}): ${tc.desc}`, vMatch && tMatch, `got value=${res.v}, type=${res.t}`);
});

// --------------------------------------------------------------------
// 2. ACTUAL OPENXML XLSX FILE GENERATION & XML INSPECTION
// --------------------------------------------------------------------
console.log('\n--- 2. ACTUAL OPENXML XLSX GENERATION & XML INSPECTION ---');

const testRows = mandatoryCases.map(tc => {
  const norm = normalizeCellValue(tc.in);
  return [{
    text: tc.in,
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

const xlsxBuf = await buildXlsxWorkbook(tables, { filename: 'remediation_audit.pdf' });
assert('2.1 buildXlsxWorkbook successfully produced binary buffer', xlsxBuf && xlsxBuf.byteLength > 0);

// Load ZIP to inspect XML directly
const zip = await jszip.loadAsync(xlsxBuf);
assert('2.2 OpenXML ZIP contains sheet1.xml', zip.file('xl/worksheets/sheet1.xml') !== null);

const sheetXml = await zip.file('xl/worksheets/sheet1.xml').async('text');

// 2.3 Check no <f> tag anywhere in XML
assert('2.3 OpenXML sheet XML contains zero <f> formula tags', !sheetXml.includes('<f>'), sheetXml);

// 2.4 Verify cell A3 (-00125) stored as literal string <c t="str"><v>-00125</v></c>
const rowA3Match = sheetXml.match(/<c r="A3" t="str"><v>-00125<\/v><\/c>/);
assert('2.4 Cell A3 (-00125) stored in XML as literal string <c t="str"><v>-00125</v></c>', !!rowA3Match);

// 2.5 Verify cell A9 (-25000) stored as numeric without string tag
const rowA9Match = sheetXml.match(/<c r="A9"><v>-25000<\/v><\/c>/);
assert('2.5 Cell A9 (-25000) stored in XML as numeric <c r="A9"><v>-25000</v></c>', !!rowA9Match);

// 2.6 Verify cell A1 (00125) stored as literal string
const rowA1Match = sheetXml.match(/<c r="A1" t="str"><v>00125<\/v><\/c>/);
assert('2.6 Cell A1 (00125) stored in XML as literal string <c t="str"><v>00125</v></c>', !!rowA1Match);

// 2.7 Verify cell A16 (=SUM(A1:A10)) stored as literal string
const rowA16Match = sheetXml.match(/<c r="A16" t="str"><v>=SUM\(A1:A10\)<\/v><\/c>/);
assert('2.7 Cell A16 (=SUM(A1:A10)) stored in XML as literal string without apostrophe', !!rowA16Match);

// --------------------------------------------------------------------
// 3. READBACK VERIFICATION VIA XLSX.READ()
// --------------------------------------------------------------------
console.log('\n--- 3. READBACK VERIFICATION VIA XLSX.READ() ---');

const wb = XLSX.read(Buffer.from(xlsxBuf), { type: 'buffer' });
const ws = wb.Sheets[wb.SheetNames[0]];

// 3.1 -00125 readback
const cellNegZero = ws['A3'];
assert('3.1 Readback for -00125 preserves exact string value "-00125"', cellNegZero && cellNegZero.v === '-00125' && cellNegZero.t === 's');

// 3.2 -25000 readback
const cellNegInt = ws['A9'];
assert('3.2 Readback for -25000 preserves numeric value -25000', cellNegInt && cellNegInt.v === -25000 && cellNegInt.t === 'n');

// 3.3 00125 readback
const cellPosZero = ws['A1'];
assert('3.3 Readback for 00125 preserves exact string value "00125"', cellPosZero && cellPosZero.v === '00125' && cellPosZero.t === 's');

// 3.4 Formula injection readback
const cellFormula = ws['A16'];
assert('3.4 Readback for =SUM(A1:A10) preserves exact string and has NO formula attribute', cellFormula && cellFormula.v === '=SUM(A1:A10)' && cellFormula.t === 's' && !cellFormula.f);

console.log('\n======================================================================');
console.log(`  REMEDIATION TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================\n');

if (failed > 0) {
  process.exit(1);
}
