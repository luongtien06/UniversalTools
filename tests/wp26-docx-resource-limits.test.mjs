/**
 * Universal Tools - WP-2.6 Isolated Resource-Limit Boundary Tests
 * Explicitly verifies boundary values (at limit vs +1 above limit) and distinguishes
 * pre-decompression checks from post-decompression checks.
 */

import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  validateDocxBuffer,
  DOCX_ERROR_CODES,
  DocxError,
  docxConcurrencyLock
} from '../src/modules/document/services/docxValidator.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

async function buildMinimalDocx({ extraEntries = 0, docXmlBody = 'Hello', compress = 'STORE', mediaFiles = [] } = {}) {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types/>');
  z.file('word/document.xml', `<w:document><w:body><w:p><w:r><w:t>${docXmlBody}</w:t></w:r></w:p></w:body></w:document>`);
  for (let i = 0; i < extraEntries; i++) {
    z.file(`word/custom/e_${i}.txt`, 'x');
  }
  for (const mf of mediaFiles) {
    z.file(`word/media/${mf.name}`, mf.data);
  }
  return z.generateAsync({
    type: 'uint8array',
    compression: compress,
    compressionOptions: compress === 'DEFLATE' ? { level: 9 } : undefined
  });
}

console.log('======================================================================');
console.log('  WP-2.6 DOCX RESOURCE-LIMIT BOUNDARY TEST SUITE');
console.log('======================================================================');

await test('1.1 Compressed size: exactly at limit PASSES; +1 byte above limit REJECTS pre-decompression', async () => {
  const buf = await buildMinimalDocx();
  const exactLimit = buf.byteLength;

  const ok = await validateDocxBuffer(buf, { limits: { maxCompressedBytes: exactLimit } });
  assert.equal(ok.valid, true);

  await assert.rejects(
    () => validateDocxBuffer(buf, { limits: { maxCompressedBytes: exactLimit - 1 } }),
    (err) => err instanceof DocxError && err.code === DOCX_ERROR_CODES.DOCX_FILE_TOO_LARGE && err.meta.stage === 'pre-decompression'
  );
});

await test('1.2 ZIP entry count: exactly at limit PASSES; +1 entry above limit REJECTS pre-decompression', async () => {
  // 2 required entries + 3 extra = 5 entries total
  const bufAt = await buildMinimalDocx({ extraEntries: 3 });
  const zAt = await JSZip.loadAsync(bufAt);
  const countAt = Object.keys(zAt.files).length;

  const ok = await validateDocxBuffer(bufAt, { limits: { maxZipEntries: countAt } });
  assert.equal(ok.valid, true);
  assert.equal(ok.entryCount, countAt);

  const bufOver = await buildMinimalDocx({ extraEntries: 4 });
  await assert.rejects(
    () => validateDocxBuffer(bufOver, { limits: { maxZipEntries: countAt } }),
    (err) =>
      err instanceof DocxError &&
      err.code === DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED &&
      err.meta.stage === 'pre-decompression' &&
      err.meta.limit === 'maxZipEntries'
  );
});

await test('1.3 Total decompressed content: exactly at limit PASSES; +1 byte above limit REJECTS pre-decompression', async () => {
  const buf = await buildMinimalDocx({ docXmlBody: 'A'.repeat(200), compress: 'STORE' });
  const baseCheck = await validateDocxBuffer(buf);
  const exactTotal = baseCheck.declaredTotalDecompressed;

  const ok = await validateDocxBuffer(buf, { limits: { maxTotalDecompressedBytes: exactTotal } });
  assert.equal(ok.valid, true);

  await assert.rejects(
    () => validateDocxBuffer(buf, { limits: { maxTotalDecompressedBytes: exactTotal - 1 } }),
    (err) =>
      err instanceof DocxError &&
      err.code === DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED &&
      err.meta.stage === 'pre-decompression' &&
      err.meta.limit === 'maxTotalDecompressedBytes'
  );
});

await test('1.4 Single entry decompressed size: exactly at limit PASSES; +1 byte above limit REJECTS pre-decompression', async () => {
  const buf = await buildMinimalDocx({ docXmlBody: 'B'.repeat(500), compress: 'STORE' });
  const baseCheck = await validateDocxBuffer(buf);
  const exactEntry = baseCheck.maxDeclaredEntryBytes;

  const ok = await validateDocxBuffer(buf, { limits: { maxEntryDecompressedBytes: exactEntry } });
  assert.equal(ok.valid, true);

  await assert.rejects(
    () => validateDocxBuffer(buf, { limits: { maxEntryDecompressedBytes: exactEntry - 1 } }),
    (err) =>
      err instanceof DocxError &&
      err.code === DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED &&
      err.meta.stage === 'pre-decompression' &&
      err.meta.limit === 'maxEntryDecompressedBytes'
  );
});

await test('1.5 Compression ratio: at limit PASSES; above limit REJECTS pre-decompression (ZIP-bomb guard)', async () => {
  // Repeating 'Z' x 50,000 compresses at > 400:1 with DEFLATE level 9
  const bombBuf = await buildMinimalDocx({ docXmlBody: 'Z'.repeat(50000), compress: 'DEFLATE' });
  const z = await JSZip.loadAsync(bombBuf);
  const docEntry = z.files['word/document.xml'];
  const ratio = docEntry._data.uncompressedSize / docEntry._data.compressedSize;
  assert.ok(ratio > 100, `Expected ratio > 100, got ${ratio}`);

  // At limit (>= ratio) passes
  const ok = await validateDocxBuffer(bombBuf, { limits: { maxCompressionRatio: Math.ceil(ratio) } });
  assert.equal(ok.valid, true);

  // Default 100:1 rejects pre-decompression
  await assert.rejects(
    () => validateDocxBuffer(bombBuf, { limits: { maxCompressionRatio: 100 } }),
    (err) =>
      err instanceof DocxError &&
      err.code === DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED &&
      err.meta.stage === 'pre-decompression' &&
      err.meta.limit === 'maxCompressionRatio'
  );
});

await test('1.6 Post-decompression image byte cap rejects oversized embedded media', async () => {
  const fakePngHeader = new Uint8Array(200);
  fakePngHeader.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const buf = await buildMinimalDocx({ mediaFiles: [{ name: 'big.png', data: fakePngHeader }] });

  const ok = await validateDocxBuffer(buf, { limits: { maxSingleImageBytes: 200 } });
  assert.equal(ok.valid, true);

  await assert.rejects(
    () => validateDocxBuffer(buf, { limits: { maxSingleImageBytes: 199 } }),
    (err) =>
      err instanceof DocxError &&
      err.code === DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED &&
      err.meta.stage === 'post-decompression' &&
      err.meta.limit === 'maxSingleImageBytes'
  );
});

await test('1.7 Concurrency lock enforces max 1 concurrent DOCX task', () => {
  const release = docxConcurrencyLock.acquire(1);
  try {
    assert.equal(docxConcurrencyLock.getActiveCount(), 1);
    assert.throws(
      () => docxConcurrencyLock.acquire(1),
      (err) => err instanceof DocxError && err.code === DOCX_ERROR_CODES.DOCX_WORKFLOW_BUSY
    );
  } finally {
    release();
  }
  assert.equal(docxConcurrencyLock.getActiveCount(), 0);
});

console.log('\n======================================================================');
console.log(`  WP-2.6 RESOURCE LIMITS SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
