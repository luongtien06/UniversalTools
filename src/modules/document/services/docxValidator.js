/**
 * Universal Tools - Shared DOCX Validation & ZIP Resource Limits (WP-2.6)
 *
 * Enforces defense-in-depth validation before Mammoth or docx-preview touches a DOCX buffer:
 *  - Pre-decompression checks (before JSZip inflates any entry):
 *      * Zero-byte rejection
 *      * Maximum compressed input size (25 MB)
 *      * OLE2 encrypted/legacy .doc detection (D0 CF 11 E0 A1 B1 1A E1)
 *      * ZIP local header signature verification (50 4B 03 04)
 *      * Central Directory entry count limit (2,000)
 *      * Encrypted OOXML detection (EncryptionInfo / EncryptedPackage)
 *      * Required OOXML structure ([Content_Types].xml & word/document.xml)
 *      * Declared per-entry uncompressed size (25 MB), total uncompressed size (100 MB),
 *        and compression ratio (100:1) from ZIP Central Directory metadata
 *  - Post-decompression checks (bounded inflation verification):
 *      * Actual inflated bytes of word/document.xml, relationships, and media entries
 *      * External relationship detection (TargetMode="External")
 *      * Embedded image count, per-image size, total image bytes, and raster format checks
 *
 * Known residual risk (documented transparently):
 *   JSZip 3.10.2 does not expose a streaming byte-cap hook during pako.inflate().
 *   A maliciously crafted ZIP with spoofed Central Directory uncompressedSize headers
 *   could still allocate decompressed bytes inside JSZip before post-decompression
 *   verification rejects it. These limits are conservative application controls,
 *   not complete browser-level ZIP-bomb immunity.
 */

export const DOCX_LIMITS = Object.freeze({
  maxCompressedBytes: 25 * 1024 * 1024,          // 25 MB
  maxTotalDecompressedBytes: 100 * 1024 * 1024,  // 100 MB
  maxEntryDecompressedBytes: 25 * 1024 * 1024,   // 25 MB
  maxZipEntries: 2000,
  maxCompressionRatio: 100,                      // 100:1
  maxProcessingDurationMs: 30000,                // 30 seconds
  maxConcurrentTasks: 1,
  maxImageCount: 50,
  maxSingleImageBytes: 5 * 1024 * 1024,          // 5 MB
  maxTotalImageBytes: 15 * 1024 * 1024           // 15 MB
});

export const DOCX_ERROR_CODES = Object.freeze({
  DOCX_NO_FILE_SELECTED: 'DOCX_NO_FILE_SELECTED',
  DOCX_EMPTY_FILE: 'DOCX_EMPTY_FILE',
  DOCX_FILE_TOO_LARGE: 'DOCX_FILE_TOO_LARGE',
  DOCX_ENCRYPTED_OR_PROTECTED: 'DOCX_ENCRYPTED_OR_PROTECTED',
  DOCX_UNSUPPORTED_FORMAT: 'DOCX_UNSUPPORTED_FORMAT',
  DOCX_MALFORMED_ZIP: 'DOCX_MALFORMED_ZIP',
  DOCX_INVALID_STRUCTURE: 'DOCX_INVALID_STRUCTURE',
  DOCX_RESOURCE_LIMIT_EXCEEDED: 'DOCX_RESOURCE_LIMIT_EXCEEDED',
  DOCX_TIMEOUT: 'DOCX_TIMEOUT',
  DOCX_CANCELLED: 'DOCX_CANCELLED',
  DOCX_WORKFLOW_BUSY: 'DOCX_WORKFLOW_BUSY',
  DOCX_CONVERSION_FAILED: 'DOCX_CONVERSION_FAILED',
  DOCX_PREVIEW_FAILED: 'DOCX_PREVIEW_FAILED'
});

