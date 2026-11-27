/**
 * Universal Tools - Comprehensive Test Suite Runner
 * Runs verification across all 8 Core Services + Integration scenarios
 */

console.log('======================================================================');
console.log('  UNIVERSAL TOOLS - CORE SERVICES & INTEGRATION COMPREHENSIVE SUITE   ');
console.log('======================================================================\n');

const suites = [
  { name: 'FileManager & Magic Bytes', path: './unit/file-manager.test.mjs' },
  { name: 'TaskManager & Lifecycle', path: './unit/task-manager.test.mjs' },
  { name: 'WorkerManager & Concurrency', path: './unit/worker-manager.test.mjs' },
  { name: 'StorageManager & Persistence', path: './unit/storage-manager.test.mjs' },
  { name: 'ResourceManager & Offline States', path: './unit/resource-manager.test.mjs' },
  { name: 'DownloadManager & URL Retention', path: './unit/download-manager.test.mjs' },
  { name: 'SettingsManager & Defaults', path: './unit/settings-manager.test.mjs' },
  { name: 'ErrorHandler & Path Sanitization', path: './unit/error-handler.test.mjs' },
  { name: 'Worker Integration & FIFO Queueing', path: './integration/worker-integration.test.mjs' },
  { name: 'WP-2.1 PDF Engine & Viewer Foundation', path: './wp21-pdf-engine-suite.mjs' }
];

let passed = 0;

for (const suite of suites) {
  try {
    await import(suite.path);
    console.log(`\n----------------------------------------------------------------------`);
    passed++;
  } catch (err) {
    console.error(`\n❌ SUITE FAILED [${suite.name}]:`, err);
    process.exit(1);
  }
}

console.log('\n======================================================================');
console.log(`  ALL ${passed}/${suites.length} COMPREHENSIVE TEST SUITES PASSED SUCCESSFULLY (100% PASS)`);
console.log('======================================================================\n');
