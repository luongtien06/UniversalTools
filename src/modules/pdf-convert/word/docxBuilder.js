/**
 * Universal Tools - High-Fidelity DOCX Builder (Gate 3A — F1 PDF -> Word)
 * Assembles canonical UT-DocIR (or legacy pages[]) into a genuine editable OpenXML
 * Microsoft Word (.docx) document via lazy dynamic import of `docx@9.15.4`.
 *
 * Emits native Word structures:
 *  - Per-geometry sections (exact page size, orientation, margins in twips)
 *  - Native Paragraphs, Headings (H1-H3), alignment, spacing, and styled TextRuns
 *    (font family, half-pt size, bold, italic, underline, RGB color)
 *  - Native Word Tables (<w:tbl>) with columnWidths, columnSpan, rowSpan, borders, shading
 *  - Native inline ImageRun objects (<w:drawing>) for embedded PDF raster images
 *  - Native Header & Footer objects when repeating bands are detected
 */

import { DocxConversionError, DOCX_ERROR_CODES } from './docxConversionErrors.js';
import { ptToTwips } from '../../../shared/doc-ir/documentIR.js';

function mapAlignment(align, AlignmentType) {
  if (!AlignmentType) return undefined;
  switch (align) {
    case 'center': return AlignmentType.CENTER;
    case 'right': return AlignmentType.RIGHT;
    case 'justify': return AlignmentType.JUSTIFIED;
    default: return AlignmentType.LEFT;
  }
}

function buildTextRuns(runs, fallbackText, TextRun, UnderlineType, Tab) {
  if (!Array.isArray(runs) || runs.length === 0) {
    return [new TextRun({ text: fallbackText || '', font: 'Calibri' })];
  }

  return runs.map((run) => {
    const ptSize = run.fontSizePt ?? run.size ?? 11.0;
    const halfPtSize = Math.max(12, Math.min(144, Math.round(ptSize * 2)));
    const rawText = run.text || '';
    const runOpts = {
      bold: Boolean(run.bold),
      italics: Boolean(run.italic ?? run.italics),
      size: halfPtSize,
      font: run.fontFamily || 'Calibri'
    };

    if (rawText.startsWith('\t') && Tab) {
      runOpts.children = [new Tab(), rawText.slice(1)];
    } else {
      runOpts.text = rawText;
    }

    if (run.underline && UnderlineType) {
      runOpts.underline = { type: UnderlineType.SINGLE };
    }
    if (run.colorHex && /^[0-9A-Fa-f]{6}$/.test(run.colorHex)) {
      runOpts.color = run.colorHex;
    }

    return new TextRun(runOpts);
  });
}

function buildParagraphNode(block, docxModule, { inTableCell = false } = {}) {
  const { Paragraph, TextRun, HeadingLevel, AlignmentType, UnderlineType, TabStopType, Tab } = docxModule;
  const headingConfig = {};

  const level = inTableCell ? null : (block.headingLevel ?? (
    block.type === 'heading1' ? 1 : block.type === 'heading2' ? 2 : block.type === 'heading3' ? 3 : null
  ));

  if (inTableCell) {
    headingConfig.spacing = { before: 0, after: 20, line: 240 };
  } else if (level === 1) {
    headingConfig.heading = HeadingLevel.HEADING_1;
    headingConfig.spacing = { before: 160, after: 80 };
  } else if (level === 2) {
    headingConfig.heading = HeadingLevel.HEADING_2;
    headingConfig.spacing = { before: 120, after: 60 };
  } else if (level === 3) {
    headingConfig.heading = HeadingLevel.HEADING_3;
    headingConfig.spacing = { before: 100, after: 40 };
  } else {
    headingConfig.spacing = { after: 60, line: 240 };
  }

  const alignment = mapAlignment(block.alignment, AlignmentType);
  if (alignment) headingConfig.alignment = alignment;
  if (block.keepNext) headingConfig.keepNext = true;
  if (block.keepLines) headingConfig.keepLines = true;
  if (!inTableCell && block.indentPt && typeof block.indentPt === 'object') {
    const indent = {};
    if (Number.isFinite(block.indentPt.left) && block.indentPt.left > 0) indent.left = ptToTwips(block.indentPt.left);
    if (Number.isFinite(block.indentPt.right) && block.indentPt.right > 0) indent.right = ptToTwips(block.indentPt.right);
    if (Number.isFinite(block.indentPt.firstLine) && block.indentPt.firstLine > 0) indent.firstLine = ptToTwips(block.indentPt.firstLine);
    if (Object.keys(indent).length > 0) headingConfig.indent = indent;
  }
  if (!inTableCell && block.spacingPt && typeof block.spacingPt === 'object') {
    headingConfig.spacing = {
      ...(headingConfig.spacing || {}),
      ...(Number.isFinite(block.spacingPt.before) ? { before: ptToTwips(block.spacingPt.before) } : {}),
      ...(Number.isFinite(block.spacingPt.after) ? { after: ptToTwips(block.spacingPt.after) } : {})
    };
  }

  if (Array.isArray(block.tabStops) && block.tabStops.length > 0 && TabStopType) {
    headingConfig.tabStops = block.tabStops.map((ts) => ({
      type: ts.type === 'right' ? TabStopType.RIGHT : ts.type === 'center' ? TabStopType.CENTER : TabStopType.LEFT,
      position: Math.max(0, Math.round(ts.positionTwips))
    }));
  }

  const runs = buildTextRuns(block.runs, block.text, TextRun, UnderlineType, Tab);
  return new Paragraph({
    ...headingConfig,
    children: runs
  });
}