const DOCX_ERROR_MESSAGES = Object.freeze({
  [DOCX_ERROR_CODES.DOCX_NO_FILE_SELECTED]: 'Chưa có tệp Word (.docx) nào được chọn.',
  [DOCX_ERROR_CODES.DOCX_EMPTY_FILE]: 'Tệp DOCX rỗng (0 byte).',
  [DOCX_ERROR_CODES.DOCX_FILE_TOO_LARGE]: 'Tệp vượt quá giới hạn dung lượng nén tối đa cho phép (25 MB).',
  [DOCX_ERROR_CODES.DOCX_ENCRYPTED_OR_PROTECTED]: 'Tệp DOCX được mã hóa/đặt mật khẩu hoặc là định dạng .doc cũ (OLE2) không được hỗ trợ.',
  [DOCX_ERROR_CODES.DOCX_UNSUPPORTED_FORMAT]: 'Định dạng không được hỗ trợ. Chỉ hỗ trợ tệp Microsoft Word OpenXML (.docx).',
  [DOCX_ERROR_CODES.DOCX_MALFORMED_ZIP]: 'Cấu trúc tệp ZIP/DOCX không hợp lệ hoặc bị hỏng.',
  [DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE]: 'Tệp ZIP thiếu cấu trúc DOCX bắt buộc ([Content_Types].xml hoặc word/document.xml).',
  [DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED]: 'Tài liệu vượt quá giới hạn an toàn tài nguyên giải nén.',
  [DOCX_ERROR_CODES.DOCX_TIMEOUT]: 'Quá trình xử lý tài liệu vượt quá thời gian giới hạn an toàn.',
  [DOCX_ERROR_CODES.DOCX_CANCELLED]: 'Tác vụ xử lý DOCX đã bị hủy.',
  [DOCX_ERROR_CODES.DOCX_WORKFLOW_BUSY]: 'Đang có một tác vụ xử lý DOCX khác chạy (giới hạn tối đa 1 tác vụ đồng thời).',
  [DOCX_ERROR_CODES.DOCX_CONVERSION_FAILED]: 'Không thể chuyển đổi tài liệu DOCX.',
  [DOCX_ERROR_CODES.DOCX_PREVIEW_FAILED]: 'Không thể dựng bản xem trước tài liệu DOCX.'
});

const ALLOWED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

export function sanitizeDocxErrorMessage(raw) {
  if (!raw) return '';
  return String(raw)
    .split(/\r?\n/)[0]
    .replace(/file:\/\/\/[^\s)]+/gi, '[LocalAsset]')
    .replace(/[A-Za-z]:\\[^\s:)]+/g, '[LocalPath]')
    .replace(/\/(Users|home|var|tmp|etc)\/[^\s:)]+/gi, '[LocalPath]')
    .trim();
}

export class DocxError extends Error {
  constructor(code, detail = '', meta = {}) {
    const safeCode = DOCX_ERROR_CODES[code] || DOCX_ERROR_CODES.DOCX_MALFORMED_ZIP;
    const base = DOCX_ERROR_MESSAGES[safeCode];
    const clean = detail ? sanitizeDocxErrorMessage(detail) : '';
    super(clean ? `${base} (${clean})` : base);
    this.name = 'DocxError';
    this.code = safeCode;
    this.meta = meta;
  }
}

/**
 * Shared concurrency guard across DOCX workflows (max 1 concurrent DOCX task).
 */
class DocxConcurrencyLock {
  constructor() {
    this.activeCount = 0;
  }

  acquire(limit = DOCX_LIMITS.maxConcurrentTasks) {
    if (this.activeCount >= limit) {
      throw new DocxError(DOCX_ERROR_CODES.DOCX_WORKFLOW_BUSY);
    }
    this.activeCount += 1;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.activeCount = Math.max(0, this.activeCount - 1);
      }
    };
  }

  getActiveCount() {
    return this.activeCount;
  }
}

export const docxConcurrencyLock = new DocxConcurrencyLock();

let cachedJSZip = null;
async function loadJSZip() {
  if (!cachedJSZip) {
    const mod = await import('jszip');
    cachedJSZip = mod.default || mod;
  }
  return cachedJSZip;
}

