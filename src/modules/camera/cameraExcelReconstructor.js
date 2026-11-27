/**
 * Universal Tools - Conservative Spatial OCR Layout Reconstructor for Excel (WP-OCR-CAM-RM-01)
 *
 * Reconstructs coherent lines, paragraphs, multi-column sections, and tables from OCR
 * bounding-box geometry using adaptive document-relative tolerances (median word height
 * and median intra-line word spacing) rather than hardcoded PDF point thresholds.
 *
 * Guarantees:
 *  - Never splits ordinary single-spaced prose words into separate Excel cells.
 *  - Preserves Vietnamese Unicode NFC diacritics, punctuation, course codes, and numeric values.
 *  - Reconstructs aligned multi-column / table structures only when consistent spatial evidence exists.
 *  - Neutralizes Excel formula injection (^[=+\-@\t\r]) per WP-3.0 security policy.
 *  - Uses existing ExcelJS 4.4.0 via loadExcelJS() (zero new dependencies).
 */

import { loadExcelJS } from '../../shared/excel/exceljsLoader.js';

function median(values, fallback = 0) {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return fallback;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

function neutralizeFormula(val) {
  const s = String(val ?? '').normalize('NFC').trim();
  if (!s) return '';
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/**
 * Normalizes OCR word boxes from blocks (preferred) or flat words array.
 * Returns normalized word items sorted in reading order.
 */
function collectSpatialWords({ blocks = [], words = [] }) {
  const out = [];
  const pushWord = (w) => {
    const text = String(w?.text || '').normalize('NFC').trim();
    const bbox = w?.bbox;
    if (!text || !bbox) return;
    const x0 = Number(bbox.x0);
    const y0 = Number(bbox.y0);
    const x1 = Number(bbox.x1);
    const y1 = Number(bbox.y1);
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
    if (x1 <= x0 || y1 <= y0) return;
    out.push({
      text,
      x0,
      y0,
      x1,
      y1,
      width: x1 - x0,
      height: y1 - y0,
      yCenter: (y0 + y1) / 2
    });
  };

  if (Array.isArray(blocks) && blocks.length > 0) {
    for (const b of blocks) {
      for (const p of (Array.isArray(b?.paragraphs) ? b.paragraphs : [])) {
        for (const l of (Array.isArray(p?.lines) ? p.lines : [])) {
          for (const w of (Array.isArray(l?.words) ? l.words : [])) {
            pushWord(w);
          }
        }
      }
    }
  }

  if (out.length === 0 && Array.isArray(words) && words.length > 0) {
    for (const w of words) pushWord(w);
  }

  return out;
}

/**
 * Groups word boxes into visual lines using adaptive vertical tolerance proportional
 * to the document's median word height.
 */
function groupWordsIntoVisualLines(spatialWords) {
  if (spatialWords.length === 0) return { lines: [], medianH: 16, medianSpace: 6 };

  const medianH = Math.max(8, median(spatialWords.map((w) => w.height), 16));
  const yTol = Math.max(4, medianH * 0.52);

  const sorted = [...spatialWords].sort((a, b) => a.yCenter - b.yCenter || a.x0 - b.x0);
  const lines = [];

  for (const w of sorted) {
    let bestLine = null;
    let bestDist = Infinity;
    for (const ln of lines) {
      const dist = Math.abs(ln.avgY - w.yCenter);
      if (dist <= yTol && dist < bestDist) {
        bestDist = dist;
        bestLine = ln;
      }
    }
    if (bestLine) {
      bestLine.words.push(w);
      bestLine.avgY = bestLine.words.reduce((s, item) => s + item.yCenter, 0) / bestLine.words.length;
    } else {
      lines.push({ avgY: w.yCenter, words: [w] });
    }
  }

  // Sort words left-to-right within each line and lines top-to-bottom
  const allSpaces = [];
  for (const ln of lines) {
    ln.words.sort((a, b) => a.x0 - b.x0);
    ln.y0 = Math.min(...ln.words.map((w) => w.y0));
    ln.y1 = Math.max(...ln.words.map((w) => w.y1));
    ln.x0 = ln.words[0].x0;
    ln.x1 = ln.words[ln.words.length - 1].x1;
    for (let i = 0; i < ln.words.length - 1; i++) {
      const gap = ln.words[i + 1].x0 - ln.words[i].x1;
      if (gap > 0 && gap < medianH * 1.4) {
        allSpaces.push(gap);
      }
    }
  }
  lines.sort((a, b) => a.avgY - b.avgY);

  const medianSpace = Math.max(2, median(allSpaces, medianH * 0.28));
  return { lines, medianH, medianSpace };
}

/**
 * Splits each visual line into logical horizontal segments ONLY when a gap significantly
 * exceeds normal inter-word spacing (adaptive column gap threshold).
 */
function segmentLinesByColumnGap(lines, medianH, medianSpace) {
  const colGapThreshold = Math.max(medianSpace * 2.8, medianH * 1.6, 18);

  return lines.map((ln) => {
    const segments = [];
    let curWords = [ln.words[0]];

    for (let i = 1; i < ln.words.length; i++) {
      const prev = ln.words[i - 1];
      const next = ln.words[i];
      const gap = next.x0 - prev.x1;
      if (gap >= colGapThreshold) {
        segments.push({
          text: curWords.map((w) => w.text).join(' ').trim(),
          x0: curWords[0].x0,
          x1: curWords[curWords.length - 1].x1
        });
        curWords = [next];
      } else {
        curWords.push(next);
      }
    }

    if (curWords.length > 0) {
      segments.push({
        text: curWords.map((w) => w.text).join(' ').trim(),
        x0: curWords[0].x0,
        x1: curWords[curWords.length - 1].x1
      });
    }

    return {
      y0: ln.y0,
      y1: ln.y1,
      avgY: ln.avgY,
      x0: ln.x0,
      x1: ln.x1,
      segments
    };
  });
}

/**
 * Aligns a candidate run of multi-segment lines into consistent columns.
 * Returns null if the candidate run lacks coherent column alignment or is too sparse.
 */
function tryAlignTableBlock(candidateLines, medianH) {
  if (candidateLines.length < 2) return null;

  const colClusterTol = Math.max(18, medianH * 1.35);
  const allStarts = [];
  for (const ln of candidateLines) {
    for (const seg of ln.segments) {
      allStarts.push(seg.x0);
    }
  }
  allStarts.sort((a, b) => a - b);

  // Cluster segment x0 positions into column anchors
  const clusters = [];
  for (const x of allStarts) {
    const match = clusters.find((c) => Math.abs(c.avgX - x) <= colClusterTol);
    if (match) {
      match.pts.push(x);
      match.avgX = match.pts.reduce((s, p) => s + p, 0) / match.pts.length;
    } else {
      clusters.push({ avgX: x, pts: [x] });
    }
  }

  // Keep only columns supported by at least 2 rows (or >= 35% of rows in larger tables)
  const minSupport = Math.max(2, Math.ceil(candidateLines.length * 0.35));
  const anchors = clusters
    .filter((c) => c.pts.length >= minSupport)
    .map((c) => c.avgX)
    .sort((a, b) => a - b);

  // Require 2..10 coherent columns; never create 15+ sparse fragment columns
  if (anchors.length < 2 || anchors.length > 10) return null;

  const rows = [];
  let filledCells = 0;
  const totalCells = candidateLines.length * anchors.length;

  for (const ln of candidateLines) {
    const row = new Array(anchors.length).fill('');
    for (const seg of ln.segments) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < anchors.length; c++) {
        const d = Math.abs(seg.x0 - anchors[c]);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol] ? `${row[bestCol]} ${seg.text}` : seg.text;
    }
    for (const cell of row) {
      if (cell.trim().length > 0) filledCells += 1;
    }
    rows.push(row);
  }

  // Require >= 45% occupancy so sparse word scattering is never accepted as a table
  const occupancy = totalCells > 0 ? filledCells / totalCells : 0;
  if (occupancy < 0.45) return null;

  return {
    type: 'table',
    colCount: anchors.length,
    occupancy: Number(occupancy.toFixed(2)),
    rows
  };
}

