# Universal Tools

**Universal Tools** is a browser-only Progressive Web App (PWA) for converting documents between PDF, Word (`.docx`), and Excel (`.xlsx`). All document parsing, layout reconstruction, and file generation run locally in the user's browser with no backend server, no cloud conversion APIs, and no external CDNs.

---

## Product Overview

Universal Tools is intentionally focused on four core office document conversion workflows delivered through a lightweight, single-page web application:

- **F1 — PDF to Word** (`#/pdf`)
- **F2 — Word to PDF** (`#/document`)
- **F3 — Excel to Word** (`#/excel-to-word`)
- **F4 — Excel to PDF** (`#/excel-to-pdf`)

The application starts on a compact dashboard (`#/dashboard`) with direct navigation to each converter via the desktop sidebar or mobile bottom navigation bar. Legacy routes `#/pdf-to-word` and `#/word-to-pdf` automatically resolve to `#/pdf` and `#/document`.

---

## Supported Conversion Functions

| ID | Function | Input Format | Output Format | Route |
| :--- | :--- | :--- | :--- | :--- |
| **F1** | **PDF to Word** | Digital `.pdf` | Editable `.docx` | `#/pdf` |
| **F2** | **Word to PDF** | OpenXML `.docx` | Searchable `.pdf` | `#/document` |
| **F3** | **Excel to Word** | OpenXML `.xlsx` | Editable `.docx` | `#/excel-to-word` |
| **F4** | **Excel to PDF** | OpenXML `.xlsx` | Searchable `.pdf` | `#/excel-to-pdf` |

### F1 — PDF to Word
Extracts selectable text, headings, paragraph structure, tables, and embedded images/diagrams from digital PDFs using locally hosted PDF.js assets, then constructs an editable OpenXML `.docx` file with `docx`. Supports optional page-range selection.

### F2 — Word to PDF
Validates OpenXML `.docx` structure and resource limits, provides an in-browser document preview (`docx-preview`), and generates a searchable `.pdf` locally via `pdf-lib` and `@pdf-lib/fontkit` using bundled SIL OFL static Vietnamese/Latin fonts (`Be Vietnam Pro` and `IBM Plex Serif`).

### F3 — Excel to Word
Parses `.xlsx` workbooks in the browser using `exceljs`, allows worksheet selection and preview, and exports formatted Word tables into an editable `.docx` document. Preserves worksheet order, cell values, cached formula results, basic number/date formatting, fonts, fills, borders, alignments, merged cells, and automatic Portrait/Landscape orientation.

### F4 — Excel to PDF
Parses `.xlsx` workbooks in the browser using `exceljs` and renders worksheets into a searchable `.pdf` using `pdf-lib` and bundled Vietnamese/Latin fonts. Supports worksheet selection, grid/table styling preservation, merged cells, text wrapping, and automatic Portrait/Landscape orientation based on worksheet width.

---

## Key Capabilities & User Workflow

1. **Select a converter** from the dashboard, desktop sidebar, or mobile bottom navigation.
2. **Load a local file** via file picker or drag-and-drop. Input files are validated locally by magic bytes, archive structure, and size limits before processing.
3. **Configure & preview** where applicable (such as PDF page ranges, `.docx` visual preview, or `.xlsx` worksheet selection and table preview).
4. **Convert locally** in the browser with progress feedback and cancellation support.
5. **Download the output** directly to the device using capability-aware browser download handling with inline retry recovery (`src/shared/export/mobileExportManager.js`).

---

## Browser-Only / Local Processing & Privacy Architecture

- **Zero Server Uploads:** Document bytes never leave the user's device. There is no backend service and no third-party conversion API.
- **Zero External CDNs at Runtime:** Fonts (`public/assets/fonts/`), PDF.js CMaps and standard fonts (`public/assets/pdfjs/`), and JavaScript/CSS bundles are all served from the same origin.
- **Local Persistence Only:** User preferences (theme and language) and lightweight application metadata are stored locally in the browser via IndexedDB (`StorageManager` backed by `idb`).

---

## PWA & Offline Capabilities

Universal Tools includes a web app manifest (`public/manifest.webmanifest`), a custom service worker (`public/sw.js`), and a build-time precache manifest plugin in `vite.config.js` that emits `dist/precache-manifest.json`.

- **Shell & Bundle Precaching:** On install, `public/sw.js` fetches `./precache-manifest.json` and precaches the application shell and top-level hashed Vite JS/MJS/CSS bundles under a versioned `universal-tools-shell-<hash>` cache, purging obsolete shell caches on activation.
- **Offline Navigation Fallback:** Navigation requests use network-first with fallback to the precached `index.html`.
- **Actual Offline Limitations:**
  - An initial online visit is required so the browser can register the service worker and populate the cache before offline cold-start works.
  - On-demand assets under `public/assets/pdfjs/` (CMaps, standard fonts) and `public/assets/fonts/` (TTF font files) are cached when fetched rather than pre-listed in `dist/precache-manifest.json`; features that depend on them require those assets to have been cached at least once while online.
  - Offline behavior and PWA installability depend on browser support and HTTPS (or `localhost` during development).

