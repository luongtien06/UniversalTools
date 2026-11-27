/**
 * Universal Tools - Selective Non-Destructive OCR Image Preprocessor (WP-OCR-RM-02 Gate 1)
 *
 * Runs strictly in-memory on browser Canvas without mutating the original input File/Blob.
 * Applies only evidence-backed, non-destructive improvements when measured input traits require them:
 *  1. Composites transparent PNG/WEBP images onto a solid white (#FFFFFF) background so dark text
 *     and Vietnamese stacked diacritics are not corrupted by alpha=0 pixels.
 *  2. Gently upscales small/low-resolution images (2x, bounded by pixel/edge limits) and adds a
 *     quiet white border (16px) so text near image boundaries is not clipped.
 *  3. Applies gentle linear contrast normalization ONLY when measured luminance spread < 85
 *     (never applies destructive binarization that erases thin Vietnamese diacritics).
 *  4. Immediately disposes temporary ImageBitmap and HTMLCanvasElement in finally.
 */

const MAX_PREPROCESS_PIXELS = 12_000_000;
const MAX_PREPROCESS_EDGE = 4096;
const QUIET_BORDER_PX = 24;

/**
 * Maps a Tesseract bounding box from preprocessed canvas coordinates back to original image pixels.
 * @param {{ x0: number, y0: number, x1: number, y1: number }} bbox
 * @param {{ scale?: number, pad?: number, originalWidth?: number, originalHeight?: number }} meta
 */
export function mapBboxToOriginal(bbox, meta = {}) {
  if (!bbox) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  const scale = meta.scale && meta.scale > 0 ? meta.scale : 1;
  const pad = meta.pad && meta.pad > 0 ? meta.pad : 0;
  const maxW = meta.originalWidth || Number.MAX_SAFE_INTEGER;
  const maxH = meta.originalHeight || Number.MAX_SAFE_INTEGER;

  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
  return {
    x0: clamp((bbox.x0 - pad) / scale, maxW),
    y0: clamp((bbox.y0 - pad) / scale, maxH),
    x1: clamp((bbox.x1 - pad) / scale, maxW),
    y1: clamp((bbox.y1 - pad) / scale, maxH)
  };
}

/**
 * Estimates median vertical text-line ink-band height in pixels via fast sampled
 * horizontal projection. Works identically on light-background and dark-background
 * text images regardless of overall image width (e.g. wide 1100x760 desktop screenshots
 * containing small 11-15px Vietnamese text).
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {number} p2
 * @param {number} p98
 * @returns {{ medianLineHeightPx: number, textBandCount: number }}
 */