function fitColumnWidthsToUsableWidth(colWidthsPt, usableWidthTwips) {
  if (!Array.isArray(colWidthsPt) || colWidthsPt.length === 0) {
    return { colWidthsTwips: [], totalWidthTwips: usableWidthTwips };
  }

  const rawTwips = colWidthsPt.map((w) => Math.max(180, ptToTwips(w)));
  let sum = rawTwips.reduce((a, b) => a + b, 0);

  if (sum <= usableWidthTwips) {
    return { colWidthsTwips: rawTwips, totalWidthTwips: sum };
  }

  // Proportionally scale all columns to fit strictly within usableWidthTwips
  const scale = usableWidthTwips / sum;
  const scaled = rawTwips.map((w) => Math.max(160, Math.floor(w * scale)));
  let scaledSum = scaled.reduce((a, b) => a + b, 0);

  // Distribute exact remainder on the widest column(s) so sum === usableWidthTwips exactly
  let diff = usableWidthTwips - scaledSum;
  if (diff !== 0) {
    let widestIdx = 0;
    for (let i = 1; i < scaled.length; i++) {
      if (scaled[i] > scaled[widestIdx]) widestIdx = i;
    }
    scaled[widestIdx] = Math.max(160, scaled[widestIdx] + diff);
    scaledSum = scaled.reduce((a, b) => a + b, 0);
  }

  // Final safety clamp in case minimum floor pushed sum over usableWidthTwips on extreme col counts
  if (scaledSum > usableWidthTwips) {
    const evenW = Math.max(120, Math.floor(usableWidthTwips / scaled.length));
    for (let i = 0; i < scaled.length; i++) scaled[i] = evenW;
    scaled[0] += usableWidthTwips - evenW * scaled.length;
    scaledSum = usableWidthTwips;
  }

  return { colWidthsTwips: scaled, totalWidthTwips: scaledSum };
}

