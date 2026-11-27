/**
 * Universal Tools - F1 Vector Diagram Extractor & SVG/PNG Builder (WP-F1-RM-01-R4)
 *
 * Detects non-tabular vector diagrams (UML use-case diagrams, flowcharts, technical
 * illustrations) from PDF.js operator lists and reconstructs them as:
 *  1. Crisp native vector SVG (`word/media/image*.svg`) preserving all actors, shapes,
 *     ellipses, system boundaries, association lines, arrowheads, and exact Vietnamese
 *     labels at their source PDF coordinates.
 *  2. Local PNG fallback (`word/media/image*.png`) via offscreen Canvas in browsers or
 *     pure-JS vector rasterization in headless/Node environments.
 *
 * 100% browser-only, zero new dependencies, zero external URLs.
 */

import {
  PROVENANCE_METHOD,
  createImageBlock
} from '../../../shared/doc-ir/documentIR.js';

function multiplyTransform(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2, b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2, b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1
  ];
}

function applyTransform([x, y], [a, b, c, d, e, f]) {
  return [a * x + c * y + e, b * x + d * y + f];
}

function clampByte(v) {
  const n = Math.round(v <= 1 && v >= 0 ? v * 255 : v);
  return Math.max(0, Math.min(255, Number.isFinite(n) ? n : 0));
}

function rgbToHex(r, g, b) {
  const h = (n) => clampByte(n).toString(16).padStart(2, '0').toUpperCase();
  return `${h(r)}${h(g)}${h(b)}`;
}

function cmykToHex(c, m, y, k) {
  const r = 1 - Math.min(1, c * (1 - k) + k);
  const g = 1 - Math.min(1, m * (1 - k) + k);
  const b = 1 - Math.min(1, y * (1 - k) + k);
  return rgbToHex(r, g, b);
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Groups raw PDF text items inside a diagram region into clean spatially-located labels
 * with gap-aware Vietnamese glyph joining (eliminating spurious inter-character spaces).
 */
export function groupDiagramLabels(textItems, bbox) {
  const inside = (textItems || []).filter((it) => {
    if (!it.str || it.str.length === 0) return false;
    const cx = it.x + (it.width || 0) / 2;
    const cy = it.topY + (it.height || it.fontSize || 10) / 2;
    return cx >= bbox.x1 - 12 && cx <= bbox.x2 + 12 && cy >= bbox.y1 - 12 && cy <= bbox.y2 + 12;
  });

  inside.sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  const lines = [];
  for (const it of inside) {
    const m = lines.find((l) => Math.abs(l.y - it.baselineY) <= Math.max(3.5, (it.fontSize || 10) * 0.3));
    if (m) m.items.push(it);
    else lines.push({ y: it.baselineY, items: [it] });
  }

  const labels = [];
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    const clusters = [];
    for (const it of line.items) {
      const last = clusters[clusters.length - 1];
      const splitGap = Math.max(14, (it.fontSize || 10) * 1.25);
      if (!last || it.x - last.x2 >= splitGap) {
        clusters.push({
          x1: it.x,
          x2: it.x + (it.width || 0),
          y: line.y,
          topY: it.topY,
          fontSize: it.fontSize || 11,
          fontFamily: it.fontFamily || 'Arial',
          bold: Boolean(it.isBold),
          italic: Boolean(it.isItalic),
          colorHex: it.colorHex || '000000',
          text: it.str
        });
      } else {
        const gap = it.x - last.x2;
        const needsSpace =
          gap > Math.max(1.2, (it.fontSize || 10) * 0.16) &&
          !last.text.endsWith(' ') &&
          !it.str.startsWith(' ');
        last.text += (needsSpace ? ' ' : '') + it.str;
        last.x2 = Math.max(last.x2, it.x + (it.width || 0));
      }
    }
    for (const c of clusters) {
      const cleaned = c.text.replace(/\s+/g, ' ').trim();
      if (cleaned) {
        labels.push({
          text: cleaned,
          x: c.x1,
          x2: c.x2,
          y: c.y,
          topY: c.topY,
          fontSize: c.fontSize,
          fontFamily: c.fontFamily,
          bold: c.bold,
          italic: c.italic,
          colorHex: c.colorHex
        });
      }
    }
  }
  return labels;
}