function isListOrHeadingStart(text) {
  return /^(\d+[.)]\s+|[-•*▪]\s+|[IVXLCDM]+[.)]\s+|chương\s+\d+|phần\s+\d+|mục\s+\d+)/i.test(text.trim());
}

/**
 * Groups consecutive ordinary text lines into coherent paragraph rows while
 * preserving headings, numbered/bulleted lists, and paragraph spacing.
 */
function groupTextLinesIntoParagraphs(textLines, medianH) {
  if (textLines.length === 0) return [];
  const paragraphs = [];
  let curText = textLines[0].segments.map((s) => s.text).join(' ').trim();
  let prev = textLines[0];

  for (let i = 1; i < textLines.length; i++) {
    const ln = textLines[i];
    const lnText = ln.segments.map((s) => s.text).join(' ').trim();
    const verticalGap = ln.y0 - prev.y1;
    const isNewParaGap = verticalGap > medianH * 0.85;
    const prevEndedSentence = /[.!?:;]$/.test(curText);
    const startsNewBlock = isListOrHeadingStart(lnText);
    const prevWasShortHeading = curText.length < 48 && !curText.includes(',');

    if (isNewParaGap || startsNewBlock || (prevEndedSentence && prevWasShortHeading)) {
      if (curText) paragraphs.push([curText]);
      curText = lnText;
    } else {
      curText = curText ? `${curText} ${lnText}` : lnText;
    }
    prev = ln;
  }
  if (curText) paragraphs.push([curText]);
  return paragraphs;
}

