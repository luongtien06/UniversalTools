/**
 * Universal Tools - Intelligent OCR Image Quality Analyzer & Preprocessor (WP-OCR-RM-03)
 *
 * 100% client-side, pure-JS + Browser Canvas preprocessing pipeline. Zero external dependencies.
 * Preserves original input unchanged at all times; outputs separate preprocessed buffers/blobs
 * and full diagnostic quality metrics for reproducible comparison.
 *
 * Capabilities:
 *  - Gate B1: Resolution & text-line height analysis (bounded upscaling up to 4096px / 12MP)
 *  - Gate B2: Edge-normalized Laplacian / gradient blur detection & calibrated blur categories
 *  - Gate B3: Two-stage projection-profile skew angle estimation (-15°..+15° CW & CCW) with confidence gating
 *  - Gate B4: Tile-based uneven illumination, shadow, low-contrast, over/underexposure, dark-bg detection
 *  - Gate B5: Conservative perspective-distortion detection (warns without speculative cropping)
 *  - Gate C2: Non-clipping bilinear automatic deskew (before border suppression & line-height estimation)
 *  - Gate C4: Edge-preserving bilateral-style denoising (preserves thin Vietnamese diacritics)
 *  - Gate C5: Integral-image local illumination normalization & gentle contrast/unsharp enhancement
 *  - Gate C6: Controlled adaptive thresholding candidate (never blindly replaces grayscale path)
 *  - Gate C7: Geometric decorative border suppression (solid, dashed, dotted, rounded corners)
 *  - Gate C8: Controlled preprocessing candidate generation for difficult images
 */

const MAX_PREPROCESS_PIXELS = 12_000_000;
const MAX_PREPROCESS_EDGE = 4096;
const QUIET_BORDER_PX = 24;

export const BLUR_CATEGORY = Object.freeze({
  SHARP: 'SHARP',
  SLIGHTLY_BLURRED: 'SLIGHTLY_BLURRED',
  MODERATELY_BLURRED: 'MODERATELY_BLURRED',
  SEVERELY_BLURRED: 'SEVERELY_BLURRED',
  UNKNOWN: 'UNKNOWN'
});

export const RESOLUTION_STATUS = Object.freeze({
  ADEQUATE: 'ADEQUATE',
  LOW_RESOLUTION: 'LOW_RESOLUTION',
  TOO_SMALL: 'TOO_SMALL'
});

/**
 * Maps a Tesseract bounding box from preprocessed canvas coordinates back to original image pixels.
 * @param {{ x0: number, y0: number, x1: number, y1: number }} bbox
 * @param {{ scale?: number, pad?: number, originalWidth?: number, originalHeight?: number }} meta
 */
export function mapBboxToOriginal(bbox, meta = {}) {
  if (!bbox) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  const scale = meta.scale && meta.scale > 0 ? meta.scale : 1;
  const pad = meta.pad && meta.pad > 0 ? meta.pad : 0;
  const offsetX = Number(meta.offsetX) || 0;
  const offsetY = Number(meta.offsetY) || 0;
  const maxW = meta.originalWidth || Number.MAX_SAFE_INTEGER;
  const maxH = meta.originalHeight || Number.MAX_SAFE_INTEGER;

  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
  return {
    x0: clamp((bbox.x0 - pad) / scale + offsetX, maxW),
    y0: clamp((bbox.y0 - pad) / scale + offsetY, maxH),
    x1: clamp((bbox.x1 - pad) / scale + offsetX, maxW),
    y1: clamp((bbox.y1 - pad) / scale + offsetY, maxH)
  };
}

/**
 * Converts RGBA pixels (composited onto white when alpha < 255) to grayscale Uint8Array.
 */
function rgbaToWhiteCompositedGray(rgba, width, height) {
  const n = width * height;
  const gray = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = rgba[p + 3];
    if (a >= 254) {
      gray[i] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
    } else {
      const af = a / 255;
      const r = rgba[p] * af + 255 * (1 - af);
      const g = rgba[p + 1] * af + 255 * (1 - af);
      const b = rgba[p + 2] * af + 255 * (1 - af);
      gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return gray;
}

/**
 * Estimates median vertical text-line ink-band height in pixels via fast sampled
 * horizontal projection. Works identically on light-background and dark-background
 * text images regardless of overall image width.
 */
export function estimateTextLineHeightPx(rgba, width, height, p2 = 0, p98 = 255) {
  if (!rgba || width < 16 || height < 16) {
    return { medianLineHeightPx: 0, textBandCount: 0 };
  }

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
 * Gate B2: Edge-normalized blur detection using Laplacian response + Sobel gradient
 * specifically on active high-gradient edge pixels so large blank document margins
 * do not distort sharpness classification across different image sizes.
 *
 * @param {Uint8Array} gray
 * @param {number} width
 * @param {number} height
 * @param {number} [contrastSpread=200]
 */
export function detectBlurMetrics(gray, width, height, contrastSpread = 200) {
  if (!gray || width < 12 || height < 12) {
    return {
      laplacianVariance: 0,
      edgeSharpness: 0,
      edgeDensity: 0,
      blurCategory: BLUR_CATEGORY.UNKNOWN
    };
  }

  const totalPx = width * height;
  const step = Math.max(1, Math.floor(Math.sqrt(totalPx / 90000)));
  let lapSum = 0;
  let lapSqSum = 0;
  let sampled = 0;
  const edgeLaps = [];
  const edgeGrads = [];
  const minGradThresh = Math.max(8, Math.round(Math.min(255, Math.max(30, contrastSpread)) * 0.08));

  for (let y = 1; y < height - 1; y += step) {
    const rPrev = (y - 1) * width;
    const rCurr = y * width;
    const rNext = (y + 1) * width;
    for (let x = 1; x < width - 1; x += step) {
      const c = gray[rCurr + x];
      const u = gray[rPrev + x];
      const d = gray[rNext + x];
      const l = gray[rCurr + x - 1];
      const r = gray[rCurr + x + 1];

      const lap = -4 * c + u + d + l + r;
      const gx = r - l;
      const gy = d - u;
      const grad = Math.abs(gx) + Math.abs(gy);

      lapSum += lap;
      lapSqSum += lap * lap;
      sampled += 1;

      if (grad >= minGradThresh) {
        edgeLaps.push(Math.abs(lap));
        edgeGrads.push(grad);
      }
    }
  }

  if (sampled === 0) {
    return {
      laplacianVariance: 0,
      edgeSharpness: 0,
      edgeDensity: 0,
      blurCategory: BLUR_CATEGORY.UNKNOWN
    };
  }

  const meanLap = lapSum / sampled;
  const laplacianVariance = Math.max(0, lapSqSum / sampled - meanLap * meanLap);
  const edgeDensity = edgeLaps.length / sampled;

  if (edgeLaps.length < 15) {
    return {
      laplacianVariance: Number(laplacianVariance.toFixed(1)),
      edgeSharpness: 0,
      edgeDensity: Number(edgeDensity.toFixed(4)),
      blurCategory: BLUR_CATEGORY.UNKNOWN
    };
  }

  edgeLaps.sort((a, b) => a - b);
  // Use top-15% (85th..98th percentile) edge Laplacian normalized by contrast spread
  const p85Idx = Math.floor(edgeLaps.length * 0.85);
  const p98Idx = Math.min(edgeLaps.length - 1, Math.floor(edgeLaps.length * 0.98));
  let topLapSum = 0;
  let topCount = 0;
  for (let i = p85Idx; i <= p98Idx; i++) {
    topLapSum += edgeLaps[i];
    topCount += 1;
  }
  const topMeanLap = topCount > 0 ? topLapSum / topCount : 0;

  // Normalize by effective contrast so low-contrast sharp text isn't misclassified as severely blurred
  const normSpan = Math.max(45, Math.min(255, contrastSpread || 200));
  const edgeSharpness = (topMeanLap / normSpan) * 200;

  let blurCategory = BLUR_CATEGORY.SHARP;
  if (edgeSharpness < 14) {
    blurCategory = BLUR_CATEGORY.SEVERELY_BLURRED;
  } else if (edgeSharpness < 36) {
    blurCategory = BLUR_CATEGORY.MODERATELY_BLURRED;
  } else if (edgeSharpness < 72) {
    blurCategory = BLUR_CATEGORY.SLIGHTLY_BLURRED;
  }

  return {
    laplacianVariance: Number(laplacianVariance.toFixed(1)),
    edgeSharpness: Number(edgeSharpness.toFixed(1)),
    edgeDensity: Number(edgeDensity.toFixed(4)),
    blurCategory
  };
}

/**
 * Estimates high-frequency background noise (sensor noise / JPEG artifacts) in flat regions.
 */
export function estimateNoiseScore(gray, width, height) {
  if (!gray || width < 16 || height < 16) return 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 40000)));
  let diffSum = 0;
  let flatCount = 0;

  for (let y = 1; y < height - 1; y += step) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += step) {
      const c = gray[row + x];
      const hDiff = Math.abs(c - gray[row + x + 1]);
      const vDiff = Math.abs(c - gray[row + width + x]);
      // Only sample flat background / low-gradient areas (ignore text edges)
      if (hDiff < 32 && vDiff < 32) {
        diffSum += (hDiff + vDiff) * 0.5;
        flatCount += 1;
      }
    }
  }
  return flatCount > 50 ? Number((diffSum / flatCount).toFixed(2)) : 0;
}

