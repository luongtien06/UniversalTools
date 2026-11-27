/**
 * Universal Tools - Minimal Workflow ExecutionContext (Gate 3A)
 * Composes existing M1 Core Services (TaskManager, ErrorHandler) without modifying them.
 * Provides monotonic generation tokens, cooperative cancellation, progress reporting,
 * and guaranteed resource disposal on completion, cancellation, or failure.
 */

import { taskManager } from '../../core/TaskManager.js';
import { errorHandler } from '../../core/ErrorHandler.js';

let globalGenerationCounter = 0;

export class ExecutionContext {
  /**
   * @param {Object} options
   * @param {string} options.moduleId
   * @param {string} options.action
   * @param {Object} [options.inputFile]
   * @param {Object} [options.taskOptions]
   * @param {Function} [options.onProgress]
   * @param {Function} [options.onCancel]
   */
  constructor({
    moduleId,
    action,
    inputFile = null,
    taskOptions = {},
    onProgress = null,
    onCancel = null
  }) {
    this.generationToken = ++globalGenerationCounter;
    this.cancelled = false;
    this.disposed = false;
    this.disposables = [];
    this.onProgress = typeof onProgress === 'function' ? onProgress : null;
    this.onCancelCallback = typeof onCancel === 'function' ? onCancel : null;

    this.task = taskManager.createTask({
      moduleId,
      action,
      inputFile,
      options: taskOptions
    });
    this.taskId = this.task.id;

    this.task.cancelHandler = () => {
      this.cancel();
    };
  }

  /**
   * Registers a cleanup callback or disposable resource (PDF doc, canvas, Object URL, etc.).
   * @param {Function|{ dispose?: Function, destroy?: Function, cleanup?: Function }} resource
   */
  trackResource(resource) {
    if (!resource) return;
    this.disposables.push(resource);
  }

  /**
   * Emits progress to TaskManager and optional caller callback unless cancelled.
   */
  reportProgress(percent, message) {
    if (this.cancelled) return;
    taskManager.updateProgress(this.taskId, percent, message);
    if (this.onProgress) {
      try {
        this.onProgress(percent, message);
      } catch {
        // Isolate UI callback errors
      }
    }
  }

  /**
   * Marks context cancelled and invokes optional cancel hook.
   */
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    if (this.onCancelCallback) {
      try {
        this.onCancelCallback();
      } catch {
        // Ignore cleanup errors during cancel
      }
    }
  }

  /**
   * Completes the underlying TaskManager task (only if not cancelled).
   */
  complete(outputMeta) {
    if (this.cancelled) return;
    taskManager.completeTask(this.taskId, outputMeta);
  }

  /**
   * Records failure or cancellation cleanly on TaskManager & ErrorHandler.
   */
  fail(error, contextLabel) {
    if (this.cancelled) {
      taskManager.cancelTask(this.taskId);
      return;
    }
    errorHandler.handle(error, contextLabel);
    taskManager.failTask(this.taskId, error?.message || 'Unknown error');
  }

  /**
   * Releases all tracked resources safely (idempotent).
   */
  async disposeAll() {
    if (this.disposed) return;
    this.disposed = true;

    while (this.disposables.length > 0) {
      const res = this.disposables.pop();
      try {
        if (typeof res === 'function') {
          await res();
        } else if (typeof res.destroy === 'function') {
          await res.destroy();
        } else if (typeof res.dispose === 'function') {
          await res.dispose();
        } else if (typeof res.cleanup === 'function') {
          await res.cleanup();
        }
      } catch {
        // Never allow disposal error to mask primary result/error
      }
    }
  }
}
