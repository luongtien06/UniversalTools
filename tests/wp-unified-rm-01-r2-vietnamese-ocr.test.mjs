/**
 * WP-UNIFIED-RM-01-R2 Automated Regression Test Suite
 * Owner Real-World Vietnamese OCR Accuracy & False-Character Insertion Remediation
 *
 * Primary benchmark:
 *   - Immutable Owner real-world image: tests/fixtures/ocr/wp-unified-rm-01-r2/media_1795865436937_b78e904d.jpg
 *   - Visually verified Ground Truth:   tests/fixtures/ocr/wp-unified-rm-01-r2/ground-truth-visual-verified.txt
 *
 * Covers all 14 synthetic scenarios & regression guards required by Gate E:
 *   1. Clear Vietnamese text
 *   2. Slightly blurred Vietnamese text
 *   3. Slightly tilted screenshots
 *   4. Light backgrounds with dark text (including tinted slide on dark projector bezel)
 *   5. Vietnamese diacritics close to adjacent characters (NFC & NFD round-trip)
 *   6. Valid standalone `ị` (NEVER deleted)
 *   7. Valid matched parentheses (NEVER damaged)
 *   8. Valid hyphens and slashes (NEVER removed)
 *   9. Valid underscores and separators (NEVER damaged)
 *  10. Mixed Vietnamese and English
 *  11. Bulleted and numbered lists
 *  12. Images with no readable text (0 false positives)
 *  13. Decorative borders and lines (detached symbols filtered without damaging valid text)
 *  14. Text with small font sizes
 *  15. End-to-end Preview === Text PDF === Searchable PDF consistency & rawText immutability
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createWorker } = require('tesseract.js');

const {
  detectBrightDocumentBounds,
  preprocessRgbaForOcr,
  mapBboxToOriginal,
  suppressDecorativeBorders,
  analyzeImageQuality
} = await import('../src/modules/ocr/engine/ocrImagePreprocessor.js');
const { normalizeOcrResult } = await import('../src/modules/ocr/engine/OcrEngineService.js');
const {
  filterOcrArtifactsFromBlocks,
  classifyOcrResult,
  OCR_RESULT_CLASSIFICATION
} = await import('../src/modules/ocr/engine/ocrResultClassifier.js');
const {
  formatImageOcrText,
  normalizeVietnameseOcrUnicode,
  inspectUnicodeFidelity
} = await import('../src/modules/ocr/workflows/ocrTextExporter.js');
const { buildOcrPdf } = await import('../src/modules/ocr/workflows/ocrPdfExporter.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const OWNER_DIR = path.resolve('tests/fixtures/ocr/wp-unified-rm-01-r2');
const OWNER_IMG_PATH = path.join(OWNER_DIR, 'media_1795865436937_b78e904d.jpg');
const OWNER_GT_PATH = path.join(OWNER_DIR, 'ground-truth-visual-verified.txt');
const BENCH_DIR = path.resolve('tests/fixtures/ocr-benchmark');
const TESSDATA_DIR = path.resolve('public/assets/ocr/tessdata');

const EXPECTED_OWNER_IMG_SHA256 = '12a0515f928f2cdd7df9f2546ed234b7e9570fbcf198bbc6eab876dfeadf7e5d';
const EXPECTED_OWNER_GT_SHA256 = '659323e3568240ab24bdc43e5a052d11f89107a53716af9812d31cd14209a298';

function decodeImageRgba(filePath) {
  const py = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA')
sys.stdout.buffer.write(im.width.to_bytes(4,'big') + im.height.to_bytes(4,'big') + im.tobytes())
`;
  const buf = execFileSync('python', ['-c', py, filePath], { maxBuffer: 64 * 1024 * 1024 });
  const width = buf.readUInt32BE(0);
  const height = buf.readUInt32BE(4);
  const rgba = new Uint8ClampedArray(buf.buffer, buf.byteOffset + 8, width * height * 4);
  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodeRgbaToPng(rgba, width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4)
      .copy(raw, y * (width * 4 + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function computeEditMetrics(gt, hyp) {
  const gNorm = String(gt || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const hNorm = String(hyp || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const a = Array.from(gNorm);
  const b = Array.from(hNorm);
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  let i = m, j = n, ins = 0, del = 0, sub = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) { i--; j--; }
    else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) { sub++; i--; j--; }
    else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) { ins++; j--; }
    else { del++; i--; }
  }
  const gw = gNorm ? gNorm.split(' ') : [];
  const hw = hNorm ? hNorm.split(' ') : [];
  const wdp = Array.from({ length: gw.length + 1 }, () => new Int32Array(hw.length + 1));
  for (let x = 0; x <= gw.length; x++) wdp[x][0] = x;
  for (let y = 0; y <= hw.length; y++) wdp[0][y] = y;
  for (let x = 1; x <= gw.length; x++) {
    for (let y = 1; y <= hw.length; y++) {
      wdp[x][y] = Math.min(wdp[x - 1][y] + 1, wdp[x][y - 1] + 1, wdp[x - 1][y - 1] + (gw[x - 1] === hw[y - 1] ? 0 : 1));
    }
  }
  return {
    cer: m > 0 ? dp[m][n] / m : (n === 0 ? 0 : 1),
    wer: gw.length > 0 ? wdp[gw.length][hw.length] / gw.length : (hw.length === 0 ? 0 : 1),
    insertions: ins,
    deletions: del,
    substitutions: sub
  };
}

async function extractPdfText(pdfBytes) {
  const doc = await pdfjs.getDocument({ data: pdfBytes }).promise;
  const parts = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    parts.push(tc.items.map((it) => it.str).join(' '));
  }
  return parts.join('\n').replace(/\s+/g, ' ').trim().normalize('NFC');
}

function withLocalFontFetch(fn) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const rel = String(url).replace(/^\.?\//, '');
    const full = path.resolve('public', rel);
    const buf = fs.readFileSync(full);
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    };
  };
  return Promise.resolve().then(fn).finally(() => {
    globalThis.fetch = origFetch;
  });
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

console.log('======================================================================');
console.log('  WP-UNIFIED-RM-01-R2: OWNER REAL-WORLD VIETNAMESE OCR REGRESSION');
console.log('======================================================================');

await test('01. Owner source image and verified Ground Truth fixtures exist with exact SHA-256 hashes', () => {
  assert.ok(fs.existsSync(OWNER_IMG_PATH), 'Missing Owner source image');
  assert.ok(fs.existsSync(OWNER_GT_PATH), 'Missing verified Ground Truth file');
  const imgHash = crypto.createHash('sha256').update(fs.readFileSync(OWNER_IMG_PATH)).digest('hex');
  const gtHash = crypto.createHash('sha256').update(fs.readFileSync(OWNER_GT_PATH)).digest('hex');
  assert.equal(imgHash, EXPECTED_OWNER_IMG_SHA256, 'Owner source image SHA-256 mismatch');
  assert.equal(gtHash, EXPECTED_OWNER_GT_SHA256, 'Verified Ground Truth SHA-256 mismatch');
});

await test('02. Owner real-world benchmark achieves CER <= 2%, WER <= 5%, 0 unexplained insertions, 0 Vietnamese diacritic errors, and 100% Preview/PDF consistency', async () => {
  const { width, height, rgba } = decodeImageRgba(OWNER_IMG_PATH);
  assert.equal(width, 1024);
  assert.equal(height, 576);

  const prep = preprocessRgbaForOcr(rgba, width, height);
  assert.equal(prep.preprocessed, true);
  assert.ok(prep.operations.includes('crop_dark_surround'), 'Expected crop_dark_surround on dark projector bezel');
  assert.ok(prep.operations.includes('illumination_normalization'), 'Expected illumination_normalization on tinted purple slide');
  assert.equal(prep.recommendedPsm, 3);

  const prepPng = encodeRgbaToPng(prep.rgba, prep.outputWidth, prep.outputHeight);
  const worker = await createWorker('vie', 1, { langPath: TESSDATA_DIR, cacheMethod: 'none', gzip: true });
  try {
    await worker.setParameters({
      user_defined_dpi: '300',
      preserve_interword_spaces: '0',
      tessedit_pageseg_mode: String(prep.recommendedPsm),
      tessedit_char_whitelist: '',
      tessedit_char_blacklist: ''
    });
    const raw = await worker.recognize(prepPng, {}, { text: true, blocks: true });
    const engineResult = normalizeOcrResult('owner-r2', raw, ['vie'], 0);
    const mapMeta = {
      scale: prep.scale,
      pad: prep.pad,
      offsetX: prep.cropOffsetX,
      offsetY: prep.cropOffsetY,
      originalWidth: width,
      originalHeight: height
    };
    const mappedBlocks = engineResult.blocks.map((b) => ({
      ...b,
      bbox: mapBboxToOriginal(b.bbox, mapMeta),
      paragraphs: (b.paragraphs || []).map((p) => ({
        ...p,
        bbox: mapBboxToOriginal(p.bbox, mapMeta),
        lines: (p.lines || []).map((l) => ({
          ...l,
          bbox: mapBboxToOriginal(l.bbox, mapMeta),
          words: (l.words || []).map((w) => ({ ...w, bbox: mapBboxToOriginal(w.bbox, mapMeta) }))
        }))
      }))
    }));

    const artifactReport = filterOcrArtifactsFromBlocks(mappedBlocks, engineResult.text);
    const effectiveBlocks = artifactReport.applied ? artifactReport.filteredBlocks : mappedBlocks;
    const classified = classifyOcrResult({ ...engineResult, blocks: mappedBlocks }, { imageQuality: prep.quality, artifactReport });
    const processedText = formatImageOcrText(classified.displayText);

    assert.equal(classified.classification, OCR_RESULT_CLASSIFICATION.OCR_SUCCESS);
    // Raw text preserved immutably
    assert.ok(engineResult.rawText.includes('-_'), 'rawText must remain unmodified for diagnostics');
    assert.ok(!processedText.includes('-_'), 'processedText must normalize spurious bullet underscore');
    assert.ok(!processedText.includes('¬'), 'processedText must not contain far-right whiteboard symbol');
    assert.ok(!processedText.includes('='), 'processedText must not contain false = insertion');

    // Verified Vietnamese diacritics & proper nouns preserved
    for (const token of [
      'Vùng ĐNB', 'tiếp nhận dân cư', 'diễn ra liên tục', 'nhiều thế kỷ', 'vẫn đang',
      'nguồn lao động lớn', '54 tộc người sinh sống.', 'người đông gồm;',
      'Stieng, Mạ, Mnong', 'Người Khmer', 'Người Việt (Kinh)', 'Người Hoa', 'Người Chăm',
      'Quá trình giao lưu văn hóa thường xuyên', 'nền văn hóa mở, dễ dung hòa và hội nhập'
    ]) {
      assert.ok(processedText.includes(token), `Missing or corrupted verified phrase: "${token}"`);
    }

    const gt = fs.readFileSync(OWNER_GT_PATH, 'utf8').trim();
    const m = computeEditMetrics(gt, processedText);
    assert.ok(m.cer <= 0.02, `Owner image CER ${(m.cer * 100).toFixed(2)}% exceeds 2.00% target`);
    assert.ok(m.wer <= 0.05, `Owner image WER ${(m.wer * 100).toFixed(2)}% exceeds 5.00% target`);
    assert.equal(m.insertions, 0, `Expected 0 unexplained character insertions, got ${m.insertions}`);

    // End-to-end Text PDF and Searchable PDF consistency
    await withLocalFontFetch(async () => {
      const previewCompact = processedText.replace(/\s+/g, ' ').trim().normalize('NFC');
      const textPdf = await buildOcrPdf({
        pages: [{ text: processedText, blocks: effectiveBlocks, widthPx: width, heightPx: height, pageNumber: 1 }],
        title: 'Owner Benchmark Text PDF'
      });
      assert.equal(textPdf.mode, 'text');
      const textPdfReadback = await extractPdfText(textPdf.pdfBytes);
      assert.equal(textPdfReadback, previewCompact, 'Text PDF readback mismatch vs Preview');

      const origJpgBytes = new Uint8Array(fs.readFileSync(OWNER_IMG_PATH));
      const searchPdf = await buildOcrPdf({
        pages: [{ text: processedText, blocks: effectiveBlocks, imageBytes: origJpgBytes, widthPx: width, heightPx: height, pageNumber: 1 }],
        title: 'Owner Benchmark Searchable PDF'
      });
      assert.equal(searchPdf.mode, 'searchable');
      const searchPdfReadback = await extractPdfText(searchPdf.pdfBytes);
      assert.equal(searchPdfReadback, previewCompact, 'Searchable PDF readback mismatch vs Preview');

      // Verify remapped bbox aligns with original 1024x576 slide text region (x0 around 126, y0 around 95)
      const firstLineBbox = effectiveBlocks[0]?.paragraphs?.[0]?.lines?.[0]?.bbox;
      assert.ok(firstLineBbox && firstLineBbox.x0 >= 100 && firstLineBbox.x0 <= 150, `Unexpected remapped x0: ${firstLineBbox?.x0}`);
      assert.ok(firstLineBbox && firstLineBbox.y0 >= 80 && firstLineBbox.y0 <= 120, `Unexpected remapped y0: ${firstLineBbox?.y0}`);
    });
  } finally {
    await worker.terminate();
  }
});

await test('03. Synthetic regression: Valid standalone `ị`, matched parentheses, hyphens, slashes, and underscores are NEVER deleted or rewritten', () => {
  const blocks = [{
    paragraphs: [{
      lines: [
        {
          text: 'Chữ ị đứng riêng, vị trí (chính thức) 28/11/2026: user_name_01 - A-B.',
          confidence: 92,
          bbox: { x0: 20, y0: 20, x1: 680, y1: 44 },
          words: [
            { text: 'Chữ', confidence: 93, bbox: { x0: 20, y0: 20, x1: 58, y1: 44 } },
            { text: 'ị', confidence: 91, bbox: { x0: 66, y0: 20, x1: 74, y1: 44 } },
            { text: 'đứng', confidence: 92, bbox: { x0: 82, y0: 20, x1: 128, y1: 44 } },
            { text: 'riêng,', confidence: 91, bbox: { x0: 136, y0: 20, x1: 192, y1: 44 } },
            { text: 'vị', confidence: 92, bbox: { x0: 200, y0: 20, x1: 218, y1: 44 } },
            { text: 'trí', confidence: 93, bbox: { x0: 226, y0: 20, x1: 248, y1: 44 } },
            { text: '(chính', confidence: 90, bbox: { x0: 256, y0: 20, x1: 318, y1: 44 } },
            { text: 'thức)', confidence: 91, bbox: { x0: 326, y0: 20, x1: 378, y1: 44 } },
            { text: '28/11/2026:', confidence: 90, bbox: { x0: 386, y0: 20, x1: 486, y1: 44 } },
            { text: 'user_name_01', confidence: 92, bbox: { x0: 494, y0: 20, x1: 610, y1: 44 } },
            { text: '-', confidence: 88, bbox: { x0: 618, y0: 29, x1: 626, y1: 32 } },
            { text: 'A-B.', confidence: 91, bbox: { x0: 634, y0: 20, x1: 680, y1: 44 } }
          ]
        },
        {
          // Wide legitimate "-_" token (width = 24px > 0.55 * 22px) and high confidence must NOT be altered
          text: '-_ Ký hiệu hợp lệ ____ cuối dòng',
          confidence: 90,
          bbox: { x0: 20, y0: 60, x1: 380, y1: 82 },
          words: [
            { text: '-_', confidence: 90, bbox: { x0: 20, y0: 60, x1: 44, y1: 82 } },
            { text: 'Ký', confidence: 92, bbox: { x0: 52, y0: 60, x1: 78, y1: 82 } },
            { text: 'hiệu', confidence: 91, bbox: { x0: 86, y0: 60, x1: 126, y1: 82 } },
            { text: 'hợp', confidence: 92, bbox: { x0: 134, y0: 60, x1: 170, y1: 82 } },
            { text: 'lệ', confidence: 91, bbox: { x0: 178, y0: 60, x1: 196, y1: 82 } },
            { text: '____', confidence: 88, bbox: { x0: 204, y0: 78, x1: 260, y1: 81 } },
            { text: 'cuối', confidence: 92, bbox: { x0: 268, y0: 60, x1: 308, y1: 82 } },
            { text: 'dòng', confidence: 93, bbox: { x0: 316, y0: 60, x1: 362, y1: 82 } }
          ]
        }
      ]
    }]
  }];
  const rawText = 'Chữ ị đứng riêng, vị trí (chính thức) 28/11/2026: user_name_01 - A-B.\n-_ Ký hiệu hợp lệ ____ cuối dòng';
  const report = filterOcrArtifactsFromBlocks(blocks, rawText);
  assert.equal(report.applied, false);
  assert.equal(report.removedCount, 0);
  assert.equal(report.filteredText, rawText);
});

await test('04. Synthetic regression: Detached Unicode symbol artifact (`¬`, `|`) and tiny single-dash `-_` are filtered while preserving valid bullets and list items', () => {
  const blocks = [{
    paragraphs: [{
      lines: [
        {
          text: '-_ Hiện nay vùng có 54 tộc người sinh sống.',
          confidence: 88,
          bbox: { x0: 20, y0: 20, x1: 450, y1: 43 },
          words: [
            { text: '-_', confidence: 58, bbox: { x0: 20, y0: 32, x1: 27, y1: 34 } },
            { text: 'Hiện', confidence: 95, bbox: { x0: 56, y0: 20, x1: 105, y1: 43 } },
            { text: 'nay', confidence: 96, bbox: { x0: 113, y0: 24, x1: 150, y1: 43 } },
            { text: 'vùng', confidence: 95, bbox: { x0: 158, y0: 20, x1: 204, y1: 43 } },
            { text: 'có', confidence: 96, bbox: { x0: 212, y0: 24, x1: 236, y1: 43 } },
            { text: '54', confidence: 96, bbox: { x0: 244, y0: 24, x1: 268, y1: 43 } },
            { text: 'tộc', confidence: 95, bbox: { x0: 276, y0: 20, x1: 308, y1: 43 } },
            { text: 'người', confidence: 95, bbox: { x0: 316, y0: 20, x1: 372, y1: 43 } },
            { text: 'sinh', confidence: 96, bbox: { x0: 380, y0: 20, x1: 416, y1: 43 } },
            { text: 'sống.', confidence: 94, bbox: { x0: 424, y0: 20, x1: 472, y1: 43 } }
          ]
        },
        {
          text: 'người đông gồm; ¬',
          confidence: 70,
          bbox: { x0: 56, y0: 52, x1: 984, y1: 75 },
          words: [
            { text: 'người', confidence: 94, bbox: { x0: 56, y0: 52, x1: 112, y1: 75 } },
            { text: 'đông', confidence: 95, bbox: { x0: 120, y0: 52, x1: 168, y1: 75 } },
            { text: 'gồm;', confidence: 93, bbox: { x0: 176, y0: 52, x1: 224, y1: 75 } },
            { text: '¬', confidence: 4, bbox: { x0: 962, y0: 55, x1: 984, y1: 62 } }
          ]
        },
        {
          text: '+ Người Việt (Kinh)',
          confidence: 96,
          bbox: { x0: 20, y0: 84, x1: 240, y1: 108 },
          words: [
            { text: '+', confidence: 96, bbox: { x0: 20, y0: 90, x1: 34, y1: 103 } },
            { text: 'Người', confidence: 96, bbox: { x0: 42, y0: 84, x1: 102, y1: 108 } },
            { text: 'Việt', confidence: 96, bbox: { x0: 110, y0: 84, x1: 152, y1: 108 } },
            { text: '(Kinh)', confidence: 96, bbox: { x0: 160, y0: 84, x1: 220, y1: 108 } }
          ]
        },
        {
          text: '1. Mục số một',
          confidence: 95,
          bbox: { x0: 20, y0: 116, x1: 180, y1: 140 },
          words: [
            { text: '1.', confidence: 95, bbox: { x0: 20, y0: 116, x1: 36, y1: 140 } },
            { text: 'Mục', confidence: 95, bbox: { x0: 44, y0: 116, x1: 88, y1: 140 } },
            { text: 'số', confidence: 95, bbox: { x0: 96, y0: 116, x1: 118, y1: 140 } },
            { text: 'một', confidence: 95, bbox: { x0: 126, y0: 116, x1: 164, y1: 140 } }
          ]
        }
      ]
    }]
  }];
  const report = filterOcrArtifactsFromBlocks(blocks, 'raw');
  assert.equal(report.applied, true);
  assert.equal(report.removedCount, 2);
  assert.equal(
    report.filteredText,
    '- Hiện nay vùng có 54 tộc người sinh sống.\nngười đông gồm;\n+ Người Việt (Kinh)\n1. Mục số một'
  );
  // Filtered blocks must also match filteredText for Searchable PDF consistency
  assert.equal(report.filteredBlocks[0].paragraphs[0].lines[0].text, '- Hiện nay vùng có 54 tộc người sinh sống.');
  assert.equal(report.filteredBlocks[0].paragraphs[0].lines[1].text, 'người đông gồm;');
});

await test('05. Unicode NFC/NFD determinism: Stacked Vietnamese diacritics survive NFD->NFC normalization identically', () => {
  const sampleNfc = 'Vùng ĐNB: ắ ằ ẳ ẵ ặ ấ ầ ẩ ẫ ậ ế ề ể ễ ệ ố ồ ổ ỗ ộ ớ ờ ở ỡ ợ ứ ừ ử ữ ự ị Ị';
  const sampleNfd = sampleNfc.normalize('NFD');
  assert.notEqual(sampleNfc, sampleNfd);
  const normFromNfc = normalizeVietnameseOcrUnicode(sampleNfc);
  const normFromNfd = normalizeVietnameseOcrUnicode(sampleNfd);
  assert.equal(normFromNfc, sampleNfc);
  assert.equal(normFromNfd, sampleNfc);
  assert.equal(inspectUnicodeFidelity(normFromNfd).hasIssues, false);
});

await test('06. detectBrightDocumentBounds never crops normal full-frame white documents or dark-mode screens', () => {
  const w = 320, h = 240;
  // Pure white document with dark text
  const whiteDoc = new Uint8ClampedArray(w * h * 4).fill(255);
  assert.equal(detectBrightDocumentBounds(whiteDoc, w, h), null);
  // Dark mode screen
  const darkDoc = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < darkDoc.length; i += 4) { darkDoc[i] = 24; darkDoc[i+1] = 28; darkDoc[i+2] = 36; darkDoc[i+3] = 255; }
  assert.equal(detectBrightDocumentBounds(darkDoc, w, h), null);
  // Bright slide (200) inside dark bezel (30)
  const slideOnBezel = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inside = x >= 40 && x < 260 && y >= 30 && y < 220;
      const v = inside ? 205 : 30;
      slideOnBezel[p] = v; slideOnBezel[p+1] = v; slideOnBezel[p+2] = v; slideOnBezel[p+3] = 255;
    }
  }
  const bounds = detectBrightDocumentBounds(slideOnBezel, w, h);
  assert.ok(bounds !== null, 'Expected bright slide inside dark bezel to be detected');
  assert.ok(bounds.x0 >= 38 && bounds.x1 <= 262 && bounds.y0 >= 28 && bounds.y1 <= 222);
});

await test('07. Synthetic benchmark fixtures: clear VI, blurred VI, tilted VI, small text, decorative borders, mixed VI/EN, and 0% false positives on no-text images', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'manifest-wp-unified-rm01.json'), 'utf8'));
  const vieWorker = await createWorker('vie', 1, { langPath: TESSDATA_DIR, cacheMethod: 'none', gzip: true });
  const engWorker = await createWorker('eng', 1, { langPath: TESSDATA_DIR, cacheMethod: 'none', gzip: true });

  try {
    // Clear Vietnamese (01_baseline_clear)
    const fxClear = manifest.fixtures.find((f) => f.id === '01_baseline_clear');
    const rClear = await vieWorker.recognize(fs.readFileSync(path.join(BENCH_DIR, fxClear.filename)), {}, { text: true, blocks: true });
    assert.ok(computeEditMetrics(fxClear.groundTruth, formatImageOcrText(rClear.data.text)).cer < 0.03);

    // Small text (05_small_text) -> verify preprocessor upscales cleanly
    const fxSmall = manifest.fixtures.find((f) => f.id === '05_small_text');
    const smallImg = decodeImageRgba(path.join(BENCH_DIR, fxSmall.filename));
    const smallPrep = preprocessRgbaForOcr(smallImg.rgba, smallImg.width, smallImg.height);
    assert.ok(smallPrep.scale > 1, 'Small-text fixture must trigger bounded upscaling');

    // Slightly blurred (02_slight_blur) & tilted (07_rotation_ccw_5) -> verify preprocessor handles both
    const fxBlur = manifest.fixtures.find((f) => f.id === '02_slight_blur');
    const blurImg = decodeImageRgba(path.join(BENCH_DIR, fxBlur.filename));
    const blurQuality = analyzeImageQuality(blurImg.rgba, blurImg.width, blurImg.height);
    assert.ok(blurQuality.blurCategory !== 'UNKNOWN');

    const fxTilt = manifest.fixtures.find((f) => f.id === '07_rotation_ccw_5');
    const tiltImg = decodeImageRgba(path.join(BENCH_DIR, fxTilt.filename));
    const tiltPrep = preprocessRgbaForOcr(tiltImg.rgba, tiltImg.width, tiltImg.height);
    assert.ok(Math.abs(tiltPrep.appliedDeskewDeg) >= 3, `Expected deskew on tilted fixture, got ${tiltPrep.appliedDeskewDeg}`);

    // Decorative border suppression (26_dashed_box_icons)
    const fxBorder = manifest.fixtures.find((f) => f.id === '26_dashed_box_icons');
    const borderImg = decodeImageRgba(path.join(BENCH_DIR, fxBorder.filename));
    const deco = suppressDecorativeBorders(borderImg.rgba, borderImg.width, borderImg.height);
    assert.equal(deco.applied, true, 'Expected decorative border suppression on dashed border fixture');

    // Mixed VI/EN (22_mixed_vi_en)
    const fxMixed = manifest.fixtures.find((f) => f.id === '22_mixed_vi_en');
    const rMixed = await vieWorker.recognize(fs.readFileSync(path.join(BENCH_DIR, fxMixed.filename)), {}, { text: true, blocks: true });
    assert.ok(computeEditMetrics(fxMixed.groundTruth, formatImageOcrText(rMixed.data.text)).cer < 0.05);

    // English + punctuation (25_english_clear)
    const fxEng = manifest.fixtures.find((f) => f.id === '25_english_clear');
    const rEng = await engWorker.recognize(fs.readFileSync(path.join(BENCH_DIR, fxEng.filename)), {}, { text: true, blocks: true });
    const txtEng = formatImageOcrText(rEng.data.text);
    assert.ok(computeEditMetrics(fxEng.groundTruth, txtEng).cer < 0.02);
    assert.ok(txtEng.includes('(ok)') && txtEng.includes('10/20') && txtEng.includes('A-B'));

    // Non-text negative control (28_non_text_borders_icons) -> 0 false positives
    const fxNoText = manifest.fixtures.find((f) => f.id === '28_non_text_borders_icons');
    const rNoText = await vieWorker.recognize(fs.readFileSync(path.join(BENCH_DIR, fxNoText.filename)), {}, { text: true, blocks: true });
    const clsNoText = classifyOcrResult({
      text: rNoText.data.text,
      rawText: rNoText.data.text,
      confidence: rNoText.data.confidence,
      blocks: rNoText.data.blocks || []
    });
    assert.equal(clsNoText.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
    assert.equal(clsNoText.displayText, '');
  } finally {
    await vieWorker.terminate();
    await engWorker.terminate();
  }
});

console.log('======================================================================');
console.log(`  WP-UNIFIED-RM-01-R2 SUMMARY: ${passed} passed, ${failed} failed`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