function buildTableNode(tableBlock, docxModule, usableWidthTwips = 9360) {
  const { Table, TableRow, TableCell, Paragraph, WidthType, BorderStyle, ShadingType, VerticalAlign, TableLayoutType, VerticalMergeType, HeightRule } = docxModule;

  const { colWidthsTwips, totalWidthTwips } = fitColumnWidthsToUsableWidth(
    tableBlock.colWidthsPt || [],
    usableWidthTwips
  );

  const isBorderless = tableBlock.borderPolicy === 'none' || tableBlock.tableKind === 'layout';
  const noneBorder = { style: BorderStyle.NONE, size: 0, color: 'auto' };
  const makeBorder = (b) => b
    ? { style: BorderStyle.SINGLE, size: b.size || 4, color: b.colorHex || '808080' }
    : noneBorder;

  const headerRowCount = Number.isInteger(tableBlock.headerRowCount) ? tableBlock.headerRowCount : 0;

  const docxRows = [];
  for (let r = 0; r < (tableBlock.rows || []).length; r++) {
    const row = tableBlock.rows[r];
    const rowCells = [];

    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      // Horizontal merge continuations are omitted because the anchor cell emits <w:gridSpan>.
      // Vertical merge continuations MUST still be emitted with <w:vMerge/> so column indices never shift!
      const isVCont = Boolean(cell.isVerticalMergeCont);
      const isHCont = Boolean(cell.isHorizontalMergeCont || (cell.isMergedContinuation && !isVCont));
      if (isHCont) continue;

      const cellParagraphs = isVCont
        ? [new Paragraph({ text: '', spacing: { before: 0, after: 0, line: 220 } })]
        : (cell.paragraphs && cell.paragraphs.length > 0)
          ? cell.paragraphs.map((p) => buildParagraphNode(p, docxModule, { inTableCell: true }))
          : [new Paragraph({ text: '', spacing: { before: 0, after: 0, line: 220 } })];

      const spanCount = cell.colSpan || 1;
      let cellWidthTwips = 0;
      for (let k = 0; k < spanCount; k++) {
        cellWidthTwips += colWidthsTwips[c + k] || Math.round(totalWidthTwips / Math.max(1, row.length));
      }

      const cellOpts = {
        children: cellParagraphs,
        width: { size: cellWidthTwips, type: WidthType.DXA },
        verticalAlign: VerticalAlign?.CENTER,
        margins: { top: 28, bottom: 28, left: 44, right: 44 }
      };

      if (cell.colSpan && cell.colSpan > 1) {
        cellOpts.columnSpan = cell.colSpan;
      }
      if (isVCont && VerticalMergeType) {
        cellOpts.verticalMerge = VerticalMergeType.CONTINUE;
      } else if (cell.rowSpan && cell.rowSpan > 1 && VerticalMergeType) {
        cellOpts.verticalMerge = VerticalMergeType.RESTART;
      }
      if (cell.fillHex && /^[0-9A-Fa-f]{6}$/.test(cell.fillHex)) {
        cellOpts.shading = {
          type: ShadingType.CLEAR,
          color: 'auto',
          fill: cell.fillHex
        };
      }

      if (isBorderless) {
        cellOpts.borders = { top: noneBorder, right: noneBorder, bottom: noneBorder, left: noneBorder };
      } else if (cell.borders && (cell.borders.top || cell.borders.bottom || cell.borders.left || cell.borders.right)) {
        cellOpts.borders = {
          top: makeBorder(cell.borders.top),
          right: makeBorder(cell.borders.right),
          bottom: makeBorder(cell.borders.bottom),
          left: makeBorder(cell.borders.left)
        };
      } else {
        cellOpts.borders = { top: noneBorder, right: noneBorder, bottom: noneBorder, left: noneBorder };
      }

      rowCells.push(new TableCell(cellOpts));
    }

    if (rowCells.length > 0) {
      const rowHeightPt = tableBlock.rowHeightsPt?.[r];
      const rowOpts = {
        children: rowCells,
        cantSplit: true,
        tableHeader: r < headerRowCount
      };
      if (Number.isFinite(rowHeightPt) && rowHeightPt >= 10 && rowHeightPt <= 120 && HeightRule) {
        rowOpts.height = { value: ptToTwips(rowHeightPt), rule: HeightRule.ATLEAST };
      }
      docxRows.push(new TableRow(rowOpts));
    }
  }

  // Always pass explicit table-level borders so docx@9.15.4 never injects default global single borders.
  // Note: docx@9.15.4 uses `insideHorizontal` and `insideVertical` (not insideH/insideV).
  // Individual cell tcBorders render exact source-supported borders on genuine bordered tables.
  const tableBorders = {
    top: noneBorder,
    bottom: noneBorder,
    left: noneBorder,
    right: noneBorder,
    insideHorizontal: noneBorder,
    insideVertical: noneBorder
  };

  return new Table({
    rows: docxRows,
    columnWidths: colWidthsTwips.length > 0 ? colWidthsTwips : undefined,
    width: { size: totalWidthTwips, type: WidthType.DXA },
    layout: TableLayoutType?.FIXED,
    borders: tableBorders
  });
}