---

## Technology Stack

Based on `package.json` and the active source tree:

- **Application & Build:** Vanilla JavaScript (ES Modules), HTML5, CSS3, [Vite](https://vite.dev/) (`^6.0.0`)
- **PDF Parsing & Rendering:** `pdfjs-dist` (`^4.10.38`) with locally bundled CMaps and standard fonts
- **PDF Generation & Font Embedding:** `pdf-lib` (`^1.17.1`), `@pdf-lib/fontkit` (`1.1.1`), bundled `Be Vietnam Pro` and `IBM Plex Serif` static TTF fonts
- **Word (`.docx`) Generation & Preview:** `docx` (`9.15.4`), `docx-preview` (`0.4.1`), `jszip` (`3.10.2`)
- **Excel (`.xlsx`) Parsing:** `exceljs` (`4.4.0`)
- **Local Storage:** `idb` (`^8.0.0`)

*Note: `package.json` also retains previously installed manifest entries (`tesseract.js`, `tesseract.js-core`, `xlsx`) without modifying dependencies; they are not used by the active four-function application.*

---

## Project Structure

```text
UniversalTools/
├── index.html                        # App entry HTML & Content Security Policy
├── package.json                      # Project metadata, scripts, and dependencies
├── vite.config.js                    # Vite config & deterministic precache manifest plugin
├── public/
│   ├── 404.html                      # SPA fallback redirect for static hosting
│   ├── manifest.webmanifest          # PWA manifest
│   ├── sw.js                         # Service worker for shell & asset caching
│   ├── icons/                        # SVG PWA icons (192x192, 512x512)
│   └── assets/
│       ├── fonts/                    # Bundled SIL OFL static TTF fonts & licenses
│       └── pdfjs/                    # Local PDF.js CMaps, standard fonts & licenses
├── src/
│   ├── main.js                       # Application entrypoint
│   ├── app/                          # App shell, bootstrap, and hash SPA router
│   ├── components/                   # Header, Sidebar, BottomNav, Toast, PdfViewer
│   ├── core/                         # Core services (File, Task, Worker, Storage, Resource, Download, Settings, Error)
│   ├── i18n/                         # Localization engine and vi.json / en.json dictionaries
│   ├── modules/
│   │   ├── dashboard/                # Four-function dashboard view
│   │   ├── pdf/                      # F1 PDF to Word view and PDF engine wrapper
│   │   ├── pdf-convert/              # F1 PDF-to-DOCX extraction, table analysis & builder
│   │   ├── document/                 # F2 Word to PDF view, DOCX validator, preview & PDF generator
│   │   └── excel/                    # F3 Excel to Word & F4 Excel to PDF views, parser & services
│   ├── shared/                       # Document IR, ExcelJS loader, mobile export manager, font manifest, lifecycle
│   ├── styles/                       # Dark/light theme tokens and module stylesheets
│   ├── utils/                        # Magic-byte file signature detection
│   └── workers/                      # Web Worker entrypoint
└── tests/                            # Node.js unit, integration, and F1-F4 verification test suites
```

---

## Prerequisites

- **Node.js:** v20 or later (CI workflow runs on Node.js 20)
- **npm:** Included with Node.js
- **Browser:** Modern desktop or mobile browser with ES Modules, Web Workers, IndexedDB, and Blob/File APIs

---

## Installation

Clone the repository and install dependencies:

```bash
git clone https://github.com/luongtien06/UniversalTools.git
cd UniversalTools
npm ci
```

*(Alternatively, run `npm install` if you are not using a clean lockfile install.)*

---

## Development Server

Start the local Vite development server (configured on port `3000` in `vite.config.js`):

```bash
npm run dev
```

---

## Production Build

Build the production PWA bundle into `dist/` and generate `dist/precache-manifest.json`:

```bash
npm run build
```

---

## Local Production Preview

Preview the built production bundle locally using Vite's preview server:

```bash
npm run preview
```

---

## Supported Input Formats & Conversion Limitations

### Supported Formats & Limits
- **F1 (PDF to Word):** Digital `.pdf` files containing selectable text, tables, or embedded images.
- **F2 (Word to PDF):** OpenXML `.docx` files up to **25 MB** compressed (with validation caps of 100 MB total decompressed size, 25 MB per ZIP entry, 2,000 ZIP entries, 100:1 compression ratio, 50 embedded images, 5 MB per image, 15 MB total images, and a 30-second processing timeout).
- **F3 & F4 (Excel to Word / Excel to PDF):** OpenXML `.xlsx` workbooks up to **25 MB**, bounded to **100 worksheets**, **5,000 rows per sheet**, and **100 columns per sheet**.

### Unsupported Formats & Feature Limitations
- **No OCR / Scanned PDFs:** F1 only extracts selectable content from digital PDFs. Scanned or image-only PDFs are not processed with OCR.
- **No Legacy Binary Office Formats:** Legacy `.doc` (Word 97–2003) and legacy `.xls` (Excel 97–2003) files are not supported and are rejected with clear error messages. Password-protected or encrypted `.docx` and `.xlsx` files are not supported.
- **Excel Formulas Are Not Recalculated:** F3 and F4 read cached formula results stored in the `.xlsx` file when available. Uncached formulas are not evaluated or recalculated in the browser.
- **Advanced Excel Features:** Charts, macros (`.xlsm` VBA), PivotTables, embedded objects, sparklines, and complex conditional formatting rules are not fully converted.
- **Layout & Visual Fidelity Differences:** Because conversion runs client-side without native desktop Office or Acrobat rendering engines, converted output may differ from the original document for complex multi-column layouts, custom fonts, intricate Word/Excel styling, or unsupported document features.

---

## Language & Theme Support

- **Languages:** Bilingual interface supporting **Vietnamese (`vi`, default)** and **English (`en`)**, switchable from the top header (`src/i18n/vi.json`, `src/i18n/en.json`).
- **Themes:** **Dark Mode** is enabled by default (`data-theme="dark"`), with a **Light Mode** toggle in the header.
- Preferences are persisted locally in the browser via `SettingsManager` and `StorageManager`.

---

## Security & Privacy Notes

- **Content Security Policy (CSP):** `index.html` enforces a restrictive CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and same-origin/blob/data rules for scripts, workers, images, and fonts).
- **Input Validation & Sanitization:**
  - File signatures are checked via `src/utils/magicBytes.js`.
  - `.docx` inputs undergo pre- and post-decompression checks in `src/modules/document/services/docxValidator.js`, including ZIP structure checks, entry/size/ratio caps, encrypted OOXML detection, and external relationship (`TargetMode="External"`) blocking.
  - HTML preview output is sanitized through `src/modules/document/services/htmlSanitizer.js`.