export function estimateTextLineHeightPx(rgba, width, height, p2 = 0, p98 = 255) {
  if (!rgba || width < 16 || height < 16) {
    return { medianLineHeightPx: 0, textBandCount: 0 };
  }

  // Estimate background luminance from interior margin rows (immune to 1px white PDF render edges)
  const xStep = Math.max(1, Math.floor(width / 600));
  const yTop = Math.min(4, Math.max(0, height - 1));
  const yBot = Math.max(0, height - 5);
  let borderSum = 0;
  let borderCount = 0;
  for (const y of [yTop, yBot]) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += xStep) {
      const p = rowOff + x * 4;
      const af = rgba[p + 3] / 255;
      const r = rgba[p] * af + 255 * (1 - af);
      const g = rgba[p + 1] * af + 255 * (1 - af);
      const b = rgba[p + 2] * af + 255 * (1 - af);
      borderSum += 0.299 * r + 0.587 * g + 0.114 * b;
      borderCount += 1;
    }
  }
  const bgLum = borderCount > 0 ? borderSum / borderCount : 255;
  const isLightBg = bgLum >= 128;
  // On dark-mode UIs, require higher luminance delta so colored filled buttons (e.g. #6366f1)
  // are not mistaken for 38px-tall text lines, ensuring 14px Vietnamese text is properly upscaled.
  const inkDelta = isLightBg
    ? Math.max(38, Math.round((p98 - p2) * 0.22))
    : Math.max(75, Math.round((p98 - bgLum) * 0.55));

  const bands = [];
  let inBand = false;
  let bandStart = 0;
  let gapRows = 0;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    let inkSamples = 0;
    for (let x = 0; x < width; x += xStep) {
      const p = rowOff + x * 4;
      const af = rgba[p + 3] / 255;
      const r = rgba[p] * af + 255 * (1 - af);
      const g = rgba[p + 1] * af + 255 * (1 - af);
      const b = rgba[p + 2] * af + 255 * (1 - af);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const isInk = isLightBg ? (bgLum - lum >= inkDelta) : (lum - bgLum >= inkDelta);
      if (isInk) {
        inkSamples += 1;
        if (inkSamples >= 2) break;
      }
    }

    if (inkSamples >= 2) {
      if (!inBand) {
        inBand = true;
        bandStart = y;
      }
      gapRows = 0;
    } else if (inBand) {
      gapRows += 1;
      // Allow 1-row vertical gap inside Vietnamese stacked diacritics (e.g. accent above vowel)
      if (gapRows > 2) {
        const bandH = (y - gapRows) - bandStart + 1;
        if (bandH >= 5 && bandH <= 120) {
          bands.push(bandH);
        }
        inBand = false;
        gapRows = 0;
      }
    }
  }
  if (inBand) {
    const bandH = (height - 1 - gapRows) - bandStart + 1;
    if (bandH >= 5 && bandH <= 120) {
      bands.push(bandH);
    }
  }

  if (bands.length < 2) {
    return { medianLineHeightPx: 0, textBandCount: bands.length };
  }

  bands.sort((a, b) => a - b);
  const mid = Math.floor(bands.length / 2);
  const median = bands.length % 2 === 1 ? bands[mid] : Math.round((bands[mid - 1] + bands[mid]) / 2);
  return { medianLineHeightPx: median, textBandCount: bands.length };
}

/**
 * Inspects sampled RGBA pixels to decide which non-destructive operations are beneficial.
 * Pure function — testable identically in Node.js and Browser.
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 */
export function analyzeImageCharacteristics(rgba, width, height) {
  const totalPixels = width * height;
  const step = Math.max(1, Math.floor(Math.sqrt(totalPixels / 40000)));
  const hist = new Uint32Array(256);
  let sampled = 0;
  let transparentCount = 0;

  for (let y = 0; y < height; y += step) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += step) {
      const p = rowOff + x * 4;
      const a = rgba[p + 3];
      if (a < 250) {
        transparentCount += 1;
      }
      // Composite onto white for luminance estimation
      const af = a / 255;
      const r = rgba[p] * af + 255 * (1 - af);
      const g = rgba[p + 1] * af + 255 * (1 - af);
      const b = rgba[p + 2] * af + 255 * (1 - af);
      const lum = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
      hist[lum] += 1;
      sampled += 1;
    }
  }

  let acc = 0;
  let p2 = 0;
  let p50 = 255;
  let p98 = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= sampled * 0.02) { p2 = i; break; }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= sampled * 0.50) { p50 = i; break; }
  }
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc >= sampled * 0.02) { p98 = i; break; }
  }

  const contrastSpread = Math.max(0, p98 - p2);
  const hasTransparency = transparentCount > 0;
  const textLineMetrics = estimateTextLineHeightPx(rgba, width, height, p2, p98);
  const hasSmallText =
    textLineMetrics.textBandCount >= 2 &&
    textLineMetrics.medianLineHeightPx > 0 &&
    textLineMetrics.medianLineHeightPx < 24;
  const isSmallOrLowRes = hasSmallText || width < 950 || height < 180;

  let recommendedScale = 1;
  if (hasSmallText) {
    // Target ~34px median ink-band height for optimal Tesseract LSTM Vietnamese diacritic recognition
    recommendedScale = Math.min(3, Math.max(1.5, Number((34 / textLineMetrics.medianLineHeightPx).toFixed(2))));
  } else if (isSmallOrLowRes) {
    recommendedScale = (width < 600 || height < 100) ? 2.5 : 2;
  }

  const isLowContrast = contrastSpread > 6 && contrastSpread < 135;

  // Use histogram median (p50) for background luminance so 1px white PDF render margins
  // never mask a dark-background UI screenshot or dark-mode PDF scan.
  const bgLum = p50;
  const isDarkBackground = bgLum < 96 && p98 - bgLum >= 45;

  return {
    hasTransparency,
    hasSmallText,
    medianLineHeightPx: textLineMetrics.medianLineHeightPx,
    textBandCount: textLineMetrics.textBandCount,
    isSmallOrLowRes,
    recommendedScale,
    isLowContrast,
    isDarkBackground,
    bgLum,
    contrastSpread,
    p2,
    p98
  };
}

