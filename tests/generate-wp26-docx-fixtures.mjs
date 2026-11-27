/**
 * Synthetic DOCX Fixture Generator for WP-2.6 DOCX Verification
 * Generates 100% synthetic, legally distributable test fixtures under tests/fixtures/wp26-docx/.
 * Never writes to public/ or dist/.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import {
  Document,
  Packer,
  Paragraph,
  HeadingLevel,
  TextRun,
  ExternalHyperlink,
  Table,
  TableRow,
  TableCell,
  ImageRun,
  PageBreak
} from 'docx';

const OUT_DIR = path.resolve('tests/fixtures/wp26-docx');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Minimal valid 1x1 red PNG (67 bytes)
const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function buildValidRichDocx() {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: 'Báo cáo Kiểm thử Document Studio (WP-2.6)',
            heading: HeadingLevel.HEADING_1
          }),
          new Paragraph({
            children: [
              new TextRun('Tài liệu mẫu song ngữ Việt – Anh với dấu tiếng Việt đầy đủ: '),
              new TextRun({ text: 'Tiếng Việt Unicode NFC', bold: true }),
              new TextRun(' và '),
              new TextRun({ text: 'English mixed content.', italics: true })
            ]
          }),
          new Paragraph({
            text: '1. Danh sách kiểm tra (Lists)',
            heading: HeadingLevel.HEADING_2
          }),
          new Paragraph({ text: 'Mục thứ nhất: bảo toàn ngữ nghĩa đoạn văn', bullet: { level: 0 } }),
          new Paragraph({ text: 'Mục thứ hai: bảng dữ liệu và siêu liên kết an toàn', bullet: { level: 0 } }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('Mã số')] }),
                  new TableCell({ children: [new Paragraph('Tên hạng mục')] }),
                  new TableCell({ children: [new Paragraph('Trạng thái')] })
                ]
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('001')] }),
                  new TableCell({ children: [new Paragraph('Chuyển đổi DOCX → HTML/TXT')] }),
                  new TableCell({ children: [new Paragraph('Hoạt động')] })
                ]
              })
            ]
          }),
          new Paragraph({
            children: [
              new TextRun('Liên kết tham khảo: '),
              new ExternalHyperlink({
                link: 'https://example.com/universal-tools',
                children: [new TextRun({ text: 'Example Safe Link', style: 'Hyperlink' })]
              })
            ]
          }),
          new Paragraph({
            children: [
              new ImageRun({
                data: VALID_PNG_BYTES,
                transformation: { width: 32, height: 32 },
                type: 'png'
              })
            ]
          }),
          new Paragraph({ children: [new PageBreak()] }),
          new Paragraph({
            text: 'Trang 2 – Multi-Page Verification',
            heading: HeadingLevel.HEADING_1
          }),
          new Paragraph('Nội dung trang thứ hai dùng để kiểm thử ngắt trang và in PDF nhiều trang.')
        ]
      }
    ]
  });

  return Packer.toBuffer(doc);
}

async function buildSecurityExternalRelDocx() {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="svg" ContentType="image/svg+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdExtImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://evil.invalid/tracker.png" TargetMode="External"/>
  <Relationship Id="rIdJsLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
  <Relationship Id="rIdSafeLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/safe" TargetMode="External"/>
</Relationships>`
  );
  zip.file(
    'word/media/evil.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:r><w:t>Security test payload paragraph</w:t></w:r></w:p>
    <w:p><w:hyperlink r:id="rIdJsLink"><w:r><w:t>Bad JS Link</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:hyperlink r:id="rIdSafeLink"><w:r><w:t>Safe HTTPS Link</w:t></w:r></w:hyperlink></w:p>
  </w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function buildMissingOoxmlZip() {
  const zip = new JSZip();
  zip.file('readme.txt', 'Plain zip without WordprocessingML');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
}

const fixtures = [
  { name: 'valid-bilingual-rich.docx', data: await buildValidRichDocx() },
  { name: 'security-external-rel.docx', data: await buildSecurityExternalRelDocx() },
  {
    name: 'encrypted-ole2.docx',
    data: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
  },
  { name: 'malformed-not-zip.docx', data: Buffer.from('Not a ZIP or DOCX file', 'utf8') },
  { name: 'missing-ooxml.docx', data: await buildMissingOoxmlZip() }
];

const manifest = [];
for (const f of fixtures) {
  const full = path.join(OUT_DIR, f.name);
  fs.writeFileSync(full, f.data);
  manifest.push({ file: f.name, bytes: f.data.length, sha256: sha256(f.data) });
}

console.log(JSON.stringify({ outDir: OUT_DIR, fixtures: manifest }, null, 2));
