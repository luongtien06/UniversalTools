/**
 * Universal Tools - Table Structure Analyzer (WP-2.3.3)
 * Reconstructs 2D grid matrix (R x C), detects Colspans/Rowspans, headers,
 * preserves rectangular matrix shape with empty cell interpolation,
 * and handles multi-page table continuity.
 */

/**
 * Reconstructs a 2D matrix of cells from a detected table descriptor.
 * 
 * @param {Object} tableDescriptor - Table metadata from tableDetectionEngine
 * @returns {Object} Structured table model
 */
export function reconstructTableGrid(tableDescriptor) {
  const { rowDividers, colDividers, textItems, id, pageNumber, confidence, type } = tableDescriptor;

  const numRows = Math.max(1, rowDividers.length - 1);
  const numCols = Math.max(1, colDividers.length - 1);

  // Initialize empty R x C cell matrix
  const grid = [];
  for (let r = 0; r < numRows; r++) {
    const row = [];
    for (let c = 0; c < numCols; c++) {
      row.push({
        row: r,
        col: c,
        text: '',
        items: [],
        colSpan: 1,
        rowSpan: 1,
        isMergedTarget: false
      });
    }
    grid.push(row);
  }

  // Assign text items to cells
  for (const item of textItems) {
    const cx = item.x + (item.width || 0) / 2;
    const cy = item.y + (item.height || 0) / 2;

    // Find row
    let targetR = -1;
    for (let r = 0; r < numRows; r++) {
      const top = rowDividers[r] - 3.0;
      const bottom = rowDividers[r + 1] + 3.0;
      if (cy >= top && cy <= bottom) {
        targetR = r;
        break;
      }
    }

    // Find column
    let targetC = -1;
    for (let c = 0; c < numCols; c++) {
      const left = colDividers[c] - 3.0;
      const right = colDividers[c + 1] + 3.0;
      if (cx >= left && cx <= right) {
        targetC = c;
        break;
      }
    }

    // Snapping fallback if slightly outside dividers
    if (targetR === -1) {
      if (cy < rowDividers[0]) targetR = 0;
      else if (cy > rowDividers[numRows]) targetR = numRows - 1;
      else {
        // Find closest row
        let minDist = Infinity;
        for (let r = 0; r < numRows; r++) {
          const mid = (rowDividers[r] + rowDividers[r + 1]) / 2;
          const d = Math.abs(cy - mid);
          if (d < minDist) {
            minDist = d;
            targetR = r;
          }
        }
      }
    }

    if (targetC === -1) {
      if (cx < colDividers[0]) targetC = 0;
      else if (cx > colDividers[numCols]) targetC = numCols - 1;
      else {
        let minDist = Infinity;
        for (let c = 0; c < numCols; c++) {
          const mid = (colDividers[c] + colDividers[c + 1]) / 2;
          const d = Math.abs(cx - mid);
          if (d < minDist) {
            minDist = d;
            targetC = c;
          }
        }
      }
    }

    if (targetR >= 0 && targetR < numRows && targetC >= 0 && targetC < numCols) {
      grid[targetR][targetC].items.push(item);
    }
  }

  // Format cell texts
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = grid[r][c];
      if (cell.items.length > 0) {
        // Sort items by Y, then by X
        cell.items.sort((a, b) => a.y - b.y || a.x - b.x);
        cell.text = cell.items.map(it => it.str).join(' ').trim();
      }
    }
  }

  // DETECT MERGES (COLSPAN & ROWSPAN)
  const merges = [];

  // 1. Colspan Detection: Cell in column c has items spanning across to c + span
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = grid[r][c];
      if (cell.items.length > 0 && !cell.isMergedTarget) {
        const maxX = Math.max(...cell.items.map(it => it.x + it.width));
        // Check if maxX penetrates into column c+1 and column c+1 is empty
        let span = 1;
        while (c + span < numCols && maxX > colDividers[c + span] + 8.0 && grid[r][c + span].items.length === 0) {
          grid[r][c + span].isMergedTarget = true;
          span++;
        }
        if (span > 1) {
          cell.colSpan = span;
          merges.push({
            s: { r, c },
            e: { r, c: c + span - 1 }
          });
        }
      }
    }
  }

  // 2. Rowspan Detection: Non-empty cell with consecutive empty cells below
  for (let c = 0; c < numCols; c++) {
    for (let r = 0; r < numRows; r++) {
      const cell = grid[r][c];
      if (cell.items.length > 0 && !cell.isMergedTarget && cell.colSpan === 1) {
        let span = 1;
        while (r + span < numRows && grid[r + span][c].items.length === 0 && !grid[r + span][c].isMergedTarget) {
          // Verify that other columns in row r+span are NOT all empty (i.e. not an empty spacer row)
          const otherColsHaveData = grid[r + span].some((other, oc) => oc !== c && other.items.length > 0);
          if (otherColsHaveData) {
            grid[r + span][c].isMergedTarget = true;
            span++;
          } else {
            break;
          }
        }
        if (span > 1) {
          cell.rowSpan = span;
          merges.push({
            s: { r, c },
            e: { r: r + span - 1, c }
          });
        }
      }
    }
  }

  // Infer header row (usually row 0)
  const headerRowIndex = 0;

  return {
    id,
    pageNumber,
    type,
    confidence,
    numRows,
    numCols,
    grid,
    merges,
    headerRowIndex,
    colDividers,
    rowDividers
  };
}

