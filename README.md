# Universal Tools

> **100% Client-Side Browser Document Utility & Offline-Capable PWA**  
> *Ứng dụng web xử lý tài liệu trực tiếp trên trình duyệt (Tiếng Việt / English) — không máy chủ backend, không tải tài liệu lên bên thứ ba.*

---

## 1. Project Overview

**Universal Tools** is a browser-only document utility application built with Vanilla JavaScript (ES Modules) and Vite. All document parsing, optical character recognition (OCR), layout reconstruction, and file generation run locally inside the user's browser without backend document processing or external cloud uploads.

### Approved Product Scope

Universal Tools focuses on four core document-processing capabilities:

| ID | Capability | Primary Route | Description |
|---|---|---|---|
| **F1** | **PDF to Word** | `#/pdf?tool=to-word` | Convert PDF documents into editable OpenXML `.docx` files while preserving text, typography, tables, vector diagrams, and page layout as accurately as possible. |
| **F2** | **Word to PDF** | `#/document` | Preview `.docx` documents and convert them into deterministic, searchable, Unicode vector `.pdf` files directly in the browser. |
| **F3** | **Scanned Image/File to Excel** | `#/pdf?tool=to-excel` & `#/ocr` | Extract tables from native PDFs or scanned PDFs/images using local preprocessing and OCR, and generate editable `.xlsx` workbooks. |
| **F4** | **Camera Capture to Documents** | `#/ocr?tab=camera` | Capture multi-page documents via device camera (or image upload fallback), run local OCR, review/edit recognized text, and export to Excel (`.xlsx`), Word (`.docx`), or Searchable PDF (`.pdf`). |

Additional workspace routes:
- `#/dashboard` — Minimal landing page introducing the four primary tools (F1–F4).
- `#/pdf` — Interactive PDF Viewer (`?tool=viewer`), PDF to Word (`?tool=to-word`), and PDF to Excel (`?tool=to-excel`).
- `#/ocr` — OCR Studio with Image OCR (`?tab=image`), PDF Scan OCR (`?tab=pdf`), and Camera Capture (`?tab=camera`).
- `#/workspace` — Unified Workspace & Settings (session files, task queue, task history, storage usage, cached engines, theme, language, and local data cleanup). Legacy `#/settings` aliases cleanly to `#/workspace`.

---

## 2. Features

### F1 — PDF to Word (`#/pdf?tool=to-word`)
- **Supported inputs:** Native/digital `.pdf` files (all pages or custom page ranges such as `1-3, 5`).
- **Output format:** Editable OpenXML `.docx` generated client-side via `docx@9.15.4`.
- **Core workflow:**
  1. Loads the PDF locally with `pdfjs-dist@4.10.38` using bundled CMap and standard font assets.
  2. Extracts structured content into the internal canonical `UT-DocIR` representation via `pdfRichExtractor.js` and `pdfDiagramExtractor.js` (font families, bold/italic styles, paragraphs, alignment, repeating headers/footers, ruled/borderless tables, merged cells, row heights, embedded images, and vector diagrams with SVG + PNG fallback).
  3. Builds and downloads the `.docx` archive via `docxBuilder.js` with `ExecutionContext` cancellation and stale-result protection.
- **Limitations:** Scanned-PDF OCR-to-DOCX is deferred; complex multi-column or magazine-style PDFs may require manual adjustment in Word; Visual SSIM and broad real-world corpus verification remain unverified.

### F2 — Word to PDF (`#/document`)
- **Supported inputs:** Valid OpenXML `.docx` files (screened by `docxValidator.js` for ZIP magic bytes, structure, size/entry limits, and XML safety).
- **Output format:** Deterministic, searchable, Unicode NFC vector `.pdf` generated via `pdf-lib@1.17.1` + `@pdf-lib/fontkit@1.17.1`, alongside interactive browser preview (`docx-preview@0.4.1`) and browser print support.
- **Core workflow:**
  1. Validates the `.docx` package (rejecting non-ZIP, encrypted OLE2 `.doc`, missing OOXML parts, ZIP bombs, and `DOCTYPE`/XXE payloads).
  2. Parses OOXML XML (`ooxmlParser.js`) into `UT-DocIR` (paragraphs, headings, runs, colors, tables, headers/footers, lists, and embedded images).
  3. Embeds SHA-256-verified local SIL OFL 1.1 static Vietnamese fonts (`Be Vietnam Pro` sans-serif and `IBM Plex Serif` serif) and renders deterministic PDF pages via `deterministicPdfService.js`.
