/**
 * Utility: File Magic Bytes (Binary Signature) Verification
 * Real binary signature detection and full ZIP Central Directory structure parsing
 * to strictly validate genuine OpenXML packages (DOCX / XLSX).
 */

export const FILE_SIGNATURES = {
  PDF: [0x25, 0x50, 0x44, 0x46], // %PDF-
  PNG: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A],
  JPEG: [0xFF, 0xD8, 0xFF],
  ZIP_LOCAL_HEADER: [0x50, 0x4B, 0x03, 0x04], // PK\x03\x04
  WEBP: [0x52, 0x49, 0x46, 0x46], // RIFF (then WEBP at byte 8)
  GIF: [0x47, 0x49, 0x46, 0x38] // GIF8
};

/**
 * Checks if the buffer starts with the given byte sequence
 * @param {Uint8Array} bytes
 * @param {number[]} signature
 * @returns {boolean}
 */
function matchSignature(bytes, signature) {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

/**
 * Parses all entry filenames from a ZIP buffer.
 * Attempts Central Directory parsing first (via EOCD),
 * and falls back to Local File Header scanning.
 * @param {Uint8Array} bytes
 * @returns {Set<string>} Set of lowercase normalized entry paths
 */
export function extractZipEntries(bytes) {
  const entries = new Set();
  const len = bytes.length;
  if (len < 22) return entries;

  // 1. Search backwards for End of Central Directory (EOCD) signature: PK\x05\x06 (0x50 0x4B 0x05 0x06)
  // Max comment length is 65535 bytes, so EOCD is within the last 65557 bytes
  const minEocdOffset = Math.max(0, len - 65557);
  let eocdOffset = -1;

  for (let i = len - 22; i >= minEocdOffset; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4B && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset !== -1) {
    // EOCD found:
    // Offset 10..11: Total entries in central dir (little-endian)
    // Offset 12..15: Size of central dir
    // Offset 16..19: Offset of start of central directory
    const totalEntries = bytes[eocdOffset + 10] | (bytes[eocdOffset + 11] << 8);
    const cdOffset = (bytes[eocdOffset + 16]) |
                     (bytes[eocdOffset + 17] << 8) |
                     (bytes[eocdOffset + 18] << 16) |
                     ((bytes[eocdOffset + 19] << 24) >>> 0);

    let pos = cdOffset;
    let count = 0;

    // Iterate Central Directory entries: PK\x01\x02 (0x50 0x4B 0x01 0x02)
    while (pos + 46 <= len && count < totalEntries) {
      if (bytes[pos] !== 0x50 || bytes[pos + 1] !== 0x4B || bytes[pos + 2] !== 0x01 || bytes[pos + 3] !== 0x02) {
        break; // Invalid CD header
      }

      const fnLength = bytes[pos + 28] | (bytes[pos + 29] << 8);
      const extraLength = bytes[pos + 30] | (bytes[pos + 31] << 8);
      const commentLength = bytes[pos + 32] | (bytes[pos + 33] << 8);

      if (pos + 46 + fnLength <= len) {
        let fn = '';
        for (let j = 0; j < fnLength; j++) {
          fn += String.fromCharCode(bytes[pos + 46 + j]);
        }
        entries.add(fn.trim().toLowerCase());
      }

      pos += 46 + fnLength + extraLength + commentLength;
      count++;
    }

    if (entries.size > 0) {
      return entries;
    }
  }

  // 2. Fallback: Sequential Local File Header parsing from beginning: PK\x03\x04 (0x50 0x4B 0x03 0x04)
  let pos = 0;
  while (pos + 30 <= len) {
    if (bytes[pos] !== 0x50 || bytes[pos + 1] !== 0x4B || bytes[pos + 2] !== 0x03 || bytes[pos + 3] !== 0x04) {
      break;
    }

    const flags = bytes[pos + 6] | (bytes[pos + 7] << 8);
    const cSize = (bytes[pos + 18]) | (bytes[pos + 19] << 8) | (bytes[pos + 20] << 16) | ((bytes[pos + 21] << 24) >>> 0);
    const fnLength = bytes[pos + 26] | (bytes[pos + 27] << 8);
    const extraLength = bytes[pos + 28] | (bytes[pos + 29] << 8);

    if (pos + 30 + fnLength <= len) {
      let fn = '';
      for (let j = 0; j < fnLength; j++) {
        fn += String.fromCharCode(bytes[pos + 30 + j]);
      }
      entries.add(fn.trim().toLowerCase());
    }

    // If bit 3 of flags is set (Data Descriptor), compressed size in header is 0; cannot jump safely
    if ((flags & 0x0008) !== 0 || cSize === 0) {
      // Advance by header size + search for next signature
      pos += 30 + fnLength + extraLength;
      let nextPk = -1;
      for (let k = pos; k + 4 <= len; k++) {
        if (bytes[k] === 0x50 && bytes[k + 1] === 0x4B && ((bytes[k + 2] === 0x03 && bytes[k + 3] === 0x04) || (bytes[k + 2] === 0x01 && bytes[k + 3] === 0x02))) {
          nextPk = k;
          break;
        }
      }
      if (nextPk === -1) break;
      pos = nextPk;
    } else {
      pos += 30 + fnLength + extraLength + cSize;
    }
  }

  return entries;
}

/**
 * Checks if a byte buffer containing a ZIP archive is a valid OpenXML package (DOCX/XLSX)
 * by verifying the presence of all mandatory structural entries.
 *
 * Requirements for DOCX:
 * - [content_types].xml
 * - word/document.xml
 * - _rels/.rels OR word/_rels/document.xml.rels
 *
 * Requirements for XLSX:
 * - [content_types].xml
 * - xl/workbook.xml
 * - _rels/.rels OR xl/_rels/workbook.xml.rels
 *
 * @param {Uint8Array} bytes
 * @returns {'application/vnd.openxmlformats-officedocument.wordprocessingml.document' | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' | 'application/zip'}
 */
export function inspectZipStructure(bytes) {
  const entries = extractZipEntries(bytes);

  const hasContentTypes = entries.has('[content_types].xml');
  const hasWordDoc = entries.has('word/document.xml');
  const hasWordRels = entries.has('_rels/.rels') || entries.has('word/_rels/document.xml.rels');

  const hasXlsxWorkbook = entries.has('xl/workbook.xml');
  const hasXlsxRels = entries.has('_rels/.rels') || entries.has('xl/_rels/workbook.xml.rels');

  if (hasContentTypes && hasWordDoc && hasWordRels) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }

  if (hasContentTypes && hasXlsxWorkbook && hasXlsxRels) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }

  return 'application/zip';
}

