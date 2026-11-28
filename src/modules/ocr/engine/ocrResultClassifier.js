/**
 * Universal Tools - OCR Result Semantic Classifier & Geometric Artifact Filter
 * (WP-OCR-RM-02 + WP-OCR-RM-03 Gate E + WP-OCR-RM-04 Gates C/D/E)
 *
 * - Distinguishes reliable OCR text from partial, low-confidence, insufficient-quality,
 *   and non-text false positives using multi-signal evidence.
 * - Filters ONLY geometrically & confidence-verified non-text artifacts (oversized UI icons,
 *   ultra-thin dashed-border fragments, and border-seam gibberish lines) as a separate,
 *   independently testable stage — NEVER globally deletes Vietnamese characters (including `ị`),
 *   NEVER performs speculative dictionary word replacement, and NEVER mutates `rawText`.
 * - Provides bilingual VI/EN actionable warnings.
 */

export const OCR_RESULT_CLASSIFICATION = Object.freeze({
  OCR_SUCCESS: 'OCR_SUCCESS',
  OCR_PARTIAL: 'OCR_PARTIAL',
  LOW_CONFIDENCE: 'LOW_CONFIDENCE',
  NO_TEXT_DETECTED: 'NO_TEXT_DETECTED',
  OCR_FAILED: 'OCR_FAILED',
  IMAGE_QUALITY_INSUFFICIENT: 'IMAGE_QUALITY_INSUFFICIENT'
});