- **Limitations:** Source fonts not bundled locally are mapped/substituted to `Be Vietnam Pro` or `IBM Plex Serif`; complex multi-level numbering, macros, SmartArt, and advanced Word layout constructs are not guaranteed 1:1; cold-start offline font precaching is not yet included in `precache-manifest.json` (fonts are cached on first use).

### F3 — Scanned Image/File to Excel (`#/pdf?tool=to-excel` and `#/ocr`)
- **Supported inputs:** Native PDFs, scanned PDFs, and raster images (`.png`, `.jpg`/`.jpeg`, `.webp`).
- **Output format:** Editable `.xlsx` workbooks generated via `exceljs@4.4.0` (styled scan-to-Excel workbooks) and `xlsx@0.20.3` (native PDF table extraction), with formula-injection neutralization (`=`, `+`, `-`, `@` leading strings preserved safely as text, no unintended `<f>` formula tags).
- **Core workflow:**
  1. For native PDFs: detects ruled/borderless tables (`tableDetectionEngine.js`), reconstructs rows/columns/merges (`tableStructureAnalyzer.js`), normalizes numeric/text values while preserving leading-zero identifiers (`tableNormalizationService.js`), and builds `.xlsx`.
  2. For scanned pages/images (`scanToExcelService.js`): applies pure-JS preprocessing (grayscale, contrast normalization, Bradley adaptive binarization, morphological H/V ruling-line extraction), runs local Tesseract.js OCR, reconstructs table grids, separates OCR confidence from table-structure confidence, flags low-confidence cells (`< 75%`), and builds styled `.xlsx` via `styledXlsxWorkbookBuilder.js`.
- **Limitations:** OCR and grid reconstruction accuracy degrades on low-resolution, skewed, shadowed, dashed-border UI screenshots, or faint Vietnamese diacritics; manual review of flagged cells is recommended.

### F4 — Camera Capture to Documents (`#/ocr?tab=camera`)
- **Supported inputs:** Live camera frames via `navigator.mediaDevices.getUserMedia` (rear camera preferred where supported) or local image file upload fallback (`.png`, `.jpg`/`.jpeg`, `.webp`).
- **Output formats:**
  - **Excel (`.xlsx`)** via `cameraExcelReconstructor.js` / `scanToExcelService.js`
  - **Word (`.docx`)** via `docxBuilder.js`
  - **Searchable PDF (`.pdf`)** via `ocrPdfExporter.js` (original image with aligned invisible searchable text layer)
- **Core workflow:**
  1. Captures one or more document pages into a validated multi-page session (`cameraSessionService.js`) with explicit Object URL lifecycle cleanup.
  2. Preprocesses captured images (`ocrImagePreprocessor.js`), runs local single-language Tesseract.js OCR (`vie` or `eng`; combined `vie+eng` is intentionally rejected in camera production mode to protect Vietnamese accuracy), classifies result confidence (`ocrResultClassifier.js`), and exposes editable preview text before export.
- **Limitations:** Physical Android and iOS device camera UAT remains unverified; live camera requires a secure context (`https://` or `localhost`) and browser camera permissions.

---

## 3. Architecture

- **100% Browser-Side Processing:** Zero backend servers, zero external document uploads, and zero cloud OCR APIs.
- **Vanilla JavaScript ES Modules:** No frontend UI framework overhead; modular architecture organized into `src/app/`, `src/core/`, `src/modules/`, `src/components/`, `src/shared/`, `src/i18n/`, `src/styles/`, and `src/workers/`.
- **M1 Core Services (`src/core/`):** Eight shared foundational services preserved across all modules:
  1. `FileManager` — Magic-byte binary signature validation (`src/utils/magicBytes.js`) and session file registry.
  2. `TaskManager` — Unified task lifecycle (`pending`, `processing`, `completed`, `failed`, `cancelled`).
  3. `WorkerManager` — Adaptive concurrency control based on hardware cores/memory, FIFO queueing, and cancellation.
  4. `StorageManager` — IndexedDB persistence (`idb`) for settings and task metadata, plus storage quota inspection.
  5. `DownloadManager` — Safe filename generation, Blob downloads, and Object URL revocation.
  6. `ResourceManager` — Cache inspection and offline readiness checks for local engines.
  7. `SettingsManager` — Persistent theme (`dark`/`light`) and language (`vi`/`en`) preferences.
  8. `ErrorHandler` — Centralized, sanitized user-facing error handling.
