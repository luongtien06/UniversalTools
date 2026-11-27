/**
 * Universal Tools - WP-2.3.2 Fixture Generator
 * Generates specific fixtures for WP-2.3.2 edge-case testing:
 * 1. sparse-text.pdf: Valid document with only ~7 characters (proves not rejected by no-text filter)
 * 2. partial-notext.pdf: 2-page document where Page 1 has text and Page 2 is image-only (proves partial extraction & page flow preservation)
 * 3. multi-column.pdf: Document with 2 distinct column text streams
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
  console.log(`✔ Generated WP-2.3.2 fixture: ${filename} (${buffer.length} bytes)`);
}

// 1. Sparse Text PDF (Only ~7 chars: "INV-001")
function createSparseText() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const stream = 'BT /F1 12 Tf 50 780 Td (INV-001) Tj ET';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 2. Partial No-Text PDF (Page 1: Text, Page 2: Image-only)
function createPartialNoText() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>');

  // Page 1: Text
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>');
  // Page 2: Image only (Zero text)
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /ScanIm 7 0 R >> >> /Contents 8 0 R >>');

  // 5: Font
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  // 6: Page 1 content
  const s1 = 'BT /F1 14 Tf 50 780 Td (Trang 1 co van ban hop le.) Tj ET';
  b.addObject(`<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`);

  // 7: Image for Page 2
  const imgData = Buffer.alloc(64);
  for (let i = 0; i < 64; i++) imgData[i] = (i * 7) % 256;
  b.addObject(`<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imgData.length} >>\nstream\n${imgData.toString('binary')}\nendstream`);

  // 8: Page 2 content (Zero text operators)
  const s2 = 'q 300 0 0 400 50 100 cm /ScanIm Do Q';
  b.addObject(`<< /Length ${s2.length} >>\nstream\n${s2}\nendstream`);

  return b.build();
}

// 3. Multi-Column PDF (Two distinct columns on Page 1)
function createMultiColumn() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Stream with Left Column (x=50) and Right Column (x=320)
  const stream = `
BT /F1 12 Tf 50 780 Td (Cot Trai - Dong 1) Tj ET
BT /F1 12 Tf 320 780 Td (Cot Phai - Dong 1) Tj ET
BT /F1 12 Tf 50 750 Td (Cot Trai - Dong 2) Tj ET
BT /F1 12 Tf 320 750 Td (Cot Phai - Dong 2) Tj ET
BT /F1 12 Tf 50 720 Td (Cot Trai - Dong 3) Tj ET
BT /F1 12 Tf 320 720 Td (Cot Phai - Dong 3) Tj ET
  `.trim();
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);

  return b.build();
}

saveFixture('sparse-text.pdf', createSparseText());
saveFixture('partial-notext.pdf', createPartialNoText());
saveFixture('multi-column.pdf', createMultiColumn());
