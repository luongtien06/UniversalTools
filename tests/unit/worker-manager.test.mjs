import assert from 'node:assert';
import { workerManager } from '../../src/core/WorkerManager.js';

console.log('=== TEST SUITE 3: WorkerManager Verification ===');

// 1. Test Conservative Concurrency Heuristics
const concurrency = workerManager.calculateConservativeConcurrency();
assert.ok(concurrency >= 1 && concurrency <= 2, 'Concurrency limit must be conservative (1 to 2)');
console.log(`✔ 3.1 Conservative concurrency calculated as: ${concurrency} worker(s)`);

// 2. Test Queue Management when workers are pending
assert.strictEqual(Array.isArray(workerManager.queue), true);
assert.strictEqual(workerManager.queue.length, 0);
console.log('✔ 3.2 Worker task queue initialized empty');

// 3. Test Worker Cleanup method (Requirement 6B)
// Create mock entry
const mockWorker = {
  terminated: false,
  onmessage: () => {},
  onerror: () => {},
  terminate() { this.terminated = true; }
};
const testTaskId = 'task_cleanup_test_001';
workerManager.activeWorkers.set(testTaskId, {
  worker: mockWorker,
  timeoutId: setTimeout(() => {}, 10000),
  reject: () => {},
  resolve: () => {}
});

assert.strictEqual(workerManager.activeWorkers.has(testTaskId), true);
workerManager.cleanupWorker(testTaskId);

assert.strictEqual(workerManager.activeWorkers.has(testTaskId), false, 'Task must be removed from active map');
assert.strictEqual(mockWorker.terminated, true, 'Worker terminate() must be invoked');
assert.strictEqual(mockWorker.onmessage, null, 'Event handler onmessage must be nullified for GC');
assert.strictEqual(mockWorker.onerror, null, 'Event handler onerror must be nullified for GC');
console.log('✔ 3.3 Worker termination explicitly nullifies listeners and references for GC (Detail 6B verified)');

// 4. Test TerminateTask function
const testTaskId2 = 'task_cleanup_test_002';
let rejectCalled = false;
workerManager.activeWorkers.set(testTaskId2, {
  worker: { terminate() {}, onmessage: null, onerror: null },
  timeoutId: setTimeout(() => {}, 10000),
  reject: () => { rejectCalled = true; },
  resolve: () => {}
});

const terminated = workerManager.terminateTask(testTaskId2, 'User requested cancel');
assert.strictEqual(terminated, true);
assert.strictEqual(rejectCalled, true);
console.log('✔ 3.4 terminateTask() correctly rejects with reason and purges active worker');