/**
 * Detects and suppresses decorative UI borders and separator lines (solid, dashed, dotted,
 * and rounded rectangle corners) using strict geometric evidence (span length, thinness <= 6px,
 * and background isolation >= 75%) while protecting genuine text characters even near/touching
 * a border. Never applies a fixed edge mask; returns original array untouched if no border is found.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @returns {{
 *   rgba: Uint8ClampedArray|Uint8Array,
 *   applied: boolean,
 *   horizontalLines: Array<{ y: number, x1: number, x2: number }>,
 *   verticalLines: Array<{ x: number, y1: number, y2: number }>,
 *   cornerJunctions: number,
 *   maskedPixels: number
 * }}
 */
export function suppressDecorativeBorders(rgba, width, height) {
  const noOp = {
    rgba,
    applied: false,
    horizontalLines: [],
    verticalLines: [],
    cornerJunctions: 0,
    maskedPixels: 0
  };
  if (!rgba || width < 100 || height < 80 || width * height > MAX_PREPROCESS_PIXELS) {
    return noOp;
  }

  // 1. Estimate background color from outer border pixels (works for Light Mode & Dark Mode)
  const stepX = Math.max(1, Math.floor(width / 160));
  let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
  for (const y of [0, 1, height - 2, height - 1]) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += stepX) {
      const p = rowOff + x * 4;
      const af = rgba[p + 3] / 255;
      bgR += rgba[p] * af + 255 * (1 - af);
      bgG += rgba[p + 1] * af + 255 * (1 - af);
      bgB += rgba[p + 2] * af + 255 * (1 - af);
      bgN += 1;
    }
  }
  bgR = Math.round(bgR / Math.max(1, bgN));
  bgG = Math.round(bgG / Math.max(1, bgN));
  bgB = Math.round(bgB / Math.max(1, bgN));
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

  // 2. Build binary ink mask (1 = pixel differs from background by >= 24 luminance)
  const ink = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const af = rgba[p + 3] / 255;
    const r = rgba[p] * af + 255 * (1 - af);
    const g = rgba[p + 1] * af + 255 * (1 - af);
    const b = rgba[p + 2] * af + 255 * (1 - af);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    ink[i] = Math.abs(lum - bgLum) >= 24 ? 1 : 0;
  }

  const MAX_GAP = 16;
  const MAX_STROKE = 6;
  const minHLen = Math.max(80, Math.round(width * 0.25));
  const minVLen = Math.max(60, Math.round(height * 0.20));

  const verticalRunAt = (x, y) => {
    if (!ink[y * width + x]) return 0;
    let top = y;
    let bot = y;
    while (top > 0 && (y - top) < 12 && ink[(top - 1) * width + x]) top--;
    while (bot < height - 1 && (bot - y) < 12 && ink[(bot + 1) * width + x]) bot++;
    return bot - top + 1;
  };

  const horizontalRunAt = (x, y) => {
    if (!ink[y * width + x]) return 0;
    let left = x;
    let right = x;
    const rowOff = y * width;
    while (left > 0 && (x - left) < 12 && ink[rowOff + left - 1]) left--;
    while (right < width - 1 && (right - x) < 12 && ink[rowOff + right + 1]) right++;
    return right - left + 1;
  };

  // 3. Detect horizontal solid/dashed/dotted lines
  const rawHLines = [];
  for (let y = 2; y < height - 2; y++) {
    const rowOff = y * width;
    let xStart = -1;
    let lastInkX = -1;
    let inkCount = 0;

    const finalizeH = () => {
      if (xStart === -1 || lastInkX === -1) return;
      const spanLen = lastInkX - xStart + 1;
      if (spanLen < minHLen) return;
      const coverage = inkCount / spanLen;
      if (coverage < 0.25) return;

      // Thinness + isolation check across 24 sampled positions
      const samples = 24;
      let thinOk = 0;
      let isoOk = 0;
      let checkedInk = 0;
      for (let s = 0; s < samples; s++) {
        const sx = Math.min(lastInkX, xStart + Math.floor((s * spanLen) / samples));
        const aboveClear = (y < 5 || !ink[(y - 5) * width + sx]) && (y < 4 || !ink[(y - 4) * width + sx]);
        const belowClear = (y + 5 >= height || !ink[(y + 5) * width + sx]) && (y + 4 >= height || !ink[(y + 4) * width + sx]);
        if (aboveClear && belowClear) isoOk += 1;
        if (ink[rowOff + sx]) {
          checkedInk += 1;
          if (verticalRunAt(sx, y) <= MAX_STROKE) thinOk += 1;
        }
      }
      if (isoOk / samples >= 0.72 && (checkedInk === 0 || thinOk / checkedInk >= 0.75)) {
        rawHLines.push({ y, x1: xStart, x2: lastInkX });
      }
    };

    for (let x = 0; x < width; x++) {
      if (ink[rowOff + x]) {
        if (xStart === -1) {
          xStart = x;
          inkCount = 0;
        }
        lastInkX = x;
        inkCount += 1;
      } else if (xStart !== -1 && (x - lastInkX) > MAX_GAP) {
        finalizeH();
        xStart = -1;
        lastInkX = -1;
        inkCount = 0;
      }
    }
    finalizeH();
  }

  // Merge adjacent horizontal rows (within 4px)
  const horizontalLines = [];
  for (const ln of rawHLines) {
    const prev = horizontalLines[horizontalLines.length - 1];
    if (prev && Math.abs(ln.y - prev.y) <= 4 && ln.x1 <= prev.x2 + 12 && ln.x2 >= prev.x1 - 12) {
      prev.x1 = Math.min(prev.x1, ln.x1);
      prev.x2 = Math.max(prev.x2, ln.x2);
    } else {
      horizontalLines.push({ ...ln });
    }
  }

  // 4. Detect vertical solid/dashed/dotted lines
  const rawVLines = [];
  for (let x = 2; x < width - 2; x++) {
    let yStart = -1;
    let lastInkY = -1;
    let inkCount = 0;

    const finalizeV = () => {
      if (yStart === -1 || lastInkY === -1) return;
      const spanLen = lastInkY - yStart + 1;
      if (spanLen < minVLen) return;
      const coverage = inkCount / spanLen;
      if (coverage < 0.25) return;

      const samples = 20;
      let thinOk = 0;
      let isoOk = 0;
      let checkedInk = 0;
      for (let s = 0; s < samples; s++) {
        const sy = Math.min(lastInkY, yStart + Math.floor((s * spanLen) / samples));
        const rOff = sy * width;
        const leftClear = (x < 5 || !ink[rOff + x - 5]) && (x < 4 || !ink[rOff + x - 4]);
        const rightClear = (x + 5 >= width || !ink[rOff + x + 5]) && (x + 4 >= width || !ink[rOff + x + 4]);
        if (leftClear && rightClear) isoOk += 1;
        if (ink[rOff + x]) {
          checkedInk += 1;
          if (horizontalRunAt(x, sy) <= MAX_STROKE) thinOk += 1;
        }
      }
      if (isoOk / samples >= 0.72 && (checkedInk === 0 || thinOk / checkedInk >= 0.75)) {
        rawVLines.push({ x, y1: yStart, y2: lastInkY });
      }
    };

    for (let y = 0; y < height; y++) {
      if (ink[y * width + x]) {
        if (yStart === -1) {
          yStart = y;
          inkCount = 0;
        }
        lastInkY = y;
        inkCount += 1;
      } else if (yStart !== -1 && (y - lastInkY) > MAX_GAP) {
        finalizeV();
        yStart = -1;
        lastInkY = -1;
        inkCount = 0;
      }
    }
    finalizeV();
  }

  // Merge adjacent vertical columns (within 4px)
  const verticalLines = [];
  for (const ln of rawVLines) {
    const prev = verticalLines[verticalLines.length - 1];
    if (prev && Math.abs(ln.x - prev.x) <= 4 && ln.y1 <= prev.y2 + 12 && ln.y2 >= prev.y1 - 12) {
      prev.y1 = Math.min(prev.y1, ln.y1);
      prev.y2 = Math.max(prev.y2, ln.y2);
    } else {
      verticalLines.push({ ...ln });
    }
  }

  if (horizontalLines.length === 0 && verticalLines.length === 0) {
    return noOp;
  }

  // 5. Mask ONLY verified thin decorative pixels on a fresh RGBA copy (never touching intersecting text)
  const out = new Uint8ClampedArray(rgba);
  let maskedPixels = 0;
  const maskPixel = (x, y) => {
    const p = (y * width + x) * 4;
    out[p] = bgR;
    out[p + 1] = bgG;
    out[p + 2] = bgB;
    out[p + 3] = 255;
    maskedPixels += 1;
  };

  for (const h of horizontalLines) {
    const yMin = Math.max(0, h.y - 3);
    const yMax = Math.min(height - 1, h.y + 3);
    for (let x = h.x1; x <= h.x2; x++) {
      for (let y = yMin; y <= yMax; y++) {
        if (ink[y * width + x] && verticalRunAt(x, y) <= MAX_STROKE) {
          maskPixel(x, y);
        }
      }
    }
  }

  for (const v of verticalLines) {
    const xMin = Math.max(0, v.x - 3);
    const xMax = Math.min(width - 1, v.x + 3);
    for (let y = v.y1; y <= v.y2; y++) {
      for (let x = xMin; x <= xMax; x++) {
        if (ink[y * width + x] && horizontalRunAt(x, y) <= MAX_STROKE) {
          maskPixel(x, y);
        }
      }
    }
  }

  // 6. Clean rounded rectangle corner arcs strictly at H/V border junctions (within 28px)
  let cornerJunctions = 0;
  for (const h of horizontalLines) {
    for (const v of verticalLines) {
      const nearX = Math.abs(v.x - h.x1) <= 28 || Math.abs(v.x - h.x2) <= 28;
      const nearY = Math.abs(h.y - v.y1) <= 28 || Math.abs(h.y - v.y2) <= 28;
      if (nearX && nearY) {
        cornerJunctions += 1;
        const cx = v.x;
        const cy = h.y;
        const x0 = Math.max(0, cx - 12);
        const x1 = Math.min(width - 1, cx + 12);
        const y0 = Math.max(0, cy - 12);
        const y1 = Math.min(height - 1, cy + 12);
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            // Require BOTH thin vertical AND thin horizontal stroke (protects tall text stems near corners!)
            if (ink[y * width + x] && verticalRunAt(x, y) <= MAX_STROKE && horizontalRunAt(x, y) <= MAX_STROKE) {
              maskPixel(x, y);
            }
          }
        }
      }
    }
  }

  return {
    rgba: out,
    applied: maskedPixels > 0,
    horizontalLines,
    verticalLines,
    cornerJunctions,
    maskedPixels
  };
}