/**
 * Gate B4: Detects uneven illumination / shadows across a 6x4 local tile grid.
 */
export function detectLightingMetrics(gray, width, height, p2 = 0, p50 = 255, p98 = 255) {
  if (!gray || width < 32 || height < 32) {
    return {
      hasUnevenIllumination: false,
      illuminationRange: 0,
      isOverexposed: false,
      isUnderexposed: false,
      tileBgMin: p50,
      tileBgMax: p50
    };
  }

  const cols = 6;
  const rows = 4;
  const tileW = Math.floor(width / cols);
  const tileH = Math.floor(height / rows);
  const tileBgs = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * tileW;
      const y0 = r * tileH;
      const x1 = c === cols - 1 ? width : x0 + tileW;
      const y1 = r === rows - 1 ? height : y0 + tileH;
      const hist = new Uint32Array(256);
      let n = 0;
      const sx = Math.max(1, Math.floor((x1 - x0) / 24));
      const sy = Math.max(1, Math.floor((y1 - y0) / 24));
      for (let y = y0; y < y1; y += sy) {
        const off = y * width;
        for (let x = x0; x < x1; x += sx) {
          hist[gray[off + x]] += 1;
          n += 1;
        }
      }
      if (n > 0) {
        // 85th percentile approximates local paper background even with dense text
        let acc = 0;
        let bg85 = 255;
        for (let v = 0; v < 256; v++) {
          acc += hist[v];
          if (acc >= n * 0.85) {
            bg85 = v;
            break;
          }
        }
        tileBgs.push(bg85);
      }
    }
  }

  // Sort and trim extreme 1-tile outlier (e.g., dark desk corner) to measure true page lighting gradient
  tileBgs.sort((a, b) => a - b);
  const trim = tileBgs.length >= 12 ? 2 : 0;
  const tileBgMin = tileBgs[trim] ?? p50;
  const tileBgMax = tileBgs[tileBgs.length - 1 - trim] ?? p50;
  const illuminationRange = Math.max(0, tileBgMax - tileBgMin);

  const isDarkBg = p50 < 96 && p98 - p50 >= 45;
  const hasUnevenIllumination = !isDarkBg && illuminationRange >= 42;
  const isOverexposed = !isDarkBg && p2 > 185 && (p98 - p2) < 65;
  const isUnderexposed = !isDarkBg && p98 < 115;

  return {
    hasUnevenIllumination,
    illuminationRange,
    isOverexposed,
    isUnderexposed,
    tileBgMin,
    tileBgMax
  };
}

/**
 * Gate B3: Estimates dominant text-line skew angle in degrees (-15°..+15°).
 * Sign convention: positive angle = document is rotated clockwise (+CW);
 * appliedAngleDeg = -estimatedAngleDeg to deskew back to horizontal.
 * Uses local-mean adaptive ink points so it works reliably under uneven lighting & shadows.
 *
 * @param {Uint8Array} gray
 * @param {number} width
 * @param {number} height
 * @returns {{
 *   estimatedAngleDeg: number,
 *   confidence: number,
 *   appliedAngleDeg: number,
 *   shouldDeskew: boolean
 * }}
 */
export function estimateSkewAngle(gray, width, height) {
  const neutral = {
    estimatedAngleDeg: 0,
    confidence: 0,
    appliedAngleDeg: 0,
    shouldDeskew: false
  };
  if (!gray || width < 64 || height < 48) return neutral;

  // Downsample to max ~440px wide for fast O(N) projection profile search (~6-14ms)
  const scale = Math.min(1, 440 / Math.max(width, height));
  const dw = Math.max(32, Math.round(width * scale));
  const dh = Math.max(24, Math.round(height * scale));
  const small = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    const sRow = sy * width;
    const dRow = y * dw;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      small[dRow + x] = gray[sRow + sx];
    }
  }

  // Build integral image on downsampled grayscale for lighting-invariant local ink detection
  const integral = new Float64Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    let rowSum = 0;
    const off = y * dw;
    for (let x = 0; x < dw; x++) {
      rowSum += small[off + x];
      integral[off + x] = y === 0 ? rowSum : integral[off - dw + x] + rowSum;
    }
  }

  // Extract local foreground ink coordinates (works on both light bg & shadowed pages)
  const rad = Math.max(6, Math.min(18, Math.floor(Math.min(dw, dh) / 14)));
  const ptsX = [];
  const ptsY = [];
  const cx = dw * 0.5;
  const cy = dh * 0.5;

  // Determine overall polarity from median
  const hist = new Uint32Array(256);
  for (let i = 0; i < small.length; i++) hist[small[i]]++;
  let acc = 0;
  let med = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= small.length * 0.5) { med = v; break; }
  }
  const isDarkBg = med < 96;

  // Skip outer 3% border to avoid frame/desk edge bias
  const mx = Math.max(2, Math.floor(dw * 0.03));
  const my = Math.max(2, Math.floor(dh * 0.03));

  for (let y = my; y < dh - my; y++) {
    const y1 = Math.max(0, y - rad);
    const y2 = Math.min(dh - 1, y + rad);
    const off = y * dw;
    for (let x = mx; x < dw - mx; x++) {
      const x1 = Math.max(0, x - rad);
      const x2 = Math.min(dw - 1, x + rad);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[y2 * dw + x2] -
        (y1 > 0 ? integral[(y1 - 1) * dw + x2] : 0) -
        (x1 > 0 ? integral[y2 * dw + (x1 - 1)] : 0) +
        (y1 > 0 && x1 > 0 ? integral[(y1 - 1) * dw + (x1 - 1)] : 0);
      const localMean = sum / count;
      const v = small[off + x];
      const isInk = isDarkBg ? (v > localMean + 18) : (v < localMean - 14);
      if (isInk) {
        ptsX.push(x - cx);
        ptsY.push(y - cy);
      }
    }
  }

  if (ptsX.length < 40) return neutral;

  // Subsample points if very dense to keep projection search ultra-fast
  const ptStep = Math.max(1, Math.floor(ptsX.length / 8000));
  const diag = Math.ceil(Math.sqrt(dw * dw + dh * dh));
  const bins = diag + 4;
  const binOff = Math.floor(bins / 2);
  const proj = new Int32Array(bins);

  const scoreAngle = (deg) => {
    proj.fill(0);
    const r = (deg * Math.PI) / 180;
    const s = Math.sin(r);
    const c = Math.cos(r);
    for (let i = 0; i < ptsX.length; i += ptStep) {
      // Positive deg = CW tilt -> line slopes down-right -> yProj = -x*sin + y*cos aligns lines horizontally
      const yProj = Math.round(-ptsX[i] * s + ptsY[i] * c) + binOff;
      if (yProj >= 0 && yProj < bins) {
        proj[yProj] += 1;
      }
    }
    // Maximize sum of squared row differences (sharp line-to-gap transitions) + row energy
    let energy = 0;
    let diffEnergy = 0;
    for (let b = 1; b < bins; b++) {
      const v = proj[b];
      const d = v - proj[b - 1];
      energy += v * v;
      diffEnergy += d * d;
    }
    return diffEnergy * 0.65 + energy * 0.35;
  };

  // Stage 1: Coarse scan -15°..+15° in 1.0° steps
  const coarseScores = [];
  let bestAngle = 0;
  let bestScore = -1;
  let zeroScore = 0;

  for (let a = -15; a <= 15; a += 1) {
    const sc = scoreAngle(a);
    coarseScores.push(sc);
    if (a === 0) zeroScore = sc;
    if (sc > bestScore) {
      bestScore = sc;
      bestAngle = a;
    }
  }

  // Stage 2: Fine scan ±1.2° around bestAngle in 0.2° steps
  const fineStart = Math.max(-15, bestAngle - 1.2);
  const fineEnd = Math.min(15, bestAngle + 1.2);
  for (let a = fineStart; a <= fineEnd + 0.001; a += 0.2) {
    const rounded = Number(a.toFixed(1));
    const sc = scoreAngle(rounded);
    if (sc > bestScore) {
      bestScore = sc;
      bestAngle = rounded;
    }
  }

  // Compute confidence from peak prominence above median coarse score and zero-angle score
  const sortedCoarse = [...coarseScores].sort((x, y) => x - y);
  const medianScore = sortedCoarse[Math.floor(sortedCoarse.length / 2)] || 1;
  const peakRatio = bestScore / Math.max(1, medianScore);
  const zeroGain = bestScore / Math.max(1, zeroScore);
  const confidence = Number(Math.max(0, Math.min(1, (peakRatio - 1) / 2.2)).toFixed(3));

  const shouldDeskew =
    Math.abs(bestAngle) >= 1.5 &&
    Math.abs(bestAngle) <= 15 &&
    confidence >= 0.25 &&
    zeroGain >= 1.08;

  return {
    estimatedAngleDeg: bestAngle,
    confidence,
    appliedAngleDeg: shouldDeskew ? Number((-bestAngle).toFixed(1)) : 0,
    shouldDeskew
  };
}