- **Shared Canonical Layer (`src/shared/`):** `UT-DocIR` (`doc-ir/documentIR.js`), `ExecutionContext` (`lifecycle/executionContext.js`), pure-JS image preprocessing (`vision/imagePreprocessor.js`), lazy ExcelJS loader (`excel/exceljsLoader.js`), and SHA-256-verified local font loading (`fonts/fontAssetManager.js`).
- **Build & PWA Layer:** Vite 6 (`vite.config.js` with `base: './'`) with a custom build-time plugin (`emitPrecacheManifestPlugin`) generating `dist/precache-manifest.json` for `public/sw.js`.
- **Self-Hosted Local Assets (`public/assets/`):**
  - `public/assets/ocr/` — Local `tesseract.js@7.0.0` worker, 6 WASM core variants, `vie.traineddata.gz` and `eng.traineddata.gz` (`tessdata_fast`), and license notices.
  - `public/assets/fonts/` — 8 static SIL OFL 1.1 TTF font files (`Be Vietnam Pro` and `IBM Plex Serif`, verified 186/186 Vietnamese cmap coverage) with pinned SHA-256 hashes and OFL licenses.
  - `public/assets/pdfjs/` — Local PDF.js `cmaps/`, `standard_fonts/`, and license notices.

---

## 4. Technology Stack

Verified against `package.json` and `package-lock.json`:

| Package | Installed Version | Role |
|---|---|---|
| `vite` | `6.4.6` (`devDependency`) | Development server, ES module bundler, and `precache-manifest.json` generation |
| `pdfjs-dist` | `4.10.38` | PDF parsing, canvas rendering, text/geometry/operator extraction |
| `pdf-lib` | `1.17.1` | Deterministic vector PDF creation (F2 Word to PDF, Searchable OCR PDF) |
| `@pdf-lib/fontkit` | `1.1.1` | TrueType Unicode font embedding for Vietnamese/English PDFs |
| `docx` | `9.15.4` | OpenXML `.docx` document generation (F1 PDF to Word, F4 Camera to Word) |
| `docx-preview` | `0.4.1` | High-fidelity client-side DOCX DOM preview (F2 Document Studio) |
| `exceljs` | `4.4.0` | Styled editable `.xlsx` workbook generation (F3 Scan to Excel, F4 Camera to Excel) |
| `xlsx` | `0.20.3` (SheetJS tarball) | Native PDF table `.xlsx` workbook generation and verification readback |
| `tesseract.js` | `7.0.0` | Browser OCR orchestration in Web Workers |
| `tesseract.js-core` | `7.0.0` | Local Tesseract WebAssembly core binaries |
| `jszip` | `3.10.2` | OOXML `.docx`/`.xlsx` ZIP inspection, validation, and packaging |
| `idb` | `8.0.4` | Promise wrapper for browser IndexedDB storage |

---

## 5. Installation

### Prerequisites
- **Node.js:** v20+ recommended (CI workflow `.github/workflows/deploy.yml` uses Node.js `20`; verified locally on Node.js `v24.21.0` with npm `11.19.0`).
- **npm:** Included with Node.js.

### Install Dependencies

```bash
npm install
```

---

## 6. Development

Start the Vite development server:

```bash
npm run dev
```

By default, `vite.config.js` serves the application on `http://localhost:3000` (with `open: false`). Open the URL in a modern Chromium, Firefox, or WebKit browser.

---

## 7. Production Build

Build the optimized static production bundle:

```bash
npm run build
```

