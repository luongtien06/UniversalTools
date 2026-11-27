import assert from 'node:assert';
import { settingsManager } from '../../src/core/SettingsManager.js';

console.log('=== TEST SUITE 7: SettingsManager Verification ===');

// 1. Test Default Settings
assert.strictEqual(settingsManager.get('theme'), 'dark', 'Default theme must be dark');
assert.strictEqual(settingsManager.get('language'), 'vi', 'Default language must be vi');
console.log('✔ 7.1 Verified default settings: Dark Mode & Tiếng Việt');

// 2. Test Subscription & Notifications
let notifyKey = null;
let notifyVal = null;
const unsub = settingsManager.subscribe((key, val) => {
  notifyKey = key;
  notifyVal = val;
});

// 3. Test Theme Toggle
await settingsManager.set('theme', 'light');
assert.strictEqual(settingsManager.get('theme'), 'light');
assert.strictEqual(notifyKey, 'theme');
assert.strictEqual(notifyVal, 'light');
console.log('✔ 7.2 Theme changed to light and notified subscribers');

// 4. Test Language Toggle
await settingsManager.set('language', 'en');
assert.strictEqual(settingsManager.get('language'), 'en');
assert.strictEqual(notifyKey, 'language');
assert.strictEqual(notifyVal, 'en');
console.log('✔ 7.3 Language changed to English and notified subscribers');

// Restore to defaults
await settingsManager.set('theme', 'dark');
await settingsManager.set('language', 'vi');
unsub();
console.log('✔ 7.4 Settings restored to defaults');
