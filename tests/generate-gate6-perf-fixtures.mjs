/**
 * Universal Tools - WP-2.3.3 Gate 6 Performance Fixture Generator
 * Generates specific stress and performance test PDF fixtures:
 * 1. perf-25pages.pdf: 25 pages, each containing a data table
 * 2. perf-wide-table.pdf: Table with 10 columns
 * 3. perf-tall-table.pdf: Table with 60 rows
 * 4. perf-dense-vectors.pdf: Table with 50+ vector ruling lines
 * 5. perf-text-near-table.pdf: Paragraphs of text surrounding a table
 * 6. perf-8pages-multi.pdf: 8 pages with multiple tables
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
  const filePath = path.join(targetDir, filename);
  fs.writeFileSync(filePath, buffer);
  console.log(`Generated: ${filename} (${buffer.length} bytes)`);
}

// 1. 25-page document with a table on each page
function create25PageDocument() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  
  const pageIds = [];
  const fontId = 3;
  b.addObject(''); // Placeholder for Pages object (id 2)
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3

  for (let i = 1; i <= 25; i++) {
    const stream = `
100 700 m 400 700 l S
100 650 m 400 650 l S
100 600 m 400 600 l S
100 700 m 100 600 l S
250 700 m 250 600 l S
400 700 m 400 600 l S
BT
/F1 10 Tf
110 670 Td (Item P${i}) Tj
260 670 Td (Value ${i * 10}) Tj
110 620 Td (Data P${i}) Tj
260 620 Td (Total ${i * 25}) Tj
ET
`;
    // Page needs to point to its contents stream
    const pageObjId = b.objects.length + 1;
    const streamObjId = pageObjId + 1;
    b.addObject(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${streamObjId} 0 R >>`);
    b.addObject(`<< /Length ${stream.length} >>\nstream${stream}\nendstream`);
    pageIds.push(pageObjId);
  }

  // Update Pages object (id 2)
  b.objects[1].content = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count 25 >>`;
  return b.build();
}

// 2. Wide table with 10 columns
function createWideTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let stream = '';
  // Horizontal lines
  stream += '50 700 m 550 700 l S\n';
  stream += '50 650 m 550 650 l S\n';
  stream += '50 600 m 550 600 l S\n';

  // 11 Vertical lines for 10 columns (width = 50 each)
  for (let c = 0; c <= 10; c++) {
    const x = 50 + c * 50;
    stream += `${x} 700 m ${x} 600 l S\n`;
  }

  stream += 'BT\n/F1 8 Tf\n';
  for (let c = 0; c < 10; c++) {
    const x = 55 + c * 50;
    stream += `1 0 0 1 ${x} 670 Tm (C${c+1}) Tj\n`;
    stream += `1 0 0 1 ${x} 620 Tm (V${c+1}) Tj\n`;
  }
  stream += 'ET\n';

  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 3. Tall table with 60 rows
function createTallTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let stream = '';
  const startY = 800;
  const rowHeight = 12;
  const numRows = 60;
  const endY = startY - numRows * rowHeight;

  // Horizontal lines
  for (let r = 0; r <= numRows; r++) {
    const y = startY - r * rowHeight;
    stream += `50 ${y} m 350 ${y} l S\n`;
  }
  // Vertical lines
  stream += `50 ${startY} m 50 ${endY} l S\n`;
  stream += `200 ${startY} m 200 ${endY} l S\n`;
  stream += `350 ${startY} m 350 ${endY} l S\n`;

  stream += 'BT\n/F1 6 Tf\n';
  for (let r = 0; r < numRows; r++) {
    const y = startY - (r + 1) * rowHeight + 3;
    stream += `1 0 0 1 55 ${y} Tm (Item ${r+1}) Tj\n`;
    stream += `1 0 0 1 205 ${y} Tm (Val ${r * 15}) Tj\n`;
  }
  stream += 'ET\n';

  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 4. Dense vector lines (50+ ruling lines)
function createDenseVectors() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let stream = '';
  // 30 horizontal lines and 25 vertical lines
  for (let i = 0; i < 30; i++) {
    stream += `50 ${750 - i * 15} m 450 ${750 - i * 15} l S\n`;
  }
  for (let j = 0; j < 25; j++) {
    stream += `${50 + j * 16} 750 m ${50 + j * 16} 315 l S\n`;
  }

  stream += 'BT\n/F1 7 Tf\n';
  stream += '1 0 0 1 60 738 Tm (Dense Vector Grid Table) Tj\n';
  stream += 'ET\n';

  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 5. Paragraphs of text surrounding table
function createTextNearTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const stream = `
BT
/F1 12 Tf
1 0 0 1 50 780 Tm (UNIVERSAL FINANCIAL REPORT - SECTION 1) Tj
/F1 10 Tf
1 0 0 1 50 750 Tm (This is introductory paragraph explaining the financial conditions for Q1 2026.) Tj
1 0 0 1 50 735 Tm (The company achieved outstanding growth in all sectors as summarized in the table below.) Tj
ET

50 700 m 400 700 l S
50 650 m 400 650 l S
50 600 m 400 600 l S
50 700 m 50 600 l S
200 700 m 200 600 l S
400 700 m 400 600 l S

BT
/F1 10 Tf
1 0 0 1 60 670 Tm (Quarter) Tj
1 0 0 1 210 670 Tm (Revenue USD) Tj
1 0 0 1 60 620 Tm (Q1 2026) Tj
1 0 0 1 210 620 Tm (1500000) Tj
/F1 9 Tf
1 0 0 1 50 560 Tm (Note: The financial data above has been audited in accordance with IFRS standards.) Tj
1 0 0 1 50 545 Tm (Any reproduction of this table without consent is strictly prohibited.) Tj
ET
`;

  b.addObject(`<< /Length ${stream.length} >>\nstream${stream}\nendstream`);
  return b.build();
}

// 6. 8 pages with multiple tables
function create8PagesMultiTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  const pageIds = [];
  const fontId = 3;
  b.addObject(''); // Placeholder (id 2)
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  for (let i = 1; i <= 8; i++) {
    const stream = `
BT
/F1 11 Tf
1 0 0 1 50 800 Tm (Page ${i} - Multi Table Report) Tj
ET
50 750 m 300 750 l S
50 700 m 300 700 l S
50 750 m 50 700 l S
300 750 m 300 700 l S
BT
/F1 10 Tf
1 0 0 1 60 720 Tm (Table 1 Page ${i}) Tj
ET

50 600 m 300 600 l S
50 550 m 300 550 l S
50 600 m 50 550 l S
300 600 m 300 550 l S
BT
/F1 10 Tf
1 0 0 1 60 570 Tm (Table 2 Page ${i}) Tj
ET
`;
    const pageObjId = b.objects.length + 1;
    const streamObjId = pageObjId + 1;
    b.addObject(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${streamObjId} 0 R >>`);
    b.addObject(`<< /Length ${stream.length} >>\nstream${stream}\nendstream`);
    pageIds.push(pageObjId);
  }

  b.objects[1].content = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count 8 >>`;
  return b.build();
}

saveFixture('perf-25pages.pdf', create25PageDocument());
saveFixture('perf-wide-table.pdf', createWideTable());
saveFixture('perf-tall-table.pdf', createTallTable());
saveFixture('perf-dense-vectors.pdf', createDenseVectors());
saveFixture('perf-text-near-table.pdf', createTextNearTable());
saveFixture('perf-8pages-multi.pdf', create8PagesMultiTable());
