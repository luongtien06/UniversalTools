import assert from 'node:assert';
import { errorHandler, ERROR_SEVERITY } from '../../src/core/ErrorHandler.js';

console.log('=== TEST SUITE 8: ErrorHandler Verification ===');

let receivedToast = null;
const unsub = errorHandler.subscribe((event) => {
  receivedToast = event;
});

// 1. Test Path Sanitization
const rawError = new Error('Failed to read C:\\Users\\Asus\\Desktop\\SecretVault\\document.pdf: access denied');
errorHandler.handle(rawError, 'PDF Parser');

assert.ok(receivedToast, 'Subscriber must receive error event');
assert.strictEqual(receivedToast.severity, ERROR_SEVERITY.ERROR);
assert.ok(!receivedToast.message.includes('C:\\Users'), 'Sensitive local user path must be stripped');
assert.ok(receivedToast.message.includes('[File]'), 'Path replaced by [File] placeholder');
console.log('✔ 8.1 Sensitive filesystem path cleanly sanitized');

// 2. Test String/Unknown Error Normalization
errorHandler.handle('Lỗi mạng ngắt quãng', 'Network Layer');
assert.strictEqual(receivedToast.message, 'Lỗi mạng ngắt quãng');
console.log('✔ 8.2 Plain string error normalized into error event');

// 3. Test Unknown/Empty Error fallback
const sanitizedFallback = errorHandler.sanitizeMessage('');
assert.ok(sanitizedFallback.includes('Đã xảy ra lỗi không xác định'));
console.log('✔ 8.3 Empty/unknown error provides user-friendly fallback');

unsub();