/**
 * Gate B5: Detects probable perspective distortion (e.g., photographed paper trapezoid
 * against a darker background) without applying speculative destructive warps.
 */
export function detectPerspectiveDistortion(gray, width, height) {
  const noDistortion = {
    hasPerspectiveDistortion: false,
    severity: 'none',
    topBottomWidthRatio: 1,
    recommendation: null
  };
  if (!gray || width < 120 || height < 100) return noDistortion;

  // Check if outer corners are noticeably darker than the document interior (photographed page on desk)
  const samplePatchMean = (x0, y0, size) => {
    let s = 0;
    let n = 0;
    const x1 = Math.min(width, x0 + size);
    const y1 = Math.min(height, y0 + size);
    for (let y = Math.max(0, y0); y < y1; y += 2) {
      const off = y * width;
      for (let x = Math.max(0, x0); x < x1; x += 2) {
        s += gray[off + x];
        n++;
      }
    }
    return n > 0 ? s / n : 255;
  };

  const patch = Math.max(12, Math.min(32, Math.floor(Math.min(width, height) * 0.05)));
  const cornerMean = (
    samplePatchMean(2, 2, patch) +
    samplePatchMean(width - patch - 2, 2, patch) +
    samplePatchMean(2, height - patch - 2, patch) +
    samplePatchMean(width - patch - 2, height - patch - 2, patch)
  ) / 4;
  const centerMean = samplePatchMean(Math.floor(width * 0.4), Math.floor(height * 0.4), Math.floor(Math.min(width, height) * 0.2));

  // Need clear bright-document-on-darker-background separation
  if (centerMean - cornerMean < 45) {
    return noDistortion;
  }

  const thresh = (cornerMean + centerMean) * 0.5;
  const measureBrightSpanAtRow = (y) => {
    const off = y * width;
    let left = -1;
    let right = -1;
    for (let x = 0; x < width; x++) {
      if (gray[off + x] >= thresh) { left = x; break; }
    }
    for (let x = width - 1; x >= 0; x--) {
      if (gray[off + x] >= thresh) { right = x; break; }
    }
    return left !== -1 && right > left ? right - left : 0;
  };

  const topSpan = measureBrightSpanAtRow(Math.floor(height * 0.22));
  const botSpan = measureBrightSpanAtRow(Math.floor(height * 0.78));
  if (topSpan < width * 0.35 || botSpan < width * 0.35) {
    return noDistortion;
  }

  const ratio = Math.min(topSpan, botSpan) / Math.max(topSpan, botSpan);
  if (ratio < 0.945) {
    const severity = ratio < 0.85 ? 'moderate' : 'mild';
    return {
      hasPerspectiveDistortion: true,
      severity,
      topBottomWidthRatio: Number(ratio.toFixed(3)),
      recommendation: 'Ảnh có dấu hiệu nghiêng phối cảnh; nên chụp thẳng góc với tài liệu để đạt độ chính xác cao hơn.'
    };
  }

  return noDistortion;
}

/**
 * Inspects sampled RGBA pixels to decide which non-destructive operations are beneficial.
 * Pure function — testable identically in Node.js and Browser.
 * Preserves all WP-OCR-RM-02 fields while adding Gate B quality analysis metrics.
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
    recommendedScale = Math.min(3, Math.max(1.5, Number((34 / textLineMetrics.medianLineHeightPx).toFixed(2))));
  } else if (isSmallOrLowRes) {
    recommendedScale = (width < 600 || height < 100) ? 2.5 : 2;
  }

  const isLowContrast = contrastSpread > 6 && contrastSpread < 135;
  const bgLum = p50;
  const isDarkBackground = bgLum < 96 && p98 - bgLum >= 45;

  let resolutionStatus = RESOLUTION_STATUS.ADEQUATE;
  if (width < 80 || height < 32 || (textLineMetrics.medianLineHeightPx > 0 && textLineMetrics.medianLineHeightPx < 7)) {
    resolutionStatus = RESOLUTION_STATUS.TOO_SMALL;
  } else if (isSmallOrLowRes) {
    resolutionStatus = RESOLUTION_STATUS.LOW_RESOLUTION;
  }

  return {
    hasTransparency,
    hasSmallText,
    medianLineHeightPx: textLineMetrics.medianLineHeightPx,
    textBandCount: textLineMetrics.textBandCount,
    isSmallOrLowRes,
    resolutionStatus,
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
 * Full Gate B Image Quality Analysis (pure function — works identically in Node.js and Browser).
 */
export function analyzeImageQuality(rgba, width, height) {
  const traits = analyzeImageCharacteristics(rgba, width, height);
  const gray = rgbaToWhiteCompositedGray(rgba, width, height);
  const blur = detectBlurMetrics(gray, width, height, traits.contrastSpread);
  const noiseScore = estimateNoiseScore(gray, width, height);
  const lighting = detectLightingMetrics(gray, width, height, traits.p2, traits.bgLum, traits.p98);
  const skew = estimateSkewAngle(gray, width, height);
  const perspective = detectPerspectiveDistortion(gray, width, height);

  return {
    width,
    height,
    resolutionStatus: traits.resolutionStatus,
    medianLineHeightPx: traits.medianLineHeightPx,
    textBandCount: traits.textBandCount,
    recommendedScale: traits.recommendedScale,
    blurCategory: blur.blurCategory,
    blurScore: blur.edgeSharpness,
    laplacianVariance: blur.laplacianVariance,
    edgeDensity: blur.edgeDensity,
    noiseScore,
    isNoisy: noiseScore >= 7.5,
    skewAngleDeg: skew.estimatedAngleDeg,
    skewConfidence: skew.confidence,
    appliedSkewCorrectionDeg: skew.appliedAngleDeg,
    shouldDeskew: skew.shouldDeskew,
    contrastSpread: traits.contrastSpread,
    isLowContrast: traits.isLowContrast,
    isDarkBackground: traits.isDarkBackground,
    hasTransparency: traits.hasTransparency,
    hasUnevenIllumination: lighting.hasUnevenIllumination,
    illuminationRange: lighting.illuminationRange,
    isOverexposed: lighting.isOverexposed,
    isUnderexposed: lighting.isUnderexposed,
    hasPerspectiveDistortion: perspective.hasPerspectiveDistortion,
    perspectiveSeverity: perspective.severity,
    perspectiveRecommendation: perspective.recommendation,
    traits
  };
}

