/**
 * Universal Tools - Table Detection Engine (WP-2.3.3)
 * Implements Ruling-Line Detection, Text-Alignment Detection, and Hybrid Fusion
 * to accurately identify tables, bounding boxes, and grid boundaries on a PDF page.
 */

/**
 * Merges co-linear line segments that are close together.
 */
function mergeColinearHorizontal(lines, toleranceY = 2.5, maxGapX = 6.0) {
  if (!lines || lines.length === 0) return [];

  // Group by Y
  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const merged = [];

  for (const line of sorted) {
    let matched = false;
    for (const m of merged) {
      if (Math.abs(m.y - line.y) <= toleranceY) {
        // Check overlap or small gap on X
        if (line.x1 <= m.x2 + maxGapX && line.x2 >= m.x1 - maxGapX) {
          m.x1 = Math.min(m.x1, line.x1);
          m.x2 = Math.max(m.x2, line.x2);
          m.length = m.x2 - m.x1;
          m.y = (m.y + line.y) / 2;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      merged.push({ ...line });
    }
  }

  return merged.filter(l => l.length >= 15.0);
}

/**
 * Merges co-linear vertical line segments that are close together.
 */
function mergeColinearVertical(lines, toleranceX = 2.5, maxGapY = 6.0) {
  if (!lines || lines.length === 0) return [];

  const sorted = [...lines].sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const merged = [];

  for (const line of sorted) {
    let matched = false;
    for (const m of merged) {
      if (Math.abs(m.x - line.x) <= toleranceX) {
        // Check overlap or small gap on Y
        if (line.y1 <= m.y2 + maxGapY && line.y2 >= m.y1 - maxGapY) {
          m.y1 = Math.min(m.y1, line.y1);
          m.y2 = Math.max(m.y2, line.y2);
          m.length = m.y2 - m.y1;
          m.x = (m.x + line.x) / 2;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      merged.push({ ...line });
    }
  }

  return merged.filter(l => l.length >= 15.0);
}

/**
 * Groups raw text items into visual lines using an adaptive baseline tolerance.
 */
export function groupTextIntoLines(textItems) {
  if (!textItems || textItems.length === 0) return [];

  const sorted = [...textItems].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];

  for (const item of sorted) {
    const fontSize = item.fontSize || 10.0;
    const tolerance = Math.max(2.0, Math.min(6.0, fontSize * 0.25));

    let matchedLine = null;
    for (const line of lines) {
      if (Math.abs(line.avgY - item.y) <= tolerance) {
        matchedLine = line;
        break;
      }
    }

    if (matchedLine) {
      matchedLine.items.push(item);
      matchedLine.avgY = matchedLine.items.reduce((s, it) => s + it.y, 0) / matchedLine.items.length;
    } else {
      lines.push({
        avgY: item.y,
        items: [item]
      });
    }
  }

  // Sort each line items by X
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }

  // Sort lines top to bottom
  lines.sort((a, b) => a.avgY - b.avgY);
  return lines;
}

/**
 * Detects tables on a page using Ruling-Line, Text-Alignment, or Hybrid methods.
 * 
 * @param {Object} pageData - Output from pdfTableExtractor.extractPageData()
 * @returns {Object[]} Array of detected table descriptors
 */
export function detectTablesOnPage(pageData) {
  const { textItems, horizontalLines: rawH, verticalLines: rawV, pageNumber } = pageData;

  const hLines = mergeColinearHorizontal(rawH);
  const vLines = mergeColinearVertical(rawV);

  const detectedTables = [];

  // METHOD 1: RULING-LINE DETECTION (GRID TABLES)
  if (hLines.length >= 2 && vLines.length >= 2) {
    // Cluster horizontal lines by Y
    const yCoords = [...new Set(hLines.map(l => Math.round(l.y)))].sort((a, b) => a - b);
    const xCoords = [...new Set(vLines.map(l => Math.round(l.x)))].sort((a, b) => a - b);

    // Group close coordinates within 4pt
    const clusterCoords = (coords) => {
      const clustered = [];
      for (const c of coords) {
        const last = clustered[clustered.length - 1];
        if (last !== undefined && Math.abs(last - c) <= 4.0) {
          clustered[clustered.length - 1] = (last + c) / 2;
        } else {
          clustered.push(c);
        }
      }
      return clustered;
    };

    const finalY = clusterCoords(yCoords);
    const finalX = clusterCoords(xCoords);

    if (finalY.length >= 2 && finalX.length >= 2) {
      const minX = finalX[0];
      const maxX = finalX[finalX.length - 1];
      const minY = finalY[0];
      const maxY = finalY[finalY.length - 1];

      // Collect text items that fall inside table bounding box (with 3pt padding)
      const tableTextItems = textItems.filter(item => {
        const cx = item.x + (item.width || 0) / 2;
        const cy = item.y + (item.height || 0) / 2;
        return cx >= minX - 4.0 && cx <= maxX + 4.0 && cy >= minY - 4.0 && cy <= maxY + 4.0;
      });

      if (tableTextItems.length > 0) {
        detectedTables.push({
          id: `page_${pageNumber}_table_1`,
          pageNumber,
          type: 'ruling_grid',
          bbox: { x1: minX, y1: minY, x2: maxX, y2: maxY },
          rowDividers: finalY,
          colDividers: finalX,
          textItems: tableTextItems,
          confidence: 0.95
        });
      }
    }
  }

  // METHOD 2: PARTIAL RULING / STRIPED TABLE (HORIZONTAL LINES ONLY)
  if (detectedTables.length === 0 && hLines.length >= 3 && vLines.length < 2) {
    const yCoords = [...new Set(hLines.map(l => Math.round(l.y)))].sort((a, b) => a - b);
    const minY = yCoords[0];
    const maxY = yCoords[yCoords.length - 1];
    const minX = Math.min(...hLines.map(l => l.x1));
    const maxX = Math.max(...hLines.map(l => l.x2));

    const tableItems = textItems.filter(it => it.y >= minY - 4.0 && it.y <= maxY + 4.0);
    if (tableItems.length >= 4) {
      // Use text items to infer column intervals
      const lines = groupTextIntoLines(tableItems);
      const colGaps = inferColumnBoundaries(lines, minX, maxX);

      if (colGaps.length >= 2) {
        let finalRowDividers = yCoords;
        if (lines.length > yCoords.length - 1) {
          finalRowDividers = [minY - 5.0];
          for (let i = 0; i < lines.length - 1; i++) {
            finalRowDividers.push((lines[i].avgY + lines[i + 1].avgY) / 2);
          }
          finalRowDividers.push(maxY + 5.0);
        }

        detectedTables.push({
          id: `page_${pageNumber}_table_striped`,
          pageNumber,
          type: 'partial_ruling',
          bbox: { x1: minX, y1: minY, x2: maxX, y2: maxY },
          rowDividers: finalRowDividers,
          colDividers: colGaps,
          textItems: tableItems,
          confidence: 0.82
        });
      }
    }
  }

  // METHOD 3: TEXT-ALIGNMENT DETECTION (BORDERLESS TABLES)
  if (detectedTables.length === 0 && textItems.length >= 4) {
    const lines = groupTextIntoLines(textItems);
    const borderlessTables = findBorderlessTables(lines, pageNumber);
    detectedTables.push(...borderlessTables);
  }

  return detectedTables;
}

/**
 * Infers column boundary positions from horizontal intervals of text in lines.
 */
function inferColumnBoundaries(lines, tableMinX, tableMaxX) {
  if (lines.length === 0) return [tableMinX, tableMaxX];

  // Collect starting X coordinates across lines
  const startXs = [];
  for (const line of lines) {
    for (const item of line.items) {
      startXs.push(item.x);
    }
  }

  startXs.sort((a, b) => a - b);
  const clusters = [];
  for (const x of startXs) {
    let matched = clusters.find(c => Math.abs(c.avgX - x) <= 20.0);
    if (matched) {
      matched.points.push(x);
      matched.avgX = matched.points.reduce((s, p) => s + p, 0) / matched.points.length;
    } else {
      clusters.push({ avgX: x, points: [x] });
    }
  }

  // Filter significant column clusters (at least 20% of lines support it)
  const minSupport = Math.max(2, Math.floor(lines.length * 0.25));
  const validCols = clusters
    .filter(c => c.points.length >= minSupport)
    .map(c => Math.round(c.avgX))
    .sort((a, b) => a - b);

  if (validCols.length < 2) {
    return [tableMinX, tableMaxX];
  }

  // Prepend left margin and append right margin
  const colDividers = [Math.min(tableMinX, validCols[0] - 10)];
  for (let i = 0; i < validCols.length - 1; i++) {
    colDividers.push((validCols[i] + validCols[i + 1]) / 2);
  }
  colDividers.push(Math.max(tableMaxX, validCols[validCols.length - 1] + 80));

  return colDividers;
}

/**
 * Finds borderless table regions in lines of text.
 */
function findBorderlessTables(lines, pageNumber) {
  const tables = [];
  let candidateLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check if line has multiple spaced columns (gap >= 15pt)
    let colCount = 1;
    for (let j = 0; j < line.items.length - 1; j++) {
      const prev = line.items[j];
      const next = line.items[j + 1];
      const gap = next.x - (prev.x + prev.width);
      if (gap >= 14.0) {
        colCount++;
      }
    }

    // A tabular line has >= 2 columns or is part of an active multi-line table candidate
    if (colCount >= 2) {
      candidateLines.push(line);
    } else {
      // Check if previous candidate block forms a valid table (>= 2 lines)
      if (candidateLines.length >= 2) {
        const table = buildBorderlessTableDescriptor(candidateLines, pageNumber, tables.length + 1);
        if (table) tables.push(table);
      }
      candidateLines = [];
    }
  }

  if (candidateLines.length >= 2) {
    const table = buildBorderlessTableDescriptor(candidateLines, pageNumber, tables.length + 1);
    if (table) tables.push(table);
  }

  return tables;
}

/**
 * Builds a table descriptor from contiguous candidate tabular lines.
 */
function buildBorderlessTableDescriptor(lines, pageNumber, index) {
  const allItems = lines.flatMap(l => l.items);
  if (allItems.length < 4) return null;

  const minX = Math.min(...allItems.map(it => it.x));
  const maxX = Math.max(...allItems.map(it => it.x + it.width));
  const minY = Math.min(...allItems.map(it => it.y));
  const maxY = Math.max(...allItems.map(it => it.y + it.height));

  const colDividers = inferColumnBoundaries(lines, minX, maxX);
  if (colDividers.length < 3) { // Needs at least 2 columns (3 dividers)
    return null;
  }

  // Row dividers computed between line midpoints
  const rowDividers = [minY - 5.0];
  for (let i = 0; i < lines.length - 1; i++) {
    rowDividers.push((lines[i].avgY + lines[i + 1].avgY) / 2);
  }
  rowDividers.push(maxY + 5.0);

  return {
    id: `page_${pageNumber}_borderless_${index}`,
    pageNumber,
    type: 'borderless',
    bbox: { x1: minX, y1: minY, x2: maxX, y2: maxY },
    rowDividers,
    colDividers,
    textItems: allItems,
    confidence: 0.75
  };
}
