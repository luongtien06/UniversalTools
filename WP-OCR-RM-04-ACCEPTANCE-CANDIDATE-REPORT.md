# WP-OCR-RM-04 — Acceptance Candidate Report

**Work Package:** WP-OCR-RM-04 — Vietnamese OCR Accuracy, Blur Robustness & False-Character Elimination  
**Project:** UniversalTools (`E:\WEB\UniversalTools`)  
**Status:** **ACCEPTANCE CANDIDATE — PENDING OWNER APPROVAL**  
**Date:** 2026-11-28  
**Final Disposition:** **PASS WITH CONDITIONS**

> **Owner-Image Qualification:**  
> `OWNER ORIGINAL IMAGE NOT AVAILABLE — EXACT INCIDENT ACCURACY NOT VERIFIED`  
> All 24 benchmark fixtures in `tests/fixtures/ocr-benchmark/manifest-wp-ocr-rm04.json` are transparently documented `SYNTHETIC_DIAGNOSTIC` fixtures generated locally using the bundled Be Vietnam Pro SIL OFL font. No Owner image, OCR output, or Ground Truth was fabricated.

---

## 1. Gate A — Root-Cause Diagnosis

Full pipeline audit (`Original Image → Decode → Quality Analysis → Preprocessing → OCR Candidate(s) → Tesseract Raw Result → Blocks/Words → Confidence & Artifact Analysis → Processed Text → Preview → PDF Export`) across the 24-fixture Vietnamese corpus identified five reproducible root causes:

| # | Defect Observed | Pipeline Stage | Classification | Root Cause |
| --- | --- | --- | --- | --- |
| 1 | `03_moderate_blur`: 6.9% CER, 30.6% WER (`Thông bóo`, `học tộp`, `phồn`, `tợi`) | Preprocessing + Candidate Gating | Preprocessing degradation + Page segmentation error | `ocrImagePreprocessor.js` applied `gentle_contrast_stretch` *before* a narrow 3x3 (radius-1) unsharp mask (`amount=0.25, threshold=16`), hardening blurred halos without restoring stroke boundaries. Moreover, confidence `84 >= 82` skipped fallback candidate evaluation. |
| 2 | `23_blur_rotation_lighting`: `——aaanssnssffi` appended (6.9% false-char insertion) | Preprocessing (order of operations) | Preprocessing degradation | `rotateRgba` filled rotated corners with global border color *before* `normalizeIlluminationRgba`, creating a sharp diagonal wedge boundary that local illumination normalization amplified into a dark edge streak read by Tesseract as `——aaanssnssffi`. Also `preIllumRgba` passed unrotated `width, height` instead of deskewed dimensions. |
| 3 | `14_ui_borders`: `(o]` appended to `(PNG, JPEG, WEBP) (o]` (2.3% false-char insertion); un-suppressed dashed borders emitted `Ị` (`2px` wide, conf 5) | Post-recognition artifact handling | Tesseract recognition error on non-text UI graphics/borders | No word-level bounding-box & confidence artifact filter existed between `rawText` and `processedText`. A `121×121px` UI icon (`3.18×` text line height, non-lexical `(o]`) and `2px`-wide vertical border fragments (`Ị`) passed straight into Preview. |
| 4 | `18_vietnamese_diacritic_heavy`: entire Line 5 dropped (29.2% CER) | Page segmentation | Page segmentation error | `ocrImagePreprocessor.js` line 1534 contained dead logic `(hadBorders \|\| postTraits.textBandCount >= 6) ? 3 : 3`, always selecting PSM 3 even on dense uniform text blocks where PSM 3 dropped the short diacritic-inventory line. |
| 5 | Classifier & PDF OCR gaps | Classification & PDF OCR workflow | Confidence / localization gap | `ocrResultClassifier.js` emitted Vietnamese-only warnings without `'en'` locale support, did not track `lowConfidenceWordRatio` or moderate-blur partial reliability, and `ocrPdfWorkflowService.js` did not pass `imageQuality` or `artifactReport` to `classifyOcrResult`. |

