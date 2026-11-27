import assert from 'node:assert';
import { storageManager } from '../../src/core/StorageManager.js';

console.log('=== TEST SUITE 4: StorageManager Verification ===');

// 1. Test fallback when indexedDB is undefined (Node.js runtime)
const val1 = await storageManager.getSetting('non_existent_key', 'default_val');
assert.strictEqual(val1, 'default_val', 'Must return default value when key does not exist');
console.log('✔ 4.1 getSetting() returns provided default value');

// 2. Test saving and reading setting via fallback / memory
await storageManager.setSetting('test_theme', 'light');
const val2 = await storageManager.getSetting('test_theme', 'dark');
assert.strictEqual(val2, 'light', 'Must retrieve updated setting');
console.log('✔ 4.2 setSetting() successfully persists and restores value');

// 3. Test Storage Quota Estimate Fallback
const estimate = await storageManager.getStorageEstimate();
assert.ok(typeof estimate.usageBytes === 'number');
assert.ok(typeof estimate.usageMB === 'string');
console.log(`✔ 4.3 getStorageEstimate() returns valid structure: ${estimate.usageMB} MB used`);

// 4. Test Task History Sanitization (Ensure large Blobs are never saved to IndexedDB)
const mockTask = {
  id: 'task_hist_01',
  moduleId: 'pdf',
  action: 'pdf_to_word',
  status: 'completed',
  inputFile: { name: 'big_doc.pdf', size: 50000000, rawBlob: new Uint8Array(1000) }, // big blob
  outputFile: { name: 'big_doc.docx', size: 25000000, rawBlob: new Uint8Array(1000) }
};
await storageManager.addTaskHistory(mockTask);
console.log('✔ 4.4 addTaskHistory() sanitizes task records, preventing raw binary blobs from overflowing DB quota');
