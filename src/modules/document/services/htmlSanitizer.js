/**
 * Universal Tools - Allowlist-Based HTML Sanitizer & Preview Isolation Builder (WP-2.6)
 *
 * Security model:
 *  - Never uses regex-only sanitization.
 *  - Uses browser-native DOMParser ('text/html') when available, and a deterministic
 *    tree-building HTML tokenizer fallback in non-DOM runtimes (e.g. Node.js unit tests).
 *  - Explicitly reconstructs output from an allowlist of semantic elements and attributes.
 *  - Drops dangerous elements and their entire subtrees (script, iframe, object, embed,
 *    form, input, button, svg, math, style, template, link, meta, base, etc.).
 *  - Rejects javascript:, vbscript:, data: (except validated raster data:image/* when enabled).
 *  - Builds CSP-locked self-contained srcdoc HTML for sandbox="" iframes.
 */

export const ALLOWED_MAMMOTH_TAGS = Object.freeze(new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'strong', 'b', 'em', 'i', 'u', 's',
  'blockquote', 'br', 'hr', 'a'
]));

const VOID_TAGS = new Set(['br', 'hr', 'img', 'embed', 'input', 'link', 'meta', 'base', 'source', 'track', 'area', 'col', 'param', 'wbr']);

const DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'applet',
  'form', 'input', 'button', 'textarea', 'select', 'option',
  'svg', 'math', 'template', 'noscript', 'link', 'meta', 'base',
  'audio', 'video', 'source', 'track', 'canvas', 'portal'
]);

const ALLOWED_RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_HREF_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export const PREVIEW_CSP_CONTENT =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';";