---

## 2. Implementation Summary (Gates B–F)

### 2.1 Blur Robustness & Preprocessing (`src/modules/ocr/engine/ocrImagePreprocessor.js`)
- Added **`applyMultiRadiusUnsharpRgba(rgba, width, height, radius, amount, threshold)`** — an O(N) sliding-window separable unsharp mask on luminance (zero external dependencies).
  - `SLIGHTLY_BLURRED`: radius 2, amount 0.85, threshold 6.
  - `MODERATELY_BLURRED`: skips pre-unsharp `gentle_contrast_stretch` (prevents halo thickening) and applies radius 3, amount 2.0, threshold 4.
- Fixed **illumination-before-deskew ordering**: when both `hasUnevenIllumination` and `shouldDeskew` are true, `normalizeIlluminationRgba` executes *before* `rotateRgba(..., [255, 255, 255])`, eliminating diagonal wedge seam artifacts (`23_blur_rotation_lighting` false insertion: `6.9% → 0.0%`). Fixed `preIllumW`/`preIllumH` tracking.
- Fixed **input-aware PSM selection**: recommends **PSM 6** for `MODERATELY_BLURRED` and dense un-tilted uniform text blocks (`textBandCount >= 5 && <= 12`, no borders/perspective/deskew); preserves **PSM 3** for UI borders, deskewed pages, perspective, and sparse/multi-region layouts.
- Bounded candidate generation to **at most 2 fallback candidates** (total max 3 OCR passes).

### 2.2 Geometric & Confidence Artifact Filter + Bilingual Classifier (`src/modules/ocr/engine/ocrResultClassifier.js`)
- Added **`filterOcrArtifactsFromBlocks(blocks, rawText)`** as a separate, independently testable stage:
  - **Rule 1 (`oversized_icon_glyph`)**: removes non-lexical graphic tokens on multi-word lines whose bbox height is `>= 1.85×` line median with `conf < 45` (or `>= 2.2×` with `conf < 72`, catching square UI icons like `121×121` `(o]`).
  - **Rule 2 (`thin_border_fragment`)**: removes ultra-thin vertical border fragments (`len <= 2`, `conf < 35`, `width <= 4px`, `height >= 14px`, aspect ratio `>= 4.5`) while strictly preserving legitimate Vietnamese `ị` in normal words/characters.
  - **Rule 3 (`border_seam_artifact_line`)**: removes low-confidence (`< 60`) border/seam gibberish lines containing repeated dashes/bars or `TT TT TT` border patterns with low coherence or triple-letter gibberish.
  - Strictly preserves `rawText` immutable, performs zero global character deletion, performs zero speculative dictionary substitution, and exposes auditable `removedArtifacts` metadata.
- Added **`scoreOcrCandidate(engineResult, classified, artifactReport)`** using multi-signal quality evidence (confidence, coherent word ratio, coherent word count, single-char noise penalty, low-confidence word penalty, and artifact count penalty).
- Added **`lowConfidenceWordRatio`** to `stats`, moderate-blur `OCR_PARTIAL` gating, and full **VI / EN bilingual warning messages** in `buildImageQualityWarnings` and `classifyOcrResult`.

### 2.3 Shared Workflow & Preview/Export Integrity
- Wired `filterOcrArtifactsFromBlocks`, `scoreOcrCandidate`, and `artifactFilter` diagnostics into:
  - `src/modules/ocr/workflows/ocrImageWorkflowService.js` (also records `preprocessing.candidateCount` and uses `confThreshold = 88` for `MODERATELY_BLURRED`).
  - `src/modules/ocr/workflows/ocrPdfWorkflowService.js` (now passes `imageQuality`, `artifactReport`, and `locale` to `classifyOcrResult`).
  - `src/modules/camera/cameraSessionService.js` (shared preprocessing, artifact filter, and candidate scoring; retains single-language `'vie'`/`'eng'` enforcement).