/**
 * Copies input bytes immutably so caller's File/Blob/Uint8Array is never mutated.
 */
export async function extractDocxBytes(source, limits = DOCX_LIMITS) {
  if (!source) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_NO_FILE_SELECTED);
  }

  const fileName = typeof source.name === 'string' && source.name.trim() ? source.name.trim() : 'document.docx';
  const advisoryMime = typeof source.type === 'string' ? source.type : '';

  // Pre-read size guard for File/Blob before allocating ArrayBuffer
  if (typeof source.size === 'number') {
    if (source.size === 0) {
      throw new DocxError(DOCX_ERROR_CODES.DOCX_EMPTY_FILE);
    }
    if (source.size > limits.maxCompressedBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_FILE_TOO_LARGE,
        `${source.size} bytes > ${limits.maxCompressedBytes} bytes`,
        { stage: 'pre-decompression', limit: 'maxCompressedBytes', actual: source.size, max: limits.maxCompressedBytes }
      );
    }
  }

  let bytes;
  if (source instanceof Uint8Array || (typeof Buffer !== 'undefined' && Buffer.isBuffer(source))) {
    bytes = new Uint8Array(source.byteLength);
    bytes.set(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
  } else if (source instanceof ArrayBuffer) {
    bytes = new Uint8Array(source.slice(0));
  } else if (typeof source.arrayBuffer === 'function') {
    const ab = await source.arrayBuffer();
    bytes = new Uint8Array(ab.slice(0));
  } else {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_UNSUPPORTED_FORMAT, 'Unsupported input object');
  }

  if (bytes.byteLength === 0) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_EMPTY_FILE);
  }
  if (bytes.byteLength > limits.maxCompressedBytes) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_FILE_TOO_LARGE,
      `${bytes.byteLength} bytes > ${limits.maxCompressedBytes} bytes`,
      { stage: 'pre-decompression', limit: 'maxCompressedBytes', actual: bytes.byteLength, max: limits.maxCompressedBytes }
    );
  }

  return { bytes, fileName, advisoryMime, sizeBytes: bytes.byteLength };
}

