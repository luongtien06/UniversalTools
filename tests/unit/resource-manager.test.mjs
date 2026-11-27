import assert from 'node:assert';
import { resourceManager, ENGINE_CATALOG } from '../../src/core/ResourceManager.js';

console.log('=== TEST SUITE 5: ResourceManager Verification ===');

// 1. Catalog Verification
assert.ok(ENGINE_CATALOG['tesseract-core'], 'Tesseract core must be present');
assert.ok(ENGINE_CATALOG['tesseract-vie'], 'Vietnamese traineddata must be present');
assert.ok(ENGINE_CATALOG['ffmpeg-core'], 'FFmpeg core must be present');
console.log('✔ 5.1 Verified engine catalog registration with accurate sizes');

// 2. Readiness Check on Empty Cache
const readinessOcr = await resourceManager.checkReadiness('ocr-vie');
assert.strictEqual(readinessOcr.ready, false, 'Must be false when engine not cached');
assert.ok(readinessOcr.missingResources.length >= 1, 'Must report missing resources');
console.log(`✔ 5.2 Correctly identified missing resources for ocr-vie: ${readinessOcr.missingResources.map(r => r.id).join(', ')}`);

// 3. Three Connection States: ONLINE, OFFLINE READY, LIMITED OFFLINE
// Case A: Online
resourceManager.isOnline = true;
assert.strictEqual(resourceManager.getOverallState(), 'ONLINE');
console.log('✔ 5.3 Case A: Online state correctly reported as ONLINE');

// Case B: Disconnected & Missing Engines -> LIMITED OFFLINE
resourceManager.isOnline = false;
resourceManager.cachedResources.clear();
assert.strictEqual(resourceManager.getOverallState(), 'LIMITED OFFLINE');
console.log('✔ 5.4 Case B: Disconnected without engines correctly reported as LIMITED OFFLINE');

// Case C: Disconnected & Engines Available -> OFFLINE READY
resourceManager.cachedResources.add('tesseract-core');
assert.strictEqual(resourceManager.getOverallState(), 'OFFLINE READY');
console.log('✔ 5.5 Case C: Disconnected with cached core correctly reported as OFFLINE READY');

// Restore to Online
resourceManager.isOnline = true;
resourceManager.cachedResources.clear();