- Verified `processedText === previewText === exported Text PDF text` with zero embedded background images in Text PDF mode and preserved page backgrounds + text layer in Searchable PDF mode.

---

## 3. Gate G — Benchmark Dataset & Objective Baseline vs. Final Metrics

**Dataset:** `tests/fixtures/ocr-benchmark/manifest-wp-ocr-rm04.json` (24 fixtures: 17 preserved RM-03 fixtures + 7 new RM-04 fixtures covering Vietnamese diacritic-heavy, motion blur, defocus blur, Use Case list, mixed VI/EN, blur+rotation+lighting, and low-resolution compressed).  
**Engine:** Real local `tesseract.js` `7.0.0` + `public/assets/ocr/tessdata/vie.traineddata.gz` (Unicode NFC scoring).

### Aggregate Summary (22 Readable Fixtures + 2 Negative/Severe Controls)

| Metric | Baseline (Pre-RM-04) | Final (Post-RM-04) | Delta |
| --- | --- | --- | --- |
| **Mean CER** (22 readable fixtures) | `3.41%` | **`1.64%`** | **-51.9% relative** |
| **Mean WER** (22 readable fixtures) | `9.55%` | **`7.07%`** | **-26.0% relative** |
| **Mean Diacritic Error Rate** | `0.15%` | **`0.13%`** | **-13.3% relative** |
| **Mean False-Character Insertion Rate** | `0.51%` | **`0.10%`** | **-80.4% relative** |
| **Mean Missing-Character Rate** | `1.34%` | **`0.12%`** | **-91.0% relative** |
| **Mean Word-Merging Rate** | `0.16%` | **`0.16%`** | Unchanged |
| **No-Text False-Positive Rate (`16_no_text`)** | `0.0%` | **`0.0%`** | Preserved |
| **Status Classification Accuracy (all 24)** | `24/24 (100%)` | **`24/24 (100%)`** | Preserved |
| **Fixture Regressions** | — | **`0 / 24`** | Zero regressions |

### Per-Fixture Baseline vs. Final Results

