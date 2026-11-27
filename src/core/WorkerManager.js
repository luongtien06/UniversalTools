/**
 * Universal Tools - Worker Manager
 * Manages Web Worker pool, conservative adaptive concurrency,
 * FIFO queueing, error handling, and safe worker lifecycle/memory termination.
 */

class WorkerManager {
  constructor() {
    this.activeWorkers = new Map(); // taskId -> { worker, timeoutId, reject, resolve }
    this.queue = []; // Array of { taskId, workerUrl, data, onProgress, timeoutMs, resolve, reject }
    this.maxConcurrency = this.calculateConservativeConcurrency();
    this.listeners = new Set();
  }

  /**
   * Determine safe concurrency limit based on conservative heuristics
   * @returns {number}
   */
  calculateConservativeConcurrency() {
    if (typeof navigator === 'undefined') return 1;

    // Detect mobile or low memory
    const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
    const cores = navigator.hardwareConcurrency || 2;
    const memory = navigator.deviceMemory || 4; // GB

    if (isMobile || memory <= 4 || cores <= 4) {
      return 1; // Strictly 1 heavy worker on mobile/low-end
    }

    return Math.min(2, Math.floor(cores / 2)); // Up to 2 on desktop
  }

  /**
   * Dispatches a task to run inside a Web Worker
   * @param {Object} options
   * @param {string} options.taskId
   * @param {string} options.workerUrl
   * @param {any} options.data
   * @param {function} [options.onProgress]
   * @param {number} [options.timeoutMs=300000] 5 minutes default
   * @returns {Promise<any>}
   */
  async runWorkerTask({ taskId, workerUrl, data, onProgress = null, timeoutMs = 300000 }) {
    return new Promise((resolve, reject) => {
      const queueItem = {
        taskId,
        workerUrl,
        data,
        onProgress,
        timeoutMs,
        resolve,
        reject
      };

      this.queue.push(queueItem);
      this.processNext();
    });
  }

  processNext() {
    if (this.activeWorkers.size >= this.maxConcurrency || this.queue.length === 0) {
      return;
    }

    const item = this.queue.shift();
    const { taskId, workerUrl, data, onProgress, timeoutMs, resolve, reject } = item;

    try {
      const worker = new Worker(workerUrl, { type: 'module' });

      // Setup timeout safeguard
      const timeoutId = setTimeout(() => {
        this.terminateTask(taskId, 'Tác vụ bị quá thời gian cho phép (Worker Timeout)');
        reject(new Error('Tác vụ bị quá thời gian cho phép (Worker Timeout)'));
      }, timeoutMs);

      this.activeWorkers.set(taskId, { worker, timeoutId, reject, resolve });

      worker.onmessage = (event) => {
        const msg = event.data;

        if (msg.type === 'progress') {
          if (typeof onProgress === 'function') {
            onProgress(msg.progress, msg.message);
          }
        } else if (msg.type === 'success') {
          this.cleanupWorker(taskId);
          resolve(msg.result);
          this.processNext(); // Process subsequent task in queue
        } else if (msg.type === 'error') {
          this.cleanupWorker(taskId);
          reject(new Error(msg.error || 'Lỗi không xác định trong Worker'));
          this.processNext();
        }
      };

      worker.onerror = (err) => {
        this.cleanupWorker(taskId);
        console.error('[WorkerManager] Worker uncaught error:', err);
        reject(new Error(err.message || 'Lỗi thực thi trong Web Worker'));
        this.processNext();
      };

      // Send initial data to worker
      worker.postMessage({ type: 'start', taskId, data });
    } catch (err) {
      this.cleanupWorker(taskId);
      reject(err);
      this.processNext();
    }
  }

  /**
   * Cleans up Worker instance thoroughly:
   * Strips event listeners and terminates to ensure GC can reclaim thread memory
   * @param {string} taskId
   */
  cleanupWorker(taskId) {
    const entry = this.activeWorkers.get(taskId);
    if (entry) {
      clearTimeout(entry.timeoutId);
      if (entry.worker) {
        entry.worker.onmessage = null;
        entry.worker.onerror = null;
        try {
          entry.worker.terminate();
        } catch (e) {
          console.warn('[WorkerManager] Terminate warning:', e);
        }
        entry.worker = null;
      }
      this.activeWorkers.delete(taskId);
    }
  }

  terminateTask(taskId, reason = 'Bị hủy bởi người dùng') {
    const entry = this.activeWorkers.get(taskId);
    if (entry) {
      const reject = entry.reject;
      this.cleanupWorker(taskId);
      if (typeof reject === 'function') {
        reject(new Error(reason));
      }
      this.processNext();
      return true;
    }

    // Also remove from pending queue if queued
    const queueIdx = this.queue.findIndex((item) => item.taskId === taskId);
    if (queueIdx !== -1) {
      const [item] = this.queue.splice(queueIdx, 1);
      item.reject(new Error(reason));
      return true;
    }

    return false;
  }
}

export const workerManager = new WorkerManager();