function isArrayLike(val) {
  return Boolean(val && (Array.isArray(val) || ArrayBuffer.isView(val)));
}

let cachedFontkitFontPromise = null;
async function loadDiagramRasterFont() {
  if (cachedFontkitFontPromise) return cachedFontkitFontPromise;
  cachedFontkitFontPromise = (async () => {
    try {
      const fkMod = await import('@pdf-lib/fontkit');
      const fontkit = fkMod.default || fkMod;
      const { loadVerifiedFontStyle } = await import('../../../shared/fonts/fontAssetManager.js');
      const ttfBytes = await loadVerifiedFontStyle('be-vietnam-pro', 'regular');
      if (ttfBytes && typeof fontkit?.create === 'function') {
        return fontkit.create(ttfBytes);
      }
    } catch {
      // Fallback gracefully if fontkit or TTF unavailable
    }
    return null;
  })();
  return cachedFontkitFontPromise;
}

function flattenSegmentsToPolylines(segments, ox, oy, scale) {
  const polylines = [];
  let cur = [];
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;

  for (const seg of segments) {
    if (seg.op === 'M') {
      if (cur.length >= 2) polylines.push(cur);
      curX = (seg.x - ox) * scale;
      curY = (seg.y - oy) * scale;
      startX = curX;
      startY = curY;
      cur = [[curX, curY]];
    } else if (seg.op === 'L') {
      curX = (seg.x - ox) * scale;
      curY = (seg.y - oy) * scale;
      cur.push([curX, curY]);
    } else if (seg.op === 'C') {
      const x1 = (seg.x1 - ox) * scale, y1 = (seg.y1 - oy) * scale;
      const x2 = (seg.x2 - ox) * scale, y2 = (seg.y2 - oy) * scale;
      const x3 = (seg.x3 - ox) * scale, y3 = (seg.y3 - oy) * scale;
      const steps = 8;
      for (let t = 1; t <= steps; t++) {
        const u = t / steps, inv = 1 - u;
        const nx = inv * inv * inv * curX + 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u * x3;
        const ny = inv * inv * inv * curY + 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u * y3;
        cur.push([nx, ny]);
      }
      curX = x3;
      curY = y3;
    } else if (seg.op === 'Z') {
      cur.push([startX, startY]);
      if (cur.length >= 2) polylines.push(cur);
      cur = [];
      curX = startX;
      curY = startY;
    }
  }
  if (cur.length >= 2) polylines.push(cur);
  return polylines;
}

function scanlineFillPolylines(polylines, width, height, rgba, r, g, b) {
  let minY = height, maxY = -1;
  const edges = [];
  for (const poly of polylines) {
    for (let i = 0; i < poly.length - 1; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[i + 1];
      if (Math.abs(y2 - y1) < 1e-4) continue;
      const loY = Math.min(y1, y2);
      const hiY = Math.max(y1, y2);
      if (hiY < 0 || loY >= height) continue;
      if (loY < minY) minY = loY;
      if (hiY > maxY) maxY = hiY;
      edges.push({ x1, y1, x2, y2, loY, hiY });
    }
  }
  if (edges.length === 0) return;

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));
  const xs = [];

  for (let y = yStart; y <= yEnd; y++) {
    const sy = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (sy >= e.loY && sy < e.hiY) {
        xs.push(e.x1 + ((sy - e.y1) / (e.y2 - e.y1)) * (e.x2 - e.x1));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b2) => a - b2);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xEnd = Math.min(width - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x++) {
        const idx = (y * width + x) * 4;
        rgba[idx] = r; rgba[idx + 1] = g; rgba[idx + 2] = b; rgba[idx + 3] = 255;
      }
    }
  }
}