/**
 * Gate C2: Rotates an RGBA buffer by angleDeg (positive = CW, negative = CCW) with bilinear
 * interpolation and expanded bounding box so zero document content is cropped.
 * Never mutates the input RGBA buffer.
 */
export function rotateRgba(rgba, width, height, angleDeg, fillColor = null) {
  const norm = Number(angleDeg) || 0;
  if (Math.abs(norm) < 0.05) {
    return { rgba: new Uint8ClampedArray(rgba), width, height };
  }

  // Estimate border background color when not specified
  let bgR = 255, bgG = 255, bgB = 255;
  if (fillColor) {
    [bgR, bgG, bgB] = fillColor;
  } else {
    let sr = 0, sg = 0, sb = 0, n = 0;
    const step = Math.max(1, Math.floor(width / 64));
    for (const y of [0, height - 1]) {
      const off = y * width * 4;
      for (let x = 0; x < width; x += step) {
        const p = off + x * 4;
        sr += rgba[p]; sg += rgba[p + 1]; sb += rgba[p + 2]; n++;
      }
    }
    if (n > 0) {
      bgR = Math.round(sr / n);
      bgG = Math.round(sg / n);
      bgB = Math.round(sb / n);
    }
  }

  const rad = (norm * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));
  const outW = Math.min(MAX_PREPROCESS_EDGE, Math.ceil(width * absCos + height * absSin));
  const outH = Math.min(MAX_PREPROCESS_EDGE, Math.ceil(width * absSin + height * absCos));

  if (outW * outH > MAX_PREPROCESS_PIXELS) {
    return { rgba: new Uint8ClampedArray(rgba), width, height };
  }

  const out = new Uint8ClampedArray(outW * outH * 4);
  const invRad = -rad;
  const cosA = Math.cos(invRad);
  const sinA = Math.sin(invRad);
  const scx = (width - 1) * 0.5;
  const scy = (height - 1) * 0.5;
  const ocx = (outW - 1) * 0.5;
  const ocy = (outH - 1) * 0.5;

  for (let oy = 0; oy < outH; oy++) {
    const dy = oy - ocy;
    const rowOff = oy * outW * 4;
    for (let ox = 0; ox < outW; ox++) {
      const dx = ox - ocx;
      const sx = scx + dx * cosA - dy * sinA;
      const sy = scy + dx * sinA + dy * cosA;
      const dst = rowOff + ox * 4;

      if (sx >= 0 && sx < width - 1 && sy >= 0 && sy < height - 1) {
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;
        const i00 = (y0 * width + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + width * 4;
        const i11 = i01 + 4;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        out[dst] = Math.round(rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11);
        out[dst + 1] = Math.round(rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11);
        out[dst + 2] = Math.round(rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11);
        out[dst + 3] = 255;
      } else {
        out[dst] = bgR;
        out[dst + 1] = bgG;
        out[dst + 2] = bgB;
        out[dst + 3] = 255;
      }
    }
  }
  return { rgba: out, width: outW, height: outH };
}

/**
 * Gate C3: Bilinear RGBA resize + optional quiet white border padding.
 */
export function resizeAndPadRgba(rgba, width, height, scale = 1, pad = 0, bgRgb = [255, 255, 255]) {
  const scaledW = Math.round(width * scale);
  const scaledH = Math.round(height * scale);
  const outW = scaledW + pad * 2;
  const outH = scaledH + pad * 2;
  const out = new Uint8ClampedArray(outW * outH * 4);

  // Fill background
  for (let p = 0; p < out.length; p += 4) {
    out[p] = bgRgb[0];
    out[p + 1] = bgRgb[1];
    out[p + 2] = bgRgb[2];
    out[p + 3] = 255;
  }

  for (let y = 0; y < scaledH; y++) {
    const sy = Math.min(height - 1, y / scale);
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    const dstRow = (y + pad) * outW * 4;
    for (let x = 0; x < scaledW; x++) {
      const sx = Math.min(width - 1, x / scale);
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const dst = dstRow + (x + pad) * 4;

      const a = rgba[i00 + 3] * w00 + rgba[i10 + 3] * w10 + rgba[i01 + 3] * w01 + rgba[i11 + 3] * w11;
      const af = a / 255;
      const r = rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
      const g = rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11;
      const b = rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11;
      out[dst] = Math.round(r * af + bgRgb[0] * (1 - af));
      out[dst + 1] = Math.round(g * af + bgRgb[1] * (1 - af));
      out[dst + 2] = Math.round(b * af + bgRgb[2] * (1 - af));
      out[dst + 3] = 255;
    }
  }
  return { rgba: out, width: outW, height: outH };
}

/**
 * Gate C4: Edge-preserving 3x3 bilateral-style denoiser on luminance.
 * Smooths background sensor noise / JPEG ringing while strictly preserving sharp text edges
 * and thin Vietnamese diacritic marks.
 */
export function applyGentleDenoiseRgba(rgba, width, height, rangeSigma = 26) {
  const out = new Uint8ClampedArray(rgba);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      const cr = rgba[idx];
      const cg = rgba[idx + 1];
      const cb = rgba[idx + 2];
      const cLum = 0.299 * cr + 0.587 * cg + 0.114 * cb;

      let sr = cr * 2, sg = cg * 2, sb = cb * 2, wSum = 2;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = ((y + dy) * width + (x + dx)) * 4;
          const nr = rgba[nIdx];
          const ng = rgba[nIdx + 1];
          const nb = rgba[nIdx + 2];
          const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
          const diff = Math.abs(nLum - cLum);
          if (diff <= rangeSigma) {
            const w = 1 - diff / (rangeSigma + 1);
            sr += nr * w;
            sg += ng * w;
            sb += nb * w;
            wSum += w;
          }
        }
      }
      out[idx] = Math.round(sr / wSum);
      out[idx + 1] = Math.round(sg / wSum);
      out[idx + 2] = Math.round(sb / wSum);
      out[idx + 3] = 255;
    }
  }
  return out;
}

/**
 * Gate C5: Integral-image local illumination normalization.
 * Divides each pixel by its smooth local background luminance so shadows and lighting gradients
 * are removed cleanly without destroying Vietnamese diacritics or anti-aliased strokes.
 */
export function normalizeIlluminationRgba(rgba, width, height) {
  const gray = rgbaToWhiteCompositedGray(rgba, width, height);
  const n = width * height;
  const integral = new Float64Array(n);
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const off = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += gray[off + x];
      integral[off + x] = y === 0 ? rowSum : integral[off - width + x] + rowSum;
    }
  }

  const rad = Math.max(22, Math.min(56, Math.floor(Math.min(width, height) / 8)));
  const normGray = new Uint8Array(n);
  const hist = new Uint32Array(256);

  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - rad);
    const y2 = Math.min(height - 1, y + rad);
    const off = y * width;
    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - rad);
      const x2 = Math.min(width - 1, x + rad);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[y2 * width + x2] -
        (y1 > 0 ? integral[(y1 - 1) * width + x2] : 0) -
        (x1 > 0 ? integral[y2 * width + (x1 - 1)] : 0) +
        (y1 > 0 && x1 > 0 ? integral[(y1 - 1) * width + (x1 - 1)] : 0);
      const localBg = Math.max(36, (sum / count) * 1.04);
      const val = Math.max(0, Math.min(255, Math.round((gray[off + x] * 255) / localBg)));
      normGray[off + x] = val;
      hist[val] += 1;
    }
  }

  // Gentle percentile stretch to restore crisp black ink & clean white paper
  let acc = 0, p1 = 0, p92 = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= n * 0.01) { p1 = i; break; }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= n * 0.92) { p92 = i; break; }
  }
  const span = Math.max(20, p92 - p1);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const v = Math.max(0, Math.min(255, Math.round(((normGray[i] - p1) * 255) / span)));
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = 255;
  }
  return out;
}

/**
 * Gate C5: Conservative unsharp masking for slightly/moderately blurred text.
 * Thresholded to avoid amplifying flat background noise.
 */
