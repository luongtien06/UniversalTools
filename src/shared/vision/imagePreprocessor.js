/**
 * Universal Tools - Pure-JS Vision Preprocessor (Gate 3C & Gate 3D)
 * Zero external WASM dependencies. Works identically in Browser Canvas/Worker & Node.js.
 *
 * Provides:
 *  - Grayscale & contrast/illumination normalization
 *  - Adaptive Sauvola/Bradley binarization
 *  - Morphological horizontal & vertical ruling-line extraction (for scanned tables)
 *  - 4-point projective homography & bilinear perspective warp (for F4 camera capture)
 *  - Capture quality metrics (blur Laplacian variance, contrast, skew estimate)
 */

export const MAX_VISION_PIXELS = 16_700_000;

/**
 * Converts RGBA Uint8ClampedArray/Uint8Array to single-channel grayscale Uint8Array.
 */
export function rgbaToGrayscale(rgba, width, height) {
  const n = width * height;
  const gray = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    gray[i] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
  }
  return gray;
}

/**
 * Enhances document contrast (stretch 2nd..98th percentile to 0..255).
 */
export function normalizeContrast(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length || 1;
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= total * 0.02) { low = i; break; }
  }
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc >= total * 0.02) { high = i; break; }
  }
  const span = Math.max(1, high - low);
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    const v = ((gray[i] - low) * 255) / span;
    out[i] = v < 0 ? 0 : (v > 255 ? 255 : Math.round(v));
  }
  return out;
}

/**
 * Bradley-Roth integral-image adaptive binarization (fast O(W*H), handles shadows).
 * Returns Uint8Array where 1 = dark foreground (ink/line), 0 = light background.
 */
export function adaptiveBinarize(gray, width, height, windowRadius = 15, tRatio = 0.15) {
  const integral = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += gray[rowOff + x];
      integral[rowOff + x] = y === 0 ? rowSum : integral[rowOff - width + x] + rowSum;
    }
  }

  const bin = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - windowRadius);
    const y2 = Math.min(height - 1, y + windowRadius);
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
      bin[y * width + x] = gray[y * width + x] < mean * (1 - tRatio) ? 1 : 0;
    }
  }
  return bin;
}

/**
 * Extracts horizontal and vertical ruling lines from a binary foreground mask (1 = ink).
 * Compatible with `tableDetectionEngine.detectTablesOnPage()`.
 */
export function extractVisualRulingLines(bin, width, height, minHLength = null, minVLength = null) {
  const minH = minHLength ?? Math.max(30, Math.floor(width * 0.12));
  const minV = minVLength ?? Math.max(25, Math.floor(height * 0.08));

  const horizontalLines = [];
  const verticalLines = [];

  // Scan horizontal runs
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    let runStart = -1;
    let gap = 0;
    for (let x = 0; x <= width; x++) {
      const isInk = x < width && bin[rowOff + x] === 1;
      if (isInk) {
        if (runStart === -1) runStart = x;
        gap = 0;
      } else if (runStart !== -1) {
        gap++;
        if (gap > 2 || x === width) {
          const endX = x - gap;
          const len = endX - runStart + 1;
          if (len >= minH) {
            horizontalLines.push({ y, x1: runStart, x2: endX, length: len, thickness: 1 });
          }
          runStart = -1;
          gap = 0;
        }
      }
    }
  }

  // Scan vertical runs
  for (let x = 0; x < width; x++) {
    let runStart = -1;
    let gap = 0;
    for (let y = 0; y <= height; y++) {
      const isInk = y < height && bin[y * width + x] === 1;
      if (isInk) {
        if (runStart === -1) runStart = y;
        gap = 0;
      } else if (runStart !== -1) {
        gap++;
        if (gap > 2 || y === height) {
          const endY = y - gap;
          const len = endY - runStart + 1;
          if (len >= minV) {
            verticalLines.push({ x, y1: runStart, y2: endY, length: len, thickness: 1 });
          }
          runStart = -1;
          gap = 0;
        }
      }
    }
  }

  return { horizontalLines, verticalLines };
}

/**
 * Evaluates capture image quality (blur Laplacian variance, contrast spread).
 */
export function assessImageQuality(gray, width, height) {
  if (!gray || width < 3 || height < 3) {
    return { blurScore: 0, contrastScore: 0, isBlurry: true, isLowContrast: true, warnings: ['IMAGE_TOO_SMALL'] };
  }
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  let minV = 255;
  let maxV = 0;

  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 60000)));
  for (let y = 1; y < height - 1; y += step) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += step) {
      const c = gray[row + x];
      if (c < minV) minV = c;
      if (c > maxV) maxV = c;
      const lap = -4 * c + gray[row - width + x] + gray[row + width + x] + gray[row + x - 1] + gray[row + x + 1];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }

  const mean = lapSum / Math.max(1, count);
  const variance = Math.max(0, lapSqSum / Math.max(1, count) - mean * mean);
  const contrastScore = maxV - minV;
  const isBlurry = variance < 40;
  const isLowContrast = contrastScore < 60;
  const warnings = [];
  if (isBlurry) warnings.push('CAPTURE_BLURRY');
  if (isLowContrast) warnings.push('CAPTURE_LOW_CONTRAST');

  return {
    blurScore: Number(variance.toFixed(1)),
    contrastScore,
    isBlurry,
    isLowContrast,
    warnings
  };
}

/**
 * Solves 8x8 linear system for projective homography mapping dst -> src.
 * srcCorners / dstCorners: [{ x, y }, { x, y }, { x, y }, { x, y }] (TL, TR, BR, BL)
 */
export function computeHomography(dstCorners, srcCorners) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = dstCorners[i];
    const { x: u, y: v } = srcCorners[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col] || 1e-12;
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return [M[0][8], M[1][8], M[2][8], M[3][8], M[4][8], M[5][8], M[6][8], M[7][8], 1];
}

/**
 * Applies 4-point perspective warp (RGBA -> RGBA) using inverse homography & bilinear sampling.
 */
export function warpPerspectiveRgba(srcRgba, srcW, srcH, srcCorners, dstW, dstH) {
  if (dstW * dstH > MAX_VISION_PIXELS) {
    throw new Error(`Perspective warp output (${dstW}x${dstH}) exceeds 16.7 MP safety limit`);
  }
  const dstCorners = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 }
  ];
  const H = computeHomography(dstCorners, srcCorners);
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;
      const dstOff = (y * dstW + x) * 4;

      if (sx >= 0 && sx < srcW - 1 && sy >= 0 && sy < srcH - 1) {
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;
        const i00 = (y0 * srcW + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + srcW * 4;
        const i11 = i01 + 4;

        for (let ch = 0; ch < 4; ch++) {
          const v0 = srcRgba[i00 + ch] * (1 - fx) + srcRgba[i10 + ch] * fx;
          const v1 = srcRgba[i01 + ch] * (1 - fx) + srcRgba[i11 + ch] * fx;
          out[dstOff + ch] = Math.round(v0 * (1 - fy) + v1 * fy);
        }
      } else {
        out[dstOff] = 255; out[dstOff + 1] = 255; out[dstOff + 2] = 255; out[dstOff + 3] = 255;
      }
    }
  }
  return out;
}