- **Output directory:** `dist/` (`emptyOutDir: true`, `sourcemap: false`, `base: './'`).
- **Build-time artifact:** `dist/precache-manifest.json` is automatically emitted with a content-hashed shell cache version (`universal-tools-shell-<hash>`).

Preview the production build locally:

```bash
npm run preview
```

---

## 8. Testing

### Core Regression Suite (`npm test`)

```bash
npm test
```

Runs `node tests/run-all-tests.mjs`, which executes 10 core suites covering all 8 M1 Core Services (`FileManager`, `TaskManager`, `WorkerManager`, `StorageManager`, `ResourceManager`, `DownloadManager`, `SettingsManager`, `ErrorHandler`), Worker integration, and the WP-2.1 PDF engine foundation.

### Targeted Feature, Conversion, OCR & Security Suites

Additional standalone ESM test scripts under `tests/` can be executed directly with Node.js:

```bash
# Dependency & local OFL font SHA-256 verification
node tests/gate2e-dependency-font-verification.test.mjs

# F1–F4 Gate & Document Conversion Suites
node tests/gate3a-f1-pdf-to-word.test.mjs
node tests/gate3b-f2-word-to-pdf.test.mjs
node tests/gate3c-f3-scan-to-excel.test.mjs
node tests/gate3d-f4-camera-scan.test.mjs
node tests/wp232-pdf-to-docx.test.mjs
node tests/wp233-pdf-to-xlsx.test.mjs
node tests/wp26-docx-preview.test.mjs
node tests/wp26-docx-resource-limits.test.mjs

# OCR Foundation, Workflows & UI Suites
node tests/wp234-ocr-foundation.test.mjs
node tests/wp235-image-ocr-workflow.test.mjs
node tests/wp235-pdf-ocr-workflow.test.mjs
node tests/wp235-ocr-studio-ui.test.mjs
node tests/wp-f4-rm01-camera-scan-preview-ocr.test.mjs
node tests/wp-ocr-rm03-remediation.test.mjs

# Security, PWA Lifecycle, UX & i18n Suites
node tests/wp30-security-and-xlsx.test.mjs
node tests/wp30-pwa-and-lifecycle.test.mjs
node tests/wp30-ux-i18n-cleardata.test.mjs
node tests/wp-ui01-consolidation-and-redesign.test.mjs
node tests/wp-ui02-dashboard-and-ocr-preview.test.mjs
```

> **Note on test coverage:** Some remediation scripts (such as `wp-f1-rm01-*.test.mjs` and `wp-f2-rm01-*.test.mjs`) validate against real-world PDF/DOCX fixtures when present in `tests/`. Do not assume every standalone script in `tests/` was executed unless recorded in a validation report.

---

## 9. Privacy and Security