export function applyUnsharpMaskRgba(rgba, width, height, amount = 0.6, threshold = 6) {
  const out = new Uint8ClampedArray(rgba);
  for (let y = 1; y < height - 1; y++) {
    const rPrev = (y - 1) * width;
    const rCurr = y * width;
    const rNext = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const p = (rCurr + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const c = rgba[p + ch];
        const blur = (
          rgba[(rPrev + x - 1) * 4 + ch] + 2 * rgba[(rPrev + x) * 4 + ch] + rgba[(rPrev + x + 1) * 4 + ch] +
          2 * rgba[(rCurr + x - 1) * 4 + ch] + 4 * c + 2 * rgba[(rCurr + x + 1) * 4 + ch] +
          rgba[(rNext + x - 1) * 4 + ch] + 2 * rgba[(rNext + x) * 4 + ch] + rgba[(rNext + x + 1) * 4 + ch]
        ) / 16;
        const diff = c - blur;
        if (Math.abs(diff) >= threshold) {
          out[p + ch] = Math.max(0, Math.min(255, Math.round(c + amount * diff)));
        }
      }
      out[p + 3] = 255;
    }
  }
  return out;
}

/**
 * Gate D (WP-OCR-RM-04): O(N) separable multi-radius unsharp mask on luminance.
 * Effectively restores stroke boundaries and Vietnamese diacritic separation on
 * slightly/moderately blurred, defocused, and motion-blurred documents where a
 * 3x3 (radius-1) kernel is too narrow. Thresholded to avoid amplifying flat noise.
 */
export function applyMultiRadiusUnsharpRgba(rgba, width, height, radius = 2, amount = 1.2, threshold = 5) {
  const r = Math.max(1, Math.min(5, Math.round(radius)));
  const n = width * height;
  const gray = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  // O(N) sliding-window horizontal box blur
  const tmp = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const off = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(width - 1, r); x++) {
      sum += gray[off + x];
      count += 1;
    }
    for (let x = 0; x < width; x++) {
      tmp[off + x] = sum / count;
      const addX = x + r + 1;
      const remX = x - r;
      if (addX < width) {
        sum += gray[off + addX];
        count += 1;
      }
      if (remX >= 0) {
        sum -= gray[off + remX];
        count -= 1;
      }
    }
  }

  // O(N) sliding-window vertical box blur
  const blur = new Float32Array(n);
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(height - 1, r); y++) {
      sum += tmp[y * width + x];
      count += 1;
    }
    for (let y = 0; y < height; y++) {
      blur[y * width + x] = sum / count;
      const addY = y + r + 1;
      const remY = y - r;
      if (addY < height) {
        sum += tmp[addY * width + x];
        count += 1;
      }
      if (remY >= 0) {
        sum -= tmp[remY * width + x];
        count -= 1;
      }
    }
  }

  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const diff = gray[i] - blur[i];
    const v = Math.abs(diff) >= threshold
      ? Math.max(0, Math.min(255, Math.round(gray[i] + amount * diff)))
      : Math.round(gray[i]);
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = 255;
  }
  return out;
}

/**
 * Gate C6: Softened Bradley-Roth adaptive thresholding candidate for difficult uneven-lighting
 * or low-contrast images. Preserves thin diacritic strokes by using a conservative ratio.
 */
export function applyAdaptiveThresholdRgba(rgba, width, height, windowRadius = 18, tRatio = 0.12) {
  const gray = rgbaToWhiteCompositedGray(rgba, width, height);
  const n = width * height;
  const integral = new Float64Array(n);
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const off = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += gray[off + x];
      integral[off + x] = y === 0 ? rowSum : integral[off - width + x] + rowSum;
    }
  }

  const out = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - windowRadius);
    const y2 = Math.min(height - 1, y + windowRadius);
    const off = y * width;
    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - windowRadius);
      const x2 = Math.min(width - 1, x + windowRadius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[y2 * width + x2] -
        (y1 > 0 ? integral[(y1 - 1) * width + x2] : 0) -
        (x1 > 0 ? integral[y2 * width + (x1 - 1)] : 0) +
        (y1 > 0 && x1 > 0 ? integral[(y1 - 1) * width + (x1 - 1)] : 0);
      const mean = sum / count;
      const v = gray[off + x] < mean * (1 - tRatio) ? 16 : 255;
      const p = (off + x) * 4;
      out[p] = v;
      out[p + 1] = v;
      out[p + 2] = v;
      out[p + 3] = 255;
    }
  }
  return out;
}

/**
 * Gate C7: Detects and suppresses decorative UI borders and separator lines (solid, dashed, dotted,
 * and rounded rectangle corners) using strict geometric evidence (span length, thinness <= 6px,
 * and background isolation >= 72%) while protecting genuine text characters even near/touching
 * a border. Never applies a fixed edge mask; returns original array untouched if no border is found.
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

      const samples = 24;
      let thinOk = 0;
      let isoOk = 0;
      let checkedInk = 0;
      for (let s = 0; s < samples; s++) {
        const sx = Math.min(lastInkX, xStart + Math.floor((s * spanLen) / samples));
        const aboveClear = (y < 4 || !ink[(y - 4) * width + sx]) && (y < 5 || !ink[(y - 5) * width + sx]) && (y < 3 || !ink[(y - 3) * width + sx]);
        const belowClear = (y + 4 >= height || !ink[(y + 4) * width + sx]) && (y + 5 >= height || !ink[(y + 5) * width + sx]) && (y + 3 >= height || !ink[(y + 3) * width + sx]);
        if (aboveClear && belowClear) isoOk += 1;
        if (ink[rowOff + sx]) {
          checkedInk += 1;
          if (verticalRunAt(sx, y) <= MAX_STROKE) thinOk += 1;
        }
      }
      // Compute mean contiguous horizontal ink run length: real solid/dashed borders have runs >= 4.5px,
      // whereas slicing through small 11-14px text characters produces fragmented 1-3px dots.
      let runCount = 0;
      let inRun = false;
      for (let rx = xStart; rx <= lastInkX; rx++) {
        if (ink[rowOff + rx]) {
          if (!inRun) { runCount += 1; inRun = true; }
        } else {
          inRun = false;
        }
      }
      const meanRunLen = runCount > 0 ? inkCount / runCount : 0;
      if (meanRunLen >= 4.5 && isoOk / samples >= 0.80 && (checkedInk === 0 || thinOk / checkedInk >= 0.82)) {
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
        const leftClear = (x < 5 || !ink[rOff + x - 5]) && (x < 4 || !ink[rOff + x - 4]) && (x < 3 || !ink[rOff + x - 3]);
        const rightClear = (x + 5 >= width || !ink[rOff + x + 5]) && (x + 4 >= width || !ink[rOff + x + 4]) && (x + 3 >= width || !ink[rOff + x + 3]);
        if (leftClear && rightClear) isoOk += 1;
        if (ink[rOff + x]) {
          checkedInk += 1;
          if (horizontalRunAt(x, sy) <= MAX_STROKE) thinOk += 1;
        }
      }
      let runCount = 0;
      let inRun = false;
      for (let ry = yStart; ry <= lastInkY; ry++) {
        if (ink[ry * width + x]) {
          if (!inRun) { runCount += 1; inRun = true; }
        } else {
          inRun = false;
        }
      }
      const meanRunLen = runCount > 0 ? inkCount / runCount : 0;
      if (meanRunLen >= 4.5 && isoOk / samples >= 0.80 && (checkedInk === 0 || thinOk / checkedInk >= 0.82)) {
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

  // 5. Mask ONLY verified thin decorative pixels on a fresh RGBA copy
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
 * WP-UNIFIED-RM-01-R2: Detects a bright rectangular document/screen interior surrounded by
 * a significantly darker outer frame/bezel (e.g., photographed projector slide, monitor,
 * or paper on a dark desk). Uses connected-component flood-fill from image center with strict
 * geometric guards (fillRatio >= 0.80, area 25%..94%) so normal full-frame documents, white-bg
 * scans, and dark-mode screenshots are NEVER cropped.
 */