function rasterizeGlyphLabel(font, lbl, ox, oy, scale, width, height, rgba, r, g, b) {
  if (!font || !lbl.text) return;
  const run = font.layout(lbl.text);
  const fontScaleY = ((lbl.fontSize || 11) * scale) / (font.unitsPerEm || 1000);
  const totalAdvUnits = run.positions.reduce((acc, p) => acc + (p?.xAdvance || 0), 0);
  const targetWidthPx = Math.max(0, ((lbl.x2 || lbl.x) - lbl.x) * scale);
  const measuredWidthPx = totalAdvUnits * fontScaleY;
  // Fit label horizontally to exact PDF text span if substitute font is wider than source font
  const horizScale = targetWidthPx > 4 && measuredWidthPx > targetWidthPx * 1.02
    ? Math.max(0.75, targetWidthPx / measuredWidthPx)
    : 1.0;
  const fontScaleX = fontScaleY * horizScale;
  let penX = (lbl.x - ox) * scale;
  const baseY = (lbl.y - oy) * scale;

  for (let gi = 0; gi < run.glyphs.length; gi++) {
    const glyph = run.glyphs[gi];
    const pos = run.positions[gi] || { xAdvance: 0, xOffset: 0, yOffset: 0 };
    const cmds = glyph.path?.commands || [];
    if (cmds.length > 0) {
      const gxOff = penX + (pos.xOffset || 0) * fontScaleX;
      const gyOff = baseY - (pos.yOffset || 0) * fontScaleY;
      const polylines = [];
      let cur = [];
      let cx = gxOff, cy = gyOff, sx = gxOff, sy = gyOff;

      for (const cmd of cmds) {
        const a = cmd.args || [];
        if (cmd.command === 'moveTo') {
          if (cur.length >= 2) polylines.push(cur);
          cx = gxOff + a[0] * fontScaleX;
          cy = gyOff - a[1] * fontScaleY;
          sx = cx; sy = cy;
          cur = [[cx, cy]];
        } else if (cmd.command === 'lineTo') {
          cx = gxOff + a[0] * fontScaleX;
          cy = gyOff - a[1] * fontScaleY;
          cur.push([cx, cy]);
        } else if (cmd.command === 'quadraticCurveTo') {
          const x1 = gxOff + a[0] * fontScaleX, y1 = gyOff - a[1] * fontScaleY;
          const x2 = gxOff + a[2] * fontScaleX, y2 = gyOff - a[3] * fontScaleY;
          for (let t = 1; t <= 6; t++) {
            const u = t / 6, inv = 1 - u;
            cur.push([
              inv * inv * cx + 2 * inv * u * x1 + u * u * x2,
              inv * inv * cy + 2 * inv * u * y1 + u * u * y2
            ]);
          }
          cx = x2; cy = y2;
        } else if (cmd.command === 'bezierCurveTo') {
          const x1 = gxOff + a[0] * fontScaleX, y1 = gyOff - a[1] * fontScaleY;
          const x2 = gxOff + a[2] * fontScaleX, y2 = gyOff - a[3] * fontScaleY;
          const x3 = gxOff + a[4] * fontScaleX, y3 = gyOff - a[5] * fontScaleY;
          for (let t = 1; t <= 6; t++) {
            const u = t / 6, inv = 1 - u;
            cur.push([
              inv * inv * inv * cx + 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u * x3,
              inv * inv * inv * cy + 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u * y3
            ]);
          }
          cx = x3; cy = y3;
        } else if (cmd.command === 'closePath') {
          cur.push([sx, sy]);
          if (cur.length >= 2) polylines.push(cur);
          cur = [];
          cx = sx; cy = sy;
        }
      }
      if (cur.length >= 2) polylines.push(cur);
      if (polylines.length > 0) {
        scanlineFillPolylines(polylines, width, height, rgba, r, g, b);
      }
    }
    penX += (pos.xAdvance || 0) * fontScaleX;
  }
}

/**
 * Pure-JS complete vector + Vietnamese text PNG fallback rasterizer for headless/Node
 * environments. Renders filled shapes, strokes, and Be Vietnam Pro TrueType glyph outlines
 * at crisp print-ready resolution so the PNG fallback independently reproduces the full diagram.
 */
