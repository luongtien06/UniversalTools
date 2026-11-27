/**
 * Universal Tools - WP-3.0 Retained Security Tests (Toast DOM-XSS, CSP, Zero External CDN / Local PDF.js)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { showToast } from '../src/components/Toast.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✘ [FAIL] ${name}: ${err?.message || err}`);
  }
}

function createMockDocumentForToast() {
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.style = {};
      this.attrs = {};
      this.children = [];
      this._textContent = '';
      this._innerHTMLAssigned = false;
      this.parentNode = null;
    }
    set innerHTML(_v) { this._innerHTMLAssigned = true; throw new Error('innerHTML MUST NOT be used in Toast.js'); }
    set textContent(v) { this._textContent = String(v); }
    get textContent() { return this._textContent + this.children.map((c) => c.textContent).join(''); }
    setAttribute(k, v) { this.attrs[k] = v; }
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
    removeChild(child) { this.children = this.children.filter((c) => c !== child); }
  }
  const container = new FakeEl('div');
  return {
    container,
    doc: {
      getElementById(id) { return id === 'toast-container' ? container : null; },
      createElement(tag) { return new FakeEl(tag); }
    }
  };
}

console.log('======================================================================');
console.log('  WP-3.0 RETAINED SECURITY TESTS: TOAST XSS, CSP & LOCAL PDF.JS ASSETS');
console.log('======================================================================');

await test('A1.1 Toast.js renders XSS payloads strictly via textContent with ZERO innerHTML usage', () => {
  const prevDoc = globalThis.document;
  const { doc, container } = createMockDocumentForToast();
  globalThis.document = doc;
  try {
    const payloads = [
      '<img src=x onerror=alert(1)>.docx',
      '<script>window.pwned=1</script>',
      '<svg onload="alert(2)">',
      'javascript:alert(3)',
      'Lỗi tiếng Việt & English normal message'
    ];
    for (const p of payloads) {
      const el = showToast(p, 'error', 0);
      assert.ok(el);
      assert.equal(el.attrs.role, 'alert');
      assert.equal(el.children[1].textContent, p);
      assert.equal(el._innerHTMLAssigned, false);
    }
    assert.equal(container.children.length, payloads.length);
  } finally {
    globalThis.document = prevDoc;
  }
});

await test('A2.1 index.html defines restrictive meta CSP without unsafe-eval, wildcards, or unsupported frame-ancestors', () => {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const m = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(m, 'CSP meta tag missing in index.html');
  const csp = m[1];
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok(csp.includes("script-src 'self' 'wasm-unsafe-eval'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("worker-src 'self' blob:"));
  assert.ok(!csp.includes("'unsafe-eval'"));
  assert.ok(!csp.includes('frame-ancestors'));
  assert.ok(!csp.includes('*'));
});

await test('A3.1 index.html and pdfEngine.js contain ZERO external Google Fonts or jsdelivr CDN URLs', () => {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const pdfEngine = fs.readFileSync(path.resolve('src/modules/pdf/pdfEngine.js'), 'utf8');
  assert.ok(!html.includes('fonts.googleapis.com'));
  assert.ok(!html.includes('fonts.gstatic.com'));
  assert.ok(!pdfEngine.includes('cdn.jsdelivr.net'));
  assert.ok(pdfEngine.includes('./assets/pdfjs/cmaps/'));
  assert.ok(pdfEngine.includes('./assets/pdfjs/standard_fonts/'));
  assert.ok(fs.existsSync(path.resolve('public/assets/pdfjs/LICENSE')));
  assert.ok(fs.readdirSync(path.resolve('public/assets/pdfjs/cmaps')).length >= 100);
  assert.ok(fs.readdirSync(path.resolve('public/assets/pdfjs/standard_fonts')).length >= 10);
});

console.log('\n======================================================================');
console.log(`  WP-3.0 SECURITY SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================');
if (failed > 0) process.exit(1);