export function detectBrightDocumentBounds(rgba, width, height) {
  if (!rgba || width < 160 || height < 120) return null;

  const gray = rgbaToWhiteCompositedGray(rgba, width, height);

  const borderVals = [];
  const bx = Math.max(4, Math.floor(width * 0.03));
  const by = Math.max(4, Math.floor(height * 0.03));
  for (let y = 0; y < height; y += 4) {
    const off = y * width;
    for (let x = 0; x < bx; x += 2) borderVals.push(gray[off + x]);
    for (let x = width - bx; x < width; x += 2) borderVals.push(gray[off + x]);
  }
  for (let x = 0; x < width; x += 4) {
    for (let y = 0; y < by; y += 2) borderVals.push(gray[y * width + x]);
    for (let y = height - by; y < height; y += 2) borderVals.push(gray[y * width + x]);
  }
  borderVals.sort((a, b) => a - b);
  const borderMed = borderVals[Math.floor(borderVals.length * 0.5)] ?? 255;

  const centerVals = [];
  for (let y = Math.floor(height * 0.3); y < Math.floor(height * 0.7); y += 3) {
    const off = y * width;
    for (let x = Math.floor(width * 0.3); x < Math.floor(width * 0.7); x += 3) {
      centerVals.push(gray[off + x]);
    }
  }
  centerVals.sort((a, b) => a - b);
  const centerP75 = centerVals[Math.floor(centerVals.length * 0.75)] ?? 255;

  if (centerP75 < 150 || centerP75 - borderMed < 40) {
    return null;
  }

  const ds = 4;
  const dw = Math.floor(width / ds);
  const dh = Math.floor(height / ds);
  if (dw < 24 || dh < 24) return null;

  const bright = new Uint8Array(dw * dh);
  const thresh = Math.round(borderMed + (centerP75 - borderMed) * 0.55);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let maxV = 0;
      for (let dy = 0; dy < ds; dy++) {
        const off = (y * ds + dy) * width + x * ds;
        for (let dx = 0; dx < ds; dx++) {
          const v = gray[off + dx];
          if (v > maxV) maxV = v;
        }
      }
      bright[y * dw + x] = maxV >= thresh ? 1 : 0;
    }
  }

  let seedX = Math.floor(dw / 2);
  let seedY = Math.floor(dh / 2);
  if (!bright[seedY * dw + seedX]) {
    const maxR = Math.floor(Math.min(dw, dh) / 4);
    outer: for (let r = 1; r < maxR; r++) {
      for (let dy = -r; dy <= r; dy += 2) {
        for (let dx = -r; dx <= r; dx += 2) {
          const nx = seedX + dx;
          const ny = seedY + dy;
          if (nx >= 0 && nx < dw && ny >= 0 && ny < dh && bright[ny * dw + nx]) {
            seedX = nx;
            seedY = ny;
            break outer;
          }
        }
      }
    }
  }
  if (!bright[seedY * dw + seedX]) return null;

  const visited = new Uint8Array(dw * dh);
  const queue = new Int32Array(dw * dh);
  let head = 0;
  let tail = 0;
  const seedIdx = seedY * dw + seedX;
  visited[seedIdx] = 1;
  queue[tail++] = seedIdx;

  let minX = seedX;
  let maxX = seedX;
  let minY = seedY;
  let maxY = seedY;
  let count = 0;

  while (head < tail) {
    const idx = queue[head++];
    const cx = idx % dw;
    const cy = (idx - cx) / dw;
    count += 1;
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;

    if (cx > 0 && !visited[idx - 1] && bright[idx - 1]) {
      visited[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (cx < dw - 1 && !visited[idx + 1] && bright[idx + 1]) {
      visited[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (cy > 0 && !visited[idx - dw] && bright[idx - dw]) {
      visited[idx - dw] = 1;
      queue[tail++] = idx - dw;
    }
    if (cy < dh - 1 && !visited[idx + dw] && bright[idx + dw]) {
      visited[idx + dw] = 1;
      queue[tail++] = idx + dw;
    }
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const areaFrac = count / (dw * dh);
  const boxAreaFrac = (boxW * boxH) / (dw * dh);
  const fillRatio = count / Math.max(1, boxW * boxH);

  if (areaFrac < 0.25 || boxAreaFrac > 0.94 || fillRatio < 0.80) {
    return null;
  }

  const insetX = Math.max(4, Math.round(boxW * ds * 0.015));
  const insetY = Math.max(4, Math.round(boxH * ds * 0.015));
  const x0 = Math.min(width - 1, minX * ds + insetX);
  const y0 = Math.min(height - 1, minY * ds + insetY);
  const x1 = Math.max(x0 + 32, Math.min(width, (maxX + 1) * ds - insetX));
  const y1 = Math.max(y0 + 32, Math.min(height, (maxY + 1) * ds - insetY));
  return { x0, y0, x1, y1, width: x1 - x0, height: y1 - y0, fillRatio: Number(fillRatio.toFixed(3)) };
}

function cropRgbaRegion(rgba, width, crop) {
  const out = new Uint8ClampedArray(crop.width * crop.height * 4);
  for (let y = 0; y < crop.height; y++) {
    const srcOff = ((crop.y0 + y) * width + crop.x0) * 4;
    const dstOff = y * crop.width * 4;
    out.set(rgba.subarray(srcOff, srcOff + crop.width * 4), dstOff);
  }
  return out;
}

/**
 * Pure-JS end-to-end RGBA preprocessing pipeline (works identically in Node.js and Browser).
 * Never mutates input `rgba`. Returns primary preprocessed RGBA + optional controlled
 * candidates for difficult images (Gate C8) + full Gate B quality metadata.
 */
export function preprocessRgbaForOcr(rgba, width, height, options = {}) {
  const t0 = Date.now();
  let quality = analyzeImageQuality(rgba, width, height);
  const operations = [];

  let workRgba = rgba;
  let workW = width;
  let workH = height;
  let mutated = false;
  let appliedDeskewDeg = 0;
  let cropOffsetX = 0;
  let cropOffsetY = 0;
  let croppedDocument = false;
  let preIllumRgba = null;
  let preIllumW = width;
  let preIllumH = height;
  let illumAppliedBeforeDeskew = false;

  // Step -1 (WP-UNIFIED-RM-01-R2): Isolate bright rectangular document/screen interior when
  // surrounded by a dark outer bezel/frame so bezel pixels do not distort illumination normalization,
  // text-line height estimation, or emit stray edge symbols from background objects.
  if (!quality.traits.isDarkBackground && options.cropDarkSurround !== false) {
    const docBounds = detectBrightDocumentBounds(workRgba, workW, workH);
    if (docBounds) {
      workRgba = cropRgbaRegion(workRgba, workW, docBounds);
      workW = docBounds.width;
      workH = docBounds.height;
      cropOffsetX = docBounds.x0;
      cropOffsetY = docBounds.y0;
      croppedDocument = true;
      mutated = true;
      operations.push('crop_dark_surround');
      quality = analyzeImageQuality(workRgba, workW, workH);
    }
  }

  // Step 0 (WP-OCR-RM-04): When BOTH uneven illumination AND skew are present, normalize
  // illumination BEFORE deskew rotation so rotation fills corners with clean white (255,255,255)
  // and never creates dark diagonal wedge seams that Tesseract misreads as stray characters.
  if (
    quality.hasUnevenIllumination &&
    quality.shouldDeskew &&
    Math.abs(quality.appliedSkewCorrectionDeg) >= 0.8 &&
    !quality.traits.isDarkBackground
  ) {
    preIllumRgba = workRgba;
    preIllumW = workW;
    preIllumH = workH;
    workRgba = normalizeIlluminationRgba(workRgba, workW, workH);
    mutated = true;
    illumAppliedBeforeDeskew = true;
    operations.push('illumination_normalization');
  }

  // Step 1 (Gate C2): Automatic deskew BEFORE border suppression and text-line height estimation
  if (quality.shouldDeskew && Math.abs(quality.appliedSkewCorrectionDeg) >= 0.8) {
    const fillRgb = illumAppliedBeforeDeskew ? [255, 255, 255] : null;
    const rot = rotateRgba(workRgba, workW, workH, quality.appliedSkewCorrectionDeg, fillRgb);
    workRgba = rot.rgba;
    workW = rot.width;
    workH = rot.height;
    mutated = true;
    appliedDeskewDeg = quality.appliedSkewCorrectionDeg;
    operations.push(`deskew_${appliedDeskewDeg > 0 ? '+' : ''}${appliedDeskewDeg}deg`);
    if (preIllumRgba) {
      const rotPre = rotateRgba(preIllumRgba, preIllumW, preIllumH, quality.appliedSkewCorrectionDeg);
      preIllumRgba = rotPre.rgba;
      preIllumW = rotPre.width;
      preIllumH = rotPre.height;
    }
  }

  // Re-evaluate characteristics after deskew (since tilted text lines are now horizontal)
  const postTraits = mutated
    ? analyzeImageCharacteristics(workRgba, workW, workH)
    : quality.traits;

  // Step 2 (Gate C7): Suppress decorative borders on non-dark-background images
  let hadBorders = false;
  if (!postTraits.isDarkBackground) {
    const deco = suppressDecorativeBorders(workRgba, workW, workH);
    if (deco.applied) {
      workRgba = deco.rgba;
      mutated = true;
      hadBorders = true;
      operations.push('suppress_decorative_borders');
    }
  }

  // Step 3 (Gate C4): Conservative edge-preserving denoising ONLY when noisy
  if (quality.isNoisy && quality.blurCategory !== BLUR_CATEGORY.SEVERELY_BLURRED) {
    workRgba = applyGentleDenoiseRgba(workRgba, workW, workH, 24);
    mutated = true;
    operations.push('gentle_denoise');
  }

  // Step 4 (Gate C5): Uneven illumination normalization OR low-contrast stretch OR dark-bg inversion
  if (postTraits.isDarkBackground) {
    const out = new Uint8ClampedArray(workRgba.length);
    const darkFloor = Math.min(120, Math.round(postTraits.bgLum + (postTraits.p98 - postTraits.bgLum) * 0.44));
    const brightCeil = Math.max(darkFloor + 40, Math.min(248, postTraits.p98));
    const darkSpan = Math.max(1, brightCeil - darkFloor);
    for (let i = 0; i < workRgba.length; i += 4) {
      const lum = 0.299 * workRgba[i] + 0.587 * workRgba[i + 1] + 0.114 * workRgba[i + 2];
      const norm = Math.max(0, Math.min(1, (lum - darkFloor) / darkSpan));
      const inv = Math.round(255 * (1 - norm));
      out[i] = inv; out[i + 1] = inv; out[i + 2] = inv; out[i + 3] = 255;
    }
    workRgba = out;
    mutated = true;
    operations.push('invert_dark_background');
  } else if (
    (quality.hasUnevenIllumination || (croppedDocument && postTraits.bgLum < 225 && postTraits.p2 > 35)) &&
    !illumAppliedBeforeDeskew
  ) {
    preIllumRgba = workRgba;
    preIllumW = workW;
    preIllumH = workH;
    workRgba = normalizeIlluminationRgba(workRgba, workW, workH);
    mutated = true;
    operations.push('illumination_normalization');
  } else if (postTraits.isLowContrast && !illumAppliedBeforeDeskew && quality.blurCategory !== BLUR_CATEGORY.MODERATELY_BLURRED) {
    const out = new Uint8ClampedArray(workRgba.length);
    const low = Math.max(0, postTraits.p2 - 4);
    const high = Math.min(255, postTraits.p98 + 4);
    const span = Math.max(1, high - low);
    for (let i = 0; i < workRgba.length; i += 4) {
      out[i] = Math.max(0, Math.min(255, Math.round(((workRgba[i] - low) * 255) / span)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(((workRgba[i + 1] - low) * 255) / span)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(((workRgba[i + 2] - low) * 255) / span)));
      out[i + 3] = 255;
    }
    workRgba = out;
    mutated = true;
    operations.push('gentle_contrast_stretch');
  }

  // Step 5 (Gate C3): Bounded resolution enhancement + quiet border
  let scale = 1;
  let pad = 0;
  if (postTraits.hasTransparency) {
    operations.push('composite_white_bg');
  }
  const hasAdequateCroppedTextHeight =
    croppedDocument &&
    postTraits.textBandCount >= 2 &&
    postTraits.medianLineHeightPx >= 26;
  if (
    !hasAdequateCroppedTextHeight &&
    (postTraits.isSmallOrLowRes || (appliedDeskewDeg !== 0 && postTraits.medianLineHeightPx > 0 && postTraits.medianLineHeightPx < 28))
  ) {
    const targetScale = postTraits.isSmallOrLowRes
      ? (postTraits.recommendedScale || 2)
      : Math.min(1.8, Math.max(1.5, Number((36 / Math.max(18, postTraits.medianLineHeightPx)).toFixed(2))));
    const candidates = Array.from(new Set([targetScale, 2.5, 2, 1.5].filter((s) => s <= targetScale && s >= 1.5)));
    for (const candidateScale of candidates) {
      const candW = Math.round(workW * candidateScale) + QUIET_BORDER_PX * 2;
      const candH = Math.round(workH * candidateScale) + QUIET_BORDER_PX * 2;
      if (candW <= MAX_PREPROCESS_EDGE && candH <= MAX_PREPROCESS_EDGE && candW * candH <= MAX_PREPROCESS_PIXELS) {
        scale = candidateScale;
        pad = QUIET_BORDER_PX;
        operations.push(`upscale_${candidateScale}x_pad${QUIET_BORDER_PX}`);
        break;
      }
    }
  }

  if ((operations.length > 0 || postTraits.hasTransparency) && pad === 0 && !(croppedDocument && scale === 1 && !postTraits.hasTransparency)) {
    const candW = Math.round(workW * scale) + QUIET_BORDER_PX * 2;
    const candH = Math.round(workH * scale) + QUIET_BORDER_PX * 2;
    if (candW <= MAX_PREPROCESS_EDGE && candH <= MAX_PREPROCESS_EDGE && candW * candH <= MAX_PREPROCESS_PIXELS) {
      pad = QUIET_BORDER_PX;
    }
  }

  if (scale !== 1 || pad !== 0 || postTraits.hasTransparency) {
    const resized = resizeAndPadRgba(workRgba, workW, workH, scale, pad, [255, 255, 255]);
    workRgba = resized.rgba;
    workW = resized.width;
    workH = resized.height;
    mutated = true;
  }

  // Step 6 (Gate D / WP-OCR-RM-04 + WP-UNIFIED-RM-01): Multi-radius unsharp mask for slightly/moderately
  // blurred text, including re-checking blur AFTER deskew + border suppression so crisp UI borders
  // cannot mask slightly blurred text and bilinear deskew softening is compensated cleanly.
  const preSharpenRgba = workRgba;
  let effectiveBlurCategory = quality.blurCategory;
  if (
    effectiveBlurCategory === BLUR_CATEGORY.SHARP &&
    (appliedDeskewDeg !== 0 || hadBorders)
  ) {
    const postGray = rgbaToWhiteCompositedGray(workRgba, workW, workH);
    const postBlur = detectBlurMetrics(postGray, workW, workH, postTraits.contrastSpread);
    if (
      postBlur.blurCategory === BLUR_CATEGORY.SLIGHTLY_BLURRED ||
      postBlur.blurCategory === BLUR_CATEGORY.MODERATELY_BLURRED
    ) {
      effectiveBlurCategory = postBlur.blurCategory;
    } else if (appliedDeskewDeg !== 0 && postBlur.edgeSharpness < 125) {
      // Bilinear deskew softening on slightly blurred / JPEG-compressed tilted pages
      effectiveBlurCategory = BLUR_CATEGORY.SLIGHTLY_BLURRED;
    }
  }

  if (effectiveBlurCategory === BLUR_CATEGORY.SLIGHTLY_BLURRED) {
    workRgba = applyMultiRadiusUnsharpRgba(workRgba, workW, workH, 2, 0.85, 6);
    mutated = true;
    operations.push('multi_unsharp_r2_0.85');
  } else if (effectiveBlurCategory === BLUR_CATEGORY.MODERATELY_BLURRED) {
    workRgba = applyMultiRadiusUnsharpRgba(workRgba, workW, workH, 3, 2.0, 4);
    mutated = true;
    operations.push('multi_unsharp_r3_2.0');
  }

  // Step 7 (Gate B / WP-OCR-RM-04): Input-aware Page Segmentation Mode recommendation
  // PSM 3 (auto) handles UI borders, deskewed pages, perspective, and sparse/multi-region layouts;
  // PSM 6 (single uniform text block) preserves all lines on moderately blurred or dense 5+ line
  // un-tilted Vietnamese blocks without dropping short/diacritic lines.
  const isDenseUniformBlock =
    !hadBorders &&
    !croppedDocument &&
    !quality.hasPerspectiveDistortion &&
    appliedDeskewDeg === 0 &&
    postTraits.textBandCount >= 5 &&
    postTraits.textBandCount <= 12;
  const recommendedPsm = (
    quality.blurCategory === BLUR_CATEGORY.MODERATELY_BLURRED ||
    isDenseUniformBlock
  ) ? 6 : 3;

  // Step 8 (Gate C8 / Gate D): Controlled fallback candidates ONLY for difficult images (max 2)
  const candidates = [];
  const isDifficult =
    options.generateCandidates !== false && (
      quality.blurCategory === BLUR_CATEGORY.MODERATELY_BLURRED ||
      quality.blurCategory === BLUR_CATEGORY.SLIGHTLY_BLURRED ||
      quality.hasUnevenIllumination ||
      quality.isLowContrast ||
      hadBorders ||
      appliedDeskewDeg !== 0
    );

  if (isDifficult && workW * workH <= MAX_PREPROCESS_PIXELS) {
    // Candidate 1 for moderate blur: stronger multi-radius deblur with PSM 6
    if (quality.blurCategory === BLUR_CATEGORY.MODERATELY_BLURRED) {
      candidates.push({
        label: 'strong_unsharp_r3_psm6',
        rgba: applyMultiRadiusUnsharpRgba(preSharpenRgba, workW, workH, 3, 2.1, 4),
        width: workW,
        height: workH,
        psm: 6
      });
      candidates.push({
        label: 'adaptive_threshold_psm6',
        rgba: applyAdaptiveThresholdRgba(workRgba, workW, workH, 20, 0.11),
        width: workW,
        height: workH,
        psm: 6
      });
    } else {
      // Candidate 1: Adaptive thresholded version for uneven lighting / low contrast
      if (quality.hasUnevenIllumination || quality.isLowContrast) {
        candidates.push({
          label: 'adaptive_threshold_psm6',
          rgba: applyAdaptiveThresholdRgba(workRgba, workW, workH, 20, 0.11),
          width: workW,
          height: workH,
          psm: 6
        });
      }
      // Candidate 2: Alternate PSM (3 vs 6) on the same enhanced grayscale
      if (hadBorders || appliedDeskewDeg !== 0 || quality.blurCategory === BLUR_CATEGORY.SLIGHTLY_BLURRED) {
        const altPsm = recommendedPsm === 6 ? 3 : 6;
        candidates.push({
          label: `enhanced_gray_psm${altPsm}`,
          rgba: workRgba,
          width: workW,
          height: workH,
          psm: altPsm
        });
      }
      // Candidate 3 (fallback if illumination normalization was too aggressive): contrast-stretched unnormalized
      if (preIllumRgba && candidates.length < 2) {
        const altResized = (scale !== 1 || pad !== 0)
          ? resizeAndPadRgba(preIllumRgba, preIllumW, preIllumH, scale, pad, [255, 255, 255])
          : { rgba: preIllumRgba, width: preIllumW, height: preIllumH };
        candidates.push({
          label: 'deskew_without_illum',
          rgba: altResized.rgba,
          width: altResized.width,
          height: altResized.height,
          psm: 3
        });
      }
    }
  }

  return {
    rgba: mutated ? workRgba : rgba,
    preprocessed: mutated && operations.length > 0,
    originalWidth: width,
    originalHeight: height,
    outputWidth: workW,
    outputHeight: workH,
    scale,
    pad,
    cropOffsetX,
    cropOffsetY,
    appliedDeskewDeg,
    operations,
    recommendedPsm,
    quality,
    candidates: candidates.slice(0, 2),
    preprocessMs: Date.now() - t0
  };
}

/**
 * Helper: encodes RGBA Uint8ClampedArray to a PNG Blob via temporary Canvas (Browser only).
 */
async function rgbaToPngBlob(rgba, width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  try {
    const ctx = c.getContext('2d', { alpha: false });
    if (!ctx) return null;
    const imgData = ctx.createImageData(width, height);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
    return await new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/png'));
  } finally {
    c.width = 0;
    c.height = 0;
  }
}

/**
 * Selectively preprocesses an image Blob/File for OCR when beneficial.
 * Preserves original input unchanged; falls back cleanly to original input in non-DOM environments.
 */
export async function preprocessImageForOcr(input, options = {}) {
  const passthrough = {
    workerInput: input,
    preprocessed: false,
    originalWidth: 0,
    originalHeight: 0,
    outputWidth: 0,
    outputHeight: 0,
    scale: 1,
    pad: 0,
    appliedDeskewDeg: 0,
    recommendedPsm: 3,
    operations: [],
    quality: null,
    candidates: [],
    decodeMs: 0,
    preprocessMs: 0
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

  try {
    const tDecode0 = Date.now();
    try {
      bitmap = await createImageBitmap(input, { imageOrientation: 'from-image' });
    } catch {
      bitmap = await createImageBitmap(input);
    }
    const decodeMs = Date.now() - tDecode0;

    const origW = bitmap.width;
    const origH = bitmap.height;
    if (origW <= 0 || origH <= 0 || origW * origH > MAX_PREPROCESS_PIXELS) {
      return { ...passthrough, originalWidth: origW, originalHeight: origH, outputWidth: origW, outputHeight: origH, decodeMs };
    }

    probeCanvas = document.createElement('canvas');
    probeCanvas.width = origW;
    probeCanvas.height = origH;
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
    if (!probeCtx) return passthrough;
    probeCtx.drawImage(bitmap, 0, 0);
    const probeData = probeCtx.getImageData(0, 0, origW, origH);

    // Release probe canvas & bitmap immediately
    probeCanvas.width = 0;
    probeCanvas.height = 0;
    probeCanvas = null;
    if (bitmap && typeof bitmap.close === 'function') {
      try { bitmap.close(); } catch {}
      bitmap = null;
    }

    const prep = preprocessRgbaForOcr(probeData.data, origW, origH, options);

    if (!prep.preprocessed) {
      return {
        workerInput: input,
        preprocessed: false,
        originalWidth: origW,
        originalHeight: origH,
        outputWidth: origW,
        outputHeight: origH,
        scale: 1,
        pad: 0,
        appliedDeskewDeg: 0,
        recommendedPsm: prep.recommendedPsm,
        operations: prep.operations,
        quality: prep.quality,
        candidates: [],
        decodeMs,
        preprocessMs: prep.preprocessMs
      };
    }

    const outBlob = await rgbaToPngBlob(prep.rgba, prep.outputWidth, prep.outputHeight);
    if (!outBlob) {
      return {
        ...passthrough,
        originalWidth: origW,
        originalHeight: origH,
        outputWidth: origW,
        outputHeight: origH,
        quality: prep.quality,
        decodeMs,
        preprocessMs: prep.preprocessMs
      };
    }

    const candidateBlobs = [];
    if (Array.isArray(prep.candidates) && prep.candidates.length > 0) {
      for (const cand of prep.candidates) {
        if (cand.rgba === prep.rgba) {
          candidateBlobs.push({ label: cand.label, workerInput: outBlob, psm: cand.psm });
        } else {
          const cBlob = await rgbaToPngBlob(cand.rgba, cand.width, cand.height);
          if (cBlob) {
            candidateBlobs.push({ label: cand.label, workerInput: cBlob, psm: cand.psm });
          }
        }
      }
    }

    return {
      workerInput: outBlob,
      preprocessed: true,
      originalWidth: origW,
      originalHeight: origH,
      outputWidth: prep.outputWidth,
      outputHeight: prep.outputHeight,
      scale: prep.scale,
      pad: prep.pad,
      cropOffsetX: prep.cropOffsetX || 0,
      cropOffsetY: prep.cropOffsetY || 0,
      appliedDeskewDeg: prep.appliedDeskewDeg,
      recommendedPsm: prep.recommendedPsm,
      operations: prep.operations,
      quality: prep.quality,
      candidates: candidateBlobs,
      decodeMs,
      preprocessMs: prep.preprocessMs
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
  }
}