function buildImageNode(imgBlock, docxModule, usableWidthTwips = 9360, usableHeightTwips = 14000) {
  const { Paragraph, ImageRun, AlignmentType } = docxModule;
  const hasSvg = imgBlock.svgBytes && imgBlock.svgBytes.byteLength > 0;
  const hasRaster = imgBlock.bytes && imgBlock.bytes.byteLength > 0;
  if (!hasSvg && !hasRaster) return null;

  // Convert PDF points (72 DPI) to CSS pixels (96 DPI) while strictly preserving aspect ratio
  // and clamping within usable page width & height so diagrams never overflow or clip.
  const maxWidthPt = Math.max(72, usableWidthTwips / 20);
  const maxHeightPt = Math.max(72, usableHeightTwips / 20);
  let targetWPt = imgBlock.widthPt || 100;
  let targetHPt = imgBlock.heightPt || 100;
  const scale = Math.min(1.0, maxWidthPt / targetWPt, maxHeightPt / targetHPt);
  targetWPt *= scale;
  targetHPt *= scale;

  const pxW = Math.max(16, Math.round(targetWPt * (96 / 72)));
  const pxH = Math.max(16, Math.round(targetHPt * (96 / 72)));

  const imageRunOpts = hasSvg && hasRaster
    ? {
        type: 'svg',
        data: imgBlock.svgBytes,
        fallback: { type: 'png', data: imgBlock.bytes },
        transformation: { width: pxW, height: pxH },
        altText: imgBlock.altText ? { title: imgBlock.altText, description: imgBlock.altText, name: imgBlock.id || 'diagram' } : undefined
      }
    : {
        data: imgBlock.bytes,
        transformation: { width: pxW, height: pxH },
        type: 'png'
      };

  return new Paragraph({
    alignment: imgBlock.diagramMeta ? AlignmentType?.CENTER : undefined,
    spacing: { before: 40, after: 40 },
    children: [new ImageRun(imageRunOpts)]
  });
}

function buildSectionChildren(pages, docxModule, usableWidthTwips = 9360, usableHeightTwips = 14000) {
  const { Paragraph, PageBreak } = docxModule;
  const children = [];

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const page = pages[pageIdx];
    if (pageIdx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()], spacing: { before: 0, after: 0 } }));
    }

    if (!page.blocks || page.blocks.length === 0) {
      children.push(new Paragraph({ text: '', spacing: { after: 60 } }));
      continue;
    }

    for (let bIdx = 0; bIdx < page.blocks.length; bIdx++) {
      const block = page.blocks[bIdx];
      if (block.kind === 'table') {
        children.push(buildTableNode(block, docxModule, usableWidthTwips));
        // Only emit a minimal separator if two tables are directly adjacent (OOXML requires a paragraph between tables)
        const nextBlock = page.blocks[bIdx + 1];
        if (nextBlock && nextBlock.kind === 'table') {
          children.push(new Paragraph({ text: '', spacing: { before: 0, after: 40 } }));
        }
      } else if (block.kind === 'image') {
        const imgNode = buildImageNode(block, docxModule, usableWidthTwips, usableHeightTwips);
        if (imgNode) children.push(imgNode);
      } else {
        children.push(buildParagraphNode(block, docxModule));
      }
    }
  }

  return children;
}

/**
 * Builds a valid Word Document (.docx) Blob from a canonical DocumentIR or legacy pages[].
 *
 * @param {Object|Array<Object>} input - DocumentIR or legacy array of page objects
 * @param {Object} [options={}]
 * @returns {Promise<Blob>}
 */
