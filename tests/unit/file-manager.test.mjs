import assert from 'node:assert';
import { fileManager } from '../../src/core/FileManager.js';
import { detectMagicBytes, validateFileSignature, extractZipEntries } from '../../src/utils/magicBytes.js';

console.log('=== TEST SUITE 1: FileManager & OpenXML ZIP Verification ===');

/**
 * Helper to construct a minimal valid ZIP archive binary buffer in memory
 * containing the specified list of entry file paths.
 * Produces standard Local File Headers + Central Directory + End of Central Directory (EOCD).
 */
function createMockZipBuffer(entryPaths = []) {
  const localHeaders = [];
  const cdHeaders = [];
  let currentOffset = 0;

  for (const path of entryPaths) {
    const fnBytes = Buffer.from(path, 'utf8');
    const fnLen = fnBytes.length;

    // 1. Local Header: 30 bytes + filename
    const local = Buffer.alloc(30 + fnLen);
    local.writeUInt32LE(0x04034b50, 0); // PK\x03\x04
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6);  // flags
    local.writeUInt16LE(0, 8);  // compression (stored)
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0, 12); // date
    local.writeUInt32LE(0, 14); // crc32
    local.writeUInt32LE(0, 18); // comp size
    local.writeUInt32LE(0, 22); // uncomp size
    local.writeUInt16LE(fnLen, 26); // fn length
    local.writeUInt16LE(0, 28); // extra length
    fnBytes.copy(local, 30);
    localHeaders.push(local);

    // 2. Central Directory Header: 46 bytes + filename
    const cd = Buffer.alloc(46 + fnLen);
    cd.writeUInt32LE(0x02014b50, 0); // PK\x01\x02
    cd.writeUInt16LE(20, 4);  // version made by
    cd.writeUInt16LE(20, 6);  // version needed
    cd.writeUInt16LE(0, 8);   // flags
    cd.writeUInt16LE(0, 10);  // compression
    cd.writeUInt16LE(0, 12);  // time
    cd.writeUInt16LE(0, 14);  // date
    cd.writeUInt32LE(0, 16);  // crc32
    cd.writeUInt32LE(0, 20);  // comp size
    cd.writeUInt32LE(0, 24);  // uncomp size
    cd.writeUInt16LE(fnLen, 28); // fn length
    cd.writeUInt16LE(0, 30);  // extra length
    cd.writeUInt16LE(0, 32);  // comment length
    cd.writeUInt16LE(0, 34);  // disk start
    cd.writeUInt16LE(0, 36);  // internal attrs
    cd.writeUInt32LE(0, 38);  // external attrs
    cd.writeUInt32LE(currentOffset, 42); // local header offset
    fnBytes.copy(cd, 46);
    cdHeaders.push(cd);

    currentOffset += local.length;
  }

  const cdTotalSize = cdHeaders.reduce((s, h) => s + h.length, 0);
  const cdOffset = currentOffset;

  // 3. EOCD: 22 bytes
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // PK\x05\x06
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // cd start disk
  eocd.writeUInt16LE(entryPaths.length, 8);  // entries on disk
  eocd.writeUInt16LE(entryPaths.length, 10); // total entries
  eocd.writeUInt32LE(cdTotalSize, 12);       // cd size
  eocd.writeUInt32LE(cdOffset, 16);          // cd offset
  eocd.writeUInt16LE(0, 20);                 // comment len

  return Buffer.concat([...localHeaders, ...cdHeaders, eocd]);
}

// --- TEST 1: Standard Non-ZIP Formats ---
const pdfHeader = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x35]).buffer;
assert.strictEqual(detectMagicBytes(pdfHeader), 'application/pdf');
console.log('✔ 1.1 Detected PDF magic bytes');

const pngHeader = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).buffer;
assert.strictEqual(detectMagicBytes(pngHeader), 'image/png');
console.log('✔ 1.2 Detected PNG magic bytes');

const jpegHeader = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]).buffer;
assert.strictEqual(detectMagicBytes(jpegHeader), 'image/jpeg');
console.log('✔ 1.3 Detected JPEG magic bytes');

const webpHeader = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50
]).buffer;
assert.strictEqual(detectMagicBytes(webpHeader), 'image/webp');
console.log('✔ 1.4 Detected WebP magic bytes');