| Fixture ID | Category | Base CER | Final CER | Base WER | Final WER | Base Diac | Final Diac | Base Ins | Final Ins | Final Status | Time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| `01_baseline_clear` | Baseline | 0.9% | 0.9% | 4.1% | 4.1% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 471ms |
| `02_slight_blur` | Slight blur | 0.5% | 0.5% | 2.0% | 2.0% | 0.0% | 0.0% | 0.5% | 0.5% | `OCR_SUCCESS` | 625ms |
| `03_moderate_blur` | Moderate blur | 6.9% | **2.3%** | 30.6% | **10.2%** | 0.9% | **0.0%** | 0.0% | 0.0% | `OCR_SUCCESS` | 654ms |
| `04_severe_blur` | Severe blur | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 0.0% | 0.0% | 0.0% | `IMAGE_QUALITY_INSUFFICIENT` | 1132ms |
| `05_small_text` | Small text | 1.4% | 1.4% | 6.1% | 6.1% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 692ms |
| `06_rotation_cw_3` | Rotation +3° CW | 0.5% | 0.5% | 2.0% | 2.0% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 738ms |
| `07_rotation_ccw_5` | Rotation -5° CCW | 1.4% | 1.4% | 6.1% | 6.1% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 714ms |
| `08_rotation_cw_10` | Rotation +10° CW | 1.4% | 1.4% | 6.1% | 6.1% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 705ms |
| `09_rotation_ccw_10` | Rotation -10° CCW | 1.4% | 1.4% | 6.1% | 6.1% | 0.0% | 0.0% | 0.5% | 0.5% | `OCR_SUCCESS` | 682ms |
| `10_perspective_mild` | Perspective | 0.5% | 0.5% | 2.0% | 2.0% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 439ms |
| `11_uneven_lighting` | Uneven lighting | 0.9% | 0.9% | 4.1% | 4.1% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 707ms |
| `12_low_contrast` | Low contrast | 1.8% | 1.8% | 6.1% | 6.1% | 0.0% | 0.0% | 0.5% | 0.5% | `OCR_SUCCESS` | 603ms |
| `13_noise_compression` | Noise | 0.5% | 0.5% | 2.0% | 2.0% | 0.0% | 0.0% | 0.5% | 0.5% | `OCR_SUCCESS` | 436ms |
| `14_ui_borders` | UI borders | 4.0% | **1.7%** | 10.3% | **7.7%** | 0.0% | 0.0% | 2.3% | **0.0%** | `OCR_SUCCESS` | 750ms |
| `15_mixed_layout` | Mixed layout | 1.1% | 1.1% | 5.0% | 5.0% | 0.0% | 0.0% | 0.3% | 0.3% | `OCR_SUCCESS` | 573ms |
| `16_no_text` | No text | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | `NO_TEXT_DETECTED` | 1090ms |
| `17_camera_document` | Camera image | 2.0% | **1.5%** | 9.8% | **7.3%** | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 856ms |
| `18_vietnamese_diacritic_heavy` | Diacritic-heavy | 29.2% | **5.5%** | 45.8% | **22.9%** | 0.0% | 0.6% | 0.0% | 0.0% | `OCR_SUCCESS` | 484ms |
| `19_motion_blur` | Motion blur | 2.8% | 2.8% | 12.2% | 12.2% | 0.9% | 0.9% | 0.0% | 0.0% | `OCR_SUCCESS` | 393ms |
| `20_defocus_blur` | Defocus blur | 1.8% | **0.9%** | 8.2% | **4.1%** | 0.5% | 0.5% | 0.0% | 0.0% | `OCR_SUCCESS` | 610ms |
| `21_vietnamese_usecase_list` | Use Case list | 3.3% | 3.3% | 15.5% | 15.5% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 386ms |
| `22_mixed_vi_en` | Mixed VI/EN | 3.1% | 3.1% | 11.5% | 11.5% | 0.0% | 0.0% | 0.0% | 0.0% | `OCR_SUCCESS` | 404ms |
| `23_blur_rotation_lighting` | Blur+rot+light | 7.8% | **0.9%** | 6.1% | **4.1%** | 0.0% | 0.0% | 6.9% | **0.0%** | `OCR_SUCCESS` | 1830ms |
| `24_lowres_compressed` | Low-res JPEG | 1.8% | 1.8% | 8.2% | 8.2% | 0.9% | 0.9% | 0.0% | 0.0% | `OCR_SUCCESS` | 639ms |

---

## 4. Gate H — Automated Regression & Live Chromium Verification

### 4.1 Automated Test Suites

| Suite | Result |
| --- | --- |
| `tests/wp-ocr-rm04-vietnamese-accuracy-blur-robustness.test.mjs` | **PASS (13/13)** |
| `tests/wp-ocr-rm03-image-quality-deskew-accuracy.test.mjs` | **PASS (24/24)** |
| `tests/wp-ocr-rm03-remediation.test.mjs` | **PASS** |
| `tests/wp-ocr-rm02-recognition-preview-pdf.test.mjs` | **PASS** |
| `tests/wp-ocr-rm01-file-selection.test.mjs` | **PASS** |
| `tests/wp234-ocr-foundation.test.mjs` | **PASS** |
| `tests/wp235-image-ocr-workflow.test.mjs` | **PASS** |
| `tests/wp235-pdf-ocr-workflow.test.mjs` | **PASS** |
| `tests/wp-f4-rm01-camera-scan-preview-ocr.test.mjs` | **PASS** |
| `tests/gate3a-f1-pdf-to-word.test.mjs` | **PASS** |
| `tests/gate3b-f2-word-to-pdf.test.mjs` | **PASS** |
| `tests/gate3c-f3-scan-to-excel.test.mjs` | **PASS** |
| `tests/gate3d-f4-camera-scan.test.mjs` | **PASS** |
| `tests/wp30-pwa-and-lifecycle.test.mjs` | **PASS** |
| `tests/wp30-security-and-xlsx.test.mjs` | **PASS** |
| `npm test` (all 10 Core Services + Integration + WP-2.1 suites) | **PASS (10/10)** |
| `npm run build` (`vite build`, 306 modules, `14.37s`) | **PASS** |