/**
 * Fallback text-only row reconstruction when spatial bboxes are unavailable
 * or when the user manually edited the OCR preview text.
 */
export function parsePlainTextToStructuredRows(text) {
  const lines = String(text || '')
    .normalize('NFC')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  return lines.map((line) => {
    if (line.includes('\t')) {
      return line.split('\t').map((c) => c.trim()).filter(Boolean);
    }
    if (line.includes('|')) {
      return line.split('|').map((c) => c.trim()).filter(Boolean);
    }
    // Split on 3+ consecutive spaces only (avoids accidental 2-space OCR jitter splits)
    if (/ {3,}/.test(line)) {
      return line.split(/ {3,}/).map((c) => c.trim()).filter(Boolean);
    }
    const kv = line.match(/^([^:]{2,40}):\s+(.+)$/);
    if (kv) {
      return [kv[1].trim(), kv[2].trim()];
    }
    return [line];
  });
}

/**
 * Reconstructs coherent Excel rows/blocks from a single page's OCR data.
 *
 * @param {Object} pageData
 * @param {Array} [pageData.blocks]
 * @param {Array} [pageData.words]
 * @param {string} [pageData.text]
 * @returns {{ blocks: Array<{ type: 'table'|'text', rows: string[][] }>, rows: string[][], maxCols: number, method: string }}
 */
export function reconstructOcrLayoutForExcel({ blocks = [], words = [], text = '' } = {}) {
  const spatialWords = collectSpatialWords({ blocks, words });
  const expectedTextLen = String(text || '').replace(/\s+/g, '').length;
  const spatialTextLen = spatialWords.reduce((sum, w) => sum + w.text.replace(/\s+/g, '').length, 0);
  const spatialCoversText = expectedTextLen === 0 || spatialTextLen >= expectedTextLen * 0.8;

  if (spatialWords.length === 0 || !spatialCoversText) {
    const plainRows = parsePlainTextToStructuredRows(text);
    const maxCols = plainRows.reduce((m, r) => Math.max(m, r.length), 1);
    return {
      blocks: plainRows.length > 0 ? [{ type: 'text', rows: plainRows }] : [],
      rows: plainRows,
      maxCols,
      method: 'text_lines'
    };
  }

  const { lines, medianH, medianSpace } = groupWordsIntoVisualLines(spatialWords);
  const segmented = segmentLinesByColumnGap(lines, medianH, medianSpace);

  const reconstructedBlocks = [];
  let idx = 0;

  while (idx < segmented.length) {
    if (segmented[idx].segments.length >= 2) {
      // Collect contiguous multi-column candidate run
      const run = [];
      let j = idx;
      while (j < segmented.length && segmented[j].segments.length >= 2) {
        // Stop table run if there is a large section break (> 2.6 * medianH)
        if (run.length > 0 && (segmented[j].y0 - run[run.length - 1].y1) > medianH * 2.6) {
          break;
        }
        run.push(segmented[j]);
        j++;
      }

      const tableBlock = tryAlignTableBlock(run, medianH);
      if (tableBlock) {
        reconstructedBlocks.push(tableBlock);
        idx = j;
        continue;
      }

      // Not a coherent aligned table — treat these lines conservatively as coherent single-row text
      const fallbackRows = run.map((ln) => [ln.segments.map((s) => s.text).join('  ').trim()]);
      reconstructedBlocks.push({ type: 'text', rows: fallbackRows });
      idx = j;
      continue;
    }

    // Collect contiguous single-segment text lines
    const textRun = [];
    while (idx < segmented.length && segmented[idx].segments.length < 2) {
      textRun.push(segmented[idx]);
      idx++;
    }
    const paraRows = groupTextLinesIntoParagraphs(textRun, medianH);
    if (paraRows.length > 0) {
      reconstructedBlocks.push({ type: 'text', rows: paraRows });
    }
  }

  const flatRows = [];
  let maxCols = 1;
  for (let bIdx = 0; bIdx < reconstructedBlocks.length; bIdx++) {
    const blk = reconstructedBlocks[bIdx];
    for (const r of blk.rows) {
      flatRows.push(r);
      if (r.length > maxCols) maxCols = r.length;
    }
  }

  return {
    blocks: reconstructedBlocks,
    rows: flatRows,
    maxCols,
    method: 'spatial_reconstructed'
  };
}

