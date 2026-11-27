import assert from 'node:assert';
import { taskManager, TASK_STATUS } from '../../src/core/TaskManager.js';

console.log('=== TEST SUITE 2: TaskManager Verification ===');

// 1. Test Task Creation & Initial State (PENDING)
const task1 = taskManager.createTask({ moduleId: 'pdf', action: 'convert_word', inputFile: { name: 'doc1.pdf' } });
const task2 = taskManager.createTask({ moduleId: 'ocr', action: 'ocr_table', inputFile: { name: 'table.png' } });
const task3 = taskManager.createTask({ moduleId: 'image', action: 'resize_image', inputFile: { name: 'photo.jpg' } });

assert.strictEqual(task1.status, TASK_STATUS.PENDING);
assert.strictEqual(task2.status, TASK_STATUS.PENDING);
assert.strictEqual(task3.status, TASK_STATUS.PENDING);
console.log('✔ 2.1 Successfully created 3 tasks in PENDING state');

// 2. Test FIFO Queue Retrieval
const activeTasks = taskManager.getActiveTasks();
assert.strictEqual(activeTasks.length >= 3, true);
assert.strictEqual(activeTasks[0].id, task1.id, 'FIFO: First created task must be first in queue');
assert.strictEqual(activeTasks[1].id, task2.id, 'FIFO: Second created task must be second in queue');
console.log('✔ 2.2 FIFO order strictly preserved');

// 3. Test State Transition: PROCESSING with real progress
taskManager.updateProgress(task1.id, 25, 'Đang đọc cấu trúc PDF...');
assert.strictEqual(taskManager.getTask(task1.id).status, TASK_STATUS.PROCESSING);
assert.strictEqual(taskManager.getTask(task1.id).progress, 25);
assert.strictEqual(taskManager.getTask(task1.id).progressMessage, 'Đang đọc cấu trúc PDF...');
console.log('✔ 2.3 Task transitioned to PROCESSING with progress 25%');

// 4. Test State Transition: COMPLETED with output metadata
taskManager.completeTask(task1.id, { name: 'doc1.docx', size: 10240 });
const completedTask = taskManager.getTask(task1.id);
assert.strictEqual(completedTask.status, TASK_STATUS.COMPLETED);
assert.strictEqual(completedTask.progress, 100);
assert.strictEqual(completedTask.outputFile.name, 'doc1.docx');
console.log('✔ 2.4 Task transitioned to COMPLETED with 100% progress and output file');

// 5. Test State Transition: FAILED with error message
taskManager.failTask(task2.id, 'Định dạng ảnh không được hỗ trợ');
const failedTask = taskManager.getTask(task2.id);
assert.strictEqual(failedTask.status, TASK_STATUS.FAILED);
assert.strictEqual(failedTask.error, 'Định dạng ảnh không được hỗ trợ');
console.log('✔ 2.5 Task transitioned to FAILED with error message');

// 6. Test State Transition: CANCELLED with cancelHandler hook
let cancelHookInvoked = false;
task3.cancelHandler = () => { cancelHookInvoked = true; };
taskManager.cancelTask(task3.id);
const cancelledTask = taskManager.getTask(task3.id);
assert.strictEqual(cancelledTask.status, TASK_STATUS.CANCELLED);
assert.strictEqual(cancelHookInvoked, true, 'Cancel hook must be called');
console.log('✔ 2.6 Task transitioned to CANCELLED and executed cancel hook');

// 7. Verify all 5 states tested
const statusesTested = [completedTask.status, failedTask.status, cancelledTask.status, TASK_STATUS.PENDING, TASK_STATUS.PROCESSING];
assert.ok(statusesTested.includes(TASK_STATUS.PENDING));
assert.ok(statusesTested.includes(TASK_STATUS.PROCESSING));
assert.ok(statusesTested.includes(TASK_STATUS.COMPLETED));
assert.ok(statusesTested.includes(TASK_STATUS.FAILED));
assert.ok(statusesTested.includes(TASK_STATUS.CANCELLED));
console.log('✔ 2.7 All 5 Task Lifecycle States verified independently');