const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;
const LETTER_RE = /\p{L}/u;
const VALID_SINGLE_CHAR_RE = /^[0-9aAiIoOàáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]$/u;
const BORDER_SEAM_RE = /[—–_\-=|]{2,}/;
const REPEATED_BORDER_T_RE = /(?:^|\s)TT(?:\s+TT){3,}/;
const PURE_NOISE_PUNCT_RE = /^[()<>[\]|/\\\-–—.,:;!?~^_*=`'"]+$/;
const PURE_NOISE_SYMBOL_RE = /^[\p{P}\p{S}]+$/u;
const BULLET_SPURIOUS_UNDERSCORE_RE = /^[-~–][_-]+$/;
const UNMATCHED_EDGE_BRACKET_RE = /^[|[\]<>()]$/;
const BRACKET_PAIRS = Object.freeze({ '(': ')', ')': '(', '[': ']', ']': '[', '<': '>', '>': '<' });

/**
 * Flattens word objects from normalized OCR blocks.
 * @param {Array} blocks
 * @returns {Array<{ text: string, confidence: number, bbox?: Object }>}
 */
export function extractWordsFromBlocks(blocks) {
  const words = [];
  if (!Array.isArray(blocks)) return words;
  for (const b of blocks) {
    for (const p of (Array.isArray(b?.paragraphs) ? b.paragraphs : [])) {
      for (const l of (Array.isArray(p?.lines) ? p.lines : [])) {
        for (const w of (Array.isArray(l?.words) ? l.words : [])) {
          const text = String(w?.text || '').trim();
          if (text.length > 0) {
            words.push({
              text,
              confidence: Number.isFinite(Number(w?.confidence)) ? Number(w.confidence) : 0,
              bbox: w?.bbox || null
            });
          }
        }
      }
    }
  }
  return words;
}

/**
 * Checks whether a token looks like a plausible human word/number/code rather than OCR noise.
 * @param {string} token
 * @returns {boolean}
 */
export function isCoherentToken(token) {
  const cleaned = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!cleaned) return false;
  if (cleaned.length === 1) {
    return VALID_SINGLE_CHAR_RE.test(cleaned);
  }
  let alnum = 0;
  let letters = 0;
  for (const ch of cleaned) {
    if (LETTER_OR_DIGIT_RE.test(ch)) alnum += 1;
    if (LETTER_RE.test(ch)) letters += 1;
  }
  const ratio = alnum / cleaned.length;
  return alnum >= 2 && ratio >= 0.65 && (letters >= 1 || /^\d+([.,:/-]\d+)*$/.test(cleaned));
}

function medianNum(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Gate C (WP-OCR-RM-04): Separate, independently testable geometric + confidence artifact filter.
 * Inspects word-level bounding boxes and confidences to remove ONLY verified non-text artifacts:
 *   1. Oversized UI icon / graphic glyph on a text line (conf < 45, height >= 1.9x line median, non-lexical)
 *   2. Ultra-thin vertical border fragment (conf < 35, len <= 2, width <= 4px, aspect ratio >= 4.5)
 *   3. Border / seam gibberish line (repeated dashes/TT border pattern with low mean confidence & low coherence)
 *
 * Strictly preserves legitimate Vietnamese text (including `ị`) and NEVER mutates `rawText`.
 *
 * @param {Array} blocks - Normalized OCR blocks with word bboxes and confidences
 * @param {string} rawText - Original unmodified OCR text
 * @returns {{
 *   filteredText: string,
 *   applied: boolean,
 *   removedCount: number,
 *   removedArtifacts: Array<{ text: string, confidence: number, bbox: Object|null, reason: string }>
 * }}
 */
export function filterOcrArtifactsFromBlocks(blocks, rawText = '') {
  const untouched = {
    filteredText: String(rawText ?? ''),
    filteredBlocks: Array.isArray(blocks) ? blocks : [],
    applied: false,
    removedCount: 0,
    removedArtifacts: []
  };

  if (!Array.isArray(blocks) || blocks.length === 0) {
    return untouched;
  }

  const removedArtifacts = [];
  const paragraphStrings = [];
  const filteredBlocks = [];
  let totalObservedWords = 0;

  for (const b of blocks) {
    const keptParagraphs = [];
    for (const p of (Array.isArray(b?.paragraphs) ? b.paragraphs : [])) {
      const survivingLines = [];
      const keptLineObjs = [];
      for (const l of (Array.isArray(p?.lines) ? p.lines : [])) {
        const rawWords = Array.isArray(l?.words)
          ? l.words.filter((w) => String(w?.text || '').trim().length > 0)
          : [];
        if (rawWords.length === 0) continue;
        totalObservedWords += rawWords.length;

        const lineText = rawWords.map((w) => String(w.text).trim()).join(' ');
        const lineMeanConf = rawWords.reduce((s, w) => s + (Number(w.confidence) || 0), 0) / rawWords.length;
        const lineCoherentCount = rawWords.filter((w) => isCoherentToken(String(w.text).trim())).length;
        const lineCoherentRatio = lineCoherentCount / rawWords.length;

        // Rule 3: Whole-line border / deskew-seam artifact (e.g., "——aaanssnssffi", "L————l", "TT TT TT")
        const hasTripleRepeat = /([\p{L}])\1{2,}/u.test(lineText);
        const isBorderSeamLine =
          (BORDER_SEAM_RE.test(lineText) && lineMeanConf < 60 && (lineCoherentRatio < 0.45 || hasTripleRepeat)) ||
          (REPEATED_BORDER_T_RE.test(lineText) && lineMeanConf < 55);

        if (isBorderSeamLine) {
          removedArtifacts.push({
            text: lineText,
            confidence: Number(lineMeanConf.toFixed(1)),
            bbox: l?.bbox || null,
            reason: 'border_seam_artifact_line'
          });
          continue;
        }

        // Rule 4 (WP-UNIFIED-RM-01 + R2): Standalone low-confidence pure punctuation/symbol noise line
        // (e.g., dashed border fragment or icon misread as "-", "|", "(", ")", "<", ">", ".", "/", "¬")
        const compactLine = lineText.replace(/\s+/g, '');
        const isPureNoiseLine =
          PURE_NOISE_PUNCT_RE.test(compactLine) ||
          (compactLine.length <= 2 && PURE_NOISE_SYMBOL_RE.test(compactLine));
        if (
          compactLine.length >= 1 &&
          compactLine.length <= 3 &&
          isPureNoiseLine &&
          lineMeanConf < 58
        ) {
          removedArtifacts.push({
            text: lineText,
            confidence: Number(lineMeanConf.toFixed(1)),
            bbox: l?.bbox || null,
            reason: 'standalone_noise_punct_line'
          });
          continue;
        }

        // Compute median normal word height on this line (excluding extreme outliers)
        const wordHeights = rawWords
          .map((w) => {
            const bb = w?.bbox;
            return bb && bb.y1 > bb.y0 ? (bb.y1 - bb.y0) : 0;
          })
          .filter((h) => h > 0);
        const medH = medianNum(wordHeights);

        const keptWords = [];
        const keptWordObjs = [];
        for (let wi = 0; wi < rawWords.length; wi++) {
          const w = rawWords[wi];
          const tok = String(w.text).trim();
          const conf = Number.isFinite(Number(w.confidence)) ? Number(w.confidence) : 0;
          const bb = w?.bbox || null;
          const bw = bb && bb.x1 > bb.x0 ? (bb.x1 - bb.x0) : 0;
          const bh = bb && bb.y1 > bb.y0 ? (bb.y1 - bb.y0) : 0;

          // Rule 1: Oversized UI icon / graphic glyph on a multi-word text line
          const isNonLexicalGlyph = !isCoherentToken(tok) || (/^[^\p{L}\p{N}]|[^\p{L}\p{N}]$/u.test(tok) && tok.replace(/[^\p{L}\p{N}]/gu, '').length <= 1);
          const isOversizedIcon =
            rawWords.length >= 4 &&
            medH >= 10 &&
            isNonLexicalGlyph &&
            ((bh >= medH * 1.85 && conf < 45) || (bh >= medH * 2.2 && conf < 72));
          if (isOversizedIcon) {
            removedArtifacts.push({
              text: tok,
              confidence: Number(conf.toFixed(1)),
              bbox: bb,
              reason: 'oversized_icon_glyph'
            });
            continue;
          }

          // Rule 2: Ultra-thin vertical border fragment (e.g., 2px-wide dashed border read as Ị / l / 1)
          if (
            tok.length <= 2 &&
            conf < 35 &&
            bw > 0 &&
            bw <= 4 &&
            bh >= 14 &&
            (bh / bw) >= 4.5
          ) {
            removedArtifacts.push({
              text: tok,
              confidence: Number(conf.toFixed(1)),
              bbox: bb,
              reason: 'thin_border_fragment'
            });
            continue;
          }

          // Rule 5 (WP-UNIFIED-RM-01 + R2): Detached low-confidence pure punctuation/symbol artifact at line edge
          // Never removes legitimate high-confidence punctuation, bullet prefixes, or matched bracket pairs.
          const isLineEdge = wi === 0 || wi === rawWords.length - 1;
          const isEdgeNoiseSymbol =
            PURE_NOISE_PUNCT_RE.test(tok) ||
            (tok.length <= 2 && PURE_NOISE_SYMBOL_RE.test(tok));
          if (rawWords.length >= 2 && isLineEdge && isEdgeNoiseSymbol && conf < 55) {
            const neighbor = wi === 0 ? rawWords[1] : rawWords[rawWords.length - 2];
            const nbb = neighbor?.bbox || null;
            const gapPx = (bb && nbb)
              ? (wi === 0 ? (nbb.x0 - bb.x1) : (bb.x0 - nbb.x1))
              : 0;
            const isGeometricallyDetached = medH >= 8 && gapPx >= medH * 1.5;
            const partner = BRACKET_PAIRS[tok];
            const isUnmatchedBracketOrPipe =
              UNMATCHED_EDGE_BRACKET_RE.test(tok) &&
              (tok === '|' || (partner && !lineText.includes(partner)));

            // Preserve leading single-dash bullet if it is actually a bullet followed by tab indent
            const isLeadingBulletDash = wi === 0 && (tok === '-' || tok === '+' || tok === '•');
            if (!isLeadingBulletDash && (isGeometricallyDetached || isUnmatchedBracketOrPipe)) {
              removedArtifacts.push({
                text: tok,
                confidence: Number(conf.toFixed(1)),
                bbox: bb,
                reason: isUnmatchedBracketOrPipe ? 'unmatched_edge_bracket_artifact' : 'detached_low_conf_punct_artifact'
              });
              continue;
            }
          }

          // Rule 6 (WP-UNIFIED-RM-01-R2): Leading single-dash bullet with hallucinated trailing underscore
          // (e.g., "-_" emitted by LSTM for a single tiny ~7x2px bullet dash before wide tab indentation).
          // Strict geometric guard: ONLY at line start (wi === 0), sub-high confidence (< 75), single-dash
          // bbox width (<= 0.55 * medH) and thin single-stroke height (<= max(6, 0.30 * medH)).
          // Never touches real underscores in words, standalone separators, or actual two-char "-_".
          if (
            rawWords.length >= 2 &&
            wi === 0 &&
            BULLET_SPURIOUS_UNDERSCORE_RE.test(tok) &&
            conf < 75 &&
            medH >= 10 &&
            bw > 0 &&
            bw <= medH * 0.55 &&
            bh > 0 &&
            bh <= Math.max(6, medH * 0.30)
          ) {
            removedArtifacts.push({
              text: tok,
              confidence: Number(conf.toFixed(1)),
              bbox: bb,
              reason: 'bullet_dash_spurious_underscore'
            });
            keptWords.push('-');
            keptWordObjs.push({ ...w, text: '-' });
            continue;
          }

          keptWords.push(tok);
          keptWordObjs.push(w);
        }

        if (keptWords.length > 0) {
          const joinedLine = keptWords.join(' ');
          survivingLines.push(joinedLine);
          keptLineObjs.push({
            ...l,
            text: joinedLine.normalize('NFC'),
            words: keptWordObjs
          });
        }
      }
      if (survivingLines.length > 0) {
        const joinedPara = survivingLines.join('\n');
        paragraphStrings.push(joinedPara);
        keptParagraphs.push({
          ...p,
          text: joinedPara.normalize('NFC'),
          lines: keptLineObjs
        });
      }
    }
    if (keptParagraphs.length > 0) {
      filteredBlocks.push({
        ...b,
        text: keptParagraphs.map((kp) => kp.text).join('\n\n').normalize('NFC'),
        paragraphs: keptParagraphs
      });
    }
  }

  if (totalObservedWords === 0 || removedArtifacts.length === 0) {
    return untouched;
  }

  return {
    filteredText: paragraphStrings.join('\n\n').normalize('NFC'),
    filteredBlocks,
    applied: true,
    removedCount: removedArtifacts.length,
    removedArtifacts
  };
}

/**
 * Shared candidate quality scoring (Gate D / WP-OCR-RM-04).
 * Uses measured OCR quality & recognition evidence (confidence, word coherence,
 * low-confidence word penalty, single-char noise, and artifact count) rather than
 * blindly selecting the highest average confidence.
 */
export function scoreOcrCandidate(engineResult, classified, artifactReport = null) {
  const st = classified?.stats || {};
  const conf = Number(engineResult?.confidence || 0);
  const coh = Number(st.coherentWordRatio || 0);
  const words = Number(st.coherentWordCount || 0);
  const noise = Number(st.singleCharNoiseRatio || 0);
  const lowConfRatio = Number(st.lowConfidenceWordRatio || 0);
  const artifactPenalty = Math.min(15, Number(artifactReport?.removedCount || 0) * 3);
  return conf * 0.50 + coh * 35 + Math.min(25, words * 0.6) - noise * 25 - lowConfRatio * 20 - artifactPenalty;
}

/**
 * Builds actionable, honest user-facing quality advisories from measured Gate B image quality.
 * Supports Vietnamese ('vi', default) and English ('en').
 * Never claims enhancement succeeded if recognition remains unreliable.
 */
export function buildImageQualityWarnings(imageQuality, isReliable = true, locale = 'vi') {
  const notes = [];
  if (!imageQuality || typeof imageQuality !== 'object') return notes;
  const isEn = locale === 'en';

  if (imageQuality.blurCategory === 'SEVERELY_BLURRED') {
    notes.push(
      isEn
        ? 'Image is severely blurred and lacks sufficient detail for reliable OCR. Please retake a sharper image.'
        : 'Ảnh bị mờ nặng, không đủ độ nét để nhận diện đáng tin cậy. Vui lòng chụp lại rõ nét hơn.'
    );
  } else if (imageQuality.blurCategory === 'MODERATELY_BLURRED') {
    notes.push(
      isEn
        ? 'Image is moderately blurred; some characters or Vietnamese diacritics may require manual review.'
        : 'Ảnh hơi mờ; kết quả OCR có thể bị sai lệch một số ký tự hoặc dấu tiếng Việt.'
    );
  } else if (imageQuality.blurCategory === 'SLIGHTLY_BLURRED' && !isReliable) {
    notes.push(
      isEn
        ? 'Image is slightly blurred; please verify the recognized text.'
        : 'Ảnh có độ mờ nhẹ; vui lòng kiểm tra lại văn bản nhận diện.'
    );
  }

  if (imageQuality.resolutionStatus === 'TOO_SMALL') {
    notes.push(
      isEn
        ? 'Text size or image resolution is too small for accurate recognition.'
        : 'Kích thước chữ hoặc độ phân giải ảnh quá nhỏ để nhận diện chính xác.'
    );
  }

  if (imageQuality.shouldDeskew && Math.abs(Number(imageQuality.appliedSkewCorrectionDeg || 0)) >= 0.8) {
    notes.push(
      isEn
        ? `Document was tilted (${imageQuality.skewAngleDeg}°); automatic deskew (${imageQuality.appliedSkewCorrectionDeg}°) was applied.`
        : `Tài liệu bị nghiêng (${imageQuality.skewAngleDeg}°); đã tự động xoay cân chỉnh (${imageQuality.appliedSkewCorrectionDeg}°).`
    );
  }

  if (imageQuality.hasUnevenIllumination && !isReliable) {
    notes.push(
      isEn
        ? 'Image lighting is uneven or shadowed; please retake in even lighting.'
        : 'Ánh sáng trên ảnh không đều hoặc có vùng đổ bóng; vui lòng chụp lại nơi đủ sáng.'
    );
  }

  if (imageQuality.hasPerspectiveDistortion && imageQuality.perspectiveRecommendation) {
    notes.push(
      isEn
        ? 'Image shows signs of perspective distortion; capture straight-on for higher accuracy.'
        : imageQuality.perspectiveRecommendation
    );
  }

  return notes;
}

/**
 * Classifies an OCR recognition result into one of the six semantic states:
 * OCR_SUCCESS | OCR_PARTIAL | LOW_CONFIDENCE | NO_TEXT_DETECTED | OCR_FAILED | IMAGE_QUALITY_INSUFFICIENT
 *
 * @param {Object} ocrResult - Normalized OcrResult ({ text, rawText?, confidence, blocks? })
 * @param {Object} [options]
 * @param {boolean} [options.failed=false]
 * @param {Object|null} [options.imageQuality=null]
 * @param {Object|null} [options.artifactReport=null]
 * @param {'vi'|'en'} [options.locale='vi']
 */
export function classifyOcrResult(ocrResult, options = {}) {
  const imageQuality = options.imageQuality || null;
  const artifactReport = options.artifactReport || null;
  const locale = options.locale === 'en' ? 'en' : 'vi';
  const isEn = locale === 'en';

  const severelyDegradedInput = Boolean(
    imageQuality && (
      imageQuality.blurCategory === 'SEVERELY_BLURRED' ||
      imageQuality.resolutionStatus === 'TOO_SMALL'
    )
  );

  const emptyStats = {
    charCount: 0,
    nonWhitespaceChars: 0,
    alnumRatio: 0,
    wordCount: 0,
    coherentWordCount: 0,
    coherentWordRatio: 0,
    singleCharNoiseRatio: 0,
    meanWordConfidence: 0,
    highConfidenceWordRatio: 0,
    lowConfidenceWordRatio: 0
  };

  if (options.failed || !ocrResult) {
    return {
      classification: OCR_RESULT_CLASSIFICATION.OCR_FAILED,
      confidence: 0,
      isReliable: false,
      hasUncertainText: false,
      rawText: '',
      displayText: '',
      warnings: [isEn ? 'OCR recognition failed.' : 'Quá trình nhận diện OCR thất bại.'],
      stats: { ...emptyStats }
    };
  }

  const rawText = String(ocrResult.rawText ?? ocrResult.text ?? '').normalize('NFC').trim();
  const workingText = String(
    artifactReport?.applied ? artifactReport.filteredText : (ocrResult.text ?? ocrResult.rawText ?? '')
  ).normalize('NFC').trim();
  const pageConfidence = Number.isFinite(Number(ocrResult.confidence))
    ? Math.max(0, Math.min(100, Number(ocrResult.confidence)))
    : 0;

  if (workingText.length === 0) {
    if (severelyDegradedInput) {
      return {
        classification: OCR_RESULT_CLASSIFICATION.IMAGE_QUALITY_INSUFFICIENT,
        confidence: pageConfidence,
        isReliable: false,
        hasUncertainText: rawText.length > 0,
        rawText,
        displayText: '',
        warnings: buildImageQualityWarnings(imageQuality, false, locale),
        stats: { ...emptyStats, meanWordConfidence: pageConfidence }
      };
    }

    return {
      classification: OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: rawText.length > 0,
      rawText,
      displayText: '',
      warnings: [
        isEn
          ? 'No meaningful text was detected in the input image.'
          : 'Không phát hiện văn bản có ý nghĩa trong ảnh đầu vào.'
      ],
      stats: { ...emptyStats, meanWordConfidence: pageConfidence }
    };
  }

  const nonWsChars = Array.from(workingText.replace(/\s+/g, ''));
  let alnumCount = 0;
  for (const ch of nonWsChars) {
    if (LETTER_OR_DIGIT_RE.test(ch)) alnumCount += 1;
  }
  const alnumRatio = nonWsChars.length > 0 ? alnumCount / nonWsChars.length : 0;

  const blockWords = extractWordsFromBlocks(ocrResult.blocks);
  const tokens = workingText.split(/\s+/).filter(Boolean);

  const wordCount = tokens.length;
  let coherentWordCount = 0;
  let singleCharNoiseCount = 0;

  for (const tok of tokens) {
    if (isCoherentToken(tok)) {
      coherentWordCount += 1;
    } else if (tok.length <= 2) {
      singleCharNoiseCount += 1;
    }
  }

  const coherentWordRatio = wordCount > 0 ? coherentWordCount / wordCount : 0;
  const singleCharNoiseRatio = wordCount > 0 ? singleCharNoiseCount / wordCount : 0;

  let meanWordConfidence = pageConfidence;
  let highConfidenceWordRatio = pageConfidence >= 65 ? 1 : 0;
  let lowConfidenceWordRatio = pageConfidence < 50 ? 1 : 0;
  if (blockWords.length > 0) {
    const sumConf = blockWords.reduce((acc, w) => acc + w.confidence, 0);
    meanWordConfidence = Number((sumConf / blockWords.length).toFixed(2));
    const highCount = blockWords.filter((w) => w.confidence >= 60).length;
    const lowCount = blockWords.filter((w) => w.confidence < 50).length;
    highConfidenceWordRatio = Number((highCount / blockWords.length).toFixed(4));
    lowConfidenceWordRatio = Number((lowCount / blockWords.length).toFixed(4));
  }

  const effectiveConfidence = blockWords.length > 0
    ? Math.min(pageConfidence || meanWordConfidence, meanWordConfidence)
    : pageConfidence;

  const stats = {
    charCount: workingText.length,
    nonWhitespaceChars: nonWsChars.length,
    alnumRatio: Number(alnumRatio.toFixed(4)),
    wordCount,
    coherentWordCount,
    coherentWordRatio: Number(coherentWordRatio.toFixed(4)),
    singleCharNoiseRatio: Number(singleCharNoiseRatio.toFixed(4)),
    meanWordConfidence: Number(meanWordConfidence.toFixed(2)),
    highConfidenceWordRatio: Number(highConfidenceWordRatio.toFixed(4)),
    lowConfidenceWordRatio: Number(lowConfidenceWordRatio.toFixed(4))
  };

  const artifactAdvisory = artifactReport?.applied && artifactReport.removedCount > 0
    ? [
        isEn
          ? `Filtered ${artifactReport.removedCount} non-text border/icon artifact(s); raw OCR text remains preserved for inspection.`
          : `Đã lọc ${artifactReport.removedCount} nhiễu viền/biểu tượng ngoài văn bản; văn bản OCR thô vẫn được giữ nguyên để đối chiếu.`
      ]
    : [];

  // Rule 0 (Gate E): Severely blurred / too-small image with unreliable recognition -> IMAGE_QUALITY_INSUFFICIENT
  if (severelyDegradedInput && (effectiveConfidence < 62 || coherentWordRatio < 0.65 || alnumRatio < 0.55)) {
    const qualityWarnings = buildImageQualityWarnings(imageQuality, false, locale);
    return {
      classification: OCR_RESULT_CLASSIFICATION.IMAGE_QUALITY_INSUFFICIENT,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: rawText.length > 0,
      rawText,
      displayText: '',
      warnings: qualityWarnings.length > 0
        ? qualityWarnings
        : [
            isEn
              ? 'Image quality is insufficient for reliable recognition. Please retake a clearer image.'
              : 'Chất lượng ảnh không đủ để nhận diện đáng tin cậy. Vui lòng chụp lại rõ nét hơn.'
          ],
      stats
    };
  }

  // Rule 1: Clearly non-text false positive (random symbols, edge noise, low confidence garbage)
  const isNoTextFalsePositive =
    alnumCount === 0 ||
    (alnumRatio < 0.45 && effectiveConfidence < 68) ||
    (wordCount >= 6 && singleCharNoiseRatio >= 0.48 && effectiveConfidence < 65) ||
    (wordCount >= 5 && coherentWordRatio < 0.35 && effectiveConfidence < 68) ||
    (coherentWordCount === 0 && effectiveConfidence < 60);

  if (isNoTextFalsePositive) {
    return {
      classification: OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: rawText.length > 0,
      rawText,
      displayText: '',
      warnings: [
        isEn
          ? 'No meaningful text detected (the image may contain only non-text graphics or visual noise). Raw OCR output remains available for inspection.'
          : 'Không phát hiện văn bản có ý nghĩa (ảnh có thể không chứa chữ hoặc chỉ có nhiễu hình ảnh). Bạn vẫn có thể xem văn bản thô nếu cần kiểm tra.'
      ],
      stats
    };
  }

  // Rule 2: Low-confidence uncertain text
  const isLowConfidence =
    effectiveConfidence < 50 ||
    (effectiveConfidence < 62 && coherentWordRatio < 0.6) ||
    (blockWords.length >= 4 && highConfidenceWordRatio < 0.35 && effectiveConfidence < 65);

  if (isLowConfidence) {
    const qualityWarnings = buildImageQualityWarnings(imageQuality, false, locale);
    return {
      classification: OCR_RESULT_CLASSIFICATION.LOW_CONFIDENCE,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: true,
      rawText,
      displayText: workingText,
      warnings: [
        isEn
          ? `Low recognition confidence (${Math.round(pageConfidence)}%). Output may contain inaccurate characters — please review carefully.`
          : `Độ tin cậy nhận diện thấp (${Math.round(pageConfidence)}%). Kết quả có thể chứa ký tự sai lệch — vui lòng kiểm tra lại.`,
        ...qualityWarnings,
        ...artifactAdvisory
      ],
      stats
    };
  }

  // Rule 3: Partial recognition (mix of confident and uncertain words, or moderately blurred with uncertain words)
  const isModeratelyBlurredUncertain =
    imageQuality?.blurCategory === 'MODERATELY_BLURRED' &&
    (effectiveConfidence < 82 || (blockWords.length >= 4 && lowConfidenceWordRatio >= 0.2));

  const isPartial =
    isModeratelyBlurredUncertain ||
    (wordCount >= 5 && coherentWordRatio < 0.78 && effectiveConfidence < 78) ||
    (blockWords.length >= 5 && highConfidenceWordRatio < 0.65 && effectiveConfidence < 78);

  if (isPartial) {
    const qualityWarnings = buildImageQualityWarnings(imageQuality, false, locale);
    return {
      classification: OCR_RESULT_CLASSIFICATION.OCR_PARTIAL,
      confidence: pageConfidence,
      isReliable: true,
      hasUncertainText: true,
      rawText,
      displayText: workingText,
      warnings: [
        isEn
          ? `Some text regions have lower confidence (${Math.round(pageConfidence)}%). A few characters or diacritics may need review.`
          : `Một số vùng văn bản có độ tin cậy chưa cao (${Math.round(pageConfidence)}%). Một vài từ có thể bị thiếu hoặc cần rà soát.`,
        ...qualityWarnings,
        ...artifactAdvisory
      ],
      stats
    };
  }

  // Rule 4: Reliable OCR recognition (still surface helpful advisories like deskew applied, mild perspective, or filtered artifacts)
  const advisoryWarnings = buildImageQualityWarnings(imageQuality, true, locale);
  return {
    classification: OCR_RESULT_CLASSIFICATION.OCR_SUCCESS,
    confidence: pageConfidence,
    isReliable: true,
    hasUncertainText: Boolean(artifactReport?.applied),
    rawText,
    displayText: workingText,
    warnings: [...advisoryWarnings, ...artifactAdvisory],
    stats
  };
}
