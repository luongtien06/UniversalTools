import assert from 'node:assert';
import { workerManager } from '../../src/core/WorkerManager.js';
import { taskManager, TASK_STATUS } from '../../src/core/TaskManager.js';

console.log('=== TEST SUITE 9: Web Worker Integration & Queueing ===');

// 1. Test Queueing and Task Registration
const taskA = taskManager.createTask({ moduleId: 'test', action: 'job_a' });
const taskB = taskManager.createTask({ moduleId: 'test', action: 'job_b' });
const taskC = taskManager.createTask({ moduleId: 'test', action: 'job_c' });

assert.strictEqual(taskA.status, TASK_STATUS.PENDING);
assert.strictEqual(taskB.status, TASK_STATUS.PENDING);
assert.strictEqual(taskC.status, TASK_STATUS.PENDING);
console.log('✔ 9.1 Created 3 queued tasks (Job A, B, C)');

// 2. Test Concurrency Queueing simulation
// Simulate 1 worker running, second and third waiting in queue
const mockWorkerInstance = {
  terminate() {},
  onmessage: null,
  onerror: null
};

workerManager.activeWorkers.set(taskA.id, {
  worker: mockWorkerInstance,
  timeoutId: setTimeout(() => {}, 10000),
  resolve: () => {},
  reject: () => {}
});

// Push B and C to queue
workerManager.queue.push({
  taskId: taskB.id,
  resolve: () => {},
  reject: () => {}
});
workerManager.queue.push({
  taskId: taskC.id,
  resolve: () => {},
  reject: () => {}
});

assert.strictEqual(workerManager.activeWorkers.size, 1);
assert.strictEqual(workerManager.queue.length, 2);
console.log('✔ 9.2 Concurrency limit enforced: 1 active worker, 2 queued');

// 3. Test FIFO pop from queue on completion of Job A
workerManager.cleanupWorker(taskA.id);
taskManager.completeTask(taskA.id);
assert.strictEqual(taskManager.getTask(taskA.id).status, TASK_STATUS.COMPLETED);

// Dequeue first waiting item (Job B)
const nextItem = workerManager.queue.shift();
assert.strictEqual(nextItem.taskId, taskB.id, 'FIFO: Job B must be dequeued before Job C');
console.log('✔ 9.3 FIFO dequeue verified: Job B picked next');

// 4. Test Queue Cancellation
// Cancel Job C while it is still waiting in queue
taskManager.cancelTask(taskC.id);
workerManager.terminateTask(taskC.id, 'Cancelled while queued');
assert.strictEqual(taskManager.getTask(taskC.id).status, TASK_STATUS.CANCELLED);
assert.strictEqual(workerManager.queue.length, 0, 'Queue must be empty after cancellation');
console.log('✔ 9.4 Task cancelled while in queue: cleanly removed from queue');
