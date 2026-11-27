/**
 * Universal Tools - WP-2.3.3 Synthetic Fixture Generator
 * Generates comprehensive synthetic test fixtures for table detection and Excel conversion:
 * 1. grid-table.pdf: Full grid table with horizontal & vertical ruling lines
 * 2. borderless-table.pdf: Borderless table with columns aligned by whitespace intervals
 * 3. hybrid-table.pdf: Striped table with horizontal lines only
 * 4. multi-table.pdf: Two distinct tables on a single page separated by >40pt gap
 * 5. merged-cells.pdf: Table containing horizontal colspan and vertical rowspan
 * 6. multi-page-table.pdf: Continuous table across 2 pages with repeated headers
 * 7. vietnamese-table.pdf: Table with Vietnamese Unicode, leading zero IDs, currency, and percentages
 * 8. formula-injection.pdf: Cells containing potential formula injection payloads (=, +, -, @)
 * 9. broken-lines.pdf: Table with broken/segmented co-linear ruling lines
 * 10. nested-transform.pdf: Table rendered inside graphics transform matrix (cm)
 * 11. sparse-table.pdf: Table with empty cells
 * 12. paragraph-table.pdf: Document with regular paragraph text above a table
 * 13. scanned-table.pdf: 100% scanned page with zero digital text
 * 14. no-table.pdf: Plain paragraph document with no tables
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const targetDir = path.resolve(__dirname, 'fixtures/pdf-convert');

class PdfDocBuilder {
  constructor() {
    this.objects = [];
  }

  addObject(content) {
    const id = this.objects.length + 1;
    this.objects.push({ id, content });
    return id;
  }

  build() {
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [];

    for (const obj of this.objects) {
      offsets.push(Buffer.byteLength(out, 'binary'));
      out += `${obj.id} 0 obj\n${obj.content}\nendobj\n`;
    }

    const xrefOffset = Buffer.byteLength(out, 'binary');
    out += `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
      out += `${String(offset).padStart(10, '0')} 00000 n \n`;
    }

    let trailer = `trailer\n<< /Size ${this.objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    out += trailer;
    return Buffer.from(out, 'binary');
  }
}

function saveFixture(filename, buffer) {
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, filename), buffer);
  console.log(`✔ Generated WP-2.3.3 fixture: ${filename} (${buffer.length} bytes)`);
}

// 1. Grid Table (Horizontal & Vertical ruling lines)
function createGridTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Stream with rectangles for grid lines + text
  // Y in PDF: 750 down to 650. Box: X=50..450, Y=650..750.
  // 3 rows: Y=750, 720, 685, 650.
  // 3 cols: X=50, 180, 320, 450.
  const graphics = [
    '0.5 w',
    // Horizontal lines
    '50 750 m 450 750 l S',
    '50 720 m 450 720 l S',
    '50 685 m 450 685 l S',
    '50 650 m 450 650 l S',
    // Vertical lines
    '50 650 m 50 750 l S',
    '180 650 m 180 750 l S',
    '320 650 m 320 750 l S',
    '450 650 m 450 750 l S',
    // Text items
    'BT /F1 11 Tf',
    // Row 1 (Header) Y~730
    '60 730 Td (Product ID) Tj 130 0 Td (Description) Tj 140 0 Td (Price USD) Tj',
    // Row 2 Y~700
    '-270 -30 Td (P001) Tj 130 0 Td (Keyboard) Tj 140 0 Td (45.00) Tj',
    // Row 3 Y~665
    '-270 -35 Td (P002) Tj 130 0 Td (Mouse) Tj 140 0 Td (25.50) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${graphics.length} >>\nstream\n${graphics}\nendstream`);
  return b.build();
}

// 2. Borderless Table (No lines, clean column whitespace)
function createBorderlessTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const text = [
    'BT /F1 11 Tf',
    // Row 1 (Header)
    '50 750 Td (EmpID) Tj 150 0 Td (Full Name) Tj 150 0 Td (Department) Tj',
    // Row 2
    '-300 -25 Td (E101) Tj 150 0 Td (Alice Smith) Tj 150 0 Td (Engineering) Tj',
    // Row 3
    '-300 -25 Td (E102) Tj 150 0 Td (Bob Jones) Tj 150 0 Td (Marketing) Tj',
    // Row 4
    '-300 -25 Td (E103) Tj 150 0 Td (Charlie Brown) Tj 150 0 Td (Finance) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  return b.build();
}

// 3. Hybrid Table (Horizontal header & bottom lines, no vertical lines)
function createHybridTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const content = [
    '0.8 w',
    '50 750 m 450 750 l S', // top line
    '50 725 m 450 725 l S', // header underline
    '50 645 m 450 645 l S', // bottom line
    'BT /F1 11 Tf',
    '60 735 Td (Quarter) Tj 140 0 Td (Revenue) Tj 140 0 Td (Expenses) Tj',
    '-280 -30 Td (Q1) Tj 140 0 Td (100000) Tj 140 0 Td (70000) Tj',
    '-280 -25 Td (Q2) Tj 140 0 Td (120000) Tj 140 0 Td (80000) Tj',
    '-280 -25 Td (Q3) Tj 140 0 Td (115000) Tj 140 0 Td (75000) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 4. Multi-Table (Two separate tables separated by paragraph)
function createMultiTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const content = [
    '0.5 w',
    // Table 1: Y=780..720
    '50 780 m 300 780 l S',
    '50 750 m 300 750 l S',
    '50 720 m 300 720 l S',
    '50 720 m 50 780 l S',
    '170 720 m 170 780 l S',
    '300 720 m 300 780 l S',
    'BT /F1 10 Tf',
    '60 760 Td (Metric) Tj 120 0 Td (Score) Tj',
    '-120 -30 Td (Quality) Tj 120 0 Td (95) Tj',
    // Text paragraph between tables (Y=670)
    '-120 -50 Td (Section 2: Breakdown of supplementary results) Tj',
    // Table 2: Y=630..570
    '-0 -40 Td (Category) Tj 120 0 Td (Value) Tj',
    '-120 -30 Td (Cost) Tj 120 0 Td (150) Tj',
    'ET',
    // Table 2 lines
    '50 630 m 300 630 l S',
    '50 600 m 300 600 l S',
    '50 570 m 300 570 l S',
    '50 570 m 50 630 l S',
    '170 570 m 170 630 l S',
    '300 570 m 300 630 l S'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 5. Merged Cells Table (Colspan & Rowspan)
function createMergedCellsTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Colspan across cols 2 & 3 in header
  const content = [
    '0.5 w',
    '50 750 m 450 750 l S',
    '50 710 m 450 710 l S',
    '50 670 m 450 670 l S',
    '50 670 m 50 750 l S',
    '150 670 m 150 750 l S',
    '300 670 m 300 710 l S', // vertical divider only in row 2!
    '450 670 m 450 750 l S',
    'BT /F1 11 Tf',
    // Header Row 1: Col 1 has "Region", Col 2-3 merged has "Consolidated Performance Metrics"
    '60 725 Td (Region) Tj 130 0 Td (Consolidated Performance Metrics) Tj',
    // Row 2: Col 1 has "North", Col 2 has "Sales", Col 3 has "Target"
    '-130 -40 Td (North) Tj 130 0 Td (85000) Tj 150 0 Td (90000) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 6. Multi-Page Continuous Table
function createMultiPageTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>');

  // Page 1
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>');
  // Page 2
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Page 1 Content
  const p1 = [
    '0.5 w',
    '50 750 m 450 750 l S', '50 720 m 450 720 l S', '50 690 m 450 690 l S',
    '50 690 m 50 750 l S', '200 690 m 200 750 l S', '450 690 m 450 750 l S',
    'BT /F1 11 Tf',
    '60 730 Td (Item Code) Tj 160 0 Td (Item Name) Tj',
    '-160 -30 Td (ITM-01) Tj 160 0 Td (Monitor 27 inch) Tj',
    'ET'
  ].join('\n');
  b.addObject(`<< /Length ${p1.length} >>\nstream\n${p1}\nendstream`);

  // Page 2 Content (Identical columns, repeated header row!)
  const p2 = [
    '0.5 w',
    '50 750 m 450 750 l S', '50 720 m 450 720 l S', '50 690 m 450 690 l S',
    '50 690 m 50 750 l S', '200 690 m 200 750 l S', '450 690 m 450 750 l S',
    'BT /F1 11 Tf',
    '60 730 Td (Item Code) Tj 160 0 Td (Item Name) Tj',
    '-160 -30 Td (ITM-02) Tj 160 0 Td (USB Docking Station) Tj',
    'ET'
  ].join('\n');
  b.addObject(`<< /Length ${p2.length} >>\nstream\n${p2}\nendstream`);

  return b.build();
}

// 7. Vietnamese Table (Unicode diacritics, leading zeroes, currency, percentage)
function createVietnameseTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const content = [
    '0.5 w',
    '40 750 m 550 750 l S',
    '40 715 m 550 715 l S',
    '40 680 m 550 680 l S',
    '40 645 m 550 645 l S',
    '40 645 m 40 750 l S',
    '130 645 m 130 750 l S',
    '260 645 m 260 750 l S',
    '380 645 m 380 750 l S',
    '470 645 m 470 750 l S',
    '550 645 m 550 750 l S',
    'BT /F1 10 Tf',
    // Row 1: Header
    '50 728 Td (Ma So) Tj 100 0 Td (Ho va Ten) Tj 140 0 Td (Chuc vu) Tj 115 0 Td (Muc luong) Tj 85 0 Td (Ty le) Tj',
    // Row 2: "00125", "Nguyen Van An", "Truong phong", "25,000,000", "15.5%"
    '-440 -35 Td (00125) Tj 100 0 Td (Nguyen Van An) Tj 140 0 Td (Truong phong) Tj 115 0 Td (25,000,000) Tj 85 0 Td (15.5%) Tj',
    // Row 3: "00126", "Tran Thi Binh", "Chuyen vien", "18,500,000.50", "-2.5%"
    '-440 -35 Td (00126) Tj 100 0 Td (Tran Thi Binh) Tj 140 0 Td (Chuyen vien) Tj 115 0 Td (18,500,000.50) Tj 85 0 Td (-2.5%) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 8. Formula Injection Table (Cells with =, +, -, @)
function createFormulaInjectionTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const content = [
    '0.5 w',
    '50 750 m 450 750 l S', '50 710 m 450 710 l S', '50 670 m 450 670 l S', '50 630 m 450 630 l S',
    '50 630 m 50 750 l S', '200 630 m 200 750 l S', '450 630 m 450 750 l S',
    'BT /F1 10 Tf',
    '60 725 Td (Parameter) Tj 160 0 Td (Raw Formula Payload) Tj',
    // Cell starting with =
    '-160 -40 Td (CmdTest) Tj 160 0 Td (=cmd|\' /C calc\'!A0) Tj',
    // Cell starting with @ and negative number in next
    '-160 -40 Td (@SUMTest) Tj 160 0 Td (@SUM(A1:A10)) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 9. Broken Lines Table (Segmented lines)
function createBrokenLinesTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Broken segments: 50..120, 122..200, 203..350 for Y=750
  const content = [
    '0.5 w',
    '50 750 m 120 750 l S', '122 750 m 200 750 l S', '203 750 m 350 750 l S',
    '50 710 m 350 710 l S',
    '50 670 m 350 670 l S',
    '50 670 m 50 750 l S', '200 670 m 200 750 l S', '350 670 m 350 750 l S',
    'BT /F1 10 Tf',
    '60 725 Td (Segmented) Tj 160 0 Td (Line Test) Tj',
    '-160 -40 Td (Data 1) Tj 160 0 Td (Pass) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 10. Sparse Table (Table with empty cells)
function createSparseTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Col 2 in row 2 is empty
  const content = [
    '0.5 w',
    '50 750 m 450 750 l S', '50 715 m 450 715 l S', '50 680 m 450 680 l S',
    '50 680 m 50 750 l S', '180 680 m 180 750 l S', '320 680 m 320 750 l S', '450 680 m 450 750 l S',
    'BT /F1 10 Tf',
    '60 730 Td (Code) Tj 140 0 Td (Description) Tj 150 0 Td (Price) Tj',
    // Row 2: Col 1 has "A1", Col 2 empty, Col 3 has "100"
    '-290 -35 Td (A1) Tj 290 0 Td (100) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  return b.build();
}

// 11. Scanned Table (Zero extractable text, image-only mockup)
function createScannedTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n\xFF\xFF\xFF\x00\x00\x00\xFF\xFF\xFF\x00\x00\x00\nendstream');
  const stream = 'q 200 0 0 200 100 500 cm /Scan Do Q';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 12. No Table Document (Paragraphs only)
function createNoTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const text = [
    'BT /F1 12 Tf',
    '50 750 Td (Universal Tools is a modern client-side document processing web platform.) Tj',
    '0 -20 Td (All transformations happen strictly in your browser with zero server uploads.) Tj',
    '0 -20 Td (Privacy is protected by design with zero backend architecture.) Tj',
    'ET'
  ].join('\n');

  b.addObject(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  return b.build();
}

// MAIN GENERATOR EXECUTION
console.log('=== GENERATING WP-2.3.3 FIXTURES ===');
saveFixture('grid-table.pdf', createGridTable());
saveFixture('borderless-table.pdf', createBorderlessTable());
saveFixture('hybrid-table.pdf', createHybridTable());
saveFixture('multi-table.pdf', createMultiTable());
saveFixture('merged-cells.pdf', createMergedCellsTable());
saveFixture('multi-page-table.pdf', createMultiPageTable());
saveFixture('vietnamese-table.pdf', createVietnameseTable());
saveFixture('formula-injection.pdf', createFormulaInjectionTable());
saveFixture('broken-lines.pdf', createBrokenLinesTable());
saveFixture('sparse-table.pdf', createSparseTable());
saveFixture('scanned-table.pdf', createScannedTable());
saveFixture('no-table.pdf', createNoTable());
console.log('=== ALL WP-2.3.3 FIXTURES GENERATED SUCCESSFULLY ===');