async function rasterizePathsToPngFallback(paths, labels, bbox, encodePngFn) {
  const maxDim = 1400;
  const wPt = Math.max(1, bbox.x2 - bbox.x1);
  const hPt = Math.max(1, bbox.y2 - bbox.y1);
  const scale = Math.min(2.0, maxDim / Math.max(wPt, hPt));
  const width = Math.max(16, Math.round(wPt * scale));
  const height = Math.max(16, Math.round(hPt * scale));
  const rgba = new Uint8Array(width * height * 4);
  rgba.fill(255); // solid white background

  const parseHex = (hex) => {
    const clean = (hex || '000000').replace(/^#/, '');
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0
    ];
  };

  const plotDisk = (px, py, radius, r, g, b) => {
    const ix = Math.round(px);
    const iy = Math.round(py);
    const rad = Math.max(0, Math.round(radius));
    for (let dy = -rad; dy <= rad; dy++) {
      const yy = iy + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -rad; dx <= rad; dx++) {
        if (rad > 0 && dx * dx + dy * dy > rad * rad + 0.5) continue;
        const xx = ix + dx;
        if (xx < 0 || xx >= width) continue;
        const idx = (yy * width + xx) * 4;
        rgba[idx] = r; rgba[idx + 1] = g; rgba[idx + 2] = b; rgba[idx + 3] = 255;
      }
    }
  };

  const drawLine = (x0, y0, x1, y1, radius, r, g, b) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let s = 0; s <= steps; s++) {
      plotDisk(x0 + (dx * s) / steps, y0 + (dy * s) / steps, radius, r, g, b);
    }
  };

  // 1. Render all painted vector paths in exact PDF drawing order
  for (const p of paths) {
    const polylines = flattenSegmentsToPolylines(p.segments, bbox.x1, bbox.y1, scale);
    if (polylines.length === 0) continue;

    if (p.doFill && (p.fillOpacity ?? 1) > 0.01) {
      const [fr, fg, fb] = parseHex(p.fillHex || '000000');
      scanlineFillPolylines(polylines, width, height, rgba, fr, fg, fb);
    }
    if (p.doStroke && (p.strokeOpacity ?? 1) > 0.01) {
      const [sr, sg, sb] = parseHex(p.strokeHex || '000000');
      const radius = Math.max(0, ((p.lineWidth || 1) * scale - 1) / 2);
      for (const poly of polylines) {
        for (let i = 0; i < poly.length - 1; i++) {
          drawLine(poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1], radius, sr, sg, sb);
        }
      }
    }
  }

async function deflateZlibBytes(raw) {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      writer.write(raw);
      writer.close();
      const chunks = [];
      const reader = cs.readable.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      const total = chunks.reduce((s, c) => s + c.byteLength, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { out.set(c, off); off += c.byteLength; }
      return out;
    } catch {
      // fall through
    }
  }
  try {
    const zlibMod = await import('node:zlib');
    const buf = zlibMod.deflateSync(raw, { level: 6 });
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch {
    return null;
  }
}

const PNG_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function pngChunk(type, data) {
  const len = data.length;
  const out = new Uint8Array(12 + len);
  const view = new DataView(out.buffer);
  view.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + len; i++) c = PNG_CRC_TABLE[(c ^ out[i]) & 0xff] ^ (c >>> 8);
  view.setUint32(8 + len, (c ^ 0xffffffff) >>> 0, false);
  return out;
}

async function encodeCompressedRgbaPng(width, height, rgba, fallbackEncodeFn) {
  const rowBytes = width * 4;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    raw[dstRow] = 0;
    raw.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), dstRow + 1);
  }
  const compressed = await deflateZlibBytes(raw);
  if (!compressed) return fallbackEncodeFn(width, height, rgba, 3);

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const cIhdr = pngChunk('IHDR', ihdr);
  const cIdat = pngChunk('IDAT', compressed);
  const cIend = pngChunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let off = 0;
  out.set(sig, off); off += sig.length;
  out.set(cIhdr, off); off += cIhdr.length;
  out.set(cIdat, off); off += cIdat.length;
  out.set(cIend, off);
  return out;
}

  // 2. Render all Vietnamese diagram labels using bundled Be Vietnam Pro TrueType outlines
  const font = await loadDiagramRasterFont();
  if (font && Array.isArray(labels)) {
    for (const lbl of labels) {
      const [tr, tg, tb] = parseHex(lbl.colorHex || '000000');
      rasterizeGlyphLabel(font, lbl, bbox.x1, bbox.y1, scale, width, height, rgba, tr, tg, tb);
    }
  }

  return encodeCompressedRgbaPng(width, height, rgba, encodePngFn);
}

