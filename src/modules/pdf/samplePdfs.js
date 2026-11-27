/**
 * Universal Tools - Client-side Sample PDF Generator (WP-2.1)
 * Generates test samples on-demand in memory for browser testing
 * without requiring static fixture files in production dist/.
 */

class SimplePdf {
  constructor() {
    this.objects = [];
  }

  add(str) {
    const id = this.objects.length + 1;
    this.objects.push({ id, str });
    return id;
  }

  build(encryptId = null) {
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [];

    for (const obj of this.objects) {
      offsets.push(out.length);
      out += `${obj.id} 0 obj\n${obj.str}\nendobj\n`;
    }

    const xrefOffset = out.length;
    out += `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) {
      out += `${String(off).padStart(10, '0')} 00000 n \n`;
    }

    out += `trailer\n<< /Size ${this.objects.length + 1} /Root 1 0 R`;
    if (encryptId) {
      out += ` /Encrypt ${encryptId} 0 R /ID [<1234567890abcdef1234567890abcdef> <1234567890abcdef1234567890abcdef>]`;
    }
    out += ` >>\nstartxref\n${xrefOffset}\n%%EOF`;

    // Convert binary string to Uint8Array
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) {
      bytes[i] = out.charCodeAt(i) & 0xff;
    }
    return bytes;
  }
}

export function getSamplePdfBuffer(fixtureName) {
  switch (fixtureName) {
    case 'single-page-text': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const s = 'BT /F1 20 Tf 50 780 Td (UNIVERSAL TOOLS - SINGLE PAGE TEST) Tj 0 -30 Td /F1 12 Tf (Day la tai lieu thu nghiem don trang dung cho WP-2.1.) Tj ET';
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      return b.build();
    }

    case 'multi-page-text': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R] /Count 5 >>');
      const fontId = 8;
      for (let i = 0; i < 5; i++) {
        b.add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${9 + i} 0 R >>`);
      }
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      for (let i = 1; i <= 5; i++) {
        const s = `BT /F1 22 Tf 50 780 Td (TRANG THU NGHIEM ${i} / 5) Tj 0 -30 Td /F1 12 Tf (Noi dung mo ta chi tiet cua trang so ${i} trong tai lieu nhieu trang.) Tj ET`;
        b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      }
      return b.build();
    }

    case 'pdf-with-image': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents 6 0 R >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      let imgStr = '';
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          imgStr += String.fromCharCode((r + c) % 2 === 0 ? 255 : 30);
        }
      }
      b.add(`<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imgStr.length} >>\nstream\n${imgStr}\nendstream`);
      const s = 'BT /F1 18 Tf 50 780 Td (PDF CHUA HINH ANH MINH HOA) Tj ET q 200 0 0 200 50 500 cm /Im1 Do Q';
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      return b.build();
    }

    case 'pdf-with-table': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const s = `BT /F1 18 Tf 50 790 Td (BANG DU LIEU THU NGHIEM) Tj ET
0.5 w 0 0 0 RG
50 650 495 100 re S
50 720 495 0 re S
50 685 495 0 re S
150 650 0 100 re S
300 650 0 100 re S
420 650 0 100 re S
BT /F1 12 Tf 60 730 Td (Ma SP) Tj 110 0 Td (Ten Hang Hoa) Tj 160 0 Td (So Luong) Tj 125 0 Td (Thanh Tien) Tj ET
BT /F1 11 Tf 60 695 Td (SP-001) Tj 110 0 Td (Ban Phim Co) Tj 160 0 Td (10) Tj 125 0 Td (1.500.000d) Tj ET
BT /F1 11 Tf 60 660 Td (SP-002) Tj 110 0 Td (Chuot Khong Day) Tj 160 0 Td (25) Tj 125 0 Td (850.000d) Tj ET`;
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      return b.build();
    }

    case 'mixed-dimensions': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Resources << /Font << /F1 6 0 R >> >> /Contents 9 0 R >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const s1 = 'BT /F1 16 Tf 50 780 Td (Trang 1: Kho dung A4 - 595 x 842 pt) Tj ET';
      b.add(`<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`);
      const s2 = 'BT /F1 16 Tf 50 540 Td (Trang 2: Kho ngang A4 Landscape - 842 x 595 pt) Tj ET';
      b.add(`<< /Length ${s2.length} >>\nstream\n${s2}\nendstream`);
      const s3 = 'BT /F1 16 Tf 50 440 Td (Trang 3: Kho vuong Square - 500 x 500 pt) Tj ET';
      b.add(`<< /Length ${s3.length} >>\nstream\n${s3}\nendstream`);
      return b.build();
    }

    case 'vietnamese-unicode': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>');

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

      b.add('<< /Type /Font /Subtype /Type0 /BaseFont /Helvetica /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 6 0 R >>');
      b.add('<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Helvetica /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor << /Type /FontDescriptor /FontName /Helvetica /Flags 4 /FontBBox [-200 -200 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 800 /StemV 80 >> >>');
      b.add(`<< /Length ${toUnicodeStream.length} >>\nstream\n${toUnicodeStream}\nendstream`);
      const s = `BT /F1 16 Tf 50 780 Td <${toHex(line1)}> Tj 0 -30 Td <${toHex(line2)}> Tj 0 -40 Td /F1 12 Tf <${toHex(line3)}> Tj ET`;
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      return b.build();
    }

    case 'scanned-page': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /ScanIm 4 0 R >> >> /Contents 5 0 R >>');
      let imgStr = '';
      for (let i = 0; i < 256; i++) {
        imgStr += String.fromCharCode((i * 13) % 256);
      }
      b.add(`<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${imgStr.length} >>\nstream\n${imgStr}\nendstream`);
      const s = 'q 500 0 0 700 47 71 cm /ScanIm Do Q';
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      return b.build();
    }

    case 'corrupted': {
      const s = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 999 0 R >>\nendobj\n[CORRUPTED_STREAM_MISSING_XREF_AND_TRAILER_EOF_ERROR_TEST]';
      const bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff;
      return bytes;
    }

    case 'password-protected': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const s = 'BT /F1 18 Tf 50 780 Td (TAI LIEU DUOC MAT MA HOA CO MAT KHAU) Tj ET';
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      const encId = b.add('<< /Filter /Standard /V 1 /R 2 /O <28BF4E5E4E758A4164004E56FFFA010828BF4E5E4E758A4164004E56FFFA0108> /U <28BF4E5E4E758A4164004E56FFFA010828BF4E5E4E758A4164004E56FFFA0108> /P -4 >>');
      return b.build(encId);
    }

    case 'pre-rotated': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R >>');
      b.add('<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 180 /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 270 /Resources << /Font << /F1 6 0 R >> >> /Contents 9 0 R >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const s1 = 'BT /F1 16 Tf 50 780 Td (Trang 1: Xoay san 90 do) Tj ET';
      b.add(`<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`);
      const s2 = 'BT /F1 16 Tf 50 780 Td (Trang 2: Xoay san 180 do) Tj ET';
      b.add(`<< /Length ${s2.length} >>\nstream\n${s2}\nendstream`);
      const s3 = 'BT /F1 16 Tf 50 780 Td (Trang 3: Xoay san 270 do) Tj ET';
      b.add(`<< /Length ${s3.length} >>\nstream\n${s3}\nendstream`);
      return b.build();
    }

    case 'form-annotation-bookmark': {
      const b = new SimplePdf();
      b.add('<< /Type /Catalog /Pages 2 0 R /Outlines 7 0 R /AcroForm << /Fields [8 0 R] >> >>');
      b.add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      b.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 8 0 R] >>');
      b.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const s = 'BT /F1 16 Tf 50 780 Td (TAI LIEU CHUA FORM, ANNOTATION VA BOOKMARK) Tj ET';
      b.add(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
      b.add('<< /Type /Annot /Subtype /Text /Rect [50 700 80 730] /Contents (Ghi chu quan trong: Day la annotation thu nghiem.) >>');
      b.add('<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>');
      b.add('<< /FT /Tx /T (HoTenNguoiDung) /V (Nguyen Van A) /Rect [50 650 250 680] /Subtype /Widget /Type /Annot >>');
      b.add('<< /Title (Muc luc: Chuong 1) /Parent 7 0 R /Dest [3 0 R /Fit] >>');
      return b.build();
    }

    default:
      throw new Error(`Mẫu tài liệu không xác định: ${fixtureName}`);
  }
}
