/**
 * Universal Tools - Hardened Deterministic OOXML Parser (Gate 3B — F2 Track A)
 *
 * Parses validated DOCX buffers (strictly behind `docxValidator.js`) into canonical
 * UT-DocIR without any HTML DOM injection or external DTD/entity resolution.
 * Works identically in both Browser and Node.js runtimes.
 */

import {
  PROVENANCE_METHOD,
  createDocumentIR,
  createSectionIR,
  createPageIR,
  createParagraphBlock,
  createTableBlock,
  createImageBlock
} from '../../../shared/doc-ir/documentIR.js';
import { DocxError, DOCX_ERROR_CODES } from './docxValidator.js';

const MAX_XML_BYTES = 25 * 1024 * 1024;
const MAX_XML_NODES = 250000;
const TWIPS_PER_PT = 20;
const EMU_PER_PT = 12700;

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Deterministic, XXE-hardened lightweight XML tree parser (zero external deps,
 * identical behavior in Browser and Node.js).
 */
export function parseXmlStrict(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return null;
  if (xmlText.length > MAX_XML_BYTES) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED, 'OOXML XML exceeds 25 MB limit');
  }
  // XXE / Entity expansion guard
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE, 'Disallowed XML DOCTYPE/ENTITY declaration detected');
  }

  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let nodeCount = 0;

  const tagRegex = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/([A-Za-z0-9_:-]+)\s*>|<([A-Za-z0-9_:-]+)((?:\s+[A-Za-z0-9_:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let lastIndex = 0;
  let match;

  while ((match = tagRegex.exec(xmlText)) !== null) {
    if (match.index > lastIndex) {
      const textChunk = xmlText.slice(lastIndex, match.index);
      if (textChunk.length > 0) {
        stack[stack.length - 1].children.push({ tag: '#text', text: decodeXmlEntities(textChunk) });
      }
    }
    lastIndex = tagRegex.lastIndex;

    const [full, closeTag, openTag, rawAttrs, selfClose] = match;
    if (full.startsWith('<!--') || full.startsWith('<?')) continue;

    if (closeTag) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (openTag) {
      nodeCount++;
      if (nodeCount > MAX_XML_NODES) {
        throw new DocxError(DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED, 'OOXML DOM node limit exceeded');
      }
      const attrs = {};
      if (rawAttrs) {
        const attrRe = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let am;
        while ((am = attrRe.exec(rawAttrs)) !== null) {
          attrs[am[1]] = decodeXmlEntities(am[2] !== undefined ? am[2] : am[3]);
        }
      }
      const node = { tag: openTag, attrs, children: [] };
      stack[stack.length - 1].children.push(node);
      if (!selfClose) {
        stack.push(node);
      }
    }
  }

  return root;
}

function localName(tag) {
  if (!tag) return '';
  const idx = tag.indexOf(':');
  return idx === -1 ? tag : tag.slice(idx + 1);
}

function findChild(node, name) {
  if (!node || !node.children) return null;
  return node.children.find((c) => localName(c.tag) === name) || null;
}

function findChildren(node, name) {
  if (!node || !node.children) return [];
  return node.children.filter((c) => localName(c.tag) === name);
}

function findAllDesc(node, name, out = []) {
  if (!node || !node.children) return out;
  for (const c of node.children) {
    if (localName(c.tag) === name) out.push(c);
    if (c.children) findAllDesc(c, name, out);
  }
  return out;
}

function getAttr(node, name) {
  if (!node || !node.attrs) return undefined;
  if (node.attrs[name] !== undefined) return node.attrs[name];
  for (const [k, v] of Object.entries(node.attrs)) {
    if (localName(k) === name) return v;
  }
  return undefined;
}

function getTextContent(node) {
  if (!node) return '';
  if (node.tag === '#text') return node.text || '';
  return (node.children || []).map(getTextContent).join('');
}

function parseColorHex(raw) {
  if (!raw || raw === 'auto' || raw === 'none') return null;
  const clean = String(raw).replace(/^#/, '').trim();
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? clean.toUpperCase() : null;
}

function applyTintOrShade(hex, tintHex, shadeHex) {
  if (!hex) return null;
  let r = parseInt(hex.slice(0, 2), 16);
  let g = parseInt(hex.slice(2, 4), 16);
  let b = parseInt(hex.slice(4, 6), 16);
  if (tintHex && /^[0-9A-Fa-f]{1,2}$/.test(tintHex)) {
    const t = parseInt(tintHex, 16) / 255;
    r = Math.round(r * t + 255 * (1 - t));
    g = Math.round(g * t + 255 * (1 - t));
    b = Math.round(b * t + 255 * (1 - t));
  } else if (shadeHex && /^[0-9A-Fa-f]{1,2}$/.test(shadeHex)) {
    const s = parseInt(shadeHex, 16) / 255;
    r = Math.round(r * s);
    g = Math.round(g * s);
    b = Math.round(b * s);
  }
  const toHex = (v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0').toUpperCase();
  return `${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function parseThemeColors(themeXml) {
  const map = new Map();
  if (!themeXml) return map;
  const ast = parseXmlStrict(themeXml);
  const clrScheme = findAllDesc(ast, 'clrScheme')[0];
  if (!clrScheme) return map;
  for (const child of (clrScheme.children || [])) {
    const key = localName(child.tag).toLowerCase();
    const srgb = findChild(child, 'srgbClr');
    const sys = findChild(child, 'sysClr');
    const hex = parseColorHex(getAttr(srgb, 'val') || getAttr(sys, 'lastClr'));
    if (hex) map.set(key, hex);
  }
  // OOXML standard themeColor aliases
  const aliases = {
    dark1: 'dk1', tx1: 'dk1', text1: 'dk1',
    light1: 'lt1', bg1: 'lt1', background1: 'lt1',
    dark2: 'dk2', tx2: 'dk2', text2: 'dk2',
    light2: 'lt2', bg2: 'lt2', background2: 'lt2',
    hyperlink: 'hlink',
    followedhyperlink: 'folhlink'
  };
  for (const [alias, target] of Object.entries(aliases)) {
    if (!map.has(alias) && map.has(target)) map.set(alias, map.get(target));
  }
  return map;
}

function resolveColorNode(colorNode, themeColors) {
  if (!colorNode) return null;
  const explicit = parseColorHex(getAttr(colorNode, 'val'));
  if (explicit) return explicit;
  const themeKey = String(getAttr(colorNode, 'themeColor') || '').toLowerCase();
  if (themeKey && themeColors && themeColors.has(themeKey)) {
    return applyTintOrShade(
      themeColors.get(themeKey),
      getAttr(colorNode, 'themeTint'),
      getAttr(colorNode, 'themeShade')
    );
  }
  return null;
}

function parseSpacingNode(spacingNode) {
  if (!spacingNode) return null;
  const beforeRaw = getAttr(spacingNode, 'before');
  const afterRaw = getAttr(spacingNode, 'after');
  const lineRaw = getAttr(spacingNode, 'line');
  const lineRule = String(getAttr(spacingNode, 'lineRule') || 'auto').toLowerCase();

  const beforeNum = beforeRaw !== undefined ? Number(beforeRaw) : NaN;
  const afterNum = afterRaw !== undefined ? Number(afterRaw) : NaN;
  const lineNum = lineRaw !== undefined ? Number(lineRaw) : NaN;

  let linePt = null;
  let lineMultiple = null;
  if (Number.isFinite(lineNum) && lineNum > 0) {
    if (lineRule === 'exact' || lineRule === 'atleast') {
      linePt = Math.max(8, lineNum / TWIPS_PER_PT);
    } else {
      // OOXML w:lineRule="auto" (default) uses 240ths of a single line
      lineMultiple = Math.max(0.85, Math.min(3.0, lineNum / 240));
    }
  }
  return {
    before: Number.isFinite(beforeNum) ? Math.max(0, beforeNum / TWIPS_PER_PT) : null,
    after: Number.isFinite(afterNum) ? Math.max(0, afterNum / TWIPS_PER_PT) : null,
    line: linePt,
    lineMultiple
  };
}

function parseRPrProps(rPr, themeColors) {
  if (!rPr) return {};
  const szNode = findChild(rPr, 'sz');
  const rFonts = findChild(rPr, 'rFonts');
  const bNode = findChild(rPr, 'b');
  const iNode = findChild(rPr, 'i');
  const uNode = findChild(rPr, 'u');
  const colorNode = findChild(rPr, 'color');
  const szNum = szNode && getAttr(szNode, 'val') !== undefined ? Number(getAttr(szNode, 'val')) / 2 : NaN;
  const out = {};
  if (Number.isFinite(szNum) && szNum > 0) out.fontSizePt = szNum;
  const fam = rFonts ? (getAttr(rFonts, 'ascii') || getAttr(rFonts, 'hAnsi') || getAttr(rFonts, 'cs') || null) : null;
  if (fam) out.fontFamily = fam;
  if (bNode) out.bold = getAttr(bNode, 'val') !== '0' && getAttr(bNode, 'val') !== 'false';
  if (iNode) out.italic = getAttr(iNode, 'val') !== '0' && getAttr(iNode, 'val') !== 'false';
  if (uNode) out.underline = getAttr(uNode, 'val') !== 'none' && getAttr(uNode, 'val') !== '0';
  const colorHex = resolveColorNode(colorNode, themeColors);
  if (colorHex) out.colorHex = colorHex;
  return out;
}

function parsePPrProps(pPr) {
  if (!pPr) return {};
  const out = {};
  const jcVal = getAttr(findChild(pPr, 'jc'), 'val');
  if (jcVal) out.alignment = jcVal === 'both' ? 'justify' : (['left', 'center', 'right'].includes(jcVal) ? jcVal : 'left');
  const sp = parseSpacingNode(findChild(pPr, 'spacing'));
  if (sp) out.spacing = sp;
  const indNode = findChild(pPr, 'ind');
  if (indNode) {
    const leftNum = Number(getAttr(indNode, 'left'));
    const firstNum = Number(getAttr(indNode, 'firstLine'));
    out.indentPt = {
      left: Number.isFinite(leftNum) ? Math.max(0, leftNum / TWIPS_PER_PT) : 0,
      firstLine: Number.isFinite(firstNum) ? Math.max(0, firstNum / TWIPS_PER_PT) : 0
    };
  }
  if (findChild(pPr, 'pageBreakBefore')) {
    const val = getAttr(findChild(pPr, 'pageBreakBefore'), 'val');
    out.pageBreakBefore = val !== '0' && val !== 'false';
  }
  if (findChild(pPr, 'keepNext')) {
    const val = getAttr(findChild(pPr, 'keepNext'), 'val');
    out.keepNext = val !== '0' && val !== 'false';
  }
  return out;
}

function parseStylesMap(stylesXml, themeColors) {
  const styles = new Map();
  const docDefaults = { rPr: {}, pPr: {} };
  if (!stylesXml) return { styles, docDefaults };
  const ast = parseXmlStrict(stylesXml);

  const defaultsNode = findAllDesc(ast, 'docDefaults')[0];
  if (defaultsNode) {
    const rPrDef = findChild(findChild(defaultsNode, 'rPrDefault'), 'rPr');
    const pPrDef = findChild(findChild(defaultsNode, 'pPrDefault'), 'pPr');
    docDefaults.rPr = parseRPrProps(rPrDef, themeColors);
    docDefaults.pPr = parsePPrProps(pPrDef);
  }

  const rawStyles = new Map();
  for (const st of findAllDesc(ast, 'style')) {
    const styleId = getAttr(st, 'styleId');
    if (!styleId) continue;
    const nameNode = findChild(st, 'name');
    const basedOnNode = findChild(st, 'basedOn');
    rawStyles.set(styleId, {
      id: styleId,
      type: getAttr(st, 'type') || 'paragraph',
      name: getAttr(nameNode, 'val') || styleId,
      basedOn: getAttr(basedOnNode, 'val') || null,
      rPr: parseRPrProps(findChild(st, 'rPr'), themeColors),
      pPr: parsePPrProps(findChild(st, 'pPr'))
    });
  }

  // Resolve w:basedOn inheritance chains with cycle protection
  const resolveStyle = (id, visited = new Set()) => {
    if (styles.has(id)) return styles.get(id);
    const raw = rawStyles.get(id);
    if (!raw) return null;
    if (visited.has(id)) return null;
    visited.add(id);

    const parent = raw.basedOn ? resolveStyle(raw.basedOn, visited) : null;
    const mergedSpacing = {
      before: raw.pPr.spacing?.before ?? parent?.pPr?.spacing?.before ?? docDefaults.pPr.spacing?.before ?? null,
      after: raw.pPr.spacing?.after ?? parent?.pPr?.spacing?.after ?? docDefaults.pPr.spacing?.after ?? null,
      line: raw.pPr.spacing?.line ?? parent?.pPr?.spacing?.line ?? docDefaults.pPr.spacing?.line ?? null,
      lineMultiple: raw.pPr.spacing?.lineMultiple ?? parent?.pPr?.spacing?.lineMultiple ?? docDefaults.pPr.spacing?.lineMultiple ?? null
    };
    const resolved = {
      id: raw.id,
      type: raw.type,
      name: raw.name,
      fontSizePt: raw.rPr.fontSizePt ?? parent?.fontSizePt ?? docDefaults.rPr.fontSizePt ?? null,
      fontFamily: raw.rPr.fontFamily ?? parent?.fontFamily ?? docDefaults.rPr.fontFamily ?? null,
      bold: raw.rPr.bold ?? parent?.bold ?? docDefaults.rPr.bold ?? false,
      italic: raw.rPr.italic ?? parent?.italic ?? docDefaults.rPr.italic ?? false,
      underline: raw.rPr.underline ?? parent?.underline ?? docDefaults.rPr.underline ?? false,
      colorHex: raw.rPr.colorHex ?? parent?.colorHex ?? docDefaults.rPr.colorHex ?? null,
      pPr: {
        alignment: raw.pPr.alignment ?? parent?.pPr?.alignment ?? docDefaults.pPr.alignment ?? null,
        spacing: mergedSpacing,
        indentPt: raw.pPr.indentPt ?? parent?.pPr?.indentPt ?? docDefaults.pPr.indentPt ?? null,
        pageBreakBefore: raw.pPr.pageBreakBefore ?? parent?.pPr?.pageBreakBefore ?? false,
        keepNext: raw.pPr.keepNext ?? parent?.pPr?.keepNext ?? false
      }
    };
    styles.set(id, resolved);
    return resolved;
  };

  for (const id of rawStyles.keys()) resolveStyle(id);
  return { styles, docDefaults };
}

function parseRelsMap(relsXml) {
  const rels = new Map();
  if (!relsXml) return rels;
  const ast = parseXmlStrict(relsXml);
  for (const r of findAllDesc(ast, 'Relationship')) {
    const id = getAttr(r, 'Id');
    const target = getAttr(r, 'Target');
    const targetMode = getAttr(r, 'TargetMode');
    if (id && target) {
      rels.set(id, { target, isExternal: String(targetMode || '').toLowerCase() === 'external' });
    }
  }
  return rels;
}

function parseParagraphNode(pNode, ctx) {
  const pPr = findChild(pNode, 'pPr');
  const pStyleId = getAttr(findChild(pPr, 'pStyle'), 'val') || '';
  const styleDef = ctx.styles.get(pStyleId) || {};
  const defRPr = ctx.docDefaults?.rPr || {};
  const defPPr = ctx.docDefaults?.pPr || {};
  const directPPr = parsePPrProps(pPr);
  const inlineSectPr = findChild(pPr, 'sectPr');

  let headingLevel = null;
  const styleNameLower = `${pStyleId} ${styleDef.name || ''}`.toLowerCase();
  if (/heading\s*1|^h1$|title/.test(styleNameLower)) headingLevel = 1;
  else if (/heading\s*2|^h2$|subtitle/.test(styleNameLower)) headingLevel = 2;
  else if (/heading\s*3|^h3$/.test(styleNameLower)) headingLevel = 3;

  const alignment = directPPr.alignment || styleDef.pPr?.alignment || defPPr.alignment || 'left';

  const sp = directPPr.spacing || {};
  const stSp = styleDef.pPr?.spacing || {};
  const defSp = defPPr.spacing || {};
  const spacingPt = {
    before: sp.before ?? stSp.before ?? defSp.before ?? (headingLevel ? 10 : 0),
    after: sp.after ?? stSp.after ?? defSp.after ?? (headingLevel ? 6 : 4),
    line: sp.line ?? stSp.line ?? defSp.line ?? null,
    lineMultiple: sp.lineMultiple ?? stSp.lineMultiple ?? defSp.lineMultiple ?? null
  };

  const indentPt = directPPr.indentPt || styleDef.pPr?.indentPt || defPPr.indentPt || { left: 0, firstLine: 0 };

  const numPr = findChild(pPr, 'numPr');
  const listInfo = numPr ? { type: 'bullet', level: Number(getAttr(findChild(numPr, 'ilvl'), 'val') || 0) } : null;

  const hasPageBreakBefore = Boolean(directPPr.pageBreakBefore ?? styleDef.pPr?.pageBreakBefore ?? false);
  let hasInlinePageBreak = false;

  const runs = [];
  const embeddedImages = [];

  for (const child of (pNode.children || [])) {
    const cname = localName(child.tag);
    if (cname === 'oMath' || cname === 'oMathPara') {
      ctx.unsupported.add('OMML_MATH_EQUATION');
      continue;
    }
    const rNodes = cname === 'hyperlink' ? findChildren(child, 'r') : (cname === 'r' ? [child] : []);

    for (const rNode of rNodes) {
      const rPr = findChild(rNode, 'rPr');
      const rStyleId = getAttr(findChild(rPr, 'rStyle'), 'val') || '';
      const charStyleDef = rStyleId ? (ctx.styles.get(rStyleId) || {}) : {};
      const directRPr = parseRPrProps(rPr, ctx.themeColors);

      const fontSizePt = directRPr.fontSizePt
        ?? charStyleDef.fontSizePt
        ?? styleDef.fontSizePt
        ?? defRPr.fontSizePt
        ?? (headingLevel === 1 ? 18 : headingLevel === 2 ? 14 : headingLevel === 3 ? 12 : 11);
      const fontFamily = directRPr.fontFamily
        || charStyleDef.fontFamily
        || styleDef.fontFamily
        || defRPr.fontFamily
        || 'Calibri';
      const bold = directRPr.bold !== undefined
        ? directRPr.bold
        : (charStyleDef.bold || styleDef.bold || defRPr.bold || Boolean(headingLevel));
      const italic = directRPr.italic !== undefined
        ? directRPr.italic
        : Boolean(charStyleDef.italic || styleDef.italic || defRPr.italic);
      const underline = directRPr.underline !== undefined
        ? directRPr.underline
        : Boolean(charStyleDef.underline || styleDef.underline || defRPr.underline);
      const colorHex = directRPr.colorHex
        || charStyleDef.colorHex
        || styleDef.colorHex
        || defRPr.colorHex
        || null;

      for (const rc of (rNode.children || [])) {
        const rcName = localName(rc.tag);
        if (rcName === 't') {
          const text = getTextContent(rc).normalize('NFC');
          if (text.length > 0) {
            runs.push({ text, fontFamily, fontSizePt, bold, italic, underline, colorHex });
          }
        } else if (rcName === 'tab') {
          runs.push({ text: '    ', fontFamily, fontSizePt, bold, italic, underline, colorHex });
        } else if (rcName === 'br') {
          if (getAttr(rc, 'type') === 'page') {
            hasInlinePageBreak = true;
          } else {
            runs.push({ text: '\n', fontFamily, fontSizePt, bold, italic, underline, colorHex });
          }
        } else if (rcName === 'drawing' || rcName === 'pict') {
          // Check for unsupported SmartArt / Charts / Textboxes
          if (findAllDesc(rc, 'relIds').length > 0) ctx.unsupported.add('SMARTART_DIAGRAM');
          if (findAllDesc(rc, 'chart').length > 0) ctx.unsupported.add('OOXML_EMBEDDED_CHART');
          if (findAllDesc(rc, 'txbxContent').length > 0) ctx.unsupported.add('FLOATING_TEXTBOX');

          const blips = findAllDesc(rc, 'blip');
          const extent = findAllDesc(rc, 'extent')[0];
          const wPt = extent && getAttr(extent, 'cx') ? Number(getAttr(extent, 'cx')) / EMU_PER_PT : 180;
          const hPt = extent && getAttr(extent, 'cy') ? Number(getAttr(extent, 'cy')) / EMU_PER_PT : 120;

          for (const blip of blips) {
            const rId = getAttr(blip, 'embed');
            const rel = rId ? ctx.rels.get(rId) : null;
            const mediaEntry = rel && !rel.isExternal
              ? (ctx.media.get(rel.target) || ctx.media.get(String(rel.target || '').toLowerCase()))
              : null;
            if (mediaEntry) {
              embeddedImages.push(
                createImageBlock({
                  id: `docx_img_${++ctx.imgCounter}`,
                  mimeType: mediaEntry.mimeType,
                  bytes: mediaEntry.bytes,
                  widthPt: wPt,
                  heightPt: hPt,
                  placement: 'inline',
                  provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
                })
              );
            } else if (rel && rel.isExternal) {
              ctx.unsupported.add('EXTERNAL_IMAGE_BLOCKED');
            }
          }
        }
      }
    }
  }

  const para = createParagraphBlock({
    id: `docx_p_${++ctx.blockCounter}`,
    headingLevel,
    listInfo,
    alignment,
    indentPt,
    spacingPt,
    runs,
    provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
  });
  para.pageBreakBefore = hasPageBreakBefore;
  para.pageBreakAfter = hasInlinePageBreak;

  return { para, embeddedImages, inlineSectPr };
}

function parseTableNode(tblNode, ctx) {
  const tblGrid = findChild(tblNode, 'tblGrid');
  const colWidthsPt = findChildren(tblGrid, 'gridCol').map((gc) => {
    const w = Number(getAttr(gc, 'w') || 1800);
    return Math.max(24, w / TWIPS_PER_PT);
  });

  const tblPr = findChild(tblNode, 'tblPr');
  const tblBorders = findChild(tblPr, 'tblBorders');
  const hasTableBorders = Boolean(tblBorders && getAttr(findChild(tblBorders, 'insideH'), 'val') !== 'none');

  const trNodes = findChildren(tblNode, 'tr');
  const rows = [];
  const merges = [];
  let repeatHeaderRows = 0;

  for (let rIdx = 0; rIdx < trNodes.length; rIdx++) {
    const tr = trNodes[rIdx];
    const trPr = findChild(tr, 'trPr');
    if (findChild(trPr, 'tblHeader') && rIdx === repeatHeaderRows) {
      repeatHeaderRows++;
    }

    const rowCells = [];
    let colCursor = 0;
    for (const tc of findChildren(tr, 'tc')) {
      const tcPr = findChild(tc, 'tcPr');
      const colSpan = Math.max(1, Number(getAttr(findChild(tcPr, 'gridSpan'), 'val') || 1));
      const vMergeNode = findChild(tcPr, 'vMerge');
      const vMergeVal = vMergeNode ? (getAttr(vMergeNode, 'val') || 'continue') : null;
      const shdNode = findChild(tcPr, 'shd');
      const fillHex = parseColorHex(getAttr(shdNode, 'fill'));

      const cellParagraphs = [];
      for (const p of findChildren(tc, 'p')) {
        const { para } = parseParagraphNode(p, ctx);
        cellParagraphs.push(para);
      }

      const defaultBorder = hasTableBorders ? { style: 'single', size: 1, colorHex: '999999' } : { style: 'single', size: 0.75, colorHex: 'CCCCCC' };

      rowCells.push({
        row: rIdx,
        col: colCursor,
        colSpan,
        rowSpan: 1,
        isMergedContinuation: vMergeVal === 'continue',
        _vMerge: vMergeVal,
        paragraphs: cellParagraphs,
        borders: { top: defaultBorder, right: defaultBorder, bottom: defaultBorder, left: defaultBorder },
        fillHex,
        horizontalAlign: cellParagraphs[0]?.alignment || 'left',
        verticalAlign: 'middle',
        provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
      });

      if (colSpan > 1) {
        merges.push({ startRow: rIdx, startCol: colCursor, endRow: rIdx, endCol: colCursor + colSpan - 1 });
        for (let k = 1; k < colSpan; k++) {
          rowCells.push({
            row: rIdx,
            col: colCursor + k,
            colSpan: 1,
            rowSpan: 1,
            isMergedContinuation: true,
            paragraphs: [],
            borders: {},
            fillHex: null,
            horizontalAlign: 'left',
            verticalAlign: 'middle'
          });
        }
      }
      colCursor += colSpan;
    }
    rows.push(rowCells);
  }

  // Resolve vertical merges (rowSpan)
  for (let c = 0; c < (rows[0]?.length || 0); c++) {
    for (let r = 0; r < rows.length; r++) {
      const cell = rows[r]?.[c];
      if (cell && cell._vMerge === 'restart') {
        let span = 1;
        while (r + span < rows.length && rows[r + span]?.[c]?._vMerge === 'continue') {
          span++;
        }
        cell.rowSpan = span;
        if (span > 1) {
          merges.push({ startRow: r, startCol: c, endRow: r + span - 1, endCol: c });
        }
      }
    }
  }

  const numCols = Math.max(1, ...rows.map((r) => r.length));
  const finalColWidths = colWidthsPt.length >= numCols
    ? colWidthsPt.slice(0, numCols)
    : Array.from({ length: numCols }, () => 468 / numCols);

  const tblBlock = createTableBlock({
    id: `docx_tbl_${++ctx.blockCounter}`,
    detectionMethod: 'ooxml_native',
    colWidthsPt: finalColWidths,
    rows,
    merges,
    provenance: { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
  });
  tblBlock.repeatHeaderRows = repeatHeaderRows;
  return tblBlock;
}

function findZipEntryCaseInsensitive(zip, targetPath) {
  if (!zip || !targetPath) return null;
  const direct = zip.file(targetPath);
  if (direct) return direct;
  const normalized = String(targetPath).replace(/^\/+/, '').toLowerCase();
  for (const [name, entry] of Object.entries(zip.files || {})) {
    if (!entry.dir && name.replace(/^\/+/, '').toLowerCase() === normalized) {
      return entry;
    }
  }
  return null;
}

function resolveWordPartPath(relTarget) {
  const clean = String(relTarget || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return '';
  if (clean.toLowerCase().startsWith('word/')) return clean;
  return `word/${clean.replace(/^\.\//, '')}`;
}

/**
 * Parses a validated DOCX ArrayBuffer into canonical UT-DocIR.
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {Object} [options={}]
 */
export async function parseDocxToDocumentIR(buffer, options = {}) {
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(buffer);

  const docEntry = findZipEntryCaseInsensitive(zip, 'word/document.xml');
  if (!docEntry) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE, 'Missing word/document.xml');
  }

  const docXml = await docEntry.async('text');
  const stylesXml = await findZipEntryCaseInsensitive(zip, 'word/styles.xml')?.async('text') || '';
  const relsXml = await findZipEntryCaseInsensitive(zip, 'word/_rels/document.xml.rels')?.async('text') || '';
  const themeXml = await findZipEntryCaseInsensitive(zip, 'word/theme/theme1.xml')?.async('text') || '';

  const themeColors = parseThemeColors(themeXml);
  const { styles, docDefaults } = parseStylesMap(stylesXml, themeColors);
  const rels = parseRelsMap(relsXml);

  // Extract supported embedded raster images (PNG/JPEG only for pdf-lib direct embed)
  const media = new Map();
  for (const [entryPath, fileObj] of Object.entries(zip.files)) {
    const lower = entryPath.toLowerCase();
    if (fileObj.dir || !lower.startsWith('word/media/')) continue;
    const relTarget = entryPath.slice('word/'.length); // e.g. "media/image1.png"
    if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
      const bytes = await fileObj.async('uint8array');
      const mediaObj = {
        mimeType: lower.endsWith('.png') ? 'image/png' : 'image/jpeg',
        bytes
      };
      media.set(relTarget, mediaObj);
      media.set(relTarget.toLowerCase(), mediaObj);
      media.set(`/${entryPath}`, mediaObj);
      media.set(`/${entryPath.toLowerCase()}`, mediaObj);
    }
  }

  const ctx = { styles, docDefaults, themeColors, rels, media, unsupported: new Set(), blockCounter: 0, imgCounter: 0 };
  const docAst = parseXmlStrict(docXml);
  const body = findAllDesc(docAst, 'body')[0];
  if (!body) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE, 'Missing w:body in word/document.xml');
  }

  async function extractSectionMeta(sectPrNode) {
    const pgSz = findChild(sectPrNode, 'pgSz');
    const pgMar = findChild(sectPrNode, 'pgMar');
    const typeNode = findChild(sectPrNode, 'type');
    const rawW = Number(getAttr(pgSz, 'w') || 11906) / TWIPS_PER_PT;
    const rawH = Number(getAttr(pgSz, 'h') || 16838) / TWIPS_PER_PT;
    const orient = getAttr(pgSz, 'orient');
    const widthPt = Number.isFinite(rawW) && rawW > 72 ? (orient === 'landscape' ? Math.max(rawW, rawH) : rawW) : 595.3;
    const heightPt = Number.isFinite(rawH) && rawH > 72 ? (orient === 'landscape' ? Math.min(rawW, rawH) : rawH) : 841.9;
    const parseMargin = (attr, fallback) => {
      const n = Number(getAttr(pgMar, attr));
      return Number.isFinite(n) && n >= 0 ? n / TWIPS_PER_PT : fallback;
    };
    const marginsPt = {
      top: parseMargin('top', 72),
      right: parseMargin('right', 72),
      bottom: parseMargin('bottom', 72),
      left: parseMargin('left', 72)
    };
    let header = null;
    let footer = null;
    const hdrRef = findChild(sectPrNode, 'headerReference');
    if (hdrRef) {
      const rId = getAttr(hdrRef, 'id');
      const rel = rId ? rels.get(rId) : null;
      if (rel && !rel.isExternal) {
        const hdrXml = await findZipEntryCaseInsensitive(zip, resolveWordPartPath(rel.target))?.async('text');
        if (hdrXml) {
          const hdrText = getTextContent(parseXmlStrict(hdrXml)).replace(/\s+/g, ' ').trim().normalize('NFC');
          if (hdrText) header = { text: hdrText, alignment: 'center' };
        }
      }
    }
    const ftrRef = findChild(sectPrNode, 'footerReference');
    if (ftrRef) {
      const rId = getAttr(ftrRef, 'id');
      const rel = rId ? rels.get(rId) : null;
      if (rel && !rel.isExternal) {
        const ftrXml = await findZipEntryCaseInsensitive(zip, resolveWordPartPath(rel.target))?.async('text');
        if (ftrXml) {
          const ftrText = getTextContent(parseXmlStrict(ftrXml)).replace(/\s+/g, ' ').trim().normalize('NFC');
          if (ftrText) footer = { text: ftrText, alignment: 'center' };
        }
      }
    }
    return { widthPt, heightPt, marginsPt, header, footer, breakType: String(getAttr(typeNode, 'val') || 'nextPage').toLowerCase() };
  }

  // Parse body blocks in exact document order, splitting on inline w:pPr/w:sectPr section breaks
  const rawSections = [];
  let currentBlocks = [];
  for (const child of (body.children || [])) {
    const cname = localName(child.tag);
    if (cname === 'p') {
      const { para, embeddedImages, inlineSectPr } = parseParagraphNode(child, ctx);
      if (para.runs.length > 0 || para.pageBreakBefore || para.pageBreakAfter || embeddedImages.length === 0) {
        currentBlocks.push(para);
      }
      for (const img of embeddedImages) currentBlocks.push(img);
      if (inlineSectPr) {
        rawSections.push({ sectPr: inlineSectPr, blocks: currentBlocks });
        currentBlocks = [];
      }
    } else if (cname === 'tbl') {
      currentBlocks.push(parseTableNode(child, ctx));
    }
  }
  const finalSectPr = findChild(body, 'sectPr');
  if (currentBlocks.length > 0 || rawSections.length === 0) {
    rawSections.push({ sectPr: finalSectPr, blocks: currentBlocks });
  }

  const diagnostics = Array.from(ctx.unsupported).map((code) => ({
    code,
    message: `Unsupported OOXML construct detected: ${code}`
  }));

  const sections = [];
  for (let sIdx = 0; sIdx < rawSections.length; sIdx++) {
    const meta = await extractSectionMeta(rawSections[sIdx].sectPr || finalSectPr);
    const sec = createSectionIR({
      id: `section_${sIdx + 1}`,
      widthPt: meta.widthPt,
      heightPt: meta.heightPt,
      marginsPt: meta.marginsPt,
      header: meta.header,
      footer: meta.footer,
      pages: [
        createPageIR({
          pageNumber: 1,
          widthPt: meta.widthPt,
          heightPt: meta.heightPt,
          blocks: rawSections[sIdx].blocks
        })
      ]
    });
    sec.breakType = meta.breakType;
    sections.push(sec);
  }

  return createDocumentIR({
    title: options.title || 'Converted Word Document',
    sourceFormat: 'docx',
    sections,
    diagnostics
  });
}
