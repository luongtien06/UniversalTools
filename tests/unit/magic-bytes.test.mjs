import assert from 'node:assert';
import { detectMagicBytes } from '../../src/utils/magicBytes.js';

console.log('--- TEST 1: Magic Bytes Detection ---');

// Test PDF Signature: %PDF-
const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x37]).buffer;
const detectedPdf = detectMagicBytes(pdfBytes);
assert.strictEqual(detectedPdf, 'application/pdf', 'Should detect valid PDF signature');
console.log('✔ PDF magic bytes correctly identified as application/pdf');

// Test PNG Signature: 89 50 4E 47 0D 0A 1A 0A
const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).buffer;
const detectedPng = detectMagicBytes(pngBytes);
assert.strictEqual(detectedPng, 'image/png', 'Should detect valid PNG signature');
console.log('✔ PNG magic bytes correctly identified as image/png');

// Test JPEG Signature: FF D8 FF
const jpegBytes = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46]).buffer;
const detectedJpeg = detectMagicBytes(jpegBytes);
assert.strictEqual(detectedJpeg, 'image/jpeg', 'Should detect valid JPEG signature');
console.log('✔ JPEG magic bytes correctly identified as image/jpeg');

// Test ZIP / OOXML Signature: 50 4B 03 04
const zipBytes = new Uint8Array([0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]).buffer;
const detectedZip = detectMagicBytes(zipBytes);
assert.strictEqual(detectedZip, 'application/zip-ooxml', 'Should detect valid ZIP/OOXML signature');
console.log('✔ ZIP/OOXML magic bytes correctly identified as application/zip-ooxml');

// Test Unknown Binary
const unknownBytes = new Uint8Array([0x00, 0x11, 0x22, 0x33]).buffer;
const detectedUnknown = detectMagicBytes(unknownBytes);
assert.strictEqual(detectedUnknown, 'application/octet-stream', 'Should fallback to octet-stream');
console.log('✔ Unknown bytes fallback to application/octet-stream');