/**
 * Browser high-DPI offscreen canvas fallback (crops rendered PDF page to exact diagram bbox).
 */
async function renderBrowserCanvasPngFallback(page, viewport, bbox) {
  if (typeof document === 'undefined' || typeof page.render !== 'function') return null;
  try {
    const scale = 2.0;
    const renderVp = page.getViewport({ scale, rotation: viewport.rotation || 0 });
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.max(1, Math.round(renderVp.width));
    fullCanvas.height = Math.max(1, Math.round(renderVp.height));
    const ctx = fullCanvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;

    const sx = Math.max(0, Math.floor(bbox.x1 * scale));
    const sy = Math.max(0, Math.floor(bbox.y1 * scale));
    const sw = Math.max(1, Math.min(fullCanvas.width - sx, Math.ceil((bbox.x2 - bbox.x1) * scale)));
    const sh = Math.max(1, Math.min(fullCanvas.height - sy, Math.ceil((bbox.y2 - bbox.y1) * scale)));

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    cropCanvas.getContext('2d').drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    const blob = await new Promise((resolve) => cropCanvas.toBlob(resolve, 'image/png'));
    fullCanvas.width = 0; fullCanvas.height = 0;
    cropCanvas.width = 0; cropCanvas.height = 0;
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/**
 * Serializes captured vector paths and positioned Vietnamese labels into a standalone
 * UTF-8 SVG document with exact PDF coordinates and aspect ratio.
 */
function buildDiagramSvg(paths, labels, bbox) {
  const width = fmt(Math.max(1, bbox.x2 - bbox.x1));
  const height = fmt(Math.max(1, bbox.y2 - bbox.y1));
  const ox = bbox.x1;
  const oy = bbox.y1;

  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#FFFFFF"/>`
  ];

  for (const p of paths) {
    const dParts = [];
    for (const seg of p.segments) {
      if (seg.op === 'M') dParts.push(`M${fmt(seg.x - ox)} ${fmt(seg.y - oy)}`);
      else if (seg.op === 'L') dParts.push(`L${fmt(seg.x - ox)} ${fmt(seg.y - oy)}`);
      else if (seg.op === 'C') {
        dParts.push(`C${fmt(seg.x1 - ox)} ${fmt(seg.y1 - oy)} ${fmt(seg.x2 - ox)} ${fmt(seg.y2 - oy)} ${fmt(seg.x3 - ox)} ${fmt(seg.y3 - oy)}`);
      } else if (seg.op === 'Z') dParts.push('Z');
    }
    if (dParts.length === 0) continue;
    const fillAttr = p.doFill ? `#${p.fillHex || '000000'}` : 'none';
    const strokeAttr = p.doStroke ? `#${p.strokeHex || '000000'}` : 'none';
    const swAttr = p.doStroke ? ` stroke-width="${fmt(Math.max(0.5, p.lineWidth || 1))}"` : '';
    const frAttr = p.evenOdd ? ' fill-rule="evenodd"' : '';
    svgParts.push(`<path d="${dParts.join(' ')}" fill="${fillAttr}" stroke="${strokeAttr}"${swAttr}${frAttr} stroke-linecap="round" stroke-linejoin="round"/>`);
  }

  for (const lbl of labels) {
    const tx = fmt(lbl.x - ox);
    const ty = fmt(lbl.y - oy);
    const fs = fmt(Math.max(6, lbl.fontSize || 11));
    const fw = lbl.bold ? ' font-weight="bold"' : '';
    const fi = lbl.italic ? ' font-style="italic"' : '';
    const fill = `#${lbl.colorHex || '000000'}`;
    svgParts.push(
      `<text x="${tx}" y="${ty}" font-family="Arial, Helvetica, sans-serif" font-size="${fs}" fill="${fill}"${fw}${fi}>${escapeXml(lbl.text)}</text>`
    );
  }

  svgParts.push('</svg>');
  const svgString = svgParts.join('\n');
  return new TextEncoder().encode(svgString);
}

/**
 * Extracts a vector diagram block from a PDF page when the page contains a genuine
 * non-tabular vector diagram (UML use-case, flowchart, architecture illustration).
 *
 * @returns {Promise<{ diagramBlock: Object, diagramBbox: Object } | null>}
 */
export async function extractDiagramBlockIfPresent({
  page,
  viewport,
  opList,
  OPS,
  textItems,
  pageNumber,
  encodePngFn
}) {
  if (!opList || !Array.isArray(opList.fnArray)) return null;
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;
  const fnArray = opList.fnArray;
  const argsArray = opList.argsArray;

  let ctm = [1, 0, 0, 1, 0, 0];
  const stateStack = [];
  let fillHex = '000000';
  let strokeHex = '000000';
  let fillOpacity = 1.0;
  let strokeOpacity = 1.0;
  let lineWidth = 1.0;
  let pendingSegments = [];
  let pendingBbox = null;

  const paintedPaths = [];
  let curveCount = 0;
  let lineCount = 0;
  let diagonalLineCount = 0;
  let rectCount = 0;

  const expandBbox = (box, x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return box;
    if (!box) return { x1: x, y1: y, x2: x, y2: y };
    return {
      x1: Math.min(box.x1, x),
      y1: Math.min(box.y1, y),
      x2: Math.max(box.x2, x),
      y2: Math.max(box.y2, y)
    };
  };

  const toVp = (pt) => {
    const t = applyTransform(pt, ctm);
    return viewport.convertToViewportPoint(t[0], t[1]);
  };

  const commitPath = (doFill, doStroke, evenOdd = false) => {
    if (pendingSegments.length === 0 || !pendingBbox) {
      pendingSegments = [];
      pendingBbox = null;
      return;
    }
    const effFill = doFill && fillOpacity > 0.01;
    const effStroke = doStroke && strokeOpacity > 0.01;
    const w = pendingBbox.x2 - pendingBbox.x1;
    const h = pendingBbox.y2 - pendingBbox.y1;
    // Skip full-page white background fill rectangles (we emit an explicit clean white SVG background)
    const isFullPageBg = effFill && !effStroke && fillHex === 'FFFFFF' && w >= pageWidth * 0.92 && h >= pageHeight * 0.92;
    if ((effFill || effStroke) && !isFullPageBg && (w >= 0.5 || h >= 0.5)) {
      const scaleFactor = Math.max(0.5, Math.hypot(ctm[0], ctm[1]));
      paintedPaths.push({
        segments: pendingSegments,
        bbox: pendingBbox,
        doFill: effFill,
        doStroke: effStroke,
        evenOdd,
        fillHex,
        strokeHex,
        fillOpacity,
        strokeOpacity,
        lineWidth: Math.min(6, Math.max(0.5, lineWidth * scaleFactor))
      });
    }
    pendingSegments = [];
    pendingBbox = null;
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === OPS.save) {
      stateStack.push({ ctm: [...ctm], fillHex, strokeHex, fillOpacity, strokeOpacity, lineWidth });
    } else if (fn === OPS.restore) {
      if (stateStack.length > 0) {
        const prev = stateStack.pop();
        ctm = prev.ctm;
        fillHex = prev.fillHex;
        strokeHex = prev.strokeHex;
        fillOpacity = prev.fillOpacity;
        strokeOpacity = prev.strokeOpacity;
        lineWidth = prev.lineWidth;
      }
    } else if (fn === OPS.transform && isArrayLike(args) && args.length >= 6) {
      ctm = multiplyTransform(ctm, args);
    } else if (fn === OPS.setFillRGBColor && isArrayLike(args) && args.length >= 3) {
      fillHex = rgbToHex(args[0], args[1], args[2]);
    } else if (fn === OPS.setFillGray && isArrayLike(args) && args.length >= 1) {
      fillHex = rgbToHex(args[0], args[0], args[0]);
    } else if (fn === OPS.setFillCMYKColor && isArrayLike(args) && args.length >= 4) {
      fillHex = cmykToHex(args[0], args[1], args[2], args[3]);
    } else if (fn === OPS.setStrokeRGBColor && isArrayLike(args) && args.length >= 3) {
      strokeHex = rgbToHex(args[0], args[1], args[2]);
    } else if (fn === OPS.setStrokeGray && isArrayLike(args) && args.length >= 1) {
      strokeHex = rgbToHex(args[0], args[0], args[0]);
    } else if (fn === OPS.setLineWidth && isArrayLike(args) && args.length >= 1) {
      lineWidth = Number(args[0]) || 1.0;
    } else if (fn === OPS.setGState && isArrayLike(args) && Array.isArray(args[0])) {
      for (const entry of args[0]) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [k, v] = entry;
        if (k === 'ca' && Number.isFinite(v)) fillOpacity = v;
        else if (k === 'CA' && Number.isFinite(v)) strokeOpacity = v;
        else if (k === 'LW' && Number.isFinite(v)) lineWidth = v;
      }
    } else if (fn === OPS.constructPath && isArrayLike(args) && args.length >= 2) {
      const subOps = args[0] || [];
      const coords = args[1] || [];
      let cIdx = 0;
      let curRaw = [0, 0];
      pendingSegments = [];
      pendingBbox = null;

      for (let s = 0; s < subOps.length; s++) {
        const subOp = subOps[s];
        if (subOp === OPS.moveTo) {
          curRaw = [coords[cIdx++], coords[cIdx++]];
          const [vx, vy] = toVp(curRaw);
          pendingSegments.push({ op: 'M', x: vx, y: vy });
          pendingBbox = expandBbox(pendingBbox, vx, vy);
        } else if (subOp === OPS.lineTo) {
          const prevVp = toVp(curRaw);
          curRaw = [coords[cIdx++], coords[cIdx++]];
          const [vx, vy] = toVp(curRaw);
          pendingSegments.push({ op: 'L', x: vx, y: vy });
          pendingBbox = expandBbox(pendingBbox, vx, vy);
          lineCount++;
          if (Math.abs(vx - prevVp[0]) > 2.5 && Math.abs(vy - prevVp[1]) > 2.5) diagonalLineCount++;
        } else if (subOp === OPS.curveTo) {
          const [x1, y1] = toVp([coords[cIdx++], coords[cIdx++]]);
          const [x2, y2] = toVp([coords[cIdx++], coords[cIdx++]]);
          curRaw = [coords[cIdx++], coords[cIdx++]];
          const [x3, y3] = toVp(curRaw);
          pendingSegments.push({ op: 'C', x1, y1, x2, y2, x3, y3 });
          pendingBbox = expandBbox(pendingBbox, x1, y1);
          pendingBbox = expandBbox(pendingBbox, x2, y2);
          pendingBbox = expandBbox(pendingBbox, x3, y3);
          curveCount++;
        } else if (subOp === OPS.curveTo2) {
          const [x1, y1] = toVp(curRaw);
          const [x2, y2] = toVp([coords[cIdx++], coords[cIdx++]]);
          curRaw = [coords[cIdx++], coords[cIdx++]];
          const [x3, y3] = toVp(curRaw);
          pendingSegments.push({ op: 'C', x1, y1, x2, y2, x3, y3 });
          pendingBbox = expandBbox(pendingBbox, x2, y2);
          pendingBbox = expandBbox(pendingBbox, x3, y3);
          curveCount++;
        } else if (subOp === OPS.curveTo3) {
          const [x1, y1] = toVp([coords[cIdx++], coords[cIdx++]]);
          curRaw = [coords[cIdx++], coords[cIdx++]];
          const [x3, y3] = toVp(curRaw);
          pendingSegments.push({ op: 'C', x1, y1, x2: x3, y2: y3, x3, y3 });
          pendingBbox = expandBbox(pendingBbox, x1, y1);
          pendingBbox = expandBbox(pendingBbox, x3, y3);
          curveCount++;
        } else if (subOp === OPS.rectangle) {
          const rx = coords[cIdx++], ry = coords[cIdx++], rw = coords[cIdx++], rh = coords[cIdx++];
          const [x1, y1] = toVp([rx, ry]);
          const [x2, y2] = toVp([rx + rw, ry]);
          const [x3, y3] = toVp([rx + rw, ry + rh]);
          const [x4, y4] = toVp([rx, ry + rh]);
          pendingSegments.push(
            { op: 'M', x: x1, y: y1 },
            { op: 'L', x: x2, y: y2 },
            { op: 'L', x: x3, y: y3 },
            { op: 'L', x: x4, y: y4 },
            { op: 'Z' }
          );
          pendingBbox = expandBbox(pendingBbox, x1, y1);
          pendingBbox = expandBbox(pendingBbox, x3, y3);
          rectCount++;
        } else if (subOp === OPS.closePath) {
          pendingSegments.push({ op: 'Z' });
        }
      }
    } else if (fn === OPS.stroke || fn === OPS.closeStroke) {
      commitPath(false, true, false);
    } else if (fn === OPS.fill) {
      commitPath(true, false, false);
    } else if (fn === OPS.eoFill) {
      commitPath(true, false, true);
    } else if (fn === OPS.fillStroke || fn === OPS.closeFillStroke) {
      commitPath(true, true, false);
    } else if (fn === OPS.eoFillStroke || fn === OPS.closeEOFillStroke) {
      commitPath(true, true, true);
    } else if (fn === OPS.clip || fn === OPS.eoClip || fn === OPS.endPath) {
      pendingSegments = [];
      pendingBbox = null;
    }
  }

  // Conservative diagram threshold: requires significant painted vector graphics with curves or diagonals
  const isDiagram = paintedPaths.length >= 15 && (curveCount >= 12 || diagonalLineCount >= 8);
  if (!isDiagram) return null;

  // Compute unified diagram bounding box across all painted vector paths
  let diagBox = null;
  for (const p of paintedPaths) {
    diagBox = expandBbox(diagBox, p.bbox.x1, p.bbox.y1);
    diagBox = expandBbox(diagBox, p.bbox.x2, p.bbox.y2);
  }
  if (!diagBox || (diagBox.x2 - diagBox.x1) < 80 || (diagBox.y2 - diagBox.y1) < 80) {
    return null;
  }

  // Include spatially associated diagram text labels (e.g. actor names just beneath stick figures)
  const expandedForLabels = {
    x1: Math.max(0, diagBox.x1 - 32),
    y1: Math.max(0, diagBox.y1 - 24),
    x2: Math.min(pageWidth, diagBox.x2 + 32),
    y2: Math.min(pageHeight, diagBox.y2 + 36)
  };
  const labels = groupDiagramLabels(textItems, expandedForLabels);

  for (const lbl of labels) {
    diagBox = expandBbox(diagBox, lbl.x, lbl.topY);
    diagBox = expandBbox(diagBox, lbl.x2, lbl.y + 4);
  }

  // Add clean 8pt padding clamped to page bounds
  const finalBbox = {
    x1: Math.max(0, diagBox.x1 - 8),
    y1: Math.max(0, diagBox.y1 - 8),
    x2: Math.min(pageWidth, diagBox.x2 + 8),
    y2: Math.min(pageHeight, diagBox.y2 + 8)
  };

  const svgBytes = buildDiagramSvg(paintedPaths, labels, finalBbox);
  const pngFallback =
    (await renderBrowserCanvasPngFallback(page, viewport, finalBbox)) ||
    (await rasterizePathsToPngFallback(paintedPaths, labels, finalBbox, encodePngFn));

  const widthPt = finalBbox.x2 - finalBbox.x1;
  const heightPt = finalBbox.y2 - finalBbox.y1;

  const diagramBlock = createImageBlock({
    id: `page_${pageNumber}_diagram_1`,
    mimeType: 'image/svg+xml',
    bytes: pngFallback,
    svgBytes,
    widthPt,
    heightPt,
    placement: 'inline',
    bboxPt: finalBbox,
    altText: labels.length > 0 ? `Diagram: ${labels[0].text}` : `Vector Diagram (Page ${pageNumber})`,
    isRasterizedVectorRegion: false,
    diagramMeta: {
      kind: 'vector_diagram',
      pageNumber,
      pathCount: paintedPaths.length,
      curveCount,
      lineCount,
      diagonalLineCount,
      rectCount,
      labelCount: labels.length,
      labels: labels.map((l) => ({ text: l.text, x: fmt(l.x), y: fmt(l.y), fontSize: fmt(l.fontSize) }))
    },
    provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: 0.95 }
  });

  return { diagramBlock, diagramBbox: finalBbox };
}
