/**
 * Universal Tools - Task Manager
 * Manages unified task lifecycle, FIFO queue, and real progress events.
 */

import { storageManager } from './StorageManager.js';

export const TASK_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
};

class TaskManager {
  constructor() {
    this.tasks = new Map(); // taskId -> Task
    this.listeners = new Set();
  }

  /**
   * Creates and registers a new task
   * @param {Object} options
   * @param {string} options.moduleId 'pdf' | 'ocr' | 'document' | 'image' | 'video' | 'test'
   * @param {string} options.action
   * @param {Object} [options.inputFile]
   * @param {Object} [options.options]
   * @returns {Object} task
   */
  createTask({ moduleId, action, inputFile = null, options = {} }) {
    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const task = {
      id,
      moduleId,
      action,
      status: TASK_STATUS.PENDING,
      progress: 0,
      progressMessage: 'Đang xếp hàng (Queued)...',
      inputFile,
      outputFile: null,
      options,
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      error: null,
      cancellable: true,
      cancelHandler: null
    };

    this.tasks.set(id, task);
    this.notify('taskCreated', task);
    return task;
  }

  getTask(id) {
    return this.tasks.get(id) || null;
  }

  getAllTasks() {
    return Array.from(this.tasks.values());
  }

  getActiveTasks() {
    return Array.from(this.tasks.values()).filter(
      (t) => t.status === TASK_STATUS.PENDING || t.status === TASK_STATUS.PROCESSING
    );
  }

  updateProgress(id, progress, message = '') {
    const task = this.tasks.get(id);
    if (!task) return;

    task.progress = progress;
    if (message) task.progressMessage = message;
    if (task.status === TASK_STATUS.PENDING) {
      task.status = TASK_STATUS.PROCESSING;
      task.startedAt = Date.now();
    }

    this.notify('taskProgress', task);
  }

  completeTask(id, outputFile = null) {
    const task = this.tasks.get(id);
    if (!task) return;

    task.status = TASK_STATUS.COMPLETED;
    task.progress = 100;
    task.progressMessage = 'Hoàn thành';
    task.completedAt = Date.now();
    task.outputFile = outputFile;

    // Persist to IndexedDB history
    storageManager.addTaskHistory(task);

    this.notify('taskCompleted', task);
  }

  failTask(id, errorMessage) {
    const task = this.tasks.get(id);
    if (!task) return;

    task.status = TASK_STATUS.FAILED;
    task.progressMessage = 'Thất bại';
    task.error = errorMessage;
    task.completedAt = Date.now();

    storageManager.addTaskHistory(task);
    this.notify('taskFailed', task);
  }

  cancelTask(id) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.status === TASK_STATUS.PENDING || task.status === TASK_STATUS.PROCESSING) {
      task.status = TASK_STATUS.CANCELLED;
      task.progressMessage = 'Đã hủy';
      task.completedAt = Date.now();

      if (typeof task.cancelHandler === 'function') {
        try {
          task.cancelHandler();
        } catch (err) {
          console.warn('[TaskManager] Cancel handler error:', err);
        }
      }

      this.notify('taskCancelled', task);
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(event, data) {
    for (const listener of this.listeners) {
      try {
        listener(event, data);
      } catch (err) {
        console.error('[TaskManager] Notification error:', err);
      }
    }
  }
}

export const taskManager = new TaskManager();