/**
 * Selectively preprocesses an image Blob/File for OCR when beneficial.
 * Preserves original input unchanged; falls back cleanly to original input in non-DOM environments.
 *
 * @param {File|Blob|Uint8Array|ArrayBuffer} input
 * @returns {Promise<{
 *   workerInput: any,
 *   preprocessed: boolean,
 *   originalWidth: number,
 *   originalHeight: number,
 *   outputWidth: number,
 *   outputHeight: number,
 *   scale: number,
 *   pad: number,
 *   operations: string[]
 * }>}
 */
export async function preprocessImageForOcr(input) {
  const passthrough = {
    workerInput: input,
    preprocessed: false,
    originalWidth: 0,
    originalHeight: 0,
    outputWidth: 0,
    outputHeight: 0,
    scale: 1,
    pad: 0,
    operations: []
  };

  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof createImageBitmap !== 'function' ||
    typeof Blob === 'undefined' ||
    !(input instanceof Blob)
  ) {
    return passthrough;
  }

  let bitmap = null;
  let probeCanvas = null;
  let outCanvas = null;

  try {
    // Respect EXIF orientation when supported by browser
    try {
      bitmap = await createImageBitmap(input, { imageOrientation: 'from-image' });
    } catch {
      bitmap = await createImageBitmap(input);
    }

    const origW = bitmap.width;
    const origH = bitmap.height;
    if (origW <= 0 || origH <= 0) return passthrough;

    // Probe original pixels on bounded canvas
    probeCanvas = document.createElement('canvas');
    probeCanvas.width = origW;
    probeCanvas.height = origH;
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
    if (!probeCtx) return passthrough;
    probeCtx.drawImage(bitmap, 0, 0);
    const probeData = probeCtx.getImageData(0, 0, origW, origH);

    // Analyze image polarity first: dark-background images use the adaptive luminance ramp
    // (which cleanly flattens subtle borders without risking damage to curved punctuation like ')')
    const initialTraits = analyzeImageCharacteristics(probeData.data, origW, origH);
    const deco = initialTraits.isDarkBackground
      ? { rgba: probeData.data, applied: false, horizontalLines: [], verticalLines: [], cornerJunctions: 0, maskedPixels: 0 }
      : suppressDecorativeBorders(probeData.data, origW, origH);
    const workingRgba = deco.applied ? deco.rgba : probeData.data;
    const traits = deco.applied ? analyzeImageCharacteristics(workingRgba, origW, origH) : initialTraits;

    const operations = [];
    let scale = 1;
    let pad = 0;

    if (deco.applied) {
      operations.push('suppress_decorative_borders');
      probeData.data.set(deco.rgba);
      probeCtx.putImageData(probeData, 0, 0);
    } else {
      // Release probe canvas immediately when not needed as drawing source
      probeCanvas.width = 0;
      probeCanvas.height = 0;
      probeCanvas = null;
    }

    if (traits.hasTransparency) {
      operations.push('composite_white_bg');
    }
    if (traits.isSmallOrLowRes) {
      const targetScale = traits.recommendedScale || 2;
      const candidates = Array.from(new Set([targetScale, 2.5, 2, 1.5].filter((s) => s <= targetScale && s >= 1.5)));
      for (const candidateScale of candidates) {
        const candW = Math.round(origW * candidateScale) + QUIET_BORDER_PX * 2;
        const candH = Math.round(origH * candidateScale) + QUIET_BORDER_PX * 2;
        if (candW <= MAX_PREPROCESS_EDGE && candH <= MAX_PREPROCESS_EDGE && candW * candH <= MAX_PREPROCESS_PIXELS) {
          scale = candidateScale;
          pad = QUIET_BORDER_PX;
          operations.push(`upscale_${candidateScale}x_pad${QUIET_BORDER_PX}`);
          break;
        }
      }
    }
    if (traits.isLowContrast) {
      operations.push('gentle_contrast_stretch');
    }
    if (traits.isDarkBackground) {
      operations.push('invert_dark_background');
    }

    // Always add a quiet border whenever preprocessing runs so text near UI/image edges is never truncated
    if (operations.length > 0 && pad === 0) {
      const candW = Math.round(origW * scale) + QUIET_BORDER_PX * 2;
      const candH = Math.round(origH * scale) + QUIET_BORDER_PX * 2;
      if (candW <= MAX_PREPROCESS_EDGE && candH <= MAX_PREPROCESS_EDGE && candW * candH <= MAX_PREPROCESS_PIXELS) {
        pad = QUIET_BORDER_PX;
      }
    }

    if (operations.length === 0) {
      return {
        workerInput: input,
        preprocessed: false,
        originalWidth: origW,
        originalHeight: origH,
        outputWidth: origW,
        outputHeight: origH,
        scale: 1,
        pad: 0,
        operations
      };
    }

    const outW = Math.round(origW * scale) + pad * 2;
    const outH = Math.round(origH * scale) + pad * 2;
    if (outW > MAX_PREPROCESS_EDGE || outH > MAX_PREPROCESS_EDGE || outW * outH > MAX_PREPROCESS_PIXELS) {
      return {
        workerInput: input,
        preprocessed: false,
        originalWidth: origW,
        originalHeight: origH,
        outputWidth: origW,
        outputHeight: origH,
        scale: 1,
        pad: 0,
        operations: []
      };
    }

    outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const needsPixelPass = traits.isLowContrast || traits.isDarkBackground;
    const ctx = outCanvas.getContext('2d', { alpha: false, willReadFrequently: needsPixelPass });
    if (!ctx) return passthrough;

    // Solid white background prevents alpha=0 diacritic corruption
    ctx.fillStyle = traits.isDarkBackground ? '#000000' : '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const drawSource = (deco.applied && probeCanvas) ? probeCanvas : bitmap;
    ctx.drawImage(drawSource, pad, pad, Math.round(origW * scale), Math.round(origH * scale));
    if (probeCanvas) {
      probeCanvas.width = 0;
      probeCanvas.height = 0;
      probeCanvas = null;
    }

    if (needsPixelPass) {
      const imgData = ctx.getImageData(0, 0, outW, outH);
      const d = imgData.data;
      const low = Math.max(0, traits.p2 - 4);
      const high = Math.min(255, traits.p98 + 4);
      const span = Math.max(1, high - low);
      // Adaptive dark-UI luminance ramp: cleanly flattens dark backgrounds, subtle borders,
      // and mid-tone colored button fills (e.g. #6366f1) to white while preserving crisp
      // anti-aliased dark text on white for Vietnamese stacked diacritics.
      const darkFloor = Math.min(120, Math.round(traits.bgLum + (traits.p98 - traits.bgLum) * 0.44));
      const brightCeil = Math.max(darkFloor + 40, Math.min(248, traits.p98));
      const darkSpan = Math.max(1, brightCeil - darkFloor);

      for (let i = 0; i < d.length; i += 4) {
        let r = d[i];
        let g = d[i + 1];
        let b = d[i + 2];
        if (traits.isDarkBackground) {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const norm = Math.max(0, Math.min(1, (lum - darkFloor) / darkSpan));
          const inv = Math.round(255 * (1 - norm));
          r = inv;
          g = inv;
          b = inv;
        } else if (traits.isLowContrast) {
          r = Math.max(0, Math.min(255, Math.round(((r - low) * 255) / span)));
          g = Math.max(0, Math.min(255, Math.round(((g - low) * 255) / span)));
          b = Math.max(0, Math.min(255, Math.round(((b - low) * 255) / span)));
        }
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const outBlob = await new Promise((resolve) => {
      outCanvas.toBlob((b) => resolve(b), 'image/png');
    });

    if (!outBlob) {
      return {
        workerInput: input,
        preprocessed: false,
        originalWidth: origW,
        originalHeight: origH,
        outputWidth: origW,
        outputHeight: origH,
        scale: 1,
        pad: 0,
        operations: []
      };
    }

    return {
      workerInput: outBlob,
      preprocessed: true,
      originalWidth: origW,
      originalHeight: origH,
      outputWidth: outW,
      outputHeight: outH,
      scale,
      pad,
      operations
    };
  } catch {
    return passthrough;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      try { bitmap.close(); } catch {}
    }
    if (probeCanvas) {
      probeCanvas.width = 0;
      probeCanvas.height = 0;
    }
    if (outCanvas) {
      outCanvas.width = 0;
      outCanvas.height = 0;
    }
  }
}
