/**
 * Universal Tools - OCR Result Semantic Classifier (WP-OCR-RM-02 + WP-OCR-RM-03 Gate E)
 * Distinguishes reliable OCR text from partial, low-confidence, insufficient-quality,
 * and non-text false positives using multi-signal evidence (confidence distribution,
 * Unicode letter/digit plausibility, coherent word ratio, single-character noise ratio,
 * and measured image quality metrics).
 * Never silently deletes raw OCR text — preserves rawText separately from displayText.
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
function isCoherentToken(token) {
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

/**
 * Builds actionable, honest user-facing quality advisories from measured Gate B image quality.
 * Never claims enhancement succeeded if recognition remains unreliable.
 */
export function buildImageQualityWarnings(imageQuality, isReliable = true) {
  const notes = [];
  if (!imageQuality || typeof imageQuality !== 'object') return notes;

  if (imageQuality.blurCategory === 'SEVERELY_BLURRED') {
    notes.push('Ảnh bị mờ nặng, không đủ độ nét để nhận diện đáng tin cậy. Vui lòng chụp lại rõ nét hơn.');
  } else if (imageQuality.blurCategory === 'MODERATELY_BLURRED') {
    notes.push('Ảnh hơi mờ; kết quả OCR có thể bị sai lệch một số ký tự hoặc dấu tiếng Việt.');
  } else if (imageQuality.blurCategory === 'SLIGHTLY_BLURRED' && !isReliable) {
    notes.push('Ảnh có độ mờ nhẹ; vui lòng kiểm tra lại văn bản nhận diện.');
  }

  if (imageQuality.resolutionStatus === 'TOO_SMALL') {
    notes.push('Kích thước chữ hoặc độ phân giải ảnh quá nhỏ để nhận diện chính xác.');
  }

  if (imageQuality.shouldDeskew && Math.abs(Number(imageQuality.appliedSkewCorrectionDeg || 0)) >= 0.8) {
    notes.push(`Tài liệu bị nghiêng (${imageQuality.skewAngleDeg}°); đã tự động xoay cân chỉnh (${imageQuality.appliedSkewCorrectionDeg}°).`);
  }

  if (imageQuality.hasUnevenIllumination && !isReliable) {
    notes.push('Ánh sáng trên ảnh không đều hoặc có vùng đổ bóng; vui lòng chụp lại nơi đủ sáng.');
  }

  if (imageQuality.hasPerspectiveDistortion && imageQuality.perspectiveRecommendation) {
    notes.push(imageQuality.perspectiveRecommendation);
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
 */
export function classifyOcrResult(ocrResult, options = {}) {
  const imageQuality = options.imageQuality || null;
  const severelyDegradedInput = Boolean(
    imageQuality && (
      imageQuality.blurCategory === 'SEVERELY_BLURRED' ||
      imageQuality.resolutionStatus === 'TOO_SMALL'
    )
  );

  if (options.failed || !ocrResult) {
    return {
      classification: OCR_RESULT_CLASSIFICATION.OCR_FAILED,
      confidence: 0,
      isReliable: false,
      hasUncertainText: false,
      rawText: '',
      displayText: '',
      warnings: ['Quá trình nhận diện OCR thất bại.'],
      stats: {
        charCount: 0,
        nonWhitespaceChars: 0,
        alnumRatio: 0,
        wordCount: 0,
        coherentWordCount: 0,
        coherentWordRatio: 0,
        singleCharNoiseRatio: 0,
        meanWordConfidence: 0,
        highConfidenceWordRatio: 0
      }
    };
  }

  const rawText = String(ocrResult.rawText ?? ocrResult.text ?? '').normalize('NFC').trim();
  const pageConfidence = Number.isFinite(Number(ocrResult.confidence))
    ? Math.max(0, Math.min(100, Number(ocrResult.confidence)))
    : 0;

  if (rawText.length === 0) {
    if (severelyDegradedInput) {
      return {
        classification: OCR_RESULT_CLASSIFICATION.IMAGE_QUALITY_INSUFFICIENT,
        confidence: pageConfidence,
        isReliable: false,
        hasUncertainText: false,
        rawText: '',
        displayText: '',
        warnings: buildImageQualityWarnings(imageQuality, false),
        stats: {
          charCount: 0,
          nonWhitespaceChars: 0,
          alnumRatio: 0,
          wordCount: 0,
          coherentWordCount: 0,
          coherentWordRatio: 0,
          singleCharNoiseRatio: 0,
          meanWordConfidence: pageConfidence,
          highConfidenceWordRatio: 0
        }
      };
    }

    return {
      classification: OCR_RESULT_CLASSIFICATION.NO_TEXT_DETECTED,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: false,
      rawText: '',
      displayText: '',
      warnings: ['Không phát hiện văn bản có ý nghĩa trong ảnh đầu vào.'],
      stats: {
        charCount: 0,
        nonWhitespaceChars: 0,
        alnumRatio: 0,
        wordCount: 0,
        coherentWordCount: 0,
        coherentWordRatio: 0,
        singleCharNoiseRatio: 0,
        meanWordConfidence: pageConfidence,
        highConfidenceWordRatio: 0
      }
    };
  }

  const nonWsChars = Array.from(rawText.replace(/\s+/g, ''));
  let alnumCount = 0;
  for (const ch of nonWsChars) {
    if (LETTER_OR_DIGIT_RE.test(ch)) alnumCount += 1;
  }
  const alnumRatio = nonWsChars.length > 0 ? alnumCount / nonWsChars.length : 0;

  const blockWords = extractWordsFromBlocks(ocrResult.blocks);
  const tokens = blockWords.length > 0
    ? blockWords.map((w) => w.text)
    : rawText.split(/\s+/).filter(Boolean);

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
  if (blockWords.length > 0) {
    const sumConf = blockWords.reduce((acc, w) => acc + w.confidence, 0);
    meanWordConfidence = Number((sumConf / blockWords.length).toFixed(2));
    const highCount = blockWords.filter((w) => w.confidence >= 60).length;
    highConfidenceWordRatio = Number((highCount / blockWords.length).toFixed(4));
  }

  const effectiveConfidence = blockWords.length > 0
    ? Math.min(pageConfidence || meanWordConfidence, meanWordConfidence)
    : pageConfidence;

  const stats = {
    charCount: rawText.length,
    nonWhitespaceChars: nonWsChars.length,
    alnumRatio: Number(alnumRatio.toFixed(4)),
    wordCount,
    coherentWordCount,
    coherentWordRatio: Number(coherentWordRatio.toFixed(4)),
    singleCharNoiseRatio: Number(singleCharNoiseRatio.toFixed(4)),
    meanWordConfidence: Number(meanWordConfidence.toFixed(2)),
    highConfidenceWordRatio: Number(highConfidenceWordRatio.toFixed(4))
  };

  // Rule 0 (Gate E): Severely blurred / too-small image with unreliable recognition -> IMAGE_QUALITY_INSUFFICIENT
  if (severelyDegradedInput && (effectiveConfidence < 62 || coherentWordRatio < 0.65 || alnumRatio < 0.55)) {
    const qualityWarnings = buildImageQualityWarnings(imageQuality, false);
    return {
      classification: OCR_RESULT_CLASSIFICATION.IMAGE_QUALITY_INSUFFICIENT,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: rawText.length > 0,
      rawText,
      displayText: '',
      warnings: qualityWarnings.length > 0
        ? qualityWarnings
        : ['Chất lượng ảnh không đủ để nhận diện đáng tin cậy. Vui lòng chụp lại rõ nét hơn.'],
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
        'Không phát hiện văn bản có ý nghĩa (ảnh có thể không chứa chữ hoặc chỉ có nhiễu hình ảnh). Bạn vẫn có thể xem văn bản thô nếu cần kiểm tra.'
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
    const qualityWarnings = buildImageQualityWarnings(imageQuality, false);
    return {
      classification: OCR_RESULT_CLASSIFICATION.LOW_CONFIDENCE,
      confidence: pageConfidence,
      isReliable: false,
      hasUncertainText: true,
      rawText,
      displayText: rawText,
      warnings: [
        `Độ tin cậy nhận diện thấp (${Math.round(pageConfidence)}%). Kết quả có thể chứa ký tự sai lệch — vui lòng kiểm tra lại.`,
        ...qualityWarnings
      ],
      stats
    };
  }

  // Rule 3: Partial recognition (mix of confident and uncertain words)
  const isPartial =
    (wordCount >= 5 && coherentWordRatio < 0.78 && effectiveConfidence < 78) ||
    (blockWords.length >= 5 && highConfidenceWordRatio < 0.65 && effectiveConfidence < 78);

  if (isPartial) {
    const qualityWarnings = buildImageQualityWarnings(imageQuality, false);
    return {
      classification: OCR_RESULT_CLASSIFICATION.OCR_PARTIAL,
      confidence: pageConfidence,
      isReliable: true,
      hasUncertainText: true,
      rawText,
      displayText: rawText,
      warnings: [
        `Một số vùng văn bản có độ tin cậy chưa cao (${Math.round(pageConfidence)}%). Một vài từ có thể bị thiếu hoặc cần rà soát.`,
        ...qualityWarnings
      ],
      stats
    };
  }

  // Rule 4: Reliable OCR recognition (still surface helpful advisories like deskew applied or mild perspective)
  const advisoryWarnings = buildImageQualityWarnings(imageQuality, true);
  return {
    classification: OCR_RESULT_CLASSIFICATION.OCR_SUCCESS,
    confidence: pageConfidence,
    isReliable: true,
    hasUncertainText: false,
    rawText,
    displayText: rawText,
    warnings: advisoryWarnings,
    stats
  };
}
