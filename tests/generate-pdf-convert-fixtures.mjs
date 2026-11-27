/**
 * Universal Tools - PDF Convert Fixtures Generator (WP-2.3)
 * Generates fixtures in tests/fixtures/pdf-convert/
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, rgb, degrees, StandardFonts } from 'pdf-lib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outDir = path.resolve(__dirname, 'fixtures/pdf-convert');

if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

async function generateAllFixtures() {
  console.log('Generating WP-2.3 PDF Convert Fixtures in:', outDir);

  // 1. image-single-page.pdf (A4 Portrait, 1 page)
  const doc1 = await PDFDocument.create();
  const font = await doc1.embedFont(StandardFonts.Helvetica);
  const page1 = doc1.addPage([595.28, 841.89]);
  page1.drawText('UNIVERSAL TOOLS - SINGLE PAGE CONVERT TEST', {
    x: 50,
    y: 780,
    size: 16,
    font,
    color: rgb(0.1, 0.1, 0.1)
  });
  page1.drawText('This is a single page document designed to test PDF to Image rendering at 150/300 DPI.', {
    x: 50,
    y: 750,
    size: 11,
    font,
    color: rgb(0.3, 0.3, 0.3)
  });
  fs.writeFileSync(path.join(outDir, 'image-single-page.pdf'), await doc1.save());
  console.log('✔ Created image-single-page.pdf');

  // 2. image-multi-page.pdf (A4 Portrait, 5 pages)
  const doc2 = await PDFDocument.create();
  const font2 = await doc2.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= 5; p++) {
    const page = doc2.addPage([595.28, 841.89]);
    page.drawText(`UNIVERSAL TOOLS - MULTI-PAGE DOCUMENT (PAGE ${p}/5)`, {
      x: 50,
      y: 780,
      size: 14,
      font: font2,
      color: rgb(0.1, 0.2, 0.4)
    });
    page.drawText(`Content for page index ${p}. Testing sequential image export and page range selection.`, {
      x: 50,
      y: 740,
      size: 10,
      font: font2,
      color: rgb(0.2, 0.2, 0.2)
    });
  }
  fs.writeFileSync(path.join(outDir, 'image-multi-page.pdf'), await doc2.save());
  console.log('✔ Created image-multi-page.pdf');

  // 3. mixed-dimensions.pdf (Portrait, Landscape, Square)
  const doc3 = await PDFDocument.create();
  const font3 = await doc3.embedFont(StandardFonts.Helvetica);
  const p3_1 = doc3.addPage([595.28, 841.89]); // A4 Portrait
  p3_1.drawText('Page 1: A4 Portrait (595 x 842 pt)', { x: 50, y: 780, size: 14, font: font3 });
  const p3_2 = doc3.addPage([841.89, 595.28]); // A4 Landscape
  p3_2.drawText('Page 2: A4 Landscape (842 x 595 pt)', { x: 50, y: 540, size: 14, font: font3 });
  const p3_3 = doc3.addPage([500.00, 500.00]); // Square
  p3_3.drawText('Page 3: Square (500 x 500 pt)', { x: 50, y: 440, size: 14, font: font3 });
  fs.writeFileSync(path.join(outDir, 'mixed-dimensions.pdf'), await doc3.save());
  console.log('✔ Created mixed-dimensions.pdf');

  // 4. vietnamese-unicode.pdf (Type0 UTF-16)
  const sourceVn = path.resolve(__dirname, 'fixtures/pdf/vietnamese-unicode.pdf');
  if (fs.existsSync(sourceVn)) {
    fs.copyFileSync(sourceVn, path.join(outDir, 'vietnamese-unicode.pdf'));
    console.log('✔ Copied vietnamese-unicode.pdf');
  } else {
    const doc4 = await PDFDocument.create();
    const page4 = doc4.addPage([595.28, 841.89]);
    fs.writeFileSync(path.join(outDir, 'vietnamese-unicode.pdf'), await doc4.save());
    console.log('✔ Created vietnamese-unicode.pdf placeholder');
  }

  // 5. pdf-with-image.pdf
  const sourceImg = path.resolve(__dirname, 'fixtures/pdf/pdf-with-image.pdf');
  if (fs.existsSync(sourceImg)) {
    fs.copyFileSync(sourceImg, path.join(outDir, 'pdf-with-image.pdf'));
    console.log('✔ Copied pdf-with-image.pdf');
  }

  // 6. pre-rotated.pdf
  const doc6 = await PDFDocument.create();
  const font6 = await doc6.embedFont(StandardFonts.Helvetica);
  const page6 = doc6.addPage([595.28, 841.89]);
  page6.setRotation(degrees(90));
  page6.drawText('This page has intrinsic 90-degree rotation', { x: 50, y: 780, size: 14, font: font6 });
  fs.writeFileSync(path.join(outDir, 'pre-rotated.pdf'), await doc6.save());
  console.log('✔ Created pre-rotated.pdf');

  // 7. large-pages.pdf (20 pages for performance testing)
  const doc7 = await PDFDocument.create();
  const font7 = await doc7.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= 20; p++) {
    const page = doc7.addPage([595.28, 841.89]);
    page.drawText(`PERFORMANCE BENCHMARK DOCUMENT - PAGE ${p} of 20`, {
      x: 50,
      y: 780,
      size: 14,
      font: font7
    });
    page.drawText(`Test line 1: Automated performance and memory load testing at 150/300 DPI.`, { x: 50, y: 740, size: 10, font: font7 });
    page.drawText(`Test line 2: Validating single-canvas memory recycling and JSZip compression.`, { x: 50, y: 720, size: 10, font: font7 });
  }
  fs.writeFileSync(path.join(outDir, 'large-pages.pdf'), await doc7.save());
  console.log('✔ Created large-pages.pdf (20 pages)');

  // 8. corrupted.pdf
  const corruptData = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\nCORRUPTED_STREAM_MISSING_XREF_%%EOF');
  fs.writeFileSync(path.join(outDir, 'corrupted.pdf'), corruptData);
  console.log('✔ Created corrupted.pdf');

  // 9. password-protected.pdf
  const sourceEnc = path.resolve(__dirname, 'fixtures/pdf/password-protected.pdf');
  if (fs.existsSync(sourceEnc)) {
    fs.copyFileSync(sourceEnc, path.join(outDir, 'password-protected.pdf'));
    console.log('✔ Copied password-protected.pdf');
  }

  console.log('\nAll WP-2.3 PDF Convert Fixtures generated successfully!');
}

generateAllFixtures().catch(err => {
  console.error('Failed to generate fixtures:', err);
  process.exit(1);
});
