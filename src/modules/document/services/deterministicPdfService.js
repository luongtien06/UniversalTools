/**
 * Universal Tools - Deterministic Word (.docx) -> PDF Service (Gate 3B — F2 Track A)
 *
 * Uses:
 *  - Existing WP-2.6 `docxValidator.js` (mandatory security & ZIP-bomb gate)
 *  - Hardened `ooxmlParser.js` -> canonical `UT-DocIR`
 *  - Lazy `pdf-lib@1.17.1` + `@pdf-lib/fontkit@1.1.1`
 *  - SHA-256 verified local static SIL OFL 1.1 Vietnamese fonts (`Be Vietnam Pro` & `IBM Plex Serif`)
 *
 * Produces a 100% deterministic, searchable, Unicode NFC Vietnamese/English vector PDF Blob
 * across all browsers without window.print() or LibreOffice WASM (Track B remains deferred).
 */

import { downloadManager } from '../../../core/DownloadManager.js';
import { mobileExportManager, buildExportFilename } from '../../../shared/export/mobileExportManager.js';
import { ExecutionContext } from '../../../shared/lifecycle/executionContext.js';
import { loadVerifiedFontFamily, resolveBundledFontFamily } from '../../../shared/fonts/fontAssetManager.js';
import {
  DOCX_LIMITS,
  DOCX_ERROR_CODES,
  DocxError,
  docxConcurrencyLock,
  validateDocxBuffer
} from './docxValidator.js';
import { parseDocxToDocumentIR } from './ooxmlParser.js';

function hexToRgbTuple(hex, rgbFn) {
  if (!hex || !/^[0-9A-Fa-f]{6}$/.test(hex)) return rgbFn(0, 0, 0);
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  return rgbFn(r, g, b);
}

function wrapStyledRunsToLines(styledRuns, maxWidth) {
  const lines = [];
  let currentLine = [];
  let currentWidth = 0;

  const pushLine = () => {
    while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1].text)) {
      const removed = currentLine.pop();
      currentWidth -= removed.width;
    }
    // Coalesce adjacent segments with identical style so PDF text extraction stays contiguous
    const merged = [];
    for (const seg of currentLine) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.font === seg.font &&
        prev.fontSize === seg.fontSize &&
        prev.underline === seg.underline &&
        prev.colorKey === seg.colorKey
      ) {
        prev.text += seg.text;
        prev.width += seg.width;
      } else {
        merged.push({ ...seg });
      }
    }
    const maxFontSize = merged.reduce((m, seg) => Math.max(m, seg.fontSize), 0);
    lines.push({ segments: merged, width: Math.max(0, currentWidth), maxFontSize });
    currentLine = [];
    currentWidth = 0;
  };

  for (const run of styledRuns) {
    const safeText = String(run.text || '').normalize('NFC');
    const colorKey = run.color ? `${run.color.red?.toFixed?.(3) ?? ''},${run.color.green?.toFixed?.(3) ?? ''},${run.color.blue?.toFixed?.(3) ?? ''}` : '';
    const parts = safeText.split(/\r?\n/);
    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      if (pIdx > 0) pushLine();
      const tokens = parts[pIdx].split(/(\s+)/).filter((t) => t.length > 0);
      for (const token of tokens) {
        const isSpace = /^\s+$/.test(token);
        if (isSpace && currentLine.length === 0) continue;
        const w = run.font.widthOfTextAtSize(token, run.fontSize);
        if (currentWidth + w > maxWidth && currentLine.length > 0 && !isSpace) {
          pushLine();
        }
        currentLine.push({
          text: token,
          font: run.font,
          fontSize: run.fontSize,
          color: run.color,
          colorKey,
          underline: run.underline,
          width: w
        });
        currentWidth += w;
      }
    }
  }
  pushLine();
  return lines;
}

function wrapTextToLines(text, font, fontSize, maxWidth) {
  const safeText = String(text || '').normalize('NFC');
  if (!safeText) return [''];
  const paragraphs = safeText.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.split(/(\s+)/);
    let current = '';
    for (const token of words) {
      const candidate = current + token;
      const w = font.widthOfTextAtSize(candidate, fontSize);
      if (w <= maxWidth || current.length === 0) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = token.trimStart();
      }
    }
    lines.push(current.trimEnd());
  }
  return lines;
}

export class DeterministicPdfService {
  constructor() {
    this.activeContexts = new Map();
  }