- **Local Processing Only:** Document files remain in browser memory/sandbox; the application makes zero outbound document uploads and uses zero external font or OCR CDNs.
- **Content Security Policy (CSP):** `index.html` enforces a strict meta CSP (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'`).
- **Asset Integrity:** Local OCR workers, WASM cores, `tessdata_fast` models (`ocrAssetManifest.js`), and bundled static TTF fonts (`fontAssetManifest.js`) are pinned with expected byte sizes and SHA-256 hashes.
- **Input & Output Hardening (WP-3.0 / WP-2.6):**
  - Magic-byte file signature checks (`src/utils/magicBytes.js`).
  - OOXML `.docx` ZIP-bomb, entry-count, size, encrypted OLE2, and `DOCTYPE`/XXE rejection (`docxValidator.js`, `ooxmlParser.js`).
  - HTML sanitization (`htmlSanitizer.js`) and strict escaping in UI views.
  - Spreadsheet formula-injection neutralization (`tableNormalizationService.js`) so leading `=`, `+`, `-`, `@` strings cannot execute as formulas.
- **Local Data Control:** Users can inspect storage usage and clear local IndexedDB records and browser caches from `#/workspace` (`localDataCleaner.js`).
- **Scope of Assurance:** Client-side defenses reduce common browser-side attack surfaces, but security also depends on the user's browser, OS, extensions, and hosting transport (HTTPS).

---

## 10. Offline and PWA

- **Service Worker (`public/sw.js`):** Implements two-tier cache ownership:
  - `universal-tools-shell-<hash>` — Application shell (`./`, `./index.html`, `./manifest.webmanifest`, icons) and hashed Vite JS/MJS/CSS bundles listed in `precache-manifest.json`. Obsolete shell caches are purged on activation.
  - `universal-tools-engines-v1` — Dedicated cache for `/assets/ocr/*` (Tesseract worker, WASM cores, and `.traineddata.gz` models), preserved across shell updates with zero duplication in the shell cache.
- **First Visit vs. Offline Use:** The application must be loaded online at least once over `http://` or `https://` so the Service Worker can install and precache the app shell. OCR assets (`/assets/ocr/*`), PDF.js CMaps/standard fonts (`/assets/pdfjs/*`), and local TTF fonts (`/assets/fonts/*`) are cached on demand when first fetched.
- **Known Offline Qualification:** Because `vite.config.js` currently precaches only top-level hashed JS/MJS/CSS bundles in `dist/assets/` (and not `/assets/fonts/*`), F2 Word-to-PDF cold-start offline execution before fonts have been fetched at least once remains an unverified/qualified edge case. Physical-device offline PWA UAT also remains unverified.

---

## 11. UI and Localization

- **Bilingual Interface:** Full Vietnamese (`src/i18n/vi.json`, default `<html lang="vi">`) and English (`src/i18n/en.json`) localization with instant runtime switching in the header or `#/workspace`.
- **Theme System:** Dark Mode is the default (`data-theme="dark"`), with Light Mode toggle persisted via `SettingsManager` in IndexedDB.
- **Responsive Layout:** Desktop collapsible sidebar + header (`Sidebar.js`, `Header.js`), mobile bottom navigation bar (`BottomNav.js`), accessible skip-to-content link, and system font stack with zero external font requests.
- **Hướng dẫn sử dụng nhanh (Tiếng Việt):**
  1. Mở ứng dụng và chọn một trong 4 công cụ chính trên trang Tổng quan (`#/dashboard`): **PDF sang Word**, **Word sang PDF**, **Ảnh/PDF scan sang Excel**, hoặc **Chụp ảnh tài liệu (Camera)**.
  2. Chuyển ngôn ngữ **VI / EN** hoặc giao diện **Tối / Sáng** trực tiếp trên thanh tiêu đề hoặc tại **Không gian làm việc (`#/workspace`)**.
  3. Mọi tệp được xử lý cục bộ trên trình duyệt; có thể xóa dữ liệu cục bộ bất kỳ lúc nào trong `#/workspace`.

---

## 12. Project Structure

Active workspace layout (excluding `node_modules/`, `dist/`, and archived items inside `COOK/`):

```text
UniversalTools/
├── .github/workflows/deploy.yml    # GitHub Pages CI/CD workflow
├── index.html                      # Application entry HTML & strict CSP
├── package.json                    # Dependencies and npm scripts
├── package-lock.json               # Locked dependency tree
├── vite.config.js                  # Vite 6 config + precache-manifest plugin
├── README.md                       # Authoritative project documentation (this file)
├── public/
│   ├── 404.html                    # GitHub Pages SPA redirect fallback
│   ├── manifest.webmanifest        # PWA Web App Manifest
│   ├── sw.js                       # Two-tier Service Worker
│   ├── icons/                      # PWA SVG icons (192, 512)
│   └── assets/
│       ├── fonts/                  # Local SIL OFL 1.1 static TTF fonts + licenses
│       ├── ocr/                    # Local Tesseract.js 7 worker, WASM cores, vie/eng models + licenses
│       └── pdfjs/                  # Local PDF.js cmaps, standard_fonts + licenses
├── src/
│   ├── main.js                     # Entrypoint bootstrap & App mount
│   ├── app/                        # App.js, router.js, bootstrap.js
│   ├── components/                 # Header, Sidebar, BottomNav, PdfViewer, Toast
│   ├── core/                       # 8 M1 Core Services
│   ├── i18n/                       # en.json, vi.json, i18n engine
│   ├── modules/
│   │   ├── camera/                 # F4 Camera stream, session, Excel reconstructor, UI panel
│   │   ├── dashboard/              # Minimal F1–F4 DashboardView
│   │   ├── document/               # F2 Word->PDF (validator, OOXML parser, deterministic PDF, preview)
│   │   ├── ocr/                    # Local OCR engine, image/PDF workflows, UI panels
│   │   ├── pdf/                    # PDF.js engine wrapper & PdfView
│   │   ├── pdf-convert/            # F1 PDF->Word, F3 PDF/Scan->Excel, shared render/range utils
│   │   ├── settings/               # Local data cleaner & legacy SettingsView compatibility shim
│   │   └── workspace/              # Unified Workspace & Settings view
│   ├── shared/                     # UT-DocIR, ExecutionContext, font manager, image preprocessor, ExcelJS loader
│   ├── styles/                     # main.css, document-studio.css, ocr-studio.css, pdf-viewer.css
│   ├── utils/                      # magicBytes.js
│   └── workers/                    # worker-entry.js
├── tests/                          # Unit, integration, gate, remediation suites & active fixtures
└── COOK/                           # Historical archive, superseded docs, generated artifacts & SHA-256 manifests
```

---

## 13. Known Limitations

The following limitations are explicitly documented and **not** claimed as resolved:

1. **F1 Visual SSIM & Real-World Corpus:** Visual SSIM scoring and broad real-world PDF corpus verification remain unverified.
2. **Scanned-PDF OCR-to-DOCX:** Converting image-only scanned PDFs directly into editable Word (`.docx`) remains deferred.
3. **F2 Font Substitution & Multi-Level Numbering:** Word documents using non-bundled fonts are mapped to `Be Vietnam Pro` (sans-serif) or `IBM Plex Serif` (serif); complex multi-level list numbering and advanced OOXML features may differ from Microsoft Word rendering.
4. **F2 Cold-Start Offline Font Precaching:** Local TTF fonts under `public/assets/fonts/` are not currently precached during Service Worker install; first-time offline F2 conversion before a prior online fetch remains qualified.
5. **OCR Accuracy Limits:** Browser-side Tesseract (`tessdata_fast`) accuracy degrades on low-contrast, noisy, skewed, or small-font images, complex Vietnamese diacritics, and dashed UI borders.
6. **OCR Owner-Original-Image Incident Verification:** OCR accuracy on Owner-original-image incident samples remains unverified where applicable.
7. **Physical Mobile Camera UAT:** Physical Android and iOS device camera capture UAT remains unverified.
8. **Physical-Device Offline PWA UAT:** Physical-device offline installation, cache persistence, and cold-start PWA UAT remain unverified.

---

## 14. Project Status

| Area / Capability | Status | Notes |
|---|---|---|
| **M1 Core Services & Foundation** | **Owner Accepted** | All 8 Core Services preserved and covered by `npm test`. |
| **WP-3.0 Security & Lifecycle Hardening** | **Implemented** | CSP, OOXML validation, formula-injection guard, two-tier SW, local data cleaner active. |
| **F1 — PDF to Word** | **Accepted with Deferred Qualifications** | Implemented and regression-tested; Visual SSIM, broad real-world corpus, and scanned-PDF OCR-to-DOCX remain unverified/deferred. |
| **F2 — Word to PDF** | **Accepted with Deferred Qualifications** | Deterministic `pdf-lib` Track A implemented; font substitution, multi-level numbering, cold-start offline font precache, and LibreOffice WASM Track B remain qualified/deferred. |
| **F3 — Scanned Image/File to Excel** | **Implemented / Pending Owner OCR Acceptance** | Implemented with local OCR + table reconstruction + styled ExcelJS output; OCR accuracy on difficult/Owner-original images remains unverified/pending acceptance. |
| **F4 — Camera Capture to Documents** | **Implemented / Pending Physical UAT & Owner Acceptance** | Implemented with multi-page capture, single-language OCR (`vie`/`eng`), and `.xlsx`/`.docx`/searchable `.pdf` export; physical Android/iOS camera UAT and OCR acceptance remain pending. |
| **Physical-Device Offline PWA UAT** | **Not Verified** | Pending physical desktop/mobile offline validation. |

---

## 15. Maintenance and Contribution

- **Preserve Browser-Only Architecture:** Never introduce backend document processing, server-side OCR, or external runtime CDN requests for scripts, fonts, or language models.
- **Maintain Local Assets & Integrity Manifests:** Whenever updating files in `public/assets/ocr/` or `public/assets/fonts/`, update the pinned byte sizes, SHA-256 checksums, and license notices in `src/modules/ocr/engine/ocrAssetManifest.js` and `src/shared/fonts/fontAssetManifest.js`.
- **Add Regression Tests:** Place new unit/feature tests under `tests/` and verify both `npm test` and `npm run build` before submitting changes.
- **Protect Security & Licenses:** Keep the strict CSP in `index.html`, OOXML/magic-byte validators, formula-injection guards, and all third-party license files under `public/assets/` intact.

---

## 16. License and Third-Party Notices

- **Project License:** `package.json` declares `"license": "MIT"` (no separate root `LICENSE` file is currently present in the repository).
- **Third-Party & Asset License Notices (Preserved in Workspace):**
  - **Bundled Fonts (SIL Open Font License 1.1):**
    - [BeVietnamPro-OFL.txt](public/assets/fonts/licenses/BeVietnamPro-OFL.txt)
    - [IBMPlexSerif-OFL.txt](public/assets/fonts/licenses/IBMPlexSerif-OFL.txt)
  - **Tesseract.js, WASM Cores & `tessdata_fast` Models (Apache-2.0):**
    - [tesseract.js-LICENSE.md](public/assets/ocr/licenses/tesseract.js-LICENSE.md)
    - [tesseract.js-core-LICENSE.txt](public/assets/ocr/licenses/tesseract.js-core-LICENSE.txt)
    - [tessdata_fast-LICENSE.txt](public/assets/ocr/licenses/tessdata_fast-LICENSE.txt)
    - [tesseract.min.js.LICENSE.txt](public/assets/ocr/licenses/tesseract.min.js.LICENSE.txt)
    - [worker.min.js.LICENSE.txt](public/assets/ocr/licenses/worker.min.js.LICENSE.txt)
  - **PDF.js Assets, CMaps & Standard Fonts (Apache-2.0 / Foxit / Liberation):**
    - [pdfjs LICENSE](public/assets/pdfjs/LICENSE)
    - [cmaps LICENSE](public/assets/pdfjs/cmaps/LICENSE)
    - [LICENSE_FOXIT](public/assets/pdfjs/standard_fonts/LICENSE_FOXIT)
    - [LICENSE_LIBERATION](public/assets/pdfjs/standard_fonts/LICENSE_LIBERATION)

---

## 17. Historical Archive (`COOK/`)

Historical planning documents, superseded Milestone 1 v1.2 documentation, and unreferenced generated test/remediation artifacts are consolidated in [`COOK/`](COOK/README.md) without altering their contents:

- **[`COOK/README.md`](COOK/README.md)** — Archive index and restoration instructions.
- **`COOK/01_HISTORICAL_REPORTS/`** — Historical roadmap (`IMPLEMENTATION_ROADMAP.md`) and subfolders for gate, acceptance, remediation, and audit reports.
- **`COOK/02_BACKUPS/`** — Reserved backup archive structure (no workspace backup snapshots were present inside `UniversalTools` at cleanup time).
- **`COOK/03_REDUNDANT_DOCUMENTATION/`** — Superseded Milestone 1 v1.2 `ARCHITECTURE.md`, `DEPENDENCY_AND_LICENSE_REGISTER.md`, and `TESTING_STRATEGY.md`.
- **`COOK/06_GENERATED_ARTIFACTS/`** — Unreferenced generated test/remediation output artifacts.
- **`COOK/07_ARCHIVE_MANIFESTS/`** — Audit trail containing [`FILE_INVENTORY.csv`](COOK/07_ARCHIVE_MANIFESTS/FILE_INVENTORY.csv), [`MOVE_MANIFEST.csv`](COOK/07_ARCHIVE_MANIFESTS/MOVE_MANIFEST.csv), [`SHA256_MANIFEST.txt`](COOK/07_ARCHIVE_MANIFESTS/SHA256_MANIFEST.txt), and [`CLEANUP_SUMMARY.md`](COOK/07_ARCHIVE_MANIFESTS/CLEANUP_SUMMARY.md).
