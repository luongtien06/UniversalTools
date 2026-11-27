/**
 * Universal Tools - PDF Table Extractor (WP-2.3.3)
 * Extracts normalized text items and vector graphics ruling lines from PDF pages,
 * normalizing all coordinates into top-down Viewport space across rotations (0, 90, 180, 270)
 * and mixed dimensions.
 */

import { normalizeUnicode } from '../word/pdfTextExtractor.js';
import { getPdfjs } from '../../pdf/pdfEngine.js';

/**
 * Multiplies two 2D affine transformation matrices [a, b, c, d, e, f].
 */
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

/**
 * Transforms a 2D point [x, y] using an affine transform matrix.
 */
function applyTransform([x, y], [a, b, c, d, e, f]) {
  return [
    a * x + c * y + e,
    b * x + d * y + f
  ];
}

/**
 * Extracts normalized text items and vector ruling lines from a PDFPageProxy.
 * 
 * @param {Object} page - PDFPageProxy from PDF.js
 * @returns {Promise<{
 *   pageNumber: number,
 *   width: number,
 *   height: number,
 *   rotation: number,
 *   textItems: Object[],
 *   horizontalLines: Object[],
 *   verticalLines: Object[],
 *   totalTextChars: number
 * }>}
 */
export async function extractPageData(page) {
  const pdfjs = await getPdfjs();
  const OPS = pdfjs.OPS || {};

  const rotation = typeof page.rotate === 'number' ? page.rotate : 0;
  const viewport = page.getViewport({ scale: 1.0, rotation });
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;

  // 1. EXTRACT NORMALIZED TEXT ITEMS
  const textContent = await page.getTextContent({ normalizeWhitespace: true });
  const rawItems = textContent.items || [];
  const styles = textContent.styles || {};
  const textItems = [];
  let totalTextChars = 0;

  for (const item of rawItems) {
    if (!item.str || item.str.length === 0) continue;

    const rawStr = normalizeUnicode(item.str);
    if (!rawStr || rawStr.trim().length === 0) continue;

    totalTextChars += rawStr.trim().length;

    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    const [a, b, c, d, tx, ty] = transform;

    // Viewport convertToViewportPoint ensures standard top-down (x, y) where (0,0) is top-left
    const [xVp, yVp] = viewport.convertToViewportPoint(tx, ty);

    const fontScaleX = Math.sqrt(a * a + b * b);
    const fontScaleY = Math.sqrt(c * c + d * d);
    const fontSize = Math.max(fontScaleX, fontScaleY, Math.abs(d), Math.abs(a), 8.0);

    const widthVp = (item.width || 0) * viewport.scale;
    const heightVp = (item.height || fontSize) * viewport.scale;

    const fontObj = styles[item.fontName] || {};
    const fontName = (item.fontName || fontObj.fontFamily || '').toLowerCase();
    const isBold = /(bold|black|heavy|w[6-9]|medi)/i.test(fontName);
    const isItalic = /(italic|oblique|slanted)/i.test(fontName);

    textItems.push({
      str: rawStr,
      x: xVp,
      y: yVp - fontSize, // baseline to top coordinate
      baselineY: yVp,
      width: widthVp,
      height: heightVp,
      fontSize,
      isBold,
      isItalic
    });
  }

  // 2. EXTRACT VECTOR RULING LINES FROM OPERATOR LIST
  const horizontalLines = [];
  const verticalLines = [];

  try {
    const opList = await page.getOperatorList();
    const fnArray = opList.fnArray || [];
    const argsArray = opList.argsArray || [];

    let ctm = [1, 0, 0, 1, 0, 0];
    const ctmStack = [];
    let currentPoint = [0, 0];

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];

      if (fn === OPS.save) {
        ctmStack.push([...ctm]);
      } else if (fn === OPS.restore) {
        if (ctmStack.length > 0) {
          ctm = ctmStack.pop();
        }
      } else if (fn === OPS.transform) {
        if (Array.isArray(args) && args.length >= 6) {
          ctm = multiplyTransform(ctm, args);
        }
      } else if (fn === OPS.constructPath) {
        if (!Array.isArray(args) || args.length < 2) continue;
        const subOps = args[0] || [];
        const coords = args[1] || [];

        let cIdx = 0;
        for (let s = 0; s < subOps.length; s++) {
          const subOp = subOps[s];

          if (subOp === OPS.rectangle) {
            // rectangle: x, y, width, height in PDF coordinates
            const rx = coords[cIdx++];
            const ry = coords[cIdx++];
            const rw = coords[cIdx++];
            const rh = coords[cIdx++];

            // Apply CTM then viewport transform to 4 corners
            const p1 = applyTransform([rx, ry], ctm);
            const p2 = applyTransform([rx + rw, ry + rh], ctm);

            const [v1x, v1y] = viewport.convertToViewportPoint(p1[0], p1[1]);
            const [v2x, v2y] = viewport.convertToViewportPoint(p2[0], p2[1]);

            const minX = Math.min(v1x, v2x);
            const maxX = Math.max(v1x, v2x);
            const minY = Math.min(v1y, v2y);
            const maxY = Math.max(v1y, v2y);
            const w = maxX - minX;
            const h = maxY - minY;

            // Thin filled rectangle used as horizontal line
            if (h <= 4.0 && w >= 10.0) {
              horizontalLines.push({
                y: (minY + maxY) / 2,
                x1: minX,
                x2: maxX,
                length: w,
                thickness: h
              });
            }
            // Thin filled rectangle used as vertical line
            else if (w <= 4.0 && h >= 10.0) {
              verticalLines.push({
                x: (minX + maxX) / 2,
                y1: minY,
                y2: maxY,
                length: h,
                thickness: w
              });
            }
            // Closed table/cell box: decompose into 4 bounding lines
            else if (w >= 10.0 && h >= 10.0) {
              horizontalLines.push(
                { y: minY, x1: minX, x2: maxX, length: w, thickness: 1 },
                { y: maxY, x1: minX, x2: maxX, length: w, thickness: 1 }
              );
              verticalLines.push(
                { x: minX, y1: minY, y2: maxY, length: h, thickness: 1 },
                { x: maxX, y1: minY, y2: maxY, length: h, thickness: 1 }
              );
            }
          } else if (subOp === OPS.moveTo) {
            const mx = coords[cIdx++];
            const my = coords[cIdx++];
            currentPoint = [mx, my];
          } else if (subOp === OPS.lineTo) {
            const lx = coords[cIdx++];
            const ly = coords[cIdx++];

            const p1 = applyTransform(currentPoint, ctm);
            const p2 = applyTransform([lx, ly], ctm);

            const [v1x, v1y] = viewport.convertToViewportPoint(p1[0], p1[1]);
            const [v2x, v2y] = viewport.convertToViewportPoint(p2[0], p2[1]);

            const dx = Math.abs(v1x - v2x);
            const dy = Math.abs(v1y - v2y);

            // Horizontal line
            if (dy <= 2.5 && dx >= 10.0) {
              horizontalLines.push({
                y: (v1y + v2y) / 2,
                x1: Math.min(v1x, v2x),
                x2: Math.max(v1x, v2x),
                length: dx,
                thickness: 1
              });
            }
            // Vertical line
            else if (dx <= 2.5 && dy >= 10.0) {
              verticalLines.push({
                x: (v1x + v2x) / 2,
                y1: Math.min(v1y, v2y),
                y2: Math.max(v1y, v2y),
                length: dy,
                thickness: 1
              });
            }

            currentPoint = [lx, ly];
          }
        }
      }
    }
  } catch (err) {
    // If operator list extraction fails, proceed with text-only detection
  }

  return {
    pageNumber: page.pageNumber || 1,
    width: pageWidth,
    height: pageHeight,
    rotation,
    textItems,
    horizontalLines,
    verticalLines,
    totalTextChars
  };
}