// --- TEST 2: Genuine DOCX (Central Directory with mandatory entries) ---
const genuineDocxBuf = createMockZipBuffer([
  '[Content_Types].xml',
  '_rels/.rels',
  'word/document.xml',
  'word/_rels/document.xml.rels',
  'word/styles.xml'
]);
const docxEntries = extractZipEntries(new Uint8Array(genuineDocxBuf));
assert.strictEqual(docxEntries.has('[content_types].xml'), true);
assert.strictEqual(docxEntries.has('word/document.xml'), true);
assert.strictEqual(detectMagicBytes(genuineDocxBuf), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

const docxBlob = new Blob([genuineDocxBuf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
docxBlob.name = 'contract.docx';
const docxCheck = await validateFileSignature(docxBlob);
assert.strictEqual(docxCheck.valid, true);
console.log('✔ 1.5 Genuine DOCX parsed via Central Directory and accepted');

// --- TEST 3: Genuine XLSX (Central Directory with mandatory entries) ---
const genuineXlsxBuf = createMockZipBuffer([
  '[Content_Types].xml',
  '_rels/.rels',
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
  'xl/worksheets/sheet1.xml'
]);
const xlsxEntries = extractZipEntries(new Uint8Array(genuineXlsxBuf));
assert.strictEqual(xlsxEntries.has('[content_types].xml'), true);
assert.strictEqual(xlsxEntries.has('xl/workbook.xml'), true);
assert.strictEqual(detectMagicBytes(genuineXlsxBuf), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

const xlsxBlob = new Blob([genuineXlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
xlsxBlob.name = 'finances.xlsx';
const xlsxCheck = await validateFileSignature(xlsxBlob);
assert.strictEqual(xlsxCheck.valid, true);
console.log('✔ 1.6 Genuine XLSX parsed via Central Directory and accepted');

// --- TEST 4: Generic ZIP renamed to .docx ---
const plainZipBuf = createMockZipBuffer([
  'photos/vacation.jpg',
  'photos/family.png',
  'notes.txt'
]);
assert.strictEqual(detectMagicBytes(plainZipBuf), 'application/zip');

const renamedDocxBlob = new Blob([plainZipBuf], { type: 'application/zip' });
renamedDocxBlob.name = 'vacation_photos.docx';
const renamedDocxCheck = await validateFileSignature(renamedDocxBlob);
assert.strictEqual(renamedDocxCheck.valid, false, 'Plain ZIP named .docx must fail');
assert.ok(renamedDocxCheck.reason.includes('ZIP nén thông thường'));
console.log('✔ 1.7 Plain ZIP renamed to .docx correctly rejected with clear diagnostic');

// --- TEST 5: Generic ZIP renamed to .xlsx ---
const renamedXlsxBlob = new Blob([plainZipBuf], { type: 'application/zip' });
renamedXlsxBlob.name = 'vacation_photos.xlsx';
const renamedXlsxCheck = await validateFileSignature(renamedXlsxBlob);
assert.strictEqual(renamedXlsxCheck.valid, false, 'Plain ZIP named .xlsx must fail');
assert.ok(renamedXlsxCheck.reason.includes('ZIP nén thông thường'));
console.log('✔ 1.8 Plain ZIP renamed to .xlsx correctly rejected with clear diagnostic');

// --- TEST 6: Incomplete / Spoofed ZIP (Contains only [Content_Types].xml but lacks word/document.xml) ---
const spoofedDocxBuf = createMockZipBuffer([
  '[Content_Types].xml',
  'something_else.txt'
]);
assert.strictEqual(detectMagicBytes(spoofedDocxBuf), 'application/zip');
const spoofedBlob = new Blob([spoofedDocxBuf]);
spoofedBlob.name = 'spoofed.docx';
const spoofedCheck = await validateFileSignature(spoofedBlob);
assert.strictEqual(spoofedCheck.valid, false);
console.log('✔ 1.9 Spoofed ZIP lacking word/document.xml rejected as invalid DOCX');

// --- TEST 7: Incomplete / Spoofed ZIP (Contains word/document.xml but lacks [Content_Types].xml) ---
const noContentTypesBuf = createMockZipBuffer([
  'word/document.xml',
  '_rels/.rels'
]);
assert.strictEqual(detectMagicBytes(noContentTypesBuf), 'application/zip');
const noCtBlob = new Blob([noContentTypesBuf]);
noCtBlob.name = 'incomplete.docx';
const noCtCheck = await validateFileSignature(noCtBlob);
assert.strictEqual(noCtCheck.valid, false);
console.log('✔ 1.10 Incomplete ZIP lacking [Content_Types].xml rejected as invalid DOCX');