function isOle2Signature(bytes) {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function isZipLocalHeader(bytes) {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export function detectRasterImageMime(bytes) {
  if (!bytes || bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function checkElapsed(startMs, maxDurationMs) {
  if (Date.now() - startMs > maxDurationMs) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_TIMEOUT,
      `Exceeded ${maxDurationMs} ms`,
      { stage: 'processing-timeout', max: maxDurationMs }
    );
  }
}

/**
 * Validates a DOCX file/buffer with pre-decompression Central Directory checks
 * and bounded post-decompression checks.
 *
 * @param {File|Blob|Uint8Array|ArrayBuffer} source
 * @param {Object} [options]
 * @param {Partial<typeof DOCX_LIMITS>} [options.limits]
 * @param {() => boolean} [options.isCancelled]
 * @param {() => Promise<any>} [options.loadJSZip]
 */
export async function validateDocxBuffer(source, options = {}) {
  const limits = { ...DOCX_LIMITS, ...(options.limits || {}) };
  const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;
  const startMs = Date.now();
  const warnings = [];

  if (isCancelled()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);

  const { bytes, fileName, advisoryMime, sizeBytes } = await extractDocxBytes(source, limits);

  if (isCancelled()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);
  checkElapsed(startMs, limits.maxProcessingDurationMs);

  // Extension & MIME are advisory only (never trusted to bypass signature validation)
  const lowerName = fileName.toLowerCase();
  if (!lowerName.endsWith('.docx')) {
    warnings.push(`Phần mở rộng tệp "${fileName}" không phải .docx; đang kiểm tra chữ ký nhị phân thực tế.`);
  }

  // Reject OLE2 encrypted DOCX or legacy binary .doc
  if (isOle2Signature(bytes)) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_ENCRYPTED_OR_PROTECTED,
      'Detected OLE2 compound binary container (encrypted DOCX or legacy .doc)',
      { stage: 'pre-decompression' }
    );
  }

  // Reject non-ZIP binaries (PDF, PNG, plain text, etc.)
  if (!isZipLocalHeader(bytes)) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_UNSUPPORTED_FORMAT,
      'Missing ZIP PK0304 signature',
      { stage: 'pre-decompression' }
    );
  }

  // Parse ZIP Central Directory via JSZip (does NOT inflate entry payloads)
  const JSZip = options.loadJSZip ? await options.loadJSZip() : await loadJSZip();
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (err) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_MALFORMED_ZIP, err?.message || 'Corrupted ZIP archive', {
      stage: 'pre-decompression'
    });
  }

  if (isCancelled()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);
  checkElapsed(startMs, limits.maxProcessingDurationMs);

  const entryNames = Object.keys(zip.files || {});
  const entryCount = entryNames.length;

  // 1. Pre-decompression: Entry count limit
  if (entryCount === 0) {
    throw new DocxError(DOCX_ERROR_CODES.DOCX_MALFORMED_ZIP, 'Empty ZIP archive', { stage: 'pre-decompression' });
  }
  if (entryCount > limits.maxZipEntries) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
      `ZIP entry count ${entryCount} > ${limits.maxZipEntries}`,
      { stage: 'pre-decompression', limit: 'maxZipEntries', actual: entryCount, max: limits.maxZipEntries }
    );
  }

  // 2. Pre-decompression: Encrypted OOXML check
  const lowerNamesSet = new Set(entryNames.map((n) => n.toLowerCase()));
  if (lowerNamesSet.has('encryptioninfo') || lowerNamesSet.has('encryptedpackage')) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_ENCRYPTED_OR_PROTECTED,
      'Encrypted OOXML package detected',
      { stage: 'pre-decompression' }
    );
  }

  // 3. Pre-decompression: Required DOCX structure
  const hasContentTypes = lowerNamesSet.has('[content_types].xml');
  const hasWordDocument = lowerNamesSet.has('word/document.xml');
  if (!hasContentTypes || !hasWordDocument) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE,
      'Missing [Content_Types].xml or word/document.xml',
      { stage: 'pre-decompression' }
    );
  }

  // 4. Pre-decompression: Central Directory declared uncompressed size & ratio checks
  let declaredTotalDecompressed = 0;
  let maxDeclaredEntryBytes = 0;
  let maxDeclaredRatio = 0;
  const mediaEntries = [];
  const relsEntries = [];

  for (const name of entryNames) {
    const entry = zip.files[name];
    if (!entry || entry.dir) continue;

    // Path traversal guard
    if (name.includes('..') || name.startsWith('/') || name.startsWith('\\')) {
      throw new DocxError(DOCX_ERROR_CODES.DOCX_MALFORMED_ZIP, `Unsafe ZIP entry path: ${name}`, {
        stage: 'pre-decompression'
      });
    }

    const data = entry._data || {};
    const cSize = typeof data.compressedSize === 'number' && data.compressedSize >= 0 ? data.compressedSize : 0;
    const uSize = typeof data.uncompressedSize === 'number' && data.uncompressedSize >= 0 ? data.uncompressedSize : 0;

    if (uSize > limits.maxEntryDecompressedBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
        `Entry "${name}" declared uncompressed size ${uSize} bytes > ${limits.maxEntryDecompressedBytes} bytes`,
        { stage: 'pre-decompression', limit: 'maxEntryDecompressedBytes', entry: name, actual: uSize, max: limits.maxEntryDecompressedBytes }
      );
    }

    declaredTotalDecompressed += uSize;
    if (uSize > maxDeclaredEntryBytes) maxDeclaredEntryBytes = uSize;

    if (declaredTotalDecompressed > limits.maxTotalDecompressedBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
        `Declared total decompressed size ${declaredTotalDecompressed} bytes > ${limits.maxTotalDecompressedBytes} bytes`,
        { stage: 'pre-decompression', limit: 'maxTotalDecompressedBytes', actual: declaredTotalDecompressed, max: limits.maxTotalDecompressedBytes }
      );
    }

    if (cSize > 0 && uSize > 0) {
      const ratio = uSize / cSize;
      if (ratio > maxDeclaredRatio) maxDeclaredRatio = ratio;
      if (ratio > limits.maxCompressionRatio) {
        throw new DocxError(
          DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
          `Entry "${name}" compression ratio ${ratio.toFixed(1)}:1 > ${limits.maxCompressionRatio}:1`,
          { stage: 'pre-decompression', limit: 'maxCompressionRatio', entry: name, actual: ratio, max: limits.maxCompressionRatio }
        );
      }
    }

    const lower = name.toLowerCase();
    if (lower.startsWith('word/media/')) {
      mediaEntries.push(name);
    } else if (lower.endsWith('.rels')) {
      relsEntries.push(name);
    }
  }

  // 5. Post-decompression bounded verification (verifies actual inflated bytes of core XML & media)
  let actualInspectedBytes = 0;
  let actualMaxEntryBytes = 0;
  let actualMaxRatio = 0;

  async function safeInflateAndCheck(name, asType = 'uint8array') {
    if (isCancelled()) throw new DocxError(DOCX_ERROR_CODES.DOCX_CANCELLED);
    checkElapsed(startMs, limits.maxProcessingDurationMs);

    const entry = zip.files[name];
    if (!entry || entry.dir) return null;
    const cSize = entry._data?.compressedSize || 0;

    let inflated;
    try {
      inflated = await entry.async('uint8array');
    } catch (err) {
      throw new DocxError(DOCX_ERROR_CODES.DOCX_MALFORMED_ZIP, `Failed to inflate ${name}: ${err?.message || ''}`, {
        stage: 'post-decompression'
      });
    }

    const uSize = inflated.byteLength;
    if (uSize > limits.maxEntryDecompressedBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
        `Inflated entry "${name}" size ${uSize} bytes > ${limits.maxEntryDecompressedBytes} bytes`,
        { stage: 'post-decompression', limit: 'maxEntryDecompressedBytes', entry: name, actual: uSize, max: limits.maxEntryDecompressedBytes }
      );
    }

    actualInspectedBytes += uSize;
    if (uSize > actualMaxEntryBytes) actualMaxEntryBytes = uSize;
    if (actualInspectedBytes > limits.maxTotalDecompressedBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
        `Actual decompressed bytes ${actualInspectedBytes} > ${limits.maxTotalDecompressedBytes}`,
        { stage: 'post-decompression', limit: 'maxTotalDecompressedBytes', actual: actualInspectedBytes, max: limits.maxTotalDecompressedBytes }
      );
    }

    if (cSize > 0 && uSize > 0) {
      const ratio = uSize / cSize;
      if (ratio > actualMaxRatio) actualMaxRatio = ratio;
      if (ratio > limits.maxCompressionRatio) {
        throw new DocxError(
          DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
          `Inflated entry "${name}" compression ratio ${ratio.toFixed(1)}:1 > ${limits.maxCompressionRatio}:1`,
          { stage: 'post-decompression', limit: 'maxCompressionRatio', entry: name, actual: ratio, max: limits.maxCompressionRatio }
        );
      }
    }

    if (asType === 'string') {
      return new TextDecoder('utf-8').decode(inflated);
    }
    return inflated;
  }

  // Verify core XML entries actually inflate cleanly and stay within bounds
  const docXmlEntryName = entryNames.find((n) => n.toLowerCase() === 'word/document.xml');
  const contentTypesEntryName = entryNames.find((n) => n.toLowerCase() === '[content_types].xml');
  await safeInflateAndCheck(contentTypesEntryName, 'uint8array');
  const docXmlText = await safeInflateAndCheck(docXmlEntryName, 'string');
  if (!docXmlText || !/<(?:w:)?document\b/i.test(docXmlText)) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_INVALID_STRUCTURE,
      'word/document.xml does not contain a valid WordprocessingML root element',
      { stage: 'post-decompression' }
    );
  }

  // Inspect .rels files for external resource relationships (images/linked objects/frames)
  let externalResourceCount = 0;
  let externalHyperlinkCount = 0;
  for (const relName of relsEntries) {
    const relXml = await safeInflateAndCheck(relName, 'string');
    if (!relXml) continue;
    const relTags = relXml.match(/<Relationship\b[^>]*>/gi) || [];
    for (const tag of relTags) {
      if (/TargetMode\s*=\s*["']External["']/i.test(tag)) {
        const isHyperlink = /Type\s*=\s*["'][^"']*\/hyperlink["']/i.test(tag);
        if (isHyperlink) {
          externalHyperlinkCount += 1;
        } else {
          externalResourceCount += 1;
        }
      }
    }
  }
  if (externalResourceCount > 0) {
    warnings.push(
      `Phát hiện ${externalResourceCount} tài nguyên liên kết ngoài (TargetMode="External"); trình duyệt sẽ chặn tải tài nguyên từ xa để bảo vệ quyền riêng tư.`
    );
  }

  // Inspect embedded media entries (bounded image count, bytes, and raster format)
  let imageCount = 0;
  let totalImageBytes = 0;
  let unsupportedMediaCount = 0;

  if (mediaEntries.length > limits.maxImageCount) {
    throw new DocxError(
      DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
      `Embedded media count ${mediaEntries.length} > ${limits.maxImageCount}`,
      { stage: 'pre-decompression', limit: 'maxImageCount', actual: mediaEntries.length, max: limits.maxImageCount }
    );
  }

  for (const mediaName of mediaEntries) {
    const ext = mediaName.split('.').pop()?.toLowerCase() || '';
    const mediaBytes = await safeInflateAndCheck(mediaName, 'uint8array');
    if (!mediaBytes) continue;

    imageCount += 1;
    totalImageBytes += mediaBytes.byteLength;

    if (mediaBytes.byteLength > limits.maxSingleImageBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
        `Embedded media "${mediaName}" (${mediaBytes.byteLength} bytes) > ${limits.maxSingleImageBytes} bytes`,
        { stage: 'post-decompression', limit: 'maxSingleImageBytes', entry: mediaName, actual: mediaBytes.byteLength, max: limits.maxSingleImageBytes }
      );
    }

    if (totalImageBytes > limits.maxTotalImageBytes) {
      throw new DocxError(
        DOCX_ERROR_CODES.DOCX_RESOURCE_LIMIT_EXCEEDED,
        `Total embedded media size ${totalImageBytes} bytes > ${limits.maxTotalImageBytes} bytes`,
        { stage: 'post-decompression', limit: 'maxTotalImageBytes', actual: totalImageBytes, max: limits.maxTotalImageBytes }
      );
    }

    const detectedMime = detectRasterImageMime(mediaBytes);
    if (!detectedMime || !ALLOWED_IMAGE_EXTS.has(ext)) {
      unsupportedMediaCount += 1;
    }
  }

  if (unsupportedMediaCount > 0) {
    warnings.push(
      `Tài liệu chứa ${unsupportedMediaCount} tệp đa phương tiện không phải ảnh raster an toàn (PNG/JPEG/GIF/WebP); các tệp không an toàn (như SVG) sẽ bị loại bỏ khi hiển thị.`
    );
  }

  return {
    valid: true,
    fileName,
    advisoryMime,
    bytes,
    arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    sizeBytes,
    entryCount,
    declaredTotalDecompressed,
    maxDeclaredEntryBytes,
    maxDeclaredRatio,
    actualInspectedBytes,
    actualMaxEntryBytes,
    actualMaxRatio,
    imageCount,
    totalImageBytes,
    unsupportedMediaCount,
    externalResourceCount,
    externalHyperlinkCount,
    warnings,
    validationDurationMs: Date.now() - startMs
  };
}
