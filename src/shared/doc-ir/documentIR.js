/**
 * Universal Tools - Minimal Canonical Intermediate Document Model (UT-DocIR v1.0)
 * Gate 3A: Strictly scoped to F1 (PDF -> Word) requirements.
 * Future extension points (F2 OOXML, F3 Spreadsheet, F4 Camera) are supported via
 * optional namespaced `extensions` bags without speculative implementation.
 */

export const DOC_IR_SCHEMA_VERSION = '1.0';

export const PROVENANCE_METHOD = Object.freeze({
  DETERMINISTIC_PARSE: 'deterministic_parse',
  HEURISTIC_LAYOUT: 'heuristic_layout',
  OCR_RECOGNIZED: 'ocr_recognized',
  RASTER_FALLBACK: 'raster_fallback'
});

/**
 * Converts PDF points (1/72 in) to OOXML twips (1/1440 in = 20 twips/pt).
 * @param {number} pt
 * @returns {number}
 */
export function ptToTwips(pt) {
  if (!Number.isFinite(pt)) return 0;
  return Math.round(pt * 20);
}

/**
 * Converts PDF points (1/72 in) to OOXML EMUs (12,700 EMU/pt).
 * @param {number} pt
 * @returns {number}
 */
export function ptToEmu(pt) {
  if (!Number.isFinite(pt)) return 0;
  return Math.round(pt * 12700);
}

/**
 * Normalizes a PDF internal/subset font name (e.g. "ABCDEF+TimesNewRomanPS-BoldMT")
 * into a standard Vietnamese-safe Word font family name and records whether substitution occurred.
 *
 * @param {string} rawFontName
 * @returns {{ family: string, substituted: boolean, original: string }}
 */
export function normalizeFontFamily(rawFontName = '') {
  const original = String(rawFontName || '').trim();
  if (!original) {
    return { family: 'Calibri', substituted: true, original: '' };
  }

  // Strip 6-letter PDF subset prefix (e.g. "BCDEEE+")
  const stripped = original.replace(/^[A-Z]{6}\+/, '');
  const lower = stripped.toLowerCase();

  if (/(times|nimbusrom|liberationserif|tinos|georgia|cambria|caladea|serif)/i.test(lower)) {
    if (/cambria|caladea/i.test(lower)) {
      return { family: 'Cambria', substituted: !/cambria/i.test(lower), original };
    }
    return { family: 'Times New Roman', substituted: !/times/i.test(lower), original };
  }
  if (/(courier|consolas|mono|fixed|dejavusansmono|liberationmono)/i.test(lower)) {
    return { family: 'Courier New', substituted: !/courier/i.test(lower), original };
  }
  if (/tahoma/i.test(lower)) {
    return { family: 'Tahoma', substituted: false, original };
  }
  if (/verdana/i.test(lower)) {
    return { family: 'Verdana', substituted: false, original };
  }
  if (/segoe\s*ui/i.test(lower)) {
    return { family: 'Segoe UI', substituted: false, original };
  }
  if (/(arial|helvetica|liberationsans|arimo|roboto|opensans|noto|bevietnam|sans)/i.test(lower)) {
    return { family: 'Arial', substituted: !/arial/i.test(lower), original };
  }
  if (/(calibri|carlito)/i.test(lower)) {
    return { family: 'Calibri', substituted: !/calibri/i.test(lower), original };
  }

  // Default safe fallback for generic/encoded PDF font IDs (e.g. "g_d0_f1")
  return { family: 'Calibri', substituted: true, original };
}

/**
 * Creates a canonical DocumentIR root object.
 */
export function createDocumentIR({
  title = 'Universal Tools Document',
  creator = 'Universal Tools',
  sourceFormat = 'pdf_native',
  languageHint = ['vi', 'en'],
  sections = [],
  fonts = [],
  diagnostics = [],
  extensions = {}
} = {}) {
  return {
    schemaVersion: DOC_IR_SCHEMA_VERSION,
    metadata: {
      title,
      creator,
      sourceFormat,
      languageHint,
      createdAtIso: new Date().toISOString()
    },
    fonts,
    sections,
    diagnostics,
    extensions
  };
}

/**
 * Creates a SectionIR representing consecutive pages sharing identical page geometry.
 */
export function createSectionIR({
  id = 'section_1',
  widthPt = 612,
  heightPt = 792,
  marginsPt = { top: 72, right: 72, bottom: 72, left: 72 },
  columns = { count: 1, spacePt: 36, equalWidth: true },
  header = null,
  footer = null,
  pages = []
} = {}) {
  const orientation = widthPt > heightPt ? 'landscape' : 'portrait';
  return {
    id,
    pageGeometry: {
      widthPt,
      heightPt,
      orientation,
      marginsPt
    },
    columns,
    header,
    footer,
    pages
  };
}

/**
 * Creates a PageIR node.
 */
export function createPageIR({
  pageNumber = 1,
  widthPt = 612,
  heightPt = 792,
  rotation = 0,
  marginsPt = null,
  isOcrDerived = false,
  isRasterFallback = false,
  meanOcrConfidence = null,
  charCount = 0,
  blocks = [],
  extensions = {}
} = {}) {
  return {
    pageNumber,
    widthPt,
    heightPt,
    rotation,
    marginsPt,
    isOcrDerived,
    isRasterFallback,
    meanOcrConfidence,
    charCount,
    blocks,
    extensions
  };
}

/**
 * Creates a ParagraphBlock IR node.
 */
export function createParagraphBlock({
  id = '',
  bboxPt = null,
  headingLevel = null,
  listInfo = null,
  alignment = 'left',
  indentPt = null,
  spacingPt = null,
  tabStops = null,
  runs = [],
  text = '',
  provenance = { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
} = {}) {
  return {
    kind: 'paragraph',
    id,
    bboxPt,
    headingLevel,
    listInfo,
    alignment,
    indentPt,
    spacingPt,
    tabStops,
    runs,
    text: text || runs.map((r) => r.text || '').join(''),
    provenance
  };
}

/**
 * Creates a TableBlock IR node.
 */
export function createTableBlock({
  id = '',
  bboxPt = null,
  detectionMethod = 'pdf_vector_grid',
  tableKind = 'data',
  borderPolicy = 'none',
  headerRowCount = 0,
  colWidthsPt = [],
  rowHeightsPt = [],
  rows = [],
  merges = [],
  provenance = { method: PROVENANCE_METHOD.HEURISTIC_LAYOUT, confidence: 0.9 }
} = {}) {
  return {
    kind: 'table',
    id,
    bboxPt,
    detectionMethod,
    tableKind,
    borderPolicy,
    headerRowCount,
    colWidthsPt,
    rowHeightsPt,
    rows,
    merges,
    provenance
  };
}

/**
 * Creates an ImageBlock IR node.
 */
export function createImageBlock({
  id = '',
  mimeType = 'image/png',
  bytes = null,
  svgBytes = null,
  widthPt = 100,
  heightPt = 100,
  placement = 'inline',
  bboxPt = null,
  altText = 'Embedded PDF Image',
  isRasterizedVectorRegion = false,
  diagramMeta = null,
  provenance = { method: PROVENANCE_METHOD.DETERMINISTIC_PARSE, confidence: null }
} = {}) {
  return {
    kind: 'image',
    id,
    mimeType,
    bytes,
    svgBytes,
    widthPt,
    heightPt,
    placement,
    bboxPt,
    altText,
    isRasterizedVectorRegion,
    diagramMeta,
    provenance
  };
}
