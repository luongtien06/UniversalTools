/**
 * Universal Tools - PDF Text Extractor (WP-2.3.2)
 * Robust extraction of text from PDF pages with Viewport coordinate normalization,
 * adaptive baseline line grouping, multi-column awareness, heading inference,
 * style mapping (bold/italic), and Vietnamese Unicode NFC preservation.
 */

/**
 * Calculates the median of an array of numbers.
 * @param {number[]} numbers
 * @returns {number}
 */
function calculateMedian(numbers) {
  if (!numbers || numbers.length === 0) return 11.0;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Normalizes string to Unicode NFC and removes invalid control characters
 * while preserving newlines and tabs.
 * @param {string} str
 * @returns {string}
 */
export function normalizeUnicode(str) {
  if (!str) return '';
  return str.normalize('NFC').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

/**
 * Extracts raw text items and transforms them into normalized viewport coordinates.
 * Handles Portrait, Landscape, Rotation (0, 90, 180, 270), and Mixed Page Dimensions.
 * 
 * @param {Object} page - PDFPageProxy from PDF.js
 * @returns {Promise<{ items: Object[], viewport: Object, totalChars: number }>}
 */
export async function extractNormalizedTextItems(page) {
  // Use actual page rotation to construct standard viewport (top-left is 0,0)
  const rotation = typeof page.rotate === 'number' ? page.rotate : 0;
  const viewport = page.getViewport({ scale: 1.0, rotation });
  const textContent = await page.getTextContent({ normalizeWhitespace: true });

  const rawItems = textContent.items || [];
  const styles = textContent.styles || {};
  const normalizedItems = [];
  let totalChars = 0;

  for (const item of rawItems) {
    if (!item.str || item.str.length === 0) continue;

    const rawStr = normalizeUnicode(item.str);
    if (!rawStr) continue;

    totalChars += rawStr.trim().length;

    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    const [a, b, c, d, tx, ty] = transform;

    // Viewport convertToViewportPoint ensures standard (x, y) where (0,0) is top-left
    // regardless of whether page is rotated 0, 90, 180, or 270 degrees
    const [xVp, yVp] = viewport.convertToViewportPoint(tx, ty);

    // Font size estimation based on transform vector length
    const fontScaleX = Math.sqrt(a * a + b * b);
    const fontScaleY = Math.sqrt(c * c + d * d);
    const fontSize = Math.max(fontScaleX, fontScaleY, Math.abs(d), Math.abs(a), 8.0);

    const widthVp = (item.width || 0) * viewport.scale;
    const heightVp = (item.height || fontSize) * viewport.scale;

    // Font family and style identification
    const fontObj = styles[item.fontName] || {};
    const fontName = (item.fontName || fontObj.fontFamily || '').toLowerCase();

    const isBold = /(bold|black|heavy|w[6-9]|medi)/i.test(fontName);
    const isItalic = /(italic|oblique|slanted)/i.test(fontName);

    normalizedItems.push({
      str: rawStr,
      x: xVp,
      y: yVp,
      width: widthVp,
      height: heightVp,
      fontSize,
      fontName: item.fontName,
      isBold,
      isItalic
    });
  }

  return {
    items: normalizedItems,
    viewport: {
      width: viewport.width,
      height: viewport.height,
      rotation
    },
    totalChars
  };
}

/**
 * Groups normalized text items into visual lines using adaptive baseline tolerance.
 * 
 * @param {Object[]} items - Normalized text items
 * @param {number} pageWidth - Viewport width
 * @returns {Object[]} Array of visual lines
 */
export function groupIntoVisualLines(items, pageWidth = 612) {
  if (!items || items.length === 0) return [];

  // Sort primarily top-to-bottom (Y ascending), secondarily left-to-right (X ascending)
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);

  const lines = [];
  let currentLine = [];
  let currentY = null;
  let currentFontSize = 11.0;

  for (const item of sorted) {
    // Adaptive tolerance: larger font = larger vertical tolerance, smaller font = tighter
    const tolerance = Math.max(2.0, Math.min(6.0, item.fontSize * 0.25));

    if (currentY === null || Math.abs(item.y - currentY) <= tolerance) {
      currentLine.push(item);
      if (currentY === null) {
        currentY = item.y;
        currentFontSize = item.fontSize;
      } else {
        // Weighted average baseline
        currentY = (currentY + item.y) / 2;
        currentFontSize = Math.max(currentFontSize, item.fontSize);
      }
    } else {
      // Finalize current line
      currentLine.sort((a, b) => a.x - b.x);
      lines.push({
        y: currentY,
        fontSize: currentFontSize,
        items: currentLine
      });

      // Start new line
      currentLine = [item];
      currentY = item.y;
      currentFontSize = item.fontSize;
    }
  }

  if (currentLine.length > 0) {
    currentLine.sort((a, b) => a.x - b.x);
    lines.push({
      y: currentY,
      fontSize: currentFontSize,
      items: currentLine
    });
  }

  return lines;
}

/**
 * Detects if lines exhibit a multi-column structure and reorders them by column flow.
 * 
 * @param {Object[]} lines - Visual lines
 * @param {number} pageWidth - Viewport width
 * @returns {Object[]} Lines in natural reading order
 */
export function reorderMultiColumnLines(lines, pageWidth) {
  if (!lines || lines.length < 6 || !pageWidth) return lines;

  const halfWidth = pageWidth / 2;
  const leftLines = [];
  const rightLines = [];
  let spanningCount = 0;

  for (const line of lines) {
    const minX = line.items[0]?.x || 0;
    const lastItem = line.items[line.items.length - 1];
    const maxX = (lastItem?.x || 0) + (lastItem?.width || 0);

    // If a line spans significantly across the center gutter
    if (minX < halfWidth - 30 && maxX > halfWidth + 30) {
      spanningCount++;
    } else if (maxX <= halfWidth + 20) {
      leftLines.push(line);
    } else if (minX >= halfWidth - 20) {
      rightLines.push(line);
    } else {
      leftLines.push(line);
    }
  }

  // If over 60% of lines cleanly split into left/right columns and few span across
  if (leftLines.length >= 3 && rightLines.length >= 3 && spanningCount / lines.length < 0.25) {
    // Sort left column top-to-bottom, then right column top-to-bottom
    leftLines.sort((a, b) => a.y - b.y);
    rightLines.sort((a, b) => a.y - b.y);
    return [...leftLines, ...rightLines];
  }

  return lines;
}

/**
 * Reconstructs visual lines into structured paragraphs and headings.
 * 
 * @param {Object[]} lines - Visual lines
 * @param {number} medianBodySize - Median font size of the document/page
 * @returns {Object[]} Array of blocks { type, text, runs, fontSize, bold, italics }
 */
export function reconstructBlocks(lines, medianBodySize = 11.0) {
  if (!lines || lines.length === 0) return [];

  const blocks = [];
  let currentRuns = [];
  let currentBlockType = 'paragraph';
  let lastLineY = null;
  let lastLineHeight = 12.0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineFontSize = line.fontSize || medianBodySize;
    const isBigFont = lineFontSize >= medianBodySize * 1.35 || lineFontSize >= 15.0;
    const isMediumFont = lineFontSize >= medianBodySize * 1.18 && line.items.some(it => it.isBold);

    // Determine heading level for this line
    let inferredType = 'paragraph';
    if (lineFontSize >= medianBodySize * 1.7 || lineFontSize >= 20.0) {
      inferredType = 'heading1';
    } else if (isBigFont) {
      inferredType = 'heading2';
    } else if (isMediumFont) {
      inferredType = 'heading3';
    }

    // Build runs for this line, restoring inter-word spaces
    const lineRuns = [];
    for (let j = 0; j < line.items.length; j++) {
      const item = line.items[j];
      let str = item.str;

      if (j > 0) {
        const prevItem = line.items[j - 1];
        const gap = item.x - (prevItem.x + prevItem.width);
        const spaceThreshold = item.fontSize * 0.18;

        if (gap > spaceThreshold && !prevItem.str.endsWith(' ') && !str.startsWith(' ')) {
          str = ' ' + str;
        }
      }

      lineRuns.push({
        text: str,
        size: item.fontSize,
        bold: item.isBold,
        italics: item.isItalic
      });
    }

    // Check if we should break into a new paragraph/block
    const verticalGap = lastLineY !== null ? line.y - lastLineY : 0;
    const isParagraphBreak =
      inferredType !== 'paragraph' ||
      currentBlockType !== 'paragraph' ||
      verticalGap > lastLineHeight * 1.5;

    if (isParagraphBreak && currentRuns.length > 0) {
      blocks.push({
        type: currentBlockType,
        runs: currentRuns,
        text: currentRuns.map(r => r.text).join('')
      });
      currentRuns = [];
    }

    // Append to current runs
    if (currentRuns.length > 0 && !currentRuns[currentRuns.length - 1].text.endsWith(' ')) {
      currentRuns.push({ text: ' ', size: lineFontSize, bold: false, italics: false });
    }
    currentRuns.push(...lineRuns);
    currentBlockType = inferredType;

    lastLineY = line.y;
    lastLineHeight = Math.max(lineFontSize, 12.0);
  }

  if (currentRuns.length > 0) {
    blocks.push({
      type: currentBlockType,
      runs: currentRuns,
      text: currentRuns.map(r => r.text).join('')
    });
  }

  return blocks;
}

/**
 * Extracts and reconstructs all structured text blocks from a PDF page.
 * 
 * @param {Object} page - PDFPageProxy
 * @returns {Promise<{ pageNumber: number, width: number, height: number, blocks: Object[], charCount: number }>}
 */
export async function extractPageBlocks(page) {
  const { items, viewport, totalChars } = await extractNormalizedTextItems(page);

  if (items.length === 0) {
    return {
      pageNumber: page.pageNumber,
      width: viewport.width,
      height: viewport.height,
      blocks: [],
      charCount: 0
    };
  }

  const allFontSizes = items.map(it => it.fontSize);
  const medianBodySize = calculateMedian(allFontSizes);

  // Group into visual lines
  const visualLines = groupIntoVisualLines(items, viewport.width);

  // Check multi-column structure
  const orderedLines = reorderMultiColumnLines(visualLines, viewport.width);

  // Reconstruct into paragraphs and headings
  const blocks = reconstructBlocks(orderedLines, medianBodySize);

  return {
    pageNumber: page.pageNumber,
    width: viewport.width,
    height: viewport.height,
    blocks,
    charCount: totalChars
  };
}