  /**
   * Converts a DOCX File/Blob/ArrayBuffer deterministically into a vector PDF Blob.
   */
  async convertDocxToPdf({
    source,
    sourceFileName = 'document.docx',
    autoDownload = true,
    onProgress = null
  }) {
    if (!source) {
      throw new DocxError(DOCX_ERROR_CODES.DOCX_NO_FILE_SELECTED);
    }

    const releaseLock = docxConcurrencyLock.acquire(DOCX_LIMITS.maxConcurrentTasks);
    const ctx = new ExecutionContext({
      moduleId: 'document',
      action: 'DOCX_TO_PDF_TRACK_A',
      inputFile: { name: sourceFileName, size: source.size || source.byteLength || 0 },
      onProgress
    });
    this.activeContexts.set(ctx.taskId, ctx);

    try {
      ctx.reportProgress(10, 'Đang kiểm tra bảo mật và cấu trúc DOCX...');
      const validation = await validateDocxBuffer(source, {
        isCancelled: () => ctx.cancelled
      });

      if (ctx.cancelled) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      ctx.reportProgress(25, 'Đang phân tích cấu trúc OOXML...');
      const docIR = await parseDocxToDocumentIR(validation.arrayBuffer, {
        title: validation.fileName.replace(/\.docx$/i, '')
      });

      if (ctx.cancelled) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      ctx.reportProgress(45, 'Đang nạp bộ dựng PDF và phông chữ Tiếng Việt cục bộ...');
      const [pdfLib, fontkitMod, sansBytes, serifBytes] = await Promise.all([
        import('pdf-lib'),
        import('@pdf-lib/fontkit'),
        loadVerifiedFontFamily('be-vietnam-pro'),
        loadVerifiedFontFamily('ibm-plex-serif')
      ]);

      if (ctx.cancelled) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      const { PDFDocument, rgb } = pdfLib;
      const fontkit = fontkitMod.default || fontkitMod;

      const pdfDoc = await PDFDocument.create();
      pdfDoc.registerFontkit(fontkit);
      pdfDoc.setTitle(docIR.metadata.title || 'Universal Tools Document');
      pdfDoc.setCreator('Universal Tools — F2 Track A (Browser-Only)');

      const fonts = {
        'be-vietnam-pro': {
          regular: await pdfDoc.embedFont(sansBytes.regular),
          italic: await pdfDoc.embedFont(sansBytes.italic),
          bold: await pdfDoc.embedFont(sansBytes.bold),
          boldItalic: await pdfDoc.embedFont(sansBytes.boldItalic)
        },
        'ibm-plex-serif': {
          regular: await pdfDoc.embedFont(serifBytes.regular),
          italic: await pdfDoc.embedFont(serifBytes.italic),
          bold: await pdfDoc.embedFont(serifBytes.bold),
          boldItalic: await pdfDoc.embedFont(serifBytes.boldItalic)
        }
      };

      const fontSubstitutions = new Map();
      const pickFont = (requestedFamily, bold, italic) => {
        const resolved = resolveBundledFontFamily(requestedFamily);
        if (resolved.substituted && requestedFamily && !fontSubstitutions.has(requestedFamily)) {
          fontSubstitutions.set(requestedFamily, resolved.displayName);
        }
        const fam = fonts[resolved.familyId] || fonts['be-vietnam-pro'];
        if (bold && italic) return fam.boldItalic;
        if (bold) return fam.bold;
        if (italic) return fam.italic;
        return fam.regular;
      };

      ctx.reportProgress(65, 'Đang dàn trang và xuất tài liệu PDF...');

      const allPages = [];
      let currentPage = null;
      let cursorY = 0;
      let pageHasContent = false;
      let activeSection = null;
      let widthPt = 595.3;
      let heightPt = 841.9;
      let marginsPt = { top: 72, right: 72, bottom: 72, left: 72 };
      let contentWidth = 451.3;
      let topLimitY = 769.9;
      let bottomLimitY = 72;

      const applySectionGeometry = (sec) => {
        activeSection = sec;
        widthPt = sec.pageGeometry.widthPt;
        heightPt = sec.pageGeometry.heightPt;
        marginsPt = sec.pageGeometry.marginsPt;
        contentWidth = Math.max(100, widthPt - marginsPt.left - marginsPt.right);
        topLimitY = heightPt - marginsPt.top;
        bottomLimitY = marginsPt.bottom;
      };

      const addNewPage = () => {
        currentPage = pdfDoc.addPage([widthPt, heightPt]);
        allPages.push({ page: currentPage, section: activeSection });
        cursorY = topLimitY;
        pageHasContent = false;
        return currentPage;
      };

      const docSections = docIR.sections && docIR.sections.length > 0 ? docIR.sections : [];
      for (let sIdx = 0; sIdx < docSections.length; sIdx++) {
        const section = docSections[sIdx];
        applySectionGeometry(section);

        if (sIdx === 0) {
          addNewPage();
        } else if (section.breakType !== 'continuous') {
          if (pageHasContent) {
            addNewPage();
          } else {
            // Reuse empty page with new section geometry
            currentPage.setSize(widthPt, heightPt);
            allPages[allPages.length - 1].section = activeSection;
            cursorY = topLimitY;
          }
        }

        const blocks = section.pages[0]?.blocks || [];
        for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
          const block = blocks[bIdx];
          if (ctx.cancelled) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

          if (block.kind === 'paragraph') {
            if (block.pageBreakBefore && pageHasContent) {
              addNewPage();
            }

            const rawRuns = block.runs || [];
            const rawParaText = rawRuns.map((r) => r.text).join('');
            const isStandaloneBreak = rawParaText.length === 0 && (block.pageBreakAfter || block.pageBreakBefore);

            if (!isStandaloneBreak) {
              const fallbackRun = rawRuns[0] || { fontFamily: 'Calibri', fontSizePt: 11, bold: false, italic: false, underline: false, colorHex: null };
              const styledRuns = [];
              if (block.listInfo && rawParaText.trim().length > 0) {
                styledRuns.push({
                  text: '• ',
                  font: pickFont(fallbackRun.fontFamily, fallbackRun.bold, fallbackRun.italic),
                  fontSize: Math.max(7, Math.min(48, fallbackRun.fontSizePt || 11)),
                  color: hexToRgbTuple(fallbackRun.colorHex, rgb),
                  underline: false
                });
              }
              if (rawRuns.length > 0) {
                for (const r of rawRuns) {
                  styledRuns.push({
                    text: r.text,
                    font: pickFont(r.fontFamily, r.bold, r.italic),
                    fontSize: Math.max(7, Math.min(48, r.fontSizePt || 11)),
                    color: hexToRgbTuple(r.colorHex, rgb),
                    underline: Boolean(r.underline)
                  });
                }
              } else {
                styledRuns.push({
                  text: '',
                  font: pickFont(fallbackRun.fontFamily, false, false),
                  fontSize: Math.max(7, Math.min(48, fallbackRun.fontSizePt || 11)),
                  color: rgb(0, 0, 0),
                  underline: false
                });
              }

              const baseFontSize = Math.max(7, Math.min(48, fallbackRun.fontSizePt || 11));
              const lineMult = block.spacingPt?.lineMultiple || 1.25;
              const leftOffset = Math.min(contentWidth * 0.4, (block.indentPt?.left || 0) + (block.listInfo ? 14 : 0));
              const availWidth = Math.max(60, contentWidth - leftOffset);

              if (pageHasContent) {
                cursorY -= (block.spacingPt?.before || 0);
              }

              const wrappedLines = wrapStyledRunsToLines(styledRuns, availWidth);
              for (const ln of wrappedLines) {
                const lineFs = ln.maxFontSize || baseFontSize;
                const lineHeight = block.spacingPt?.line
                  ? Math.max(lineFs * 1.1, block.spacingPt.line)
                  : Math.max(lineFs * lineMult, lineFs * 1.15);

                if (cursorY - lineHeight < bottomLimitY) {
                  addNewPage();
                }

                let drawX = marginsPt.left + leftOffset;
                if (block.alignment === 'center') {
                  drawX = marginsPt.left + leftOffset + Math.max(0, (availWidth - ln.width) / 2);
                } else if (block.alignment === 'right') {
                  drawX = marginsPt.left + leftOffset + Math.max(0, availWidth - ln.width);
                }

                if (ln.segments.length > 0) {
                  let segX = drawX;
                  for (const seg of ln.segments) {
                    if (seg.text.length > 0) {
                      currentPage.drawText(seg.text, {
                        x: segX,
                        y: cursorY - lineFs,
                        size: seg.fontSize,
                        font: seg.font,
                        color: seg.color
                      });
                      if (seg.underline) {
                        currentPage.drawLine({
                          start: { x: segX, y: cursorY - lineFs - 2 },
                          end: { x: segX + seg.width, y: cursorY - lineFs - 2 },
                          thickness: 0.6,
                          color: seg.color
                        });
                      }
                      pageHasContent = true;
                    }
                    segX += seg.width;
                  }
                }
                cursorY -= lineHeight;
              }

              cursorY -= (block.spacingPt?.after ?? 4);
            }

            if (block.pageBreakAfter && pageHasContent && bIdx < blocks.length - 1) {
              addNewPage();
            }
          } else if (block.kind === 'table') {
            const rawTotalW = (block.colWidthsPt || []).reduce((a, b) => a + b, 0) || contentWidth;
            const scale = rawTotalW > contentWidth ? (contentWidth / rawTotalW) : 1.0;
            const colWidths = (block.colWidthsPt || []).map((w) => w * scale);

            const renderTableRow = (row) => {
              const cellPadH = 3.5;
              let maxRowH = 12;
              const preparedCells = [];

              let xCursor = marginsPt.left;
              for (let c = 0; c < row.length; c++) {
                const cell = row[c];
                const colW = colWidths[c] || (contentWidth / Math.max(1, row.length));
                if (cell.isMergedContinuation) {
                  xCursor += colW;
                  continue;
                }

                let spanW = 0;
                for (let k = 0; k < (cell.colSpan || 1); k++) {
                  spanW += colWidths[c + k] || colW;
                }

                const firstP = cell.paragraphs?.[0];
                const firstR = firstP?.runs?.[0] || { fontFamily: 'Calibri', fontSizePt: 10, bold: false, italic: false, colorHex: null };
                const cellFontSize = Math.max(7, Math.min(24, firstR.fontSizePt || 10));
                const cellPadV = Math.max(1.5, Math.min(4, cellFontSize * 0.22));
                const lineStep = cellFontSize * 1.18;

                // Collect styled runs across cell paragraphs
                const cellStyledRuns = [];
                const cellParas = cell.paragraphs || [];
                for (let pIdx = 0; pIdx < cellParas.length; pIdx++) {
                  if (pIdx > 0) {
                    cellStyledRuns.push({
                      text: '\n',
                      font: pickFont(firstR.fontFamily, firstR.bold, firstR.italic),
                      fontSize: cellFontSize,
                      color: hexToRgbTuple(firstR.colorHex, rgb),
                      underline: false
                    });
                  }
                  const pRuns = cellParas[pIdx].runs || [];
                  for (const r of pRuns) {
                    cellStyledRuns.push({
                      text: r.text,
                      font: pickFont(r.fontFamily, r.bold, r.italic),
                      fontSize: Math.max(7, Math.min(24, r.fontSizePt || cellFontSize)),
                      color: hexToRgbTuple(r.colorHex, rgb),
                      underline: Boolean(r.underline)
                    });
                  }
                }
                const wrapped = wrapStyledRunsToLines(cellStyledRuns, Math.max(12, spanW - cellPadH * 2));
                const minCellH = Math.max(11, cellFontSize * 1.25 + cellPadV * 2);
                const cellH = Math.max(minCellH, wrapped.length * lineStep + cellPadV * 2);
                maxRowH = Math.max(maxRowH, cellH);

                preparedCells.push({
                  x: xCursor,
                  w: spanW,
                  cell,
                  cellFontSize,
                  cellPadH,
                  cellPadV,
                  lineStep,
                  wrapped
                });
                xCursor += colW;
              }

              if (cursorY - maxRowH < bottomLimitY) {
                addNewPage();
              }

              const rowBottomY = cursorY - maxRowH;
              for (const pc of preparedCells) {
                if (pc.cell.fillHex) {
                  currentPage.drawRectangle({
                    x: pc.x,
                    y: rowBottomY,
                    width: pc.w,
                    height: maxRowH,
                    color: hexToRgbTuple(pc.cell.fillHex, rgb)
                  });
                }
                currentPage.drawRectangle({
                  x: pc.x,
                  y: rowBottomY,
                  width: pc.w,
                  height: maxRowH,
                  borderColor: rgb(0.6, 0.6, 0.6),
                  borderWidth: 0.6
                });

                let textY = cursorY - pc.cellPadV - pc.cellFontSize;
                for (const ln of pc.wrapped) {
                  if (ln.segments.length > 0) {
                    let tx = pc.x + pc.cellPadH;
                    if (pc.cell.horizontalAlign === 'center') {
                      tx = pc.x + Math.max(pc.cellPadH, (pc.w - ln.width) / 2);
                    } else if (pc.cell.horizontalAlign === 'right') {
                      tx = pc.x + Math.max(pc.cellPadH, pc.w - pc.cellPadH - ln.width);
                    }
                    let sx = tx;
                    for (const seg of ln.segments) {
                      if (seg.text.length > 0) {
                        currentPage.drawText(seg.text, {
                          x: sx,
                          y: textY,
                          size: seg.fontSize,
                          font: seg.font,
                          color: seg.color
                        });
                      }
                      sx += seg.width;
                    }
                  }
                  textY -= pc.lineStep;
                }
              }
              pageHasContent = true;
              cursorY = rowBottomY;
            };

            for (const row of (block.rows || [])) {
              renderTableRow(row);
            }
            cursorY -= 6;
          } else if (block.kind === 'image' && block.bytes) {
            try {
              const embedded = block.mimeType === 'image/png'
                ? await pdfDoc.embedPng(block.bytes)
                : await pdfDoc.embedJpg(block.bytes);
              const scale = Math.min(1, contentWidth / Math.max(1, block.widthPt));
              const drawW = Math.max(16, block.widthPt * scale);
              const drawH = Math.max(16, block.heightPt * scale);
              if (cursorY - drawH < bottomLimitY && pageHasContent) {
                addNewPage();
              }
              currentPage.drawImage(embedded, {
                x: marginsPt.left,
                y: cursorY - drawH,
                width: drawW,
                height: drawH
              });
              pageHasContent = true;
              cursorY -= drawH + 8;
            } catch {
              docIR.diagnostics.push({ code: 'IMAGE_EMBED_SKIPPED', message: `Could not embed image ${block.id}` });
            }
          }
        }
      }

      // Render repeating Headers & Footers per page using its owning section metadata
      const hfFont = fonts['be-vietnam-pro'].regular;
      for (let idx = 0; idx < allPages.length; idx++) {
        const { page: pg, section: pgSec } = allPages[idx];
        const pgW = pgSec.pageGeometry.widthPt;
        const pgH = pgSec.pageGeometry.heightPt;
        const pgM = pgSec.pageGeometry.marginsPt;
        if (pgSec.header?.text) {
          const txt = pgSec.header.text.normalize('NFC');
          const tw = hfFont.widthOfTextAtSize(txt, 9);
          pg.drawText(txt, {
            x: Math.max(pgM.left, (pgW - tw) / 2),
            y: pgH - Math.max(20, pgM.top * 0.55),
            size: 9,
            font: hfFont,
            color: rgb(0.4, 0.4, 0.4)
          });
        }
        if (pgSec.footer?.text) {
          const txt = pgSec.footer.text.normalize('NFC');
          const tw = hfFont.widthOfTextAtSize(txt, 9);
          pg.drawText(txt, {
            x: Math.max(pgM.left, (pgW - tw) / 2),
            y: Math.max(14, pgM.bottom * 0.45),
            size: 9,
            font: hfFont,
            color: rgb(0.4, 0.4, 0.4)
          });
        }
      }
      const pages = allPages.map((p) => p.page);

      if (ctx.cancelled) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

      ctx.reportProgress(90, 'Đang đóng gói tệp PDF...');
      const pdfBytes = await pdfDoc.save();
      const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });

      const effectiveName = (sourceFileName && sourceFileName !== 'document.docx')
        ? sourceFileName
        : (validation.fileName || 'document.docx');
      const outputFileName = buildExportFilename(effectiveName, 'converted', 'pdf', 'document');

      let exportDelivery = null;
      if (autoDownload) {
        try {
          exportDelivery = await mobileExportManager.exportDocument({
            blob: pdfBlob,
            bytes: pdfBytes,
            filename: outputFileName,
            format: 'pdf',
            artifactKey: 'f2_docx_to_pdf',
            sourceFingerprint: `${effectiveName}:${validation.arrayBuffer.byteLength}`,
            fallbackDownloadMgr: downloadManager
          });
        } catch (dlErr) {
          throw new DocxError(
            DOCX_ERROR_CODES.DOCX_CONVERSION_FAILED,
            dlErr?.message || 'Không thể khởi tạo tải xuống tệp PDF.'
          );
        }
      }

      const result = {
        pdfBlob,
        pdfBytes,
        filename: outputFileName,
        pageCount: pages.length,
        size: pdfBlob.size,
        taskId: ctx.taskId,
        exportDelivery,
        fontSubstitutions: Array.from(fontSubstitutions.entries()).map(([from, to]) => ({ from, to })),
        unsupportedFeatures: docIR.diagnostics.map((d) => d.code),
        diagnostics: docIR.diagnostics
      };

      ctx.reportProgress(100, 'Chuyển đổi Word sang PDF thành công!');
      ctx.complete({ filename: outputFileName, pageCount: pages.length, size: pdfBlob.size });
      return result;
    } catch (err) {
      ctx.fail(err, 'Word to PDF (Track A)');
      throw err;
    } finally {
      await ctx.disposeAll();
      this.activeContexts.delete(ctx.taskId);
      releaseLock();
    }
  }

  cancelTask(taskId) {
    const ctx = this.activeContexts.get(taskId);
    if (ctx) ctx.cancel();
  }
}

export const deterministicPdfService = new DeterministicPdfService();
export default deterministicPdfService;
