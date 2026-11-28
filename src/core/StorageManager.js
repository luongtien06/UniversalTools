/**
 * Universal Tools - Storage Manager
 * Uses IndexedDB (via idb) for settings, metadata, and task history.
 * Manages browser storage quotas and requests persistent storage.
 */

import { openDB } from 'idb';

const DB_NAME = 'UniversalToolsDB';
const DB_VERSION = 1;

class StorageManager {
  constructor() {
    this.db = null;
    this.initPromise = null;
    this.memoryFallback = new Map(); // In-memory fallback for non-browser/test runtimes
  }

  async init() {
    if (this.db) return this.db;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      // Check if running in browser environment with indexedDB support
      if (typeof indexedDB === 'undefined') {
        return null;
      }
      try {
        this.db = await openDB(DB_NAME, DB_VERSION, {
          upgrade(db) {
            // Settings store
            if (!db.objectStoreNames.contains('settings')) {
              db.createObjectStore('settings', { keyPath: 'key' });
            }
            // Task history store (only stores metadata, NOT large raw blobs)
            if (!db.objectStoreNames.contains('task_history')) {
              const historyStore = db.createObjectStore('task_history', { keyPath: 'id' });
              historyStore.createIndex('createdAt', 'createdAt');
            }
            // Engine metadata store
            if (!db.objectStoreNames.contains('engine_metadata')) {
              db.createObjectStore('engine_metadata', { keyPath: 'id' });
            }
          }
        });

        // Attempt persistent storage if available
        this.requestPersistence();
        return this.db;
      } catch (err) {
        console.warn('[StorageManager] IndexedDB init fallback warning:', err);
        return null;
      }
    })();

    return this.initPromise;
  }

  async getSetting(key, defaultValue = null) {
    await this.init();
    if (!this.db) {
      if (this.memoryFallback.has(key)) {
        return this.memoryFallback.get(key);
      }
      try {
        if (typeof localStorage !== 'undefined') {
          const item = localStorage.getItem(`ut_setting_${key}`);
          return item !== null ? JSON.parse(item) : defaultValue;
        }
      } catch {}
      return defaultValue;
    }
    try {
      const record = await this.db.get('settings', key);
      return record !== undefined ? record.value : defaultValue;
    } catch {
      return defaultValue;
    }
  }

  async setSetting(key, value) {
    await this.init();
    this.memoryFallback.set(key, value);

    if (!this.db) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(`ut_setting_${key}`, JSON.stringify(value));
        }
      } catch {}
      return;
    }
    try {
      await this.db.put('settings', { key, value, updatedAt: Date.now() });
    } catch (err) {
      console.warn('[StorageManager] Error setting key:', key, err);
    }
  }

  async addTaskHistory(task) {
    await this.init();
    if (!this.db) return;

    // Sanitize task data: do NOT store raw Blob or File to avoid quota overflow
    const safeRecord = {
      id: task.id,
      moduleId: task.moduleId,
      action: task.action,
      status: task.status,
      inputFileName: task.inputFile?.name || 'unknown',
      inputFileSize: task.inputFile?.size || 0,
      outputFileName: task.outputFile?.name || null,
      outputFileSize: task.outputFile?.size || 0,
      createdAt: task.createdAt || Date.now(),
      completedAt: task.completedAt || Date.now(),
      error: task.error || null
    };

    try {
      await this.db.put('task_history', safeRecord);
    } catch (err) {
      console.warn('[StorageManager] Error adding task history:', err);
    }
  }

  async getTaskHistory(limit = 50) {
    await this.init();
    if (!this.db) return [];
    try {
      const all = await this.db.getAllFromIndex('task_history', 'createdAt');
      return all.reverse().slice(0, limit);
    } catch {
      return [];
    }
  }

  async clearTaskHistory() {
    await this.init();
    if (!this.db) return;
    try {
      await this.db.clear('task_history');
    } catch (err) {
      console.warn('[StorageManager] Error clearing task history:', err);
    }
  }

  async getEngineMetadata(id) {
    await this.init();
    if (!this.db) return null;
    try {
      return await this.db.get('engine_metadata', id);
    } catch {
      return null;
    }
  }

  async setEngineMetadata(id, data) {
    await this.init();
    if (!this.db) return;
    try {
      await this.db.put('engine_metadata', { id, ...data, updatedAt: Date.now() });
    } catch (err) {
      console.warn('[StorageManager] Error saving engine metadata:', err);
    }
  }

  async requestPersistence() {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      try {
        const isPersisted = await navigator.storage.persist();
        console.log('[StorageManager] Storage persistence granted:', isPersisted);
        return isPersisted;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Returns browser storage usage and quota estimates via the Storage API.
   * In non-browser runtimes (e.g. Node.js) or environments where
   * navigator.storage.estimate is unavailable or rejects, returns a
   * deterministic fallback with `quotaMB: 'N/A'` and `supported: false`
   * so callers can distinguish unavailable measurements from real readings.
   */
  async getStorageEstimate() {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.estimate === 'function'
    ) {
      try {
        const estimate = await navigator.storage.estimate();
        const usageBytes =
          typeof estimate?.usage === 'number' && Number.isFinite(estimate.usage) && estimate.usage >= 0
            ? estimate.usage
            : 0;
        const quotaBytes =
          typeof estimate?.quota === 'number' && Number.isFinite(estimate.quota) && estimate.quota >= 0
            ? estimate.quota
            : 0;
        return {
          usageBytes,
          quotaBytes,
          usageMB: (usageBytes / (1024 * 1024)).toFixed(1),
          quotaMB: (quotaBytes / (1024 * 1024)).toFixed(1),
          percent: quotaBytes > 0 ? Math.round((usageBytes / quotaBytes) * 100) : 0,
          supported: true
        };
      } catch (err) {
        console.warn('[StorageManager] Could not get estimate:', err);
      }
    }
    return {
      usageBytes: 0,
      quotaBytes: 0,
      usageMB: '0',
      quotaMB: 'N/A',
      percent: 0,
      supported: false
    };
  }
}

export const storageManager = new StorageManager();
