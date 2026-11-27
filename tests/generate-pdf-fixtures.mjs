/**
 * Universal Tools - PDF Fixtures Generator (WP-2.1)
 * Generates the 9 required test fixtures:
 * 1. single-page-text.pdf
 * 2. multi-page-text.pdf
 * 3. pdf-with-image.pdf
 * 4. pdf-with-table.pdf
 * 5. mixed-dimensions.pdf
 * 6. vietnamese-unicode.pdf
 * 7. scanned-page.pdf (image only, zero text operators)
 * 8. corrupted.pdf
 * 9. password-protected.pdf
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const targetDirs = [
  path.resolve(__dirname, 'fixtures/pdf')
];

class PdfDocBuilder {
  constructor() {
    this.objects = [];
  }

  addObject(content) {
    const id = this.objects.length + 1;
    this.objects.push({ id, content });
    return id;
  }

  build(encryptId = null) {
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

    let trailer = `trailer\n<< /Size ${this.objects.length + 1} /Root 1 0 R`;
    if (encryptId) {
      trailer += ` /Encrypt ${encryptId} 0 R /ID [<1234567890abcdef1234567890abcdef> <1234567890abcdef1234567890abcdef>]`;
    }
    trailer += ` >>\nstartxref\n${xrefOffset}\n%%EOF`;

    out += trailer;
    return Buffer.from(out, 'binary');
  }
}

function saveFixture(filename, buffer) {
  for (const dir of targetDirs) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, filename), buffer);
  }
  console.log(`✔ Generated fixture: ${filename} (${buffer.length} bytes)`);
}

// 1. Single Page Text
function createSinglePageText() {
  const b = new PdfDocBuilder();
  // 1: Catalog
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  // 2: Pages
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  // 3: Page
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  // 4: Font
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  // 5: Contents
  const stream = 'BT /F1 20 Tf 50 780 Td (UNIVERSAL TOOLS - SINGLE PAGE TEST) Tj 0 -30 Td /F1 12 Tf (Day la tai lieu thu nghiem don trang dung cho WP-2.1.) Tj ET';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 2. Multi Page Text (5 Pages)
function createMultiPageText() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  
  const pageIds = [3, 4, 5, 6, 7];
  b.addObject(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count 5 >>`);

  // Shared font at id 8
  const fontId = 8;
  const contentIds = [9, 10, 11, 12, 13];

  for (let i = 0; i < 5; i++) {
    b.addObject(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentIds[i]} 0 R >>`);
  }

  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // ID 8

  for (let i = 1; i <= 5; i++) {
    const stream = `BT /F1 22 Tf 50 780 Td (TRANG THU NGHIEM ${i} / 5) Tj 0 -30 Td /F1 12 Tf (Noi dung mo ta chi tiet cua trang so ${i} trong tai lieu nhieu trang.) Tj ET`;
    b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }

  return b.build();
}

// 3. PDF with Image
function createPdfWithImage() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents 6 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Simple 8x8 checkerboard uncompressed image
  const imgData = Buffer.alloc(64);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      imgData[r * 8 + c] = (r + c) % 2 === 0 ? 255 : 30;
    }
  }
  b.addObject(`<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imgData.length} >>\nstream\n${imgData.toString('binary')}\nendstream`);

  const stream = 'BT /F1 18 Tf 50 780 Td (PDF CHUA HINH ANH MINH HOA) Tj ET q 200 0 0 200 50 500 cm /Im1 Do Q';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 4. PDF with Table
function createPdfWithTable() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Table grid drawing operators (re, S) + Text in cells
  const stream = `
BT /F1 18 Tf 50 790 Td (BANG DU LIEU THU NGHIEM) Tj ET
0.5 w 0 0 0 RG
50 650 495 100 re S
50 720 495 0 re S
50 685 495 0 re S
150 650 0 100 re S
300 650 0 100 re S
420 650 0 100 re S
BT /F1 12 Tf 60 730 Td (Ma SP) Tj 110 0 Td (Ten Hang Hoa) Tj 160 0 Td (So Luong) Tj 125 0 Td (Thanh Tien) Tj ET
BT /F1 11 Tf 60 695 Td (SP-001) Tj 110 0 Td (Ban Phim Co) Tj 160 0 Td (10) Tj 125 0 Td (1.500.000d) Tj ET
BT /F1 11 Tf 60 660 Td (SP-002) Tj 110 0 Td (Chuot Khong Day) Tj 160 0 Td (25) Tj 125 0 Td (850.000d) Tj ET
  `.trim();

  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 5. Mixed Dimensions (Page 1: Portrait A4, Page 2: Landscape A4, Page 3: Square)
function createMixedDimensions() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');

  // Page 1: Portrait A4 [0 0 595 842]
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>');
  // Page 2: Landscape A4 [0 0 842 595]
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>');
  // Page 3: Square [0 0 500 500]
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Resources << /Font << /F1 6 0 R >> >> /Contents 9 0 R >>');

  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 6

  const s1 = 'BT /F1 16 Tf 50 780 Td (Trang 1: Kho dung A4 - 595 x 842 pt) Tj ET';
  b.addObject(`<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`);

  const s2 = 'BT /F1 16 Tf 50 540 Td (Trang 2: Kho ngang A4 Landscape - 842 x 595 pt) Tj ET';
  b.addObject(`<< /Length ${s2.length} >>\nstream\n${s2}\nendstream`);

  const s3 = 'BT /F1 16 Tf 50 440 Td (Trang 3: Kho vuong Square - 500 x 500 pt) Tj ET';
  b.addObject(`<< /Length ${s3.length} >>\nstream\n${s3}\nendstream`);

  return b.build();
}

// 6. Vietnamese Unicode PDF
function createVietnameseUnicode() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>');

  const line1 = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM';
  const line2 = 'Độc lập - Tự do - Hạnh phúc';
  const line3 = 'Universal Tools - Bộ công cụ xử lý đa năng';
  const fullText = `${line1}\n${line2}\n${line3}`;

  const chars = Array.from(new Set(fullText));
  const charMap = new Map();
  chars.forEach((c, idx) => {
    const cidHex = (idx + 1).toString(16).padStart(4, '0').toUpperCase();
    const uniHex = c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase();
    charMap.set(c, { cidHex, uniHex });
  });

  const toHex = (str) => Array.from(str).map(c => charMap.get(c).cidHex).join('');
  const bfchar = Array.from(charMap.values()).map(v => `<${v.cidHex}> <${v.uniHex}>`).join('\n');

  const toUnicodeStream = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Custom-ToUnicode def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${charMap.size} beginbfchar\n${bfchar}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;

  // 4: Type0 Font
  b.addObject('<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 6 0 R >>');
  // 5: Descendant Font
  b.addObject('<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor << /Type /FontDescriptor /FontName /Helvetica /Flags 4 /FontBBox [-200 -200 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 800 /StemV 80 >> >>');
  // 6: ToUnicode CMap
  b.addObject(`<< /Length ${toUnicodeStream.length} >>\nstream\n${toUnicodeStream}\nendstream`);

  const stream = `
BT /F1 16 Tf 50 780 Td <${toHex(line1)}> Tj 0 -30 Td <${toHex(line2)}> Tj 0 -40 Td /F1 12 Tf <${toHex(line3)}> Tj ET
  `.trim();

  // 7: Contents
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 7. Scanned Page PDF (Image-only, zero text operators)
function createScannedPage() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /ScanIm 4 0 R >> >> /Contents 5 0 R >>');

  // 16x16 gradient image representing scanned document
  const imgData = Buffer.alloc(256);
  for (let i = 0; i < 256; i++) {
    imgData[i] = (i * 13) % 256;
  }
  b.addObject(`<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imgData.length} >>\nstream\n${imgData.toString('binary')}\nendstream`);

  // Strictly ZERO text operators (No BT or ET), only paint image
  const stream = 'q 500 0 0 700 47 71 cm /ScanIm Do Q';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  return b.build();
}

// 8. Corrupted PDF
function createCorrupted() {
  // Truncated header with random garbage bytes
  return Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 999 0 R >>\nendobj\n[CORRUPTED_STREAM_MISSING_XREF_AND_TRAILER_EOF_ERROR_TEST]', 'utf-8');
}

// 9. Password Protected PDF
function createPasswordProtected() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const stream = 'BT /F1 18 Tf 50 780 Td (TAI LIEU DUOC MAT MA HOA CO MAT KHAU) Tj ET';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);

  // Standard Encryption dictionary (Filter /Standard, V 1, R 2)
  const encryptId = b.addObject('<< /Filter /Standard /V 1 /R 2 /O <28BF4E5E4E758A4164004E56FFFA010828BF4E5E4E758A4164004E56FFFA0108> /U <28BF4E5E4E758A4164004E56FFFA010828BF4E5E4E758A4164004E56FFFA0108> /P -4 >>');

  return b.build(encryptId);
}

// 10. Pre-rotated PDF (Page 1: 90 deg, Page 2: 180 deg, Page 3: 270 deg)
function createPreRotated() {
  const b = new PdfDocBuilder();
  b.addObject('<< /Type /Catalog /Pages 2 0 R >>');
  b.addObject('<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');

  // Page 1: 90 deg
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>');
  // Page 2: 180 deg
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 180 /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>');
  // Page 3: 270 deg
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 270 /Resources << /Font << /F1 6 0 R >> >> /Contents 9 0 R >>');

  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 6

  const s1 = 'BT /F1 16 Tf 50 780 Td (Trang 1: Xoay san 90 do) Tj ET';
  b.addObject(`<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`);
  const s2 = 'BT /F1 16 Tf 50 780 Td (Trang 2: Xoay san 180 do) Tj ET';
  b.addObject(`<< /Length ${s2.length} >>\nstream\n${s2}\nendstream`);
  const s3 = 'BT /F1 16 Tf 50 780 Td (Trang 3: Xoay san 270 do) Tj ET';
  b.addObject(`<< /Length ${s3.length} >>\nstream\n${s3}\nendstream`);

  return b.build();
}

// 11. PDF with Form Field, Annotation, and Bookmark Outline
function createFormAnnotationBookmark() {
  const b = new PdfDocBuilder();
  // 1: Catalog with Outlines and AcroForm
  b.addObject('<< /Type /Catalog /Pages 2 0 R /Outlines 7 0 R /AcroForm << /Fields [8 0 R] >> >>');
  // 2: Pages
  b.addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  // 3: Page with Annotations
  b.addObject('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 8 0 R] >>');
  // 4: Font
  b.addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  // 5: Contents
  const stream = 'BT /F1 16 Tf 50 780 Td (TAI LIEU CHUA FORM, ANNOTATION VA BOOKMARK) Tj ET';
  b.addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  // 6: Text Annotation
  b.addObject('<< /Type /Annot /Subtype /Text /Rect [50 700 80 730] /Contents (Ghi chu quan trong: Day la annotation thu nghiem.) >>');
  // 7: Outlines (Bookmark)
  b.addObject('<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>');
  // 8: AcroForm Field (Text Input)
  b.addObject('<< /FT /Tx /T (HoTenNguoiDung) /V (Nguyen Van A) /Rect [50 650 250 680] /Subtype /Widget /Type /Annot >>');
  // 9: Outline Item
  b.addObject('<< /Title (Muc luc: Chuong 1) /Parent 7 0 R /Dest [3 0 R /Fit] >>');

  return b.build();
}

// Generate all fixtures
console.log('=== GENERATING TEST PDF FIXTURES ===');
saveFixture('single-page-text.pdf', createSinglePageText());
saveFixture('multi-page-text.pdf', createMultiPageText());
saveFixture('pdf-with-image.pdf', createPdfWithImage());
saveFixture('pdf-with-table.pdf', createPdfWithTable());
saveFixture('mixed-dimensions.pdf', createMixedDimensions());
saveFixture('vietnamese-unicode.pdf', createVietnameseUnicode());
saveFixture('scanned-page.pdf', createScannedPage());
saveFixture('corrupted.pdf', createCorrupted());
saveFixture('password-protected.pdf', createPasswordProtected());
saveFixture('pre-rotated.pdf', createPreRotated());
saveFixture('form-annotation-bookmark.pdf', createFormAnnotationBookmark());
console.log('=== ALL FIXTURES CREATED SUCCESSFULLY ===');