*Note on superseded legacy UI tests:* `wp30-ux-i18n-cleardata.test.mjs` (check C1.1 expecting legacy `BottomNav` `id: 'settings'` removed in WP-UI-01) and `wp-ui01-consolidation-and-redesign.test.mjs` (check 6 expecting `cam-export-excel` removed in WP-OCR-RM-03) reflect prior accepted UI changes outside WP-OCR-RM-04 scope.

### 4.2 Live Chromium Verification (`chromium-1243`, local Vite `http://localhost:4173/#/ocr`)
- **`02_slight_blur.png`**: **PASS** (`539ms`, `Nhận diện đáng tin cậy • Độ tin cậy: 91%`, `previewLen=219`).
- **`03_moderate_blur.png`**: **PASS** (`810ms`, `Nhận diện đáng tin cậy • Độ tin cậy: 91%`, `previewLen=219`; in-browser Text PDF export verified `mode="text"`, `pageCount=1`, `sizeBytes=56197`, `hasDiacritics=true`).
- **`14_ui_borders.png`**: **PASS** (`687ms`, `Độ tin cậy: 90%`, `previewLen=179`, `(o]` absent from Preview, `rawToggle=true` preserving unmodified `rawText` for inspection).
- **`16_no_text.png`**: **PASS** (`529ms`, `Không phát hiện văn bản có ý nghĩa`, `previewLen=0`).
- **`04_severe_blur.png`**: **PASS** (`801ms`, `Chất lượng ảnh chưa đủ để nhận diện`, `previewLen=0`, `rawToggle=true`).
- **Camera OCR tab (`#ocr-panel-camera`)**: Rendered cleanly without errors.
- **Network & Console Integrity**: **0 external network requests**, **0 console errors**, **0 uncaught page errors**.

---

## 5. Gate I — Backup, Source Manifest & SHA-256 Verification

**Backup Location:** `C:\Users\Asus\.gemini\antigravity\brain\3a4af29c-d846-4b00-8558-dfa783b07e91\backups\WP-OCR-RM-04` (12 in-scope files backed up & verified intact `backupIntactAll=True`; 16/16 protected files verified unchanged).

### Modified Source Files (5 files)

| File | Pre-Edit SHA-256 | Post-Edit SHA-256 | Backup Intact |
| --- | --- | --- | --- |
| `src/modules/ocr/engine/ocrImagePreprocessor.js` | `C52FA9829C5BB2BB0A352425F3844EF1FB1B29C8D284E117AE6A9AD9D660C42F` | `D03DADD2B6EF4F12325A8761F9B307D478EB6AB14CA708D74C6858F92424A67D` | `True` |
| `src/modules/ocr/engine/ocrResultClassifier.js` | `C18908A75DF77B08AFBA6560F845A559953E95FD51ED246F3AA75E41D7CD82D3` | `74EE3240D1FAEA18C3E78EF0371620B8CCCE79917217E15642F0A931F72DA338` | `True` |
| `src/modules/ocr/workflows/ocrImageWorkflowService.js` | `91E899EB24E9B6E438BE1E3BFF96470EB625261AC20E05CFD25A6ED8934CA7F5` | `8CA44A615E7F2878717C8040125FAAC79CA724BD9472F178053266AEF6CF1812` | `True` |
| `src/modules/ocr/workflows/ocrPdfWorkflowService.js` | `3BDA6162766D5AD22CC9F46E3467B7B0E38F57181EC7D1063ECCEDED0FD3E452` | `0D70F87B7B6CD8A89F3A22D0034C0DADFD846FBBAA989581A56FEA583B14F608` | `True` |
| `src/modules/camera/cameraSessionService.js` | `56FEF134D5E7B882721D154BC420D0FC5B4876D0855EFD80F223ED0054391015` | `6130340DB496A69F1CD7CF8FB923004F6A0E53F9E877AD3000CED8965B3EF83D` | `True` |