function escapeHtmlText(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(str) {
  return escapeHtmlText(str)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeBasicEntities(str) {
  return String(str)
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

/**
 * Validates hyperlink href values against approved protocols only.
 * Strips control characters/whitespace obfuscation before protocol parsing.
 */
export function sanitizeHref(rawHref) {
  if (typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;

  // Strip ASCII control chars and tabs/newlines used to bypass protocol checks
  const normalized = trimmed.replace(/[\u0000-\u001f\u007f]+/g, '');
  if (!normalized) return null;

  if (normalized.startsWith('#')) {
    return /^#[A-Za-z0-9_\-:.]+$/.test(normalized) ? normalized : null;
  }

  try {
    const parsed = new URL(normalized);
    if (SAFE_HREF_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates embedded raster data URIs (PNG/JPEG/GIF/WebP only; strictly rejects SVG & remote URLs).
 */
export function sanitizeRasterDataUri(rawSrc, maxLength = 7 * 1024 * 1024) {
  if (typeof rawSrc !== 'string') return null;
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  if (!ALLOWED_RASTER_DATA_URI_RE.test(trimmed)) return null;
  return trimmed.replace(/\s+/g, '');
}

/**
 * Minimal deterministic tree-building HTML parser fallback for Node.js unit tests
 * when globalThis.DOMParser is unavailable. Not regex-based sanitization: builds
 * an explicit AST and feeds the same allowlist walker as DOMParser.
 */
function parseHtmlToSimpleTree(html) {
  const root = { type: 'element', tag: 'body', attrs: [], children: [] };
  const stack = [root];
  const src = String(html || '');
  let i = 0;
  const len = src.length;

  while (i < len) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      if (i < len) {
        stack[stack.length - 1].children.push({ type: 'text', value: decodeBasicEntities(src.slice(i)) });
      }
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].children.push({ type: 'text', value: decodeBasicEntities(src.slice(i, lt)) });
    }

    // Comment <!-- ... -->
    if (src.startsWith('<!--', lt)) {
      const endComment = src.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Doctype / declaration <! ... > or <? ... >
    if (src[lt + 1] === '!' || src[lt + 1] === '?') {
      const gt = src.indexOf('>', lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // Closing tag </tag>
    if (src[lt + 1] === '/') {
      const gt = src.indexOf('>', lt + 2);
      const closeName = (gt === -1 ? src.slice(lt + 2) : src.slice(lt + 2, gt)).trim().toLowerCase();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeName) {
          stack.length = s;
          break;
        }
      }
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // Opening tag
    let pos = lt + 1;
    let tagName = '';
    while (pos < len && /[A-Za-z0-9:-]/.test(src[pos])) {
      tagName += src[pos];
      pos++;
    }
    tagName = tagName.toLowerCase();
    if (!tagName) {
      stack[stack.length - 1].children.push({ type: 'text', value: '<' });
      i = lt + 1;
      continue;
    }

    const attrs = [];
    let selfClosing = false;
    while (pos < len) {
      while (pos < len && /\s/.test(src[pos])) pos++;
      if (pos >= len) break;
      if (src[pos] === '>') {
        pos++;
        break;
      }
      if (src[pos] === '/' && src[pos + 1] === '>') {
        selfClosing = true;
        pos += 2;
        break;
      }
      let attrName = '';
      while (pos < len && !/[\s=/>]/.test(src[pos])) {
        attrName += src[pos];
        pos++;
      }
      attrName = attrName.toLowerCase();
      while (pos < len && /\s/.test(src[pos])) pos++;
      let attrVal = '';
      if (src[pos] === '=') {
        pos++;
        while (pos < len && /\s/.test(src[pos])) pos++;
        if (src[pos] === '"' || src[pos] === "'") {
          const quote = src[pos++];
          const startVal = pos;
          while (pos < len && src[pos] !== quote) pos++;
          attrVal = decodeBasicEntities(src.slice(startVal, pos));
          if (pos < len) pos++;
        } else {
          const startVal = pos;
          while (pos < len && !/[\s>]/.test(src[pos])) pos++;
          attrVal = decodeBasicEntities(src.slice(startVal, pos));
        }
      }
      if (attrName) attrs.push({ name: attrName, value: attrVal });
    }

    const node = { type: 'element', tag: tagName, attrs, children: [] };
    stack[stack.length - 1].children.push(node);

    // Raw text elements like <script> and <style>: consume until matching close tag
    if ((tagName === 'script' || tagName === 'style') && !selfClosing) {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = src.slice(pos);
      const m = closeRe.exec(rest);
      if (m) {
        pos += m.index + m[0].length;
      } else {
        pos = len;
      }
    } else if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(node);
    }

    i = pos;
  }

  return root;
}

function serializeAllowedNode(node, options, stats) {
  if (!node) return '';

  // Text node (DOM nodeType === 3 or simple tree 'text')
  if (node.nodeType === 3 || node.type === 'text') {
    const val = node.nodeType === 3 ? node.nodeValue : node.value;
    return escapeHtmlText(val || '');
  }

  // Only process element nodes (DOM nodeType === 1 or simple tree 'element')
  if (node.nodeType !== 1 && node.type !== 'element') {
    return '';
  }

  const tag = (node.nodeType === 1 ? node.tagName : node.tag).toLowerCase();

  // Drop dangerous subtrees completely
  if (DROP_SUBTREE_TAGS.has(tag)) {
    stats.removedElements += 1;
    return '';
  }

  const allowImages = Boolean(options.allowEmbeddedImages);
  const isAllowed = ALLOWED_MAMMOTH_TAGS.has(tag) || (allowImages && tag === 'img');

  const childNodes = node.nodeType === 1 ? Array.from(node.childNodes) : (node.children || []);
  const serializedChildren = childNodes.map((child) => serializeAllowedNode(child, options, stats)).join('');

  if (!isAllowed) {
    // Unwrap unknown non-dangerous wrapper tags (e.g. span/div) preserving only safe descendants
    if (tag !== 'body' && tag !== 'html') {
      stats.unwrappedElements += 1;
    }
    return serializedChildren;
  }

  // Extract attributes from DOM or simple tree
  const rawAttrs = node.nodeType === 1
    ? Array.from(node.attributes).map((a) => ({ name: a.name.toLowerCase(), value: a.value }))
    : (node.attrs || []);

  const safeAttrs = [];

  if (tag === 'a') {
    let validHref = null;
    let title = null;
    for (const a of rawAttrs) {
      if (a.name === 'href') {
        validHref = sanitizeHref(a.value);
        if (!validHref && a.value) stats.removedAttributes += 1;
      } else if (a.name === 'title' && a.value) {
        title = a.value.slice(0, 200);
      } else {
        stats.removedAttributes += 1;
      }
    }
    if (validHref) {
      safeAttrs.push(`href="${escapeHtmlAttr(validHref)}"`);
      if (validHref.startsWith('http://') || validHref.startsWith('https://')) {
        safeAttrs.push('target="_blank"');
        safeAttrs.push('rel="noopener noreferrer"');
      }
    }
    if (title) {
      safeAttrs.push(`title="${escapeHtmlAttr(title)}"`);
    }
  } else if (tag === 'td' || tag === 'th') {
    for (const a of rawAttrs) {
      if (a.name === 'colspan' || a.name === 'rowspan') {
        const num = parseInt(a.value, 10);
        if (Number.isInteger(num) && num >= 1 && num <= 50) {
          safeAttrs.push(`${a.name}="${num}"`);
        } else {
          stats.removedAttributes += 1;
        }
      } else {
        stats.removedAttributes += 1;
      }
    }
  } else if (tag === 'img' && allowImages) {
    let safeSrc = null;
    let alt = '';
    for (const a of rawAttrs) {
      if (a.name === 'src') {
        safeSrc = sanitizeRasterDataUri(a.value);
        if (!safeSrc) stats.removedAttributes += 1;
      } else if (a.name === 'alt') {
        alt = a.value.slice(0, 300);
      } else {
        stats.removedAttributes += 1;
      }
    }
    if (!safeSrc) {
      stats.removedElements += 1;
      return '';
    }
    safeAttrs.push(`src="${escapeHtmlAttr(safeSrc)}"`);
    safeAttrs.push(`alt="${escapeHtmlAttr(alt)}"`);
  } else if (rawAttrs.length > 0) {
    stats.removedAttributes += rawAttrs.length;
  }

  const attrString = safeAttrs.length > 0 ? ` ${safeAttrs.join(' ')}` : '';
  if (VOID_TAGS.has(tag)) {
    return `<${tag}${attrString}>`;
  }
  return `<${tag}${attrString}>${serializedChildren}</${tag}>`;
}

/**
 * Sanitizes untrusted Mammoth HTML output using strict allowlist DOM reconstruction.
 *
 * @param {string} rawHtml
 * @param {{ allowEmbeddedImages?: boolean }} [options]
 * @returns {{ html: string, stats: { removedElements: number, unwrappedElements: number, removedAttributes: number, parserUsed: string } }}
 */
export function sanitizeMammothHtml(rawHtml, options = {}) {
  const stats = {
    removedElements: 0,
    unwrappedElements: 0,
    removedAttributes: 0,
    parserUsed: 'fallback-tokenizer'
  };

  const input = String(rawHtml || '');
  if (!input.trim()) {
    return { html: '', stats };
  }

  let bodyNode;
  if (typeof globalThis.DOMParser === 'function') {
    const parser = new globalThis.DOMParser();
    const doc = parser.parseFromString(input, 'text/html');
    bodyNode = doc.body;
    stats.parserUsed = 'DOMParser';
  } else {
    bodyNode = parseHtmlToSimpleTree(input);
  }

  const children = bodyNode.nodeType === 1 ? Array.from(bodyNode.childNodes) : bodyNode.children;
  const sanitized = children.map((child) => serializeAllowedNode(child, options, stats)).join('');

  return {
    html: sanitized.normalize('NFC'),
    stats
  };
}

/**
 * Builds a complete, CSP-locked HTML document for download or sandboxed iframe preview
 * from already-sanitized Mammoth HTML.
 */
export function buildStandaloneSanitizedHtmlDocument(sanitizedBodyHtml, title = 'Document') {
  const safeTitle = escapeHtmlText(String(title || 'Document').normalize('NFC'));
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP_CONTENT}">
  <title>${safeTitle}</title>
  <style>
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1e293b; background: #ffffff; max-width: 820px; margin: 0 auto; padding: 24px; word-wrap: break-word; }
    h1, h2, h3, h4, h5, h6 { color: #0f172a; margin-top: 1.25em; margin-bottom: 0.5em; }
    table { border-collapse: collapse; width: 100%; margin: 1em 0; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; }
    th { background: #f1f5f9; }
    blockquote { border-left: 3px solid #94a3b8; margin: 1em 0; padding-left: 1em; color: #475569; }
    img { max-width: 100%; height: auto; }
    a { color: #2563eb; }
  </style>
</head>
<body>
${sanitizedBodyHtml}
</body>
</html>`;
}

/**
 * Sanitizes CSS text produced by docx-preview to block external @import, remote url(),
 * @font-face remote fetches, and legacy CSS expression()/behavior payloads.
 */
export function sanitizePreviewCss(rawCss) {
  if (!rawCss) return '';
  return String(rawCss)
    .replace(/@import\b[^;]*;?/gi, '/* blocked-import */')
    .replace(/@font-face\s*\{[^}]*\}/gi, '/* blocked-font-face */')
    .replace(/url\s*\(\s*(['"]?)([^)'"]*)\1\s*\)/gi, (_, _q, target) => {
      const trimmed = String(target || '').trim();
      if (ALLOWED_RASTER_DATA_URI_RE.test(trimmed)) {
        return `url("${trimmed.replace(/\s+/g, '')}")`;
      }
      return 'none';
    })
    .replace(/expression\s*\(/gi, 'blocked(')
    .replace(/behavior\s*:/gi, 'blocked-behavior:')
    .replace(/-moz-binding\s*:/gi, 'blocked-binding:')
    .replace(/<\/style/gi, '<\\/style');
}

const PREVIEW_DROP_TAGS = new Set([
  'script', 'iframe', 'object', 'embed', 'applet', 'form', 'input', 'button',
  'textarea', 'select', 'link', 'meta', 'base', 'svg', 'math', 'audio', 'video', 'source', 'portal'
]);

/**
 * Sanitizes a detached DOM container rendered by docx-preview before serializing into
 * a CSP-locked sandbox="" iframe srcdoc or ephemeral print container.
 */
export function sanitizePreviewDomTree(container) {
  const stats = {
    removedElements: 0,
    removedAttributes: 0,
    blockedExternalUrls: 0
  };
  if (!container) return stats;

  const walk = (parent) => {
    const children = Array.from(parent.childNodes || []);
    for (const child of children) {
      if (child.nodeType !== 1) continue;
      const tag = child.tagName.toLowerCase();

      if (PREVIEW_DROP_TAGS.has(tag)) {
        parent.removeChild(child);
        stats.removedElements += 1;
        continue;
      }

      if (tag === 'style') {
        child.textContent = sanitizePreviewCss(child.textContent || '');
        continue;
      }

      const attrs = Array.from(child.attributes || []);
      for (const attr of attrs) {
        const name = attr.name.toLowerCase();
        const val = attr.value || '';

        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name === 'xlink:href') {
          child.removeAttribute(attr.name);
          stats.removedAttributes += 1;
          continue;
        }

        if (name === 'style') {
          child.setAttribute('style', sanitizePreviewCss(val));
          continue;
        }

        if (name === 'src' || name === 'poster' || name === 'background') {
          const safeData = sanitizeRasterDataUri(val);
          if (safeData) {
            child.setAttribute(attr.name, safeData);
          } else {
            child.removeAttribute(attr.name);
            stats.blockedExternalUrls += 1;
          }
          continue;
        }

        if (name === 'href') {
          const safeHref = sanitizeHref(val);
          if (safeHref) {
            child.setAttribute('href', safeHref);
            if (safeHref.startsWith('http://') || safeHref.startsWith('https://')) {
              child.setAttribute('target', '_blank');
              child.setAttribute('rel', 'noopener noreferrer');
            }
          } else {
            child.removeAttribute('href');
            stats.removedAttributes += 1;
          }
        }
      }

      walk(child);
    }
  };

  walk(container);
  return stats;
}

/**
 * Builds the CSP-locked, self-contained HTML srcdoc for the sandbox="" docx-preview iframe.
 */
export function buildIsolatedPreviewSrcdoc(sanitizedCss, sanitizedBodyHtml, title = 'DOCX Preview') {
  const safeTitle = escapeHtmlText(String(title || 'DOCX Preview').normalize('NFC'));
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP_CONTENT}">
  <title>${safeTitle}</title>
  <style>
    html, body { margin: 0; padding: 0; background: #e2e8f0; color: #0f172a; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    .docx-wrapper { background: #e2e8f0 !important; padding: 16px !important; }
    .docx-wrapper > section.docx { box-shadow: 0 2px 10px rgba(15, 23, 42, 0.18); margin: 0 auto 16px auto !important; background: #ffffff; max-width: 100%; box-sizing: border-box; }
    img { max-width: 100%; height: auto; }
    table { max-width: 100%; }
    ${sanitizedCss}
  </style>
</head>
<body>
${sanitizedBodyHtml}
</body>
</html>`;
}