export async function buildDocxBlob(input, options = {}) {
  const isDocIR = input && !Array.isArray(input) && Array.isArray(input.sections);
  const hasLegacyPages = Array.isArray(input) && input.length > 0;

  if (!isDocIR && !hasLegacyPages) {
    throw new DocxConversionError(
      DOCX_ERROR_CODES.OUTPUT_EMPTY,
      'Không có dữ liệu trang để tạo tài liệu Word.'
    );
  }

  let docxModule = null;
  try {
    docxModule = await import('docx');
  } catch (err) {
    throw new DocxConversionError(
      DOCX_ERROR_CODES.DOCX_BUILD_ERROR,
      `Không thể nạp thư viện tạo tài liệu Word: ${err.message}`,
      err
    );
  }

  const { Document, Packer, Paragraph, TextRun, Header, Footer, PageOrientation, AlignmentType, PageNumber } = docxModule;

  let docxSections = [];

  if (isDocIR) {
    if (input.sections.length === 0) {
      throw new DocxConversionError(DOCX_ERROR_CODES.OUTPUT_EMPTY, 'Không có dữ liệu trang để tạo tài liệu Word.');
    }

    for (const sec of input.sections) {
      const geom = sec.pageGeometry || { widthPt: 612, heightPt: 792, orientation: 'portrait', marginsPt: { top: 54, right: 54, bottom: 54, left: 54 } };
      const isLandscape = geom.orientation === 'landscape' || geom.widthPt > geom.heightPt;
      const wTwips = Math.max(2880, ptToTwips(geom.widthPt));
      const hTwips = Math.max(2880, ptToTwips(geom.heightPt));
      const pageW = isLandscape ? Math.max(wTwips, hTwips) : Math.min(wTwips, hTwips);
      const pageH = isLandscape ? Math.min(wTwips, hTwips) : Math.max(wTwips, hTwips);
      const marginTop = ptToTwips(geom.marginsPt?.top ?? 54);
      const marginRight = ptToTwips(geom.marginsPt?.right ?? 54);
      const marginBottom = ptToTwips(geom.marginsPt?.bottom ?? 54);
      const marginLeft = ptToTwips(geom.marginsPt?.left ?? 54);
      const usableWidthTwips = Math.max(2880, pageW - marginLeft - marginRight);
      const usableHeightTwips = Math.max(2880, pageH - marginTop - marginBottom);

      const sectionDef = {
        properties: {
          page: {
            size: {
              width: pageW,
              height: pageH,
              orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT
            },
            margin: {
              top: marginTop,
              right: marginRight,
              bottom: marginBottom,
              left: marginLeft
            }
          }
        },
        children: buildSectionChildren(sec.pages || [], docxModule, usableWidthTwips, usableHeightTwips)
      };

      if (sec.header && sec.header.text) {
        sectionDef.headers = {
          default: new Header({
            children: [
              new Paragraph({
                alignment: mapAlignment(sec.header.alignment, AlignmentType),
                children: [new TextRun({ text: sec.header.text, size: 18, color: '666666', font: 'Calibri' })]
              })
            ]
          })
        };
      }

      if (sec.footer && sec.footer.text) {
        const footerText = sec.footer.text;
        const pageNumMatch = sec.footer.hasPageNumber && PageNumber
          ? footerText.match(/((?:Trang|Page)\s+)\d+(\s*(?:\/|of)\s*)\d+/i)
          : null;
        const footerRuns = pageNumMatch
          ? [
              ...(pageNumMatch.index > 0
                ? [new TextRun({ text: footerText.slice(0, pageNumMatch.index), size: 18, color: '666666', font: 'Calibri' })]
                : []),
              new TextRun({
                children: [pageNumMatch[1], PageNumber.CURRENT, pageNumMatch[2], PageNumber.TOTAL_PAGES],
                size: 18,
                color: '666666',
                font: 'Calibri'
              }),
              ...(pageNumMatch.index + pageNumMatch[0].length < footerText.length
                ? [new TextRun({ text: footerText.slice(pageNumMatch.index + pageNumMatch[0].length), size: 18, color: '666666', font: 'Calibri' })]
                : [])
            ]
          : [new TextRun({ text: footerText, size: 18, color: '666666', font: 'Calibri' })];

        sectionDef.footers = {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: mapAlignment(sec.footer.alignment, AlignmentType),
                children: footerRuns
              })
            ]
          })
        };
      }

      docxSections.push(sectionDef);
    }
  } else {
    // Legacy array-of-pages path (100% backward compatible)
    docxSections = [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 }
          }
        },
        children: buildSectionChildren(input, docxModule)
      }
    ];
  }

  const doc = new Document({
    title: options.title || input.metadata?.title || 'Universal Tools Document',
    creator: options.creator || input.metadata?.creator || 'Universal Tools',
    description: 'Generated client-side by Universal Tools (Zero Backend)',
    sections: docxSections
  });

  try {
    const blob = await Packer.toBlob(doc);
    return blob;
  } catch (packError) {
    throw new DocxConversionError(
      DOCX_ERROR_CODES.DOCX_BUILD_ERROR,
      `Lỗi khi đóng gói tệp Word .docx: ${packError.message}`,
      packError
    );
  }
}
