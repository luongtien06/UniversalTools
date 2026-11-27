import assert from 'node:assert';
import { downloadManager } from '../../src/core/DownloadManager.js';

console.log('=== TEST SUITE 6: DownloadManager Verification ===');

// 1. Test Safe File Naming
const safe1 = downloadManager.generateSafeFileName('Báo cáo tài chính.pdf', 'converted', 'docx');
assert.ok(safe1.endsWith('.docx'), 'Must end with .docx');
assert.ok(safe1.includes('converted'), 'Must include action name');
assert.ok(!safe1.includes(' '), 'Must not have spaces');
console.log(`✔ 6.1 Safe file name generated: ${safe1}`);

// 2. Test Sanitizing Dangerous Characters
const unsafeName = 'evil/..\\hack:*?"<>|file.txt';
const safe2 = downloadManager.generateSafeFileName(unsafeName, 'clean', '.txt');
assert.ok(!safe2.includes('/'));
assert.ok(!safe2.includes('\\'));
assert.ok(!safe2.includes('*'));
assert.ok(!safe2.includes('?'));
console.log(`✔ 6.2 Dangerous characters successfully sanitized: ${safe2}`);

// 3. Test Object URL Managed Registry & Safe Purging (Requirement 6C)
assert.ok(downloadManager.activeDownloadUrls instanceof Map, 'Registry must be a Map');
assert.strictEqual(downloadManager.cleanupRetentionMs, 60000, 'Retention window must be 60s for mobile prompts');

// Simulate adding URLs
const fakeUrl1 = 'blob:http://localhost/test-uuid-1';
const fakeUrl2 = 'blob:http://localhost/test-uuid-2';
const now = Date.now();

// URL 1 created 70 seconds ago (expired)
downloadManager.activeDownloadUrls.set(fakeUrl1, now - 70000);
// URL 2 created 10 seconds ago (active)
downloadManager.activeDownloadUrls.set(fakeUrl2, now - 10000);

assert.strictEqual(downloadManager.activeDownloadUrls.size, 2);
downloadManager.purgeExpiredUrls();

assert.strictEqual(downloadManager.activeDownloadUrls.has(fakeUrl1), false, 'Expired URL (>60s) must be purged');
assert.strictEqual(downloadManager.activeDownloadUrls.has(fakeUrl2), true, 'Active URL (<60s) must be kept alive');
console.log('✔ 6.3 Safe 60-second deferred revocation verified (Detail 6C fixed - no premature 1.5s failure)');

// Cleanup
downloadManager.revokeAll();
assert.strictEqual(downloadManager.activeDownloadUrls.size, 0);
console.log('✔ 6.4 revokeAll() purges all tracked download URLs');