/**
 * Builds an editable, readable Excel (.xlsx) workbook from reconstructed Camera Scan OCR pages.
 */
export async function buildReconstructedXlsxWorkbook(pageEntries, fileName = 'camera_scan') {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Universal Tools Camera Scan (100% Client-Side)';
  wb.created = new Date();

  const sheet = wb.addWorksheet('Camera Scan OCR');
  const colMaxLen = [];
  let totalDataRows = 0;
  let globalMaxCols = 1;
  const blocksSummary = [];

  const trackWidth = (colIdx, val) => {
    const len = String(val || '').length;
    colMaxLen[colIdx] = Math.max(colMaxLen[colIdx] || 12, Math.min(68, len + 4));
  };

  for (let pIdx = 0; pIdx < pageEntries.length; pIdx++) {
    const entry = pageEntries[pIdx];
    const layout = reconstructOcrLayoutForExcel({
      blocks: entry.blocks || [],
      words: entry.words || [],
      text: entry.text || ''
    });

    if (layout.maxCols > globalMaxCols) globalMaxCols = layout.maxCols;
    blocksSummary.push({
      pageNumber: entry.pageNumber,
      method: layout.method,
      blockCount: layout.blocks.length,
      tableBlocks: layout.blocks.filter((b) => b.type === 'table').length,
      maxCols: layout.maxCols
    });

    // Add page separator only for multi-page sessions
    if (pageEntries.length > 1) {
      if (pIdx > 0) sheet.addRow([]);
      const pgRow = sheet.addRow([`Trang ${entry.pageNumber}`]);
      pgRow.font = { bold: true };
      trackWidth(0, `Trang ${entry.pageNumber}`);
    }

    for (let bIdx = 0; bIdx < layout.blocks.length; bIdx++) {
      const blk = layout.blocks[bIdx];
      if (bIdx > 0) {
        // Single clean visual separator between distinct blocks (e.g. text -> table)
        sheet.addRow([]);
      }
      for (let rIdx = 0; rIdx < blk.rows.length; rIdx++) {
        const safeRow = blk.rows[rIdx].map((val) => neutralizeFormula(val));
        const excelRow = sheet.addRow(safeRow);
        excelRow.alignment = { vertical: 'top', wrapText: true };
        if (blk.type === 'table' && rIdx === 0) {
          excelRow.font = { bold: true };
        }
        safeRow.forEach((v, cIdx) => trackWidth(cIdx, v));
        totalDataRows += 1;
      }
    }
  }

  for (let c = 0; c < Math.max(globalMaxCols, colMaxLen.length); c++) {
    const col = sheet.getColumn(c + 1);
    col.width = Math.max(14, Math.min(68, colMaxLen[c] || 36));
  }

  const buf = await wb.xlsx.writeBuffer();
  const xlsxBytes = new Uint8Array(buf);
  const xlsxBlob = new Blob([xlsxBytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });

  const cleanBase = String(fileName || 'camera_scan')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_\-\u00C0-\u1EF9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '') || 'camera_scan';

  return {
    xlsxBlob,
    xlsxBytes,
    filename: `${cleanBase}_excel.xlsx`,
    rowCount: totalDataRows,
    maxCols: globalMaxCols,
    blocksSummary
  };
}