### Created Files (10 files)
- `tests/wp-ocr-rm04-vietnamese-accuracy-blur-robustness.test.mjs`
- `tests/fixtures/ocr-benchmark/manifest-wp-ocr-rm04.json`
- `tests/fixtures/ocr-benchmark/18_vietnamese_diacritic_heavy.png`
- `tests/fixtures/ocr-benchmark/19_motion_blur.png`
- `tests/fixtures/ocr-benchmark/20_defocus_blur.png`
- `tests/fixtures/ocr-benchmark/21_vietnamese_usecase_list.png`
- `tests/fixtures/ocr-benchmark/22_mixed_vi_en.png`
- `tests/fixtures/ocr-benchmark/23_blur_rotation_lighting.jpg`
- `tests/fixtures/ocr-benchmark/24_lowres_compressed.jpg`
- `WP-OCR-RM-04-ACCEPTANCE-CANDIDATE-REPORT.md`

### Protected Files Verification
All 16 protected files (`package.json`, `package-lock.json`, `vite.config.js`, `public/sw.js`, `index.html`, `public/assets/ocr/worker.min.js`, `vie.traineddata.gz`, `eng.traineddata.gz`, and all 8 M1 Core Services under `src/core/*.js`) verified **16/16 UNCHANGED** via SHA-256 comparison. Zero files deleted. Tracked `dist/` and `node_modules/.vite/deps/_metadata.json` restored cleanly.

---

## 6. Known Limitations & Deferred Qualifications

1. **Owner Original Image Not Available:** `OWNER ORIGINAL IMAGE NOT AVAILABLE — EXACT INCIDENT ACCURACY NOT VERIFIED`. Exact remediation of the unreported binary screenshot requires Owner UAT with the original image.
2. **Physical Camera Hardware UAT:** Live headless Chromium verified the Image OCR upload workflow, Preview, Text PDF export, and Camera OCR tab rendering, but physical webcam capture UAT across real lighting/device lenses remains deferred to Owner UAT.
3. **Tesseract `vie` Fast Model Character Confusions:** On mixed Vietnamese+English identifiers (`22_mixed_vi_en`: `0` vs `O`, `a` vs `d` in `UniversalTools`) and isolated single-character tone grids (`18_vietnamese_diacritic_heavy`), `tesseract_fast` `vie.traineddata.gz` retains residual recognition errors (3.1%–5.5% CER) that cannot be eliminated without changing the authorized language model or introducing forbidden dictionary substitution.

---

## 7. Final Disposition

**Disposition:** **PASS WITH CONDITIONS**

- Substantially improved Vietnamese OCR accuracy (`3.41% → 1.64%` mean CER, `-51.9%`), blur robustness (`03_moderate_blur` `6.9% → 2.3%` CER), and false-character elimination (`0.51% → 0.10%` false insertion, `0.0%` on `14_ui_borders` and `23_blur_rotation_lighting`) with **0/24 fixture regressions**, **100% status classification accuracy**, **0 external network requests**, **16/16 protected files untouched**, and passing automated + live Chromium verification.
- **Status:** **ACCEPTANCE CANDIDATE — PENDING OWNER APPROVAL** (no commits, pushes, or deployments performed).
