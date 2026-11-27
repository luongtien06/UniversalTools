/**
 * Universal Tools - Rich PDF Extractor for F1 (PDF -> Word) — Gate 3A
 *
 * Separates deterministic PDF extraction (viewport geometry, text runs, colors,
 * vector ruling lines, filled rectangles, raster XObject images) from heuristic
 * layout reconstruction (tables with merged cells/borders/shading, multi-column
 * reading order, alignment, lists, headings, and cross-page headers/footers).
 */

import { getPdfjs } from '../../pdf/pdfEngine.js';
import {
  normalizeUnicode,
  groupIntoVisualLines,
  reorderMultiColumnLines
} from './pdfTextExtractor.js';
import { detectTablesOnPage } from '../excel/tableDetectionEngine.js';
import { reconstructTableGrid } from '../excel/tableStructureAnalyzer.js';
import { extractDiagramBlockIfPresent } from './pdfDiagramExtractor.js';
import {
  PROVENANCE_METHOD,
  normalizeFontFamily,
  createPageIR,
  createParagraphBlock,
  createTableBlock,
  createImageBlock
} from '../../../shared/doc-ir/documentIR.js';

const MAX_OPS_PER_PAGE = 500000;
const MAX_IMAGES_PER_PAGE = 20;

function multiplyTransform(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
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
  const toHex = (n) => clampByte(n).toString(16).padStart(2, '0').toUpperCase();
  return `${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function cmykToHex(c, m, y, k) {
  const r = 1 - Math.min(1, c * (1 - k) + k);
  const g = 1 - Math.min(1, m * (1 - k) + k);
  const b = 1 - Math.min(1, y * (1 - k) + k);
  return rgbToHex(r, g, b);
}

function calculateMedian(numbers) {
  if (!numbers || numbers.length === 0) return 11.0;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clusterCoordinatesExact(values, tolerance = 3.5) {
  if (!values || values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const lastCluster = clusters[clusters.length - 1];
    const mean = lastCluster.reduce((s, v) => s + v, 0) / lastCluster.length;
    if (Math.abs(cur - mean) <= tolerance) {
      lastCluster.push(cur);
    } else {
      clusters.push([cur]);
    }
  }
  return clusters.map((c) => c.reduce((s, v) => s + v, 0) / c.length);
}

function joinCellItemsGapAware(items) {
  if (!items || items.length === 0) return '';
  const visible = items.filter((it) => it.str && it.str.length > 0);
  if (visible.length === 0) return '';
  let out = '';
  let prev = null;
  for (const it of visible) {
    const str = it.str;
    if (!prev) {
      out = str;
    } else {
      const sameLine = Math.abs((it.topY ?? it.y ?? 0) - (prev.topY ?? prev.y ?? 0)) <= 3.5;
      if (sameLine) {
        const gap = (it.x ?? 0) - ((prev.x ?? 0) + (prev.width || 0));
        const needsSpace = gap > Math.max(1.2, (it.fontSize || 10) * 0.16) && !out.endsWith(' ') && !str.startsWith(' ');
        out += needsSpace ? ` ${str}` : str;
      } else {
        const needsSpace = !out.endsWith(' ') && !str.startsWith(' ');
        out += needsSpace ? ` ${str}` : str;
      }
    }
    prev = it;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function buildCellRunsGapAware(items, fallbackText) {
  const visible = (items || []).filter((it) => it.str && it.str.length > 0);
  if (visible.length === 0) {
    return [{ text: fallbackText || '', fontFamily: 'Calibri', fontSizePt: 10, bold: false, italic: false, underline: false, colorHex: null }];
  }
  const runs = [];
  let prev = null;
  for (const it of visible) {
    let text = it.str;
    if (prev) {
      const sameLine = Math.abs((it.topY ?? it.y ?? 0) - (prev.topY ?? prev.y ?? 0)) <= 3.5;
      const prevText = runs[runs.length - 1]?.text || '';
      if (sameLine) {
        const gap = (it.x ?? 0) - ((prev.x ?? 0) + (prev.width || 0));
        if (gap > Math.max(1.2, (it.fontSize || 10) * 0.16) && !prevText.endsWith(' ') && !text.startsWith(' ')) {
          text = ' ' + text;
        }
      } else if (!prevText.endsWith(' ') && !text.startsWith(' ')) {
        text = ' ' + text;
      }
    }
    runs.push({
      text,
      fontFamily: it.fontFamily || 'Calibri',
      fontSizePt: it.fontSize || 10,
      bold: Boolean(it.isBold),
      italic: Boolean(it.isItalic),
      underline: Boolean(it.isUnderlined),
      colorHex: it.colorHex || null
    });
    prev = it;
  }
  return runs;
}

/**
 * Document-layout-aware vector grid reconstructor for F1 (PDF -> Word).
 * Reconstructs exact physical column/row dividers and vector-evidence-driven merges
 * directly from stroked PDF ruling lines, rejecting diagrams (UML/flowcharts with
 * heavy diagonal/curved vector art and sparse orthogonal grid intersections).
 */
function reconstructVectorGridForWord(horizontalLines, verticalLines, textItems, pageNumber, nonAxisVectorCount = 0) {
  const hSegs = (horizontalLines || []).filter((l) => l.length >= 12.0);
  const vSegs = (verticalLines || []).filter((l) => l.length >= 10.0);
  if (hSegs.length < 2 || vSegs.length < 2) return null;

  // Reject diagram/flowchart pages dominated by diagonal arrows/curves
  if (nonAxisVectorCount > (hSegs.length + vSegs.length) * 1.5) {
    return null;
  }

  const colDividers = clusterCoordinatesExact(vSegs.map((v) => v.x), 3.5);
  const rowDividers = clusterCoordinatesExact(hSegs.map((h) => h.y), 3.5);
  if (colDividers.length < 3 || rowDividers.length < 2) return null;

  const minX = colDividers[0];
  const maxX = colDividers[colDividers.length - 1];
  const minY = rowDividers[0];
  const maxY = rowDividers[rowDividers.length - 1];
  const tableWidth = maxX - minX;
  if (tableWidth < 40 || maxY - minY < 12) return null;

  // Verify genuine orthogonal table grid structure (at least 6 H/V intersections and >=2 wide horizontal rules)
  const wideHRows = rowDividers.filter((ry) => {
    const cov = hSegs
      .filter((h) => Math.abs(h.y - ry) <= 4.0)
      .reduce((acc, h) => acc + Math.max(0, Math.min(h.x2, maxX) - Math.max(h.x1, minX)), 0);
    return cov >= tableWidth * 0.5;
  });
  if (wideHRows.length < 2) return null;

  let intersections = 0;
  for (const ry of rowDividers) {
    for (const cx of colDividers) {
      const hasH = hSegs.some((h) => Math.abs(h.y - ry) <= 4.0 && h.x1 <= cx + 4.0 && h.x2 >= cx - 4.0);
      const hasV = vSegs.some((v) => Math.abs(v.x - cx) <= 4.0 && v.y1 <= ry + 4.0 && v.y2 >= ry - 4.0);
      if (hasH && hasV) intersections++;
    }
  }
  if (intersections < 6) return null;

  const numCols = colDividers.length - 1;
  const numRows = rowDividers.length - 1;

  // Collect text items inside table bbox (with small 4pt tolerance)
  const tableItems = textItems.filter((it) => {
    const cx = it.x + (it.width || 0) / 2;
    const cy = it.topY + (it.height || it.fontSize || 10) / 2;
    return cx >= minX - 4.0 && cx <= maxX + 4.0 && cy >= minY - 4.0 && cy <= maxY + 4.0;
  });
  if (tableItems.length === 0) return null;

  const grid = Array.from({ length: numRows }, (_, r) =>
    Array.from({ length: numCols }, (_, c) => ({
      row: r,
      col: c,
      text: '',
      items: [],
      colSpan: 1,
      rowSpan: 1,
      isMergedTarget: false,
      isHorizontalMergeCont: false,
      isVerticalMergeCont: false
    }))
  );

  // Assign each text item to its exact physical (row, col) cell
  for (const item of tableItems) {
    const cx = item.x + (item.width || 0) / 2;
    const cy = item.topY + (item.height || item.fontSize || 10) / 2;

    let rIdx = -1;
    for (let r = 0; r < numRows; r++) {
      if (cy >= rowDividers[r] - 2.5 && cy <= rowDividers[r + 1] + 2.5) {
        rIdx = r;
        break;
      }
    }
    if (rIdx === -1) {
      let bestDist = Infinity;
      for (let r = 0; r < numRows; r++) {
        const d = Math.abs(cy - (rowDividers[r] + rowDividers[r + 1]) / 2);
        if (d < bestDist) { bestDist = d; rIdx = r; }
      }
    }

    // Use item left edge + small inset when item is wide (e.g. banner text spanning cols)
    let cIdx = -1;
    const probeX = (item.width || 0) > (colDividers[1] - colDividers[0]) * 1.5 ? item.x + 2.0 : cx;
    for (let c = 0; c < numCols; c++) {
      if (probeX >= colDividers[c] - 2.5 && probeX <= colDividers[c + 1] + 2.5) {
        cIdx = c;
        break;
      }
    }
    if (cIdx === -1) {
      let bestDist = Infinity;
      for (let c = 0; c < numCols; c++) {
        const d = Math.abs(probeX - (colDividers[c] + colDividers[c + 1]) / 2);
        if (d < bestDist) { bestDist = d; cIdx = c; }
      }
    }

    if (rIdx >= 0 && rIdx < numRows && cIdx >= 0 && cIdx < numCols) {
      grid[rIdx][cIdx].items.push(item);
    }
  }

  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = grid[r][c];
      if (cell.items.length > 0) {
        cell.items.sort((a, b) => (Math.abs(a.topY - b.topY) <= 3.5 ? a.x - b.x : a.topY - b.topY));
        cell.text = joinCellItemsGapAware(cell.items);
      }
    }
  }

  // Helper: check if a stroked vertical divider exists between col c-1 and col c on row r
  const hasVerticalDivider = (xPos, yTop, yBot) => {
    const rowH = Math.max(1, yBot - yTop);
    return vSegs.some((vl) => {
      if (Math.abs(vl.x - xPos) > 4.0) return false;
      const overlap = Math.min(vl.y2, yBot) - Math.max(vl.y1, yTop);
      return overlap >= Math.min(6.0, rowH * 0.45);
    });
  };

  // Helper: check if a stroked horizontal divider exists between row r-1 and row r across col c
  const hasHorizontalDivider = (yPos, xLeft, xRight) => {
    const colW = Math.max(1, xRight - xLeft);
    return hSegs.some((hl) => {
      if (Math.abs(hl.y - yPos) > 4.0) return false;
      const overlap = Math.min(hl.x2, xRight) - Math.max(hl.x1, xLeft);
      return overlap >= Math.min(8.0, colW * 0.45);
    });
  };

  const merges = [];

  // 1. Vector-evidence-driven horizontal merges (colSpan):
  // Merge across missing internal vertical dividers ONLY when:
  //  - Full-width banner row (zero internal vertical dividers & <= 1 populated cell, e.g. semester banner)
  //  - OR cell text physically penetrates past the missing vertical divider into empty neighbor(s)
  for (let r = 0; r < numRows; r++) {
    const yTop = rowDividers[r];
    const yBot = rowDividers[r + 1];

    let internalVCount = 0;
    for (let c = 1; c < numCols; c++) {
      if (hasVerticalDivider(colDividers[c], yTop, yBot)) internalVCount++;
    }
    const populatedCols = [];
    for (let c = 0; c < numCols; c++) {
      if (grid[r][c].items.length > 0) populatedCols.push(c);
    }

    // Full-width single-cell banner row (e.g. "Học Kỳ 1 - Năm Học 24 - 25")
    if (internalVCount === 0 && populatedCols.length === 1 && hasHorizontalDivider(yTop, minX, maxX) && hasHorizontalDivider(yBot, minX, maxX)) {
      const sourceCol = populatedCols[0];
      if (sourceCol !== 0) {
        grid[r][0].items = grid[r][sourceCol].items;
        grid[r][0].text = grid[r][sourceCol].text;
        grid[r][sourceCol].items = [];
        grid[r][sourceCol].text = '';
      }
      grid[r][0].colSpan = numCols;
      for (let c = 1; c < numCols; c++) {
        grid[r][c].isMergedTarget = true;
        grid[r][c].isHorizontalMergeCont = true;
      }
      merges.push({ s: { r, c: 0 }, e: { r, c: numCols - 1 } });
      continue;
    }

    // Partial horizontal merges where internal vertical divider is absent and visible text crosses boundary
    for (let c = 0; c < numCols; c++) {
      const cell = grid[r][c];
      const visItems = cell.items.filter((it) => it.str && it.str.trim().length > 0);
      if (cell.isMergedTarget || visItems.length === 0) continue;
      const maxTextX = Math.max(...visItems.map((it) => it.x + (it.width || 0)));
      let span = 1;
      while (
        c + span < numCols &&
        !grid[r][c + span].isMergedTarget &&
        grid[r][c + span].items.filter((it) => it.str && it.str.trim().length > 0).length === 0 &&
        !hasVerticalDivider(colDividers[c + span], yTop, yBot) &&
        maxTextX > colDividers[c + span] + 4.0
      ) {
        grid[r][c + span].isMergedTarget = true;
        grid[r][c + span].isHorizontalMergeCont = true;
        span++;
      }
      if (span > 1) {
        cell.colSpan = span;
        merges.push({ s: { r, c }, e: { r, c: c + span - 1 } });
      }
    }
  }

  // 2. Vector-evidence-driven vertical merges (rowSpan):
  // ONLY merge vertically when the horizontal divider between row r+span-1 and r+span is ABSENT
  // AND the vertical boundary of the cell continues unbroken across that row boundary.
  // Empty data cells with a horizontal border above them are NEVER merged vertically!
  for (let c = 0; c < numCols; c++) {
    const xLeft = colDividers[c];
    const xRight = colDividers[c + 1];
    for (let r = 0; r < numRows; r++) {
      const cell = grid[r][c];
      if (cell.isMergedTarget || cell.colSpan > 1) continue;
      let span = 1;
      while (
        r + span < numRows &&
        !grid[r + span][c].isMergedTarget &&
        grid[r + span][c].colSpan === 1 &&
        grid[r + span][c].items.length === 0 &&
        !hasHorizontalDivider(rowDividers[r + span], xLeft, xRight) &&
        (hasVerticalDivider(xLeft, rowDividers[r + span], rowDividers[r + span + 1]) ||
          hasVerticalDivider(xRight, rowDividers[r + span], rowDividers[r + span + 1]))
      ) {
        grid[r + span][c].isMergedTarget = true;
        grid[r + span][c].isVerticalMergeCont = true;
        span++;
      }
      if (span > 1) {
        cell.rowSpan = span;
        merges.push({ s: { r, c }, e: { r: r + span - 1, c } });
      }
    }
  }

  return {
    desc: {
      id: `page_${pageNumber}_table_1`,
      pageNumber,
      type: 'ruling_grid',
      bbox: { x1: minX, y1: minY, x2: maxX, y2: maxY },
      rowDividers,
      colDividers,
      textItems: tableItems,
      confidence: 0.96
    },
    structured: {
      id: `page_${pageNumber}_table_1`,
      pageNumber,
      type: 'ruling_grid',
      confidence: 0.96,
      numRows,
      numCols,
      grid,
      merges,
      headerRowIndex: 0,
      colDividers,
      rowDividers
    }
  };
}

// Minimal CRC32 + Adler32 for pure-JS uncompressed PNG encoding (works in both Browser & Node)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function makePngChunk(type, data) {
  const len = data.length;
  const out = new Uint8Array(12 + len);
  const view = new DataView(out.buffer);
  view.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + len, crc32(out.subarray(4, 8 + len)), false);
  return out;
}

/**
 * Encodes raw RGB or RGBA pixel bytes into a valid PNG Uint8Array without external libraries.
 */
function encodeRawPixelsToPng(width, height, data, kind) {
  if (!width || !height || !data || width * height > 2000000) return null;
  const rowBytes = width * 4;
  const raw = new Uint8Array((rowBytes + 1) * height);

  const isRgb = kind === 2 || data.length === width * height * 3;
  const isGray = kind === 1 || data.length === width * height;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x++) {
      const dst = rowStart + 1 + x * 4;
      if (isGray) {
        const g = data[y * width + x] ?? 255;
        raw[dst] = g; raw[dst + 1] = g; raw[dst + 2] = g; raw[dst + 3] = 255;
      } else if (isRgb) {
        const src = (y * width + x) * 3;
        raw[dst] = data[src] ?? 0;
        raw[dst + 1] = data[src + 1] ?? 0;
        raw[dst + 2] = data[src + 2] ?? 0;
        raw[dst + 3] = 255;
      } else {
        const src = (y * width + x) * 4;
        raw[dst] = data[src] ?? 0;
        raw[dst + 1] = data[src + 1] ?? 0;
        raw[dst + 2] = data[src + 2] ?? 0;
        raw[dst + 3] = data[src + 3] ?? 255;
      }
    }
  }

  // Wrap raw scanlines in valid zlib stored blocks (no compression)
  const maxBlock = 65535;
  const numBlocks = Math.ceil(raw.length / maxBlock) || 1;
  const zlibOut = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  zlibOut[0] = 0x78;
  zlibOut[1] = 0x01;
  let zPos = 2;
  let rPos = 0;
  for (let b = 0; b < numBlocks; b++) {
    const len = Math.min(maxBlock, raw.length - rPos);
    const isFinal = b === numBlocks - 1 ? 1 : 0;
    zlibOut[zPos++] = isFinal;
    zlibOut[zPos++] = len & 0xff;
    zlibOut[zPos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    zlibOut[zPos++] = nlen & 0xff;
    zlibOut[zPos++] = (nlen >>> 8) & 0xff;
    zlibOut.set(raw.subarray(rPos, rPos + len), zPos);
    zPos += len;
    rPos += len;
  }
  const adler = adler32(raw);
  const zView = new DataView(zlibOut.buffer);
  zView.setUint32(zPos, adler, false);

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const iView = new DataView(ihdr.buffer);
  iView.setUint32(0, width, false);
  iView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', zlibOut);
  const cIend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let off = 0;
  png.set(sig, off); off += sig.length;
  png.set(cIhdr, off); off += cIhdr.length;
  png.set(cIdat, off); off += cIdat.length;
  png.set(cIend, off);
  return png;
}

async function extractImageObjectBytes(page, imgName) {
  try {
    const imgObj = await new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolve(val || null);
        }
      };
      setTimeout(() => done(null), 150);
      if (page.objs?.has?.(imgName)) {
        done(page.objs.get(imgName));
      } else if (page.objs?.get) {
        try {
          page.objs.get(imgName, done);
        } catch {
          done(null);
        }
      } else {
        done(null);
      }
    });

    if (!imgObj) return null;
    if (imgObj.data && imgObj.width > 0 && imgObj.height > 0) {
      return encodeRawPixelsToPng(imgObj.width, imgObj.height, imgObj.data, imgObj.kind);
    }

    // Browser ImageBitmap fallback
    if (imgObj.bitmap && typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = imgObj.bitmap.width;
      canvas.height = imgObj.bitmap.height;
      const ctx = canvas.getContext('2d');
      try {
        ctx.drawImage(imgObj.bitmap, 0, 0);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        if (blob) {
          return new Uint8Array(await blob.arrayBuffer());
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  } catch {
    // Non-fatal: skip unextractable XObject
  }
  return null;
}

/**
 * Extracts deterministic primitives (text, vectors, filled rects, raster images) and
 * reconstructs structured UT-DocIR PageIR (tables, images, paragraphs, headings).
 *
 * @param {Object} page - PDFPageProxy from PDF.js
 * @param {Object} [options={}]
 * @returns {Promise<{ pageIR: Object, diagnostics: Object[], fontMap: Map<string, Object> }>}
 */
export async function extractRichPageIR(page, options = {}) {
  const pdfjs = await getPdfjs();
  const OPS = pdfjs.OPS || {};
  const diagnostics = [];
  const fontMap = new Map();

  const rotation = typeof page.rotate === 'number' ? page.rotate : 0;
  const viewport = page.getViewport({ scale: 1.0, rotation });
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;
  const pageNumber = page.pageNumber || 1;

  // 1. DETERMINISTIC OPERATOR-LIST WALK (lines, shading rects, colors, images)
  const horizontalLines = [];
  const verticalLines = [];
  const filledRects = [];
  const imagePlacements = [];
  let textColorSamples = []; // { x, y, hex }
  let nonAxisVectorCount = 0;
  let cachedOpList = null;

  try {
    const opList = await page.getOperatorList();
    cachedOpList = opList;
    const fnArray = opList.fnArray || [];
    const argsArray = opList.argsArray || [];
    const opLimit = Math.min(fnArray.length, MAX_OPS_PER_PAGE);

    if (fnArray.length > MAX_OPS_PER_PAGE) {
      diagnostics.push({
        code: 'PDF_OPERATOR_LIMIT_REACHED',
        pageNumber,
        message: `Page ${pageNumber} exceeded ${MAX_OPS_PER_PAGE} vector operators; remaining vector ops truncated safely.`
      });
    }

    let ctm = [1, 0, 0, 1, 0, 0];
    const stateStack = [];
    let fillHex = '000000';
    let strokeHex = '000000';
    let lineWidth = 1.0;
    let currentPoint = [0, 0];
    let pendingRects = [];
    let pendingH = [];
    let pendingV = [];

    const clampX = (x) => Math.max(0, Math.min(pageWidth, x));
    const clampY = (y) => Math.max(0, Math.min(pageHeight, y));

    const commitStrokePending = () => {
      if (strokeHex === 'FFFFFF') return;
      for (const hl of pendingH) {
        horizontalLines.push({ ...hl, colorHex: strokeHex });
      }
      for (const vl of pendingV) {
        verticalLines.push({ ...vl, colorHex: strokeHex });
      }
      for (const r of pendingRects) {
        if (r.h <= 4.0 && r.w >= 10.0) {
          horizontalLines.push({ y: (r.y1 + r.y2) / 2, x1: r.x1, x2: r.x2, length: r.w, thickness: r.h, colorHex: strokeHex });
        } else if (r.w <= 4.0 && r.h >= 10.0) {
          verticalLines.push({ x: (r.x1 + r.x2) / 2, y1: r.y1, y2: r.y2, length: r.h, thickness: r.w, colorHex: strokeHex });
        } else if (r.w >= 10.0 && r.h >= 8.0) {
          horizontalLines.push(
            { y: r.y1, x1: r.x1, x2: r.x2, length: r.w, thickness: lineWidth, colorHex: strokeHex },
            { y: r.y2, x1: r.x1, x2: r.x2, length: r.w, thickness: lineWidth, colorHex: strokeHex }
          );
          verticalLines.push(
            { x: r.x1, y1: r.y1, y2: r.y2, length: r.h, thickness: lineWidth, colorHex: strokeHex },
            { x: r.x2, y1: r.y1, y2: r.y2, length: r.h, thickness: lineWidth, colorHex: strokeHex }
          );
        }
      }
    };

    const commitFillPending = () => {
      if (!fillHex || fillHex === 'FFFFFF') return;
      for (const r of pendingRects) {
        // Thin filled bars act as ruling lines in Word/Chromium/ReportLab PDFs
        if (r.h <= 3.0 && r.w >= 10.0) {
          horizontalLines.push({ y: (r.y1 + r.y2) / 2, x1: r.x1, x2: r.x2, length: r.w, thickness: r.h, colorHex: fillHex });
        } else if (r.w <= 3.0 && r.h >= 10.0) {
          verticalLines.push({ x: (r.x1 + r.x2) / 2, y1: r.y1, y2: r.y2, length: r.h, thickness: r.w, colorHex: fillHex });
        } else if (r.w >= 12 && r.h >= 8 && r.w < pageWidth * 0.98) {
          filledRects.push({ ...r, fillHex });
        }
      }
    };

    const clearPendingPath = () => {
      pendingRects = [];
      pendingH = [];
      pendingV = [];
    };

    for (let i = 0; i < opLimit; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];

      if (fn === OPS.save) {
        stateStack.push({ ctm: [...ctm], fillHex, strokeHex, lineWidth });
      } else if (fn === OPS.restore) {
        if (stateStack.length > 0) {
          const prev = stateStack.pop();
          ctm = prev.ctm;
          fillHex = prev.fillHex;
          strokeHex = prev.strokeHex;
          lineWidth = prev.lineWidth;
        }
      } else if (fn === OPS.transform && args && args.length >= 6) {
        ctm = multiplyTransform(ctm, args);
      } else if (fn === OPS.setFillRGBColor && args && args.length >= 3) {
        fillHex = rgbToHex(args[0], args[1], args[2]);
      } else if (fn === OPS.setFillGray && args && args.length >= 1) {
        fillHex = rgbToHex(args[0], args[0], args[0]);
      } else if (fn === OPS.setFillCMYKColor && args && args.length >= 4) {
        fillHex = cmykToHex(args[0], args[1], args[2], args[3]);
      } else if (fn === OPS.setStrokeRGBColor && args && args.length >= 3) {
        strokeHex = rgbToHex(args[0], args[1], args[2]);
      } else if (fn === OPS.setStrokeGray && args && args.length >= 1) {
        strokeHex = rgbToHex(args[0], args[0], args[0]);
      } else if (fn === OPS.setLineWidth && args && args.length >= 1) {
        lineWidth = Number(args[0]) || 1.0;
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        const subOps = args[0] || [];
        const coords = args[1] || [];
        let cIdx = 0;
        clearPendingPath();

        for (let s = 0; s < subOps.length; s++) {
          const subOp = subOps[s];
          if (subOp === OPS.rectangle) {
            const rx = coords[cIdx++];
            const ry = coords[cIdx++];
            const rw = coords[cIdx++];
            const rh = coords[cIdx++];
            const p1 = applyTransform([rx, ry], ctm);
            const p2 = applyTransform([rx + rw, ry + rh], ctm);
            const [v1x, v1y] = viewport.convertToViewportPoint(p1[0], p1[1]);
            const [v2x, v2y] = viewport.convertToViewportPoint(p2[0], p2[1]);
            const minX = clampX(Math.min(v1x, v2x));
            const maxX = clampX(Math.max(v1x, v2x));
            const minY = clampY(Math.min(v1y, v2y));
            const maxY = clampY(Math.max(v1y, v2y));
            const w = maxX - minX;
            const h = maxY - minY;
            if (w > 0 || h > 0) {
              pendingRects.push({ x1: minX, y1: minY, x2: maxX, y2: maxY, w, h });
            }
          } else if (subOp === OPS.moveTo) {
            currentPoint = [coords[cIdx++], coords[cIdx++]];
          } else if (subOp === OPS.lineTo) {
            const lx = coords[cIdx++];
            const ly = coords[cIdx++];
            const p1 = applyTransform(currentPoint, ctm);
            const p2 = applyTransform([lx, ly], ctm);
            const [v1x, v1y] = viewport.convertToViewportPoint(p1[0], p1[1]);
            const [v2x, v2y] = viewport.convertToViewportPoint(p2[0], p2[1]);
            const x1 = clampX(Math.min(v1x, v2x));
            const x2 = clampX(Math.max(v1x, v2x));
            const y1 = clampY(Math.min(v1y, v2y));
            const y2 = clampY(Math.max(v1y, v2y));
            const dx = Math.abs(x2 - x1);
            const dy = Math.abs(y2 - y1);
            if (dy <= 2.5 && dx >= 10.0) {
              pendingH.push({ y: (y1 + y2) / 2, x1, x2, length: dx, thickness: lineWidth });
            } else if (dx <= 2.5 && dy >= 10.0) {
              pendingV.push({ x: (x1 + x2) / 2, y1, y2, length: dy, thickness: lineWidth });
            } else if (dx > 2.5 && dy > 2.5) {
              nonAxisVectorCount++;
            }
            currentPoint = [lx, ly];
          } else if (subOp === OPS.curveTo) {
            nonAxisVectorCount++;
            cIdx += 4;
            currentPoint = [coords[cIdx++], coords[cIdx++]];
          } else if (subOp === OPS.curveTo2 || subOp === OPS.curveTo3) {
            nonAxisVectorCount++;
            cIdx += 2;
            currentPoint = [coords[cIdx++], coords[cIdx++]];
          }
        }
      } else if (fn === OPS.stroke || fn === OPS.closeStroke) {
        commitStrokePending();
        clearPendingPath();
      } else if (fn === OPS.fill || fn === OPS.eoFill) {
        commitFillPending();
        clearPendingPath();
      } else if (
        fn === OPS.fillStroke ||
        fn === OPS.eoFillStroke ||
        fn === OPS.closeFillStroke ||
        fn === OPS.closeEOFillStroke
      ) {
        commitFillPending();
        commitStrokePending();
        clearPendingPath();
      } else if (fn === OPS.clip || fn === OPS.eoClip || fn === OPS.endPath) {
        // Clipping paths and unstroked endPath are NEVER visible table borders
        clearPendingPath();
      } else if ((fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject) && imagePlacements.length < MAX_IMAGES_PER_PAGE) {
        const imgName = Array.isArray(args) ? args[0] : null;
        if (imgName) {
          const p0 = applyTransform([0, 0], ctm);
          const p1 = applyTransform([1, 1], ctm);
          const [vx1, vy1] = viewport.convertToViewportPoint(p0[0], p0[1]);
          const [vx2, vy2] = viewport.convertToViewportPoint(p1[0], p1[1]);
          const x1 = Math.min(vx1, vx2);
          const y1 = Math.min(vy1, vy2);
          const w = Math.abs(vx2 - vx1);
          const h = Math.abs(vy2 - vy1);
          if (w >= 16 && h >= 16) {
            imagePlacements.push({ imgName, x: x1, y: y1, width: w, height: h });
          }
        }
      } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
        if (fillHex && fillHex !== '000000') {
          const p = applyTransform([0, 0], ctm);
          const [vx, vy] = viewport.convertToViewportPoint(p[0], p[1]);
          textColorSamples.push({ x: vx, y: vy, hex: fillHex });
        }
      }
    }
  } catch (err) {
    diagnostics.push({
      code: 'PDF_OPERATOR_LIST_FALLBACK',
      pageNumber,
      message: `Vector/image operator inspection skipped on page ${pageNumber}; proceeding with text extraction.`
    });
  }

  // 2. DETERMINISTIC TEXT EXTRACTION
  const textContent = await page.getTextContent({ normalizeWhitespace: true });
  const rawItems = textContent.items || [];
  const styles = textContent.styles || {};
  const textItems = [];
  let totalChars = 0;

  for (const item of rawItems) {
    if (!item.str || item.str.length === 0) continue;
    const rawStr = normalizeUnicode(item.str);
    if (!rawStr) continue;
    totalChars += rawStr.trim().length;

    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    const [a, b, c, d, tx, ty] = transform;
    const [xVp, yVp] = viewport.convertToViewportPoint(tx, ty);

    const fontScaleX = Math.sqrt(a * a + b * b);
    const fontScaleY = Math.sqrt(c * c + d * d);
    const fontSize = Math.max(fontScaleX, fontScaleY, Math.abs(d), Math.abs(a), 8.0);
    const widthVp = (item.width || 0) * viewport.scale;
    const heightVp = (item.height || fontSize) * viewport.scale;

    const fontObj = styles[item.fontName] || {};
    let commonFontObj = null;
    try {
      if (item.fontName && page.commonObjs?.has?.(item.fontName)) {
        commonFontObj = page.commonObjs.get(item.fontName);
      }
    } catch {
      commonFontObj = null;
    }
    const commonFontName = commonFontObj?.name || '';
    const rawFontDescriptor = commonFontName || fontObj.fontFamily || item.fontName || '';
    const fontMeta = normalizeFontFamily(rawFontDescriptor);
    if (!fontMap.has(fontMeta.original || fontMeta.family)) {
      fontMap.set(fontMeta.original || fontMeta.family, fontMeta);
    }

    const fontNameLower = `${commonFontName} ${item.fontName || ''} ${fontObj.fontFamily || ''}`.toLowerCase();
    const isBold = Boolean(commonFontObj?.bold || commonFontObj?.black || /(bold|black|heavy|w[6-9]|medi)/i.test(fontNameLower));
    const isItalic = Boolean(commonFontObj?.italic || /(italic|oblique|slanted)/i.test(fontNameLower));

    // Check underline (thin horizontal line 1..4pt below baseline overlapping X span)
    const isUnderlined = horizontalLines.some(
      (hl) => hl.thickness <= 2.0 && hl.y >= yVp && hl.y <= yVp + 4.5 && hl.x1 <= xVp + 4 && hl.x2 >= xVp + widthVp - 4
    );

    // Match non-black text color if observed nearby
    let colorHex = null;
    if (textColorSamples.length > 0) {
      const matched = textColorSamples.find((s) => Math.abs(s.y - yVp) <= fontSize * 1.2);
      if (matched) colorHex = matched.hex;
    }

    textItems.push({
      str: rawStr,
      x: xVp,
      y: yVp,
      topY: yVp - fontSize,
      baselineY: yVp,
      width: widthVp,
      height: heightVp,
      fontSize,
      fontName: item.fontName,
      fontFamily: fontMeta.family,
      isBold,
      isItalic,
      isUnderlined,
      colorHex
    });
  }

  // 3. HEURISTIC TABLE DETECTION & NATIVE TABLE BLOCK CONSTRUCTION
  const tableBlocks = [];
  const tableBboxes = [];

  if (textItems.length >= 4 && options.detectTables !== false) {
    // Prefer document-layout-aware vector grid reconstruction for F1 (PDF -> Word)
    // so physical columns, empty data cells, and vector-evidence merges are preserved accurately.
    const wordVectorGrid = reconstructVectorGridForWord(
      horizontalLines,
      verticalLines,
      textItems,
      pageNumber,
      nonAxisVectorCount
    );

    const isDiagramPage = nonAxisVectorCount > (horizontalLines.length + verticalLines.length) * 1.5 && nonAxisVectorCount > 30;
    const tableEntries = wordVectorGrid
      ? [wordVectorGrid]
      : isDiagramPage
        ? []
        : detectTablesOnPage({
            pageNumber,
            width: pageWidth,
            height: pageHeight,
            rotation,
            textItems: textItems.map((it) => ({
              ...it,
              y: it.topY
            })),
            horizontalLines,
            verticalLines,
            totalTextChars: totalChars
          }).map((desc) => ({ desc, structured: reconstructTableGrid(desc) }));

    for (const { desc, structured } of tableEntries) {
      if (!structured || structured.numRows < 2 || structured.numCols < 2) continue;

      const bbox = desc.bbox;
      tableBboxes.push(bbox);
      const tableFullWidth = Math.max(1, bbox.x2 - bbox.x1);

      const colWidthsPt = [];
      for (let c = 0; c < structured.colDividers.length - 1; c++) {
        colWidthsPt.push(Math.max(12, structured.colDividers[c + 1] - structured.colDividers[c]));
      }
      const rowHeightsPt = [];
      for (let r = 0; r < structured.rowDividers.length - 1; r++) {
        rowHeightsPt.push(Math.max(12, structured.rowDividers[r + 1] - structured.rowDividers[r]));
      }

      const borderPolicy = desc.type === 'ruling_grid'
        ? 'grid'
        : desc.type === 'partial_ruling'
          ? 'partial'
          : 'none';
      const hasGridBorders = borderPolicy === 'grid' || borderPolicy === 'partial';

      const matchHorizontalBorder = (yPos, x1, x2) => {
        const span = Math.max(1, x2 - x1);
        const hit = horizontalLines.find((hl) => {
          if (Math.abs(hl.y - yPos) > 4.5) return false;
          const overlap = Math.min(hl.x2, x2) - Math.max(hl.x1, x1);
          return overlap >= Math.min(8, span * 0.35);
        });
        if (hit) {
          return { style: 'single', size: Math.max(4, Math.min(12, Math.round((hit.thickness || 0.5) * 8))), colorHex: hit.colorHex || '808080' };
        }
        // Summary/total rows sometimes draw segmented horizontal rules covering >=72% of the table width;
        // preserve visual border continuity across the full row edge without inventing borders on unruled rows.
        const rowLines = horizontalLines.filter((hl) => Math.abs(hl.y - yPos) <= 4.5);
        if (rowLines.length >= 2) {
          const cov = rowLines.reduce((acc, hl) => acc + Math.max(0, Math.min(hl.x2, bbox.x2) - Math.max(hl.x1, bbox.x1)), 0);
          if (cov >= tableFullWidth * 0.72) {
            const ref = rowLines[0];
            return { style: 'single', size: Math.max(4, Math.min(12, Math.round((ref.thickness || 0.5) * 8))), colorHex: ref.colorHex || '808080' };
          }
        }
        return null;
      };

      const matchVerticalBorder = (xPos, y1, y2) => {
        const span = Math.max(1, y2 - y1);
        const hit = verticalLines.find((vl) => {
          if (Math.abs(vl.x - xPos) > 4.5) return false;
          const overlap = Math.min(vl.y2, y2) - Math.max(vl.y1, y1);
          return overlap >= Math.min(6, span * 0.35);
        });
        return hit ? { style: 'single', size: Math.max(4, Math.min(12, Math.round((hit.thickness || 0.5) * 8))), colorHex: hit.colorHex || '808080' } : null;
      };

      const isSummaryRowText = (rowCells) => {
        const first = (rowCells?.[0]?.text || '').trim();
        return /^(cộng|tổng(\s+cộng)?|total|subtotal)\b/i.test(first);
      };

      const rows = structured.grid.map((row, rIdx) => {
        const nextRow = structured.grid[rIdx + 1];
        const isBannerRow = row[0] && (row[0].colSpan || 1) >= structured.numCols;
        const nextIsSummary = nextRow ? isSummaryRowText(nextRow) : false;
        const rowKeepNext = isBannerRow || nextIsSummary;

        return row.map((cell, cIdx) => {
          const cellLeft = structured.colDividers[cIdx] ?? bbox.x1;
          const cellRight = structured.colDividers[cIdx + (cell.colSpan || 1)] ?? structured.colDividers[cIdx + 1] ?? bbox.x2;
          const cellTop = structured.rowDividers[rIdx] ?? bbox.y1;
          const cellBottom = structured.rowDividers[rIdx + (cell.rowSpan || 1)] ?? structured.rowDividers[rIdx + 1] ?? bbox.y2;
          const cellCenterX = (cellLeft + cellRight) / 2;
          const cellCenterY = (cellTop + cellBottom) / 2;

          // Match cell fill shading from filledRects
          const fillMatch = filledRects.find(
            (fr) => cellCenterX >= fr.x1 && cellCenterX <= fr.x2 && cellCenterY >= fr.y1 && cellCenterY <= fr.y2
          );

          // Infer cell horizontal alignment
          let horizontalAlign = 'left';
          if (cell.items && cell.items.length > 0) {
            const minX = Math.min(...cell.items.map((it) => it.x));
            const maxX = Math.max(...cell.items.map((it) => it.x + (it.width || 0)));
            const leftPad = minX - cellLeft;
            const rightPad = cellRight - maxX;
            if (leftPad > 6 && rightPad > 6 && Math.abs(leftPad - rightPad) < 12) {
              horizontalAlign = 'center';
            } else if (leftPad > 14 && rightPad <= 8) {
              horizontalAlign = 'right';
            }
          }

          const runs = buildCellRunsGapAware(cell.items, cell.text);

          let cellBorders = {};
          if (borderPolicy === 'grid') {
            cellBorders = {
              top: matchHorizontalBorder(cellTop, cellLeft, cellRight),
              bottom: matchHorizontalBorder(cellBottom, cellLeft, cellRight),
              left: matchVerticalBorder(cellLeft, cellTop, cellBottom),
              right: matchVerticalBorder(cellRight, cellTop, cellBottom)
            };
          } else if (borderPolicy === 'partial') {
            cellBorders = {
              top: matchHorizontalBorder(cellTop, cellLeft, cellRight),
              bottom: matchHorizontalBorder(cellBottom, cellLeft, cellRight),
              left: null,
              right: null
            };
          }

          const paraBlock = createParagraphBlock({
            id: `${desc.id}_r${rIdx}_c${cIdx}`,
            alignment: horizontalAlign,
            runs,
            text: cell.text || ''
          });
          if (rowKeepNext) paraBlock.keepNext = true;

          return {
            row: rIdx,
            col: cIdx,
            colSpan: cell.colSpan || 1,
            rowSpan: cell.rowSpan || 1,
            isMergedContinuation: Boolean(cell.isMergedTarget),
            isHorizontalMergeCont: Boolean(cell.isHorizontalMergeCont),
            isVerticalMergeCont: Boolean(cell.isVerticalMergeCont),
            paragraphs: [paraBlock],
            borders: cellBorders,
            fillHex: fillMatch ? fillMatch.fillHex : null,
            horizontalAlign,
            verticalAlign: 'middle',
            provenance: { method: PROVENANCE_METHOD.HEURISTIC_LAYOUT, confidence: desc.confidence }
          };
        });
      });

      tableBlocks.push(
        createTableBlock({
          id: desc.id,
          bboxPt: bbox,
          detectionMethod: desc.type === 'ruling_grid' ? 'pdf_vector_grid' : 'pdf_borderless',
          tableKind: 'data',
          borderPolicy,
          headerRowCount: hasGridBorders ? 1 : 0,
          colWidthsPt,
          rowHeightsPt,
          rows,
          merges: (structured.merges || []).map((m) => ({
            startRow: m.s.r,
            startCol: m.s.c,
            endRow: m.e.r,
            endCol: m.e.c
          })),
          provenance: { method: PROVENANCE_METHOD.HEURISTIC_LAYOUT, confidence: desc.confidence }
        })
      );
    }
  }

  // 4. EXTRACT EMBEDDED RASTER IMAGES (if any)
  const imageBlocks = [];
  if (options.extractImages !== false && imagePlacements.length > 0) {
    for (let idx = 0; idx < imagePlacements.length; idx++) {
      const placement = imagePlacements[idx];
      const pngBytes = await extractImageObjectBytes(page, placement.imgName);
      if (pngBytes && pngBytes.byteLength > 24) {
        imageBlocks.push(
          createImageBlock({
            id: `page_${pageNumber}_img_${idx + 1}`,
            mimeType: 'image/png',
            bytes: pngBytes,
            widthPt: Math.min(placement.width, pageWidth - 72),
            heightPt: Math.min(placement.height, pageHeight - 72),
            placement: 'inline',
            bboxPt: { x1: placement.x, y1: placement.y, x2: placement.x + placement.width, y2: placement.y + placement.height },
            altText: `Image ${idx + 1} (Page ${pageNumber})`,
            provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
          })
        );
      }
    }
  }

  // 4B. EXTRACT VECTOR DIAGRAMS (UML / flowcharts / illustrations) ONLY ON NON-TABLE PAGES
  const diagramBboxes = [];
  if (tableBlocks.length === 0 && cachedOpList && options.extractDiagrams !== false) {
    const diagResult = await extractDiagramBlockIfPresent({
      page,
      viewport,
      opList: cachedOpList,
      OPS,
      textItems,
      pageNumber,
      encodePngFn: encodeRawPixelsToPng
    });
    if (diagResult && diagResult.diagramBlock) {
      imageBlocks.push(diagResult.diagramBlock);
      diagramBboxes.push(diagResult.diagramBbox);
    }
  }

  // 5. PROSE PARAGRAPHS (strictly excluding items inside detected tables or diagrams to prevent duplication)
  const excludedBboxes = [...tableBboxes, ...diagramBboxes];
  const proseItems = excludedBboxes.length === 0
    ? textItems
    : textItems.filter((item) => {
        const cx = item.x + (item.width || 0) / 2;
        const cy = item.topY + (item.height || 0) / 2;
        return !excludedBboxes.some(
          (b) => cx >= b.x1 - 4 && cx <= b.x2 + 4 && cy >= b.y1 - 4 && cy <= b.y2 + 4
        );
      });

  const paragraphBlocks = [];
  if (proseItems.length > 0) {
    const medianBodySize = calculateMedian(proseItems.map((it) => it.fontSize));
    const visualLines = groupIntoVisualLines(proseItems, pageWidth);
    const rawOrderedLines = reorderMultiColumnLines(visualLines, pageWidth);

    // Re-combine standalone same-baseline side-by-side segments (e.g. signature blocks / footers)
    // while keeping multi-line two-column prose blocks strictly in column reading order.
    const orderedLines = [];
    for (let i = 0; i < rawOrderedLines.length; i++) {
      const cur = rawOrderedLines[i];
      const prev = orderedLines[orderedLines.length - 1];
      if (prev && Math.abs((cur.y ?? 0) - (prev.y ?? 0)) <= 4.0) {
        const prevLast = prev.items[prev.items.length - 1];
        const curFirst = cur.items[0];
        const prevMaxX = (prevLast?.x ?? 0) + (prevLast?.width ?? 0);
        const curMinX = curFirst?.x ?? 0;
        if (curMinX - prevMaxX >= 48.0) {
          prev.items = [...prev.items, ...cur.items];
          continue;
        }
      }
      orderedLines.push({ ...cur, items: [...(cur.items || [])] });
    }

    const minContentX = Math.min(...proseItems.map((it) => it.x), ...(tableBboxes.map((b) => b.x1)));
    const maxContentX = Math.max(...proseItems.map((it) => it.x + (it.width || 0)), ...(tableBboxes.map((b) => b.x2)));
    const contentSpanX = Math.max(120, maxContentX - minContentX);

    let currentRuns = [];
    let currentHeading = null;
    let currentAlign = 'left';
    let currentIndentPt = null;
    let currentTopY = null;
    let lastLineY = null;
    let lastLineMaxX = null;
    let lastLineHeight = 12.0;

    const flushParagraph = () => {
      if (currentRuns.length === 0) return;
      const fullText = currentRuns.map((r) => r.text).join('');
      const trimmed = fullText.trim();
      let listInfo = null;
      if (/^[•●▪▫\-–—]\s+/.test(trimmed)) {
        listInfo = { type: 'bullet', level: 0 };
      } else if (/^\d+[.)]\s+/.test(trimmed)) {
        listInfo = { type: 'ordered', level: 0 };
      }
      paragraphBlocks.push(
        createParagraphBlock({
          id: `page_${pageNumber}_p_${paragraphBlocks.length + 1}`,
          bboxPt: { x1: minContentX, y1: currentTopY ?? 0, x2: maxContentX, y2: (lastLineY ?? 0) + lastLineHeight },
          headingLevel: currentHeading,
          listInfo,
          alignment: currentAlign,
          indentPt: currentIndentPt,
          runs: currentRuns,
          text: fullText,
          provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
        })
      );
      currentRuns = [];
      currentHeading = null;
      currentIndentPt = null;
      currentTopY = null;
    };

    for (let i = 0; i < orderedLines.length; i++) {
      const line = orderedLines[i];
      const lineFontSize = line.fontSize || medianBodySize;
      let inferredHeading = null;
      if (lineFontSize >= medianBodySize * 1.7 || lineFontSize >= 20.0) {
        inferredHeading = 1;
      } else if (lineFontSize >= medianBodySize * 1.35 || lineFontSize >= 15.0) {
        inferredHeading = 2;
      } else if (lineFontSize >= medianBodySize * 1.18 && line.items.some((it) => it.isBold)) {
        inferredHeading = 3;
      }

      // Line alignment heuristic relative to page content box
      const visibleLineItems = line.items.filter((it) => it.str && it.str.trim().length > 0);
      const lineMinX = visibleLineItems[0]?.x ?? line.items[0]?.x ?? minContentX;
      const lastIt = visibleLineItems[visibleLineItems.length - 1] ?? line.items[line.items.length - 1];
      const lineMaxX = (lastIt?.x ?? 0) + (lastIt?.width ?? 0);
      const leftGap = lineMinX - minContentX;
      const rightGap = maxContentX - lineMaxX;
      let lineAlign = 'left';
      let lineIndentPt = null;
      if (leftGap > 24 && rightGap > 24 && Math.abs(leftGap - rightGap) <= 28) {
        lineAlign = 'center';
      } else if (leftGap > contentSpanX * 0.45 && rightGap <= 72) {
        lineAlign = 'right';
      } else if (leftGap >= 18 && leftGap <= contentSpanX * 0.45) {
        lineIndentPt = { left: Math.round(leftGap) };
      }

      const lineRuns = [];
      const lineTabStops = [];
      const visibleItems = visibleLineItems;
      for (let j = 0; j < visibleItems.length; j++) {
        const it = visibleItems[j];
        let str = it.str;
        if (j > 0) {
          const prev = visibleItems[j - 1];
          const gap = it.x - (prev.x + prev.width);
          if (gap >= 48.0) {
            // Preserve side-by-side signature/footer columns via genuine Word tab stops
            str = '\t' + str.trimStart();
            const relPosPt = Math.max(36, it.x - minContentX);
            lineTabStops.push({ type: 'left', positionTwips: Math.round(relPosPt * 20) });
          } else if (gap > it.fontSize * 0.18 && !prev.str.endsWith(' ') && !str.startsWith(' ')) {
            str = ' ' + str;
          }
        }
        lineRuns.push({
          text: str,
          fontFamily: it.fontFamily || 'Calibri',
          fontSizePt: it.fontSize,
          bold: Boolean(it.isBold),
          italic: Boolean(it.isItalic),
          underline: Boolean(it.isUnderlined),
          colorHex: it.colorHex || null
        });
      }

      const lineTextTrim = lineRuns.map((r) => r.text).join('').trim();
      const verticalGap = lastLineY !== null ? line.y - lastLineY : 0;
      const isTabbedLine = lineTabStops.length > 0;
      const prevWasShortStandalone = lastLineMaxX !== null && lastLineMaxX < maxContentX - 72;
      const startsMetadataLabel = /^(Bậc hệ|Ngành|Khối|Mẫu in|Ngày)\s*[:.]/i.test(lineTextTrim);
      const isBreak =
        isTabbedLine ||
        inferredHeading !== null ||
        currentHeading !== null ||
        verticalGap > lastLineHeight * 1.45 ||
        (currentRuns.length > 0 && lineAlign !== currentAlign) ||
        (currentRuns.length > 0 && prevWasShortStandalone) ||
        (currentRuns.length > 0 && startsMetadataLabel);

      if (isBreak) {
        flushParagraph();
      }

      if (isTabbedLine) {
        paragraphBlocks.push(
          createParagraphBlock({
            id: `page_${pageNumber}_p_${paragraphBlocks.length + 1}`,
            bboxPt: { x1: lineMinX, y1: line.y, x2: lineMaxX, y2: line.y + Math.max(lineFontSize, 12.0) },
            headingLevel: null,
            listInfo: null,
            alignment: 'left',
            tabStops: lineTabStops,
            runs: lineRuns,
            text: lineRuns.map((r) => r.text).join(''),
            provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
          })
        );
        lastLineY = line.y;
        lastLineMaxX = lineMaxX;
        lastLineHeight = Math.max(lineFontSize, 12.0);
        continue;
      }

      if (currentRuns.length === 0) {
        currentHeading = inferredHeading;
        currentAlign = lineAlign;
        currentIndentPt = lineIndentPt;
        currentTopY = line.y;
      } else if (!currentRuns[currentRuns.length - 1].text.endsWith(' ')) {
        currentRuns.push({
          text: ' ',
          fontFamily: lineRuns[0]?.fontFamily || 'Calibri',
          fontSizePt: lineFontSize,
          bold: false,
          italic: false,
          underline: false,
          colorHex: null
        });
      }

      currentRuns.push(...lineRuns);
      lastLineY = line.y;
      lastLineMaxX = lineMaxX;
      lastLineHeight = Math.max(lineFontSize, 12.0);
    }

    flushParagraph();
  }

  // 6. MERGE PROSE, TABLES, AND IMAGES IN TOP-TO-BOTTOM VISUAL FLOW ORDER
  const allBlocks = [...paragraphBlocks, ...tableBlocks, ...imageBlocks].sort((a, b) => {
    const ay = a.bboxPt?.y1 ?? 0;
    const by = b.bboxPt?.y1 ?? 0;
    return ay - by;
  });

  // Derive realistic source page margins from actual content coordinates
  let marginsPt = null;
  if (textItems.length > 0 || tableBboxes.length > 0) {
    const xs1 = [...textItems.map((it) => it.x), ...tableBboxes.map((b) => b.x1)].filter(Number.isFinite);
    const xs2 = [...textItems.map((it) => it.x + (it.width || 0)), ...tableBboxes.map((b) => b.x2)].filter(Number.isFinite);
    const ys1 = [...textItems.map((it) => it.topY), ...tableBboxes.map((b) => b.y1)].filter(Number.isFinite);
    const ys2 = [...textItems.map((it) => it.baselineY), ...tableBboxes.map((b) => b.y2)].filter(Number.isFinite);
    if (xs1.length > 0 && xs2.length > 0 && ys1.length > 0 && ys2.length > 0) {
      const clampM = (v) => Math.max(24, Math.min(72, Math.floor(v)));
      marginsPt = {
        left: clampM(Math.min(...xs1)),
        right: clampM(pageWidth - Math.max(...xs2)),
        top: clampM(Math.min(...ys1)),
        bottom: clampM(pageHeight - Math.max(...ys2))
      };
    }
  }

  const pageIR = createPageIR({
    pageNumber,
    widthPt: pageWidth,
    heightPt: pageHeight,
    rotation,
    marginsPt,
    isOcrDerived: false,
    isRasterFallback: false,
    charCount: totalChars,
    blocks: allBlocks
  });

  return { pageIR, diagnostics, fontMap };
}

/**
 * Detects repeating top/bottom header and footer bands across multi-page documents (>= 3 pages).
 * Strips matched repeating bands from body blocks and returns native Header/Footer text descriptors.
 *
 * @param {Object[]} pageIRs
 * @returns {{ header: Object|null, footer: Object|null }}
 */
export function detectRepeatingHeadersAndFooters(pageIRs) {
  if (!Array.isArray(pageIRs) || pageIRs.length < 3) {
    return { header: null, footer: null };
  }

  const normalizeKey = (txt) => String(txt || '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

  const topCandidates = new Map();
  const bottomCandidates = new Map();

  for (const page of pageIRs) {
    const topBandY = page.heightPt * 0.085;
    const bottomBandY = page.heightPt * 0.90;

    for (const block of page.blocks) {
      if (block.kind !== 'paragraph' || !block.bboxPt) continue;
      if (block.headingLevel !== null && block.headingLevel !== undefined) continue;
      const maxRunSize = Math.max(0, ...(block.runs || []).map((r) => r.fontSizePt || 11));
      if (maxRunSize > 11.5) continue;
      const trimmed = (block.text || '').trim();
      if (!trimmed || trimmed.length > 140) continue;

      if (block.bboxPt.y1 <= topBandY) {
        const key = normalizeKey(trimmed);
        if (!topCandidates.has(key)) topCandidates.set(key, []);
        topCandidates.get(key).push({ page, block });
      } else if (block.bboxPt.y1 >= bottomBandY) {
        const key = normalizeKey(trimmed);
        if (!bottomCandidates.has(key)) bottomCandidates.set(key, []);
        bottomCandidates.get(key).push({ page, block });
      }
    }
  }

  const minPages = Math.ceil(pageIRs.length * 0.6);
  let header = null;
  let footer = null;

  for (const [, matches] of topCandidates) {
    const uniquePages = new Set(matches.map((m) => m.page.pageNumber));
    if (uniquePages.size >= minPages) {
      const sample = matches[0].block;
      header = { text: sample.text.trim(), alignment: sample.alignment || 'center' };
      const removeSet = new Set(matches.map((m) => m.block));
      for (const page of pageIRs) {
        page.blocks = page.blocks.filter((b) => !removeSet.has(b));
      }
      break;
    }
  }

  const matchedFooters = [];
  for (const [, matches] of bottomCandidates) {
    const uniquePages = new Set(matches.map((m) => m.page.pageNumber));
    if (uniquePages.size >= minPages) {
      const sample = matches[0].block;
      matchedFooters.push({ text: sample.text.trim(), alignment: sample.alignment || 'center', hasPageNumber: /\d+/.test(sample.text) });
      const removeSet = new Set(matches.map((m) => m.block));
      for (const page of pageIRs) {
        page.blocks = page.blocks.filter((b) => !removeSet.has(b));
      }
    }
  }
  if (matchedFooters.length > 0) {
    footer = {
      text: matchedFooters.map((f) => f.text).join('  |  '),
      alignment: matchedFooters[0].alignment,
      hasPageNumber: matchedFooters.some((f) => f.hasPageNumber)
    };
    // Strip duplicate trailing page-number tokens (e.g. "Trang 4 / 4") from any remaining bottom-band paragraph
    if (footer.hasPageNumber) {
      const pageNumSuffixRe = /\s*(?:Trang|Page)\s+\d+\s*(?:\/|of)\s*\d+\s*$/i;
      for (const page of pageIRs) {
        const bottomBandY = page.heightPt * 0.90;
        for (const block of page.blocks) {
          if (block.kind !== 'paragraph' || !block.bboxPt || block.bboxPt.y1 < bottomBandY) continue;
          if (pageNumSuffixRe.test(block.text || '')) {
            block.text = block.text.replace(pageNumSuffixRe, '').trim();
            if (Array.isArray(block.runs) && block.runs.length > 0) {
              const lastRun = block.runs[block.runs.length - 1];
              if (pageNumSuffixRe.test(lastRun.text || '')) {
                lastRun.text = lastRun.text.replace(pageNumSuffixRe, '').trimEnd();
              }
            }
          }
        }
      }
    }
  }

  return { header, footer };
}