/**
 * Detects the real format of an ArrayBuffer based on magic bytes and internal structures
 * @param {ArrayBuffer} buffer
 * @returns {string} Detected MIME or format indicator
 */
export function detectMagicBytes(buffer) {
  let bytes;
  if (buffer instanceof Uint8Array) {
    bytes = buffer;
  } else if (buffer && buffer.buffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(buffer.buffer, buffer.byteOffset || 0, buffer.byteLength);
  } else if (buffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(buffer);
  } else {
    return 'application/octet-stream';
  }

  if (matchSignature(bytes, FILE_SIGNATURES.PDF)) {
    return 'application/pdf';
  }
  if (matchSignature(bytes, FILE_SIGNATURES.PNG)) {
    return 'image/png';
  }
  if (matchSignature(bytes, FILE_SIGNATURES.JPEG)) {
    return 'image/jpeg';
  }
  if (matchSignature(bytes, FILE_SIGNATURES.ZIP_LOCAL_HEADER)) {
    return inspectZipStructure(bytes);
  }
  if (matchSignature(bytes, FILE_SIGNATURES.WEBP)) {
    if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return 'image/webp';
    }
  }
  if (matchSignature(bytes, FILE_SIGNATURES.GIF)) {
    return 'image/gif';
  }

  return 'application/octet-stream';
}

/**
 * Validates whether a file's content matches its stated extension.
 * Rejects generic ZIP archives renamed to .docx or .xlsx,
 * and rejects fake ZIPs lacking mandatory OpenXML structural entries.
 * @param {File|Blob} file
 * @returns {Promise<{ valid: boolean, detectedType: string, reason?: string }>}
 */
export async function validateFileSignature(file) {
  try {
    // Read up to 1MB of the file to ensure EOCD and Central Directory are captured
    const readSize = Math.min(file.size, 1024 * 1024);
    const slice = await file.slice(0, readSize).arrayBuffer();
    const detected = detectMagicBytes(slice);
    const ext = file.name ? file.name.split('.').pop().toLowerCase() : '';

    if (ext === 'pdf' && detected !== 'application/pdf') {
      return { valid: false, detectedType: detected, reason: 'File có đuôi .pdf nhưng không có chữ ký hợp lệ của tài liệu PDF.' };
    }
    if (ext === 'png' && detected !== 'image/png') {
      return { valid: false, detectedType: detected, reason: 'File có đuôi .png nhưng không có chữ ký hợp lệ của ảnh PNG.' };
    }
    if ((ext === 'jpg' || ext === 'jpeg') && detected !== 'image/jpeg') {
      return { valid: false, detectedType: detected, reason: 'File có đuôi .jpg/.jpeg nhưng không có chữ ký hợp lệ của ảnh JPEG.' };
    }
    if (ext === 'webp' && detected !== 'image/webp') {
      return { valid: false, detectedType: detected, reason: 'File có đuôi .webp nhưng không có chữ ký hợp lệ của ảnh WebP.' };
    }
    if (ext === 'docx') {
      if (detected === 'application/zip') {
        return { valid: false, detectedType: detected, reason: 'File là định dạng ZIP nén thông thường, thiếu cấu trúc bắt buộc của OpenXML Word ([Content_Types].xml, word/document.xml, _rels).' };
      }
      if (detected !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
        return { valid: false, detectedType: detected, reason: 'File có đuôi .docx nhưng không phải định dạng tài liệu Word OpenXML hợp lệ.' };
      }
    }
    if (ext === 'xlsx') {
      if (detected === 'application/zip') {
        return { valid: false, detectedType: detected, reason: 'File là định dạng ZIP nén thông thường, thiếu cấu trúc bắt buộc của OpenXML Excel ([Content_Types].xml, xl/workbook.xml, _rels).' };
      }
      if (detected !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
        return { valid: false, detectedType: detected, reason: 'File có đuôi .xlsx nhưng không phải định dạng bảng tính Excel OpenXML hợp lệ.' };
      }
    }

    return { valid: true, detectedType: detected };
  } catch (err) {
    return { valid: false, detectedType: 'unknown', reason: err.message };
  }
}
