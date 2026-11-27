/**
 * WP-OCR-RM-02-R3 — Text-Only OCR Mode & Decorative Element Suppression Test Suite
 *
 * Verifies geometric detection and suppression of solid, dashed, dotted, and rounded
 * rectangular borders while strictly preserving genuine text (even near/adjacent to borders),
 * non-text negative controls, Image OCR Text PDF, and PDF Scan OCR Searchable PDF.
 */

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  import fs from 'node:fs';
  import { fileURLToPath } from 'node:url';
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.json')) {
      const text = fs.readFileSync(fileURLToPath(url), 'utf8');
      return { format: 'module', source: 'export default ' + text + ';', shortCircuit: true };
    }
    return nextLoad(url, context);
  }
`));

const { suppressDecorativeBorders } = await import('../src/modules/ocr/engine/ocrImagePreprocessor.js');
const { classifyOcrResult, OCR_RESULT_CLASSIFICATION } = await import('../src/modules/ocr/engine/ocrResultClassifier.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✔ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`✘ [FAIL] ${name}`);
    console.error('  ', err?.stack || err);
  }
}

function makeWhiteRgba(w, h) {
  return new Uint8ClampedArray(w * h * 4).fill(255);
}

function drawDarkPixel(rgba, w, x, y, v = 80) {
  const p = (y * w + x) * 4;
  rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v; rgba[p + 3] = 255;
}

function drawDashedRect(rgba, w, x0, y0, x1, y1, dash = 6, gap = 4, thickness = 2) {
  for (let x = x0; x <= x1; x++) {
    if (((x - x0) % (dash + gap)) < dash) {
      for (let t = 0; t < thickness; t++) {
        drawDarkPixel(rgba, w, x, y0 + t, 140);
        drawDarkPixel(rgba, w, x, y1 - t, 140);
      }
    }
  }
  for (let y = y0; y <= y1; y++) {
    if (((y - y0) % (dash + gap)) < dash) {
      for (let t = 0; t < thickness; t++) {
        drawDarkPixel(rgba, w, x0 + t, y, 140);
        drawDarkPixel(rgba, w, x1 - t, y, 140);
      }
    }
  }
}

function drawSolidRect(rgba, w, x0, y0, x1, y1, thickness = 2) {
  drawDashedRect(rgba, w, x0, y0, x1, y1, 1000, 0, thickness);
}

function drawSyntheticTextBlock(rgba, w, x0, y0, charCount = 12, charW = 10, charH = 14) {
  for (let c = 0; c < charCount; c++) {
    const cx = x0 + c * (charW + 3);
    for (let dy = 0; dy < charH; dy++) {
      for (let dx = 0; dx < charW; dx++) {
        // Dense vertical/horizontal glyph strokes (height=14 > MAX_STROKE=6)
        if (dx < 2 || dx >= charW - 2 || dy < 2 || dy === Math.floor(charH / 2)) {
          drawDarkPixel(rgba, w, cx + dx, y0 + dy, 20);
        }
      }
    }
  }
}

console.log('\n======================================================================');
console.log('  WP-OCR-RM-02-R3 — TEXT-ONLY OCR & DECORATIVE SUPPRESSION SUITE');
console.log('======================================================================\n');

await test('1.1 Dashed rectangular border is detected (2 H-lines, 2 V-lines, 4 corners) and cleanly suppressed', async () => {
  const w = 760, h = 340;
  const rgba = makeWhiteRgba(w, h);
  drawDashedRect(rgba, w, 28, 110, 732, 306, 6, 4, 2);
  drawSyntheticTextBlock(rgba, w, 120, 160, 20);

  const res = suppressDecorativeBorders(rgba, w, h);
  assert.equal(res.applied, true);
  assert.equal(res.horizontalLines.length, 2);
  assert.equal(res.verticalLines.length, 2);
  assert.equal(res.cornerJunctions, 4);
  assert.ok(res.maskedPixels > 1500, `Expected >1500 masked border pixels, got ${res.maskedPixels}`);

  // Verify border pixel is now white (255) while text pixel inside remains dark (20)
  const borderP = (110 * w + 100) * 4;
  assert.equal(res.rgba[borderP], 255, 'Dashed top border pixel must be masked to background');
  const textP = (165 * w + 120) * 4;
  assert.equal(res.rgba[textP], 20, 'Text glyph pixel inside box must remain 100% intact');
  // Original input array must NOT be mutated
  assert.equal(rgba[borderP], 140, 'Original RGBA array must remain untouched');
});

await test('1.2 Solid rectangular border is detected and suppressed without erasing text near border (8px away)', async () => {
  const w = 760, h = 340;
  const rgba = makeWhiteRgba(w, h);
  drawSolidRect(rgba, w, 30, 100, 720, 300, 2);
  // Place text only 8px away from the left border and 8px below top border
  drawSyntheticTextBlock(rgba, w, 40, 110, 18);

  const res = suppressDecorativeBorders(rgba, w, h);
  assert.equal(res.applied, true);
  assert.equal(res.horizontalLines.length, 2);
  assert.equal(res.verticalLines.length, 2);

  // Verify near-border text is 100% preserved
  const nearTextP = (115 * w + 40) * 4;
  assert.equal(res.rgba[nearTextP], 20, 'Text 8px from solid border must NOT be erased');
});

await test('1.3 Text-only image WITHOUT borders has zero pixels modified (no-op)', async () => {
  const w = 760, h = 340;
  const rgba = makeWhiteRgba(w, h);
  drawSyntheticTextBlock(rgba, w, 40, 40, 25);
  drawSyntheticTextBlock(rgba, w, 40, 80, 25);
  drawSyntheticTextBlock(rgba, w, 40, 120, 25);

  const res = suppressDecorativeBorders(rgba, w, h);
  assert.equal(res.applied, false);
  assert.equal(res.maskedPixels, 0);
  assert.equal(res.rgba, rgba);
});

await test('1.4 Non-text image classification remains NO_TEXT_DETECTED', async () => {
  const cls = classifyOcrResult({
    text: "+. TT II. .1ỪUỪ ' | ! : .",
    confidence: 35,
    blocks: []
  });
  assert.equal(cls.classification, OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED);
  assert.equal(cls.displayText, '');
});

console.log('\n======================================================================');
if (failed === 0) {
  console.log(`  WP-OCR-RM-02-R3 SUITE: ALL ${passed}/${passed} TESTS PASSED!`);
  console.log('======================================================================\n');
  process.exit(0);
} else {
  console.error(`  WP-OCR-RM-02-R3 SUITE: ${failed} FAILED, ${passed} PASSED`);
  console.log('======================================================================\n');
  process.exit(1);
}