/**
 * Checks if two tables on consecutive pages represent the same continuous table.
 */
export function areTablesContinuous(tableA, tableB) {
  if (!tableA || !tableB) return false;
  if (tableB.pageNumber !== tableA.pageNumber + 1) return false;

  // Criterion 1: Matching number of columns
  if (tableA.numCols !== tableB.numCols) return false;

  // Criterion 2: Column divider alignment within 8pt
  for (let c = 0; c < tableA.colDividers.length; c++) {
    const divA = tableA.colDividers[c];
    const divB = tableB.colDividers[c];
    if (divA !== undefined && divB !== undefined) {
      if (Math.abs(divA - divB) > 8.0) {
        return false;
      }
    }
  }

  // Criterion 3: Either repeated header or high structural similarity
  const headerA = tableA.grid[0]?.map(cell => cell.text.toLowerCase().trim()).join('|') || '';
  const headerB = tableB.grid[0]?.map(cell => cell.text.toLowerCase().trim()).join('|') || '';

  const isRepeatedHeader = headerA.length > 0 && headerA === headerB;

  return isRepeatedHeader || (tableA.confidence >= 0.8 && tableB.confidence >= 0.8);
}

/**
 * Merges a continuous tableB into tableA.
 */
export function mergeContinuousTables(tableA, tableB) {
  const headerA = tableA.grid[0]?.map(c => c.text.toLowerCase().trim()).join('|');
  const headerB = tableB.grid[0]?.map(c => c.text.toLowerCase().trim()).join('|');

  // If header is repeated on table B, skip row 0 of table B
  const startRowB = (headerA === headerB) ? 1 : 0;
  const startRowIdxA = tableA.numRows;

  for (let r = startRowB; r < tableB.numRows; r++) {
    const newRow = [];
    for (let c = 0; c < tableB.numCols; c++) {
      const origCell = tableB.grid[r][c];
      newRow.push({
        ...origCell,
        row: startRowIdxA + (r - startRowB)
      });
    }
    tableA.grid.push(newRow);
  }

  // Adjust and append merges from table B
  for (const merge of tableB.merges) {
    if (merge.s.r >= startRowB) {
      const offset = startRowIdxA - startRowB;
      tableA.merges.push({
        s: { r: merge.s.r + offset, c: merge.s.c },
        e: { r: merge.e.r + offset, c: merge.e.c }
      });
    }
  }

  tableA.numRows = tableA.grid.length;
  tableA.isMultiPage = true;
  tableA.endPageNumber = tableB.pageNumber;
  return tableA;
}