- **Known Residual Risk (ZIP Decompression):** As documented in `docxValidator.js`, `jszip@3.10.2` does not expose a streaming byte-cap hook during `pako.inflate()`. The configured ZIP size and ratio limits are conservative application-level controls rather than complete browser-level ZIP-bomb immunity.
- **Font Integrity:** Bundled SIL OFL fonts include pinned SHA-256 hashes in `src/shared/fonts/fontAssetManifest.js`.

---

## Testing

Run the main test runner (core services, worker integration, and PDF engine foundation):

```bash
npm test
```

Additional targeted Node.js verification suites in `tests/` can be executed directly with Node:

```bash
node tests/wp-ut-product-consolidation-rm01.test.mjs
node tests/wp-ut-scope-reduction-excel-to-word.test.mjs
node tests/wp-ut-scope-reduction-excel-to-pdf.test.mjs
node tests/gate3a-f1-pdf-to-word.test.mjs
node tests/gate3b-f2-word-to-pdf.test.mjs
```

---

## Known Limitations

- **Digital PDFs Only (F1):** No OCR engine is included; image-only scanned PDFs will not produce editable text.
- **OpenXML Only (F2–F4):** Only `.docx` and `.xlsx` are supported; legacy `.doc` and `.xls` formats are unsupported.
- **No Excel Formula Engine:** Cached formula values are exported when present; formulas are not recalculated.
- **Complex Document Elements:** Charts, macros, PivotTables, advanced conditional formatting, and highly intricate page layouts may be omitted or render differently from the original file.
- **Large File Memory Bounds:** Browser memory constraints limit supported `.docx` and `.xlsx` inputs to 25 MB and bound Excel worksheet dimensions.
- **Mobile Device Verification:** While responsive layouts and mobile export fallbacks are implemented, physical Android and iOS device testing has not been verified as part of this release.
- **Offline Cold-Start Prerequisite:** Offline use requires at least one prior online load so the service worker can cache the application shell and runtime assets.

---

## License

`package.json` declares the project license as **MIT** (no standalone root `LICENSE` file is included in the repository).

Third-party bundled assets retain their respective licenses:
- **Be Vietnam Pro** and **IBM Plex Serif** fonts: SIL Open Font License 1.1 (`public/assets/fonts/licenses/`)
- **PDF.js** CMaps and standard fonts: Apache 2.0 / respective font licenses (`public/assets/pdfjs/`)
