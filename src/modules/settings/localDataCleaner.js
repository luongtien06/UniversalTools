/**
 * Universal Tools - Safe Application-Managed Local Data Cleaner (WP-3.0 C3)
 *
 * Strictly scoped to Universal Tools application-managed storage:
 *  DELETES:
 *   - Active task cancellation (safely cancels running tasks before cleanup)
 *   - Session files & temporary Object URLs (FileManager + DownloadManager)
 *   - IndexedDB task_history & engine_metadata stores, and resets settings to defaults
 *   - localStorage keys strictly prefixed with "ut_setting_"
 *   - CacheStorage buckets strictly prefixed with "universal-tools-" (shell + OCR engines)
 *  PRESERVES:
 *   - User's original files on their local device/filesystem
 *   - Other websites' browser storage and browser-managed data outside app control
 */

import { taskManager } from '../../core/TaskManager.js';
import { fileManager } from '../../core/FileManager.js';
import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager } from '../../shared/export/mobileExportManager.js';
import { storageManager } from '../../core/StorageManager.js';
import { resourceManager } from '../../core/ResourceManager.js';
import { settingsManager } from '../../core/SettingsManager.js';

const APP_CACHE_PREFIX = 'universal-tools-';
const APP_LOCALSTORAGE_PREFIX = 'ut_setting_';

export async function clearAllLocalApplicationData(deps = {}) {
  const taskMgr = deps.taskManager || taskManager;
  const fileMgr = deps.fileManager || fileManager;
  const dlMgr = deps.downloadManager || downloadManager;
  const exportMgr = deps.mobileExportManager || mobileExportManager;
  const storageMgr = deps.storageManager || storageManager;
  const resMgr = deps.resourceManager || resourceManager;
  const settingsMgr = deps.settingsManager || settingsManager;
  const cachesApi = deps.cachesApi !== undefined ? deps.cachesApi : (typeof caches !== 'undefined' ? caches : null);
  const localStorageApi = deps.localStorageApi !== undefined
    ? deps.localStorageApi
    : (typeof localStorage !== 'undefined' ? localStorage : null);

  const summary = {
    cancelledTasks: 0,
    clearedSessionFiles: 0,
    clearedHistory: false,
    clearedEngineMetadata: false,
    clearedLocalStorageKeys: [],
    clearedCaches: [],
    settingsResetToDefaults: false,
    requiresOcrRedownload: false,
    errors: []
  };

  // 1. Safely cancel active tasks before clearing owned resources
  try {
    const activeTasks = taskMgr.getActiveTasks ? taskMgr.getActiveTasks() : [];
    for (const task of activeTasks) {
      taskMgr.cancelTask?.(task.id);
      summary.cancelledTasks += 1;
    }
  } catch (err) {
    summary.errors.push(`Task cancellation warning: ${err?.message || err}`);
  }

  // 2. Clear temporary session files & revoke managed Object URLs
  try {
    const currentFiles = fileMgr.getAllFiles ? fileMgr.getAllFiles() : [];
    summary.clearedSessionFiles = currentFiles.length;
    fileMgr.clearAllFiles?.();
    dlMgr.revokeAll?.();
    exportMgr.dismissExportSheet?.();
    exportMgr.revokeAll?.();
  } catch (err) {
    summary.errors.push(`Session cleanup warning: ${err?.message || err}`);
  }

  // 3. Clear IndexedDB task_history and engine_metadata stores
  try {
    await storageMgr.init?.();
    await storageMgr.clearTaskHistory?.();
    summary.clearedHistory = true;
    if (storageMgr.db && storageMgr.db.objectStoreNames?.contains?.('engine_metadata')) {
      await storageMgr.db.clear('engine_metadata');
      summary.clearedEngineMetadata = true;
    }
    if (storageMgr.db && storageMgr.db.objectStoreNames?.contains?.('settings')) {
      await storageMgr.db.clear('settings');
    }
    storageMgr.memoryFallback?.clear?.();
  } catch (err) {
    summary.errors.push(`IndexedDB cleanup warning: ${err?.message || err}`);
  }

  // 4. Clear only app-owned localStorage keys (ut_setting_*)
  if (localStorageApi) {
    try {
      const keysToRemove = [];
      for (let i = 0; i < localStorageApi.length; i++) {
        const key = localStorageApi.key(i);
        if (key && key.startsWith(APP_LOCALSTORAGE_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      for (const k of keysToRemove) {
        localStorageApi.removeItem(k);
        summary.clearedLocalStorageKeys.push(k);
      }
    } catch (err) {
      summary.errors.push(`localStorage cleanup warning: ${err?.message || err}`);
    }
  }

  // 5. Clear only app-owned CacheStorage buckets (universal-tools-*)
  if (cachesApi) {
    try {
      const cacheNames = await cachesApi.keys();
      for (const name of cacheNames) {
        if (name.startsWith(APP_CACHE_PREFIX)) {
          const deleted = await cachesApi.delete(name);
          if (deleted) {
            summary.clearedCaches.push(name);
            if (name.includes('engines')) {
              summary.requiresOcrRedownload = true;
            }
          }
        }
      }
      await resMgr.scanCache?.(cachesApi);
    } catch (err) {
      summary.errors.push(`CacheStorage cleanup warning: ${err?.message || err}`);
    }
  }

  // 6. Restore safe default settings so app can continue/restart cleanly
  try {
    await settingsMgr.set?.('theme', 'dark');
    await settingsMgr.set?.('language', 'vi');
    summary.settingsResetToDefaults = true;
  } catch (err) {
    summary.errors.push(`Settings reset warning: ${err?.message || err}`);
  }

  return summary;
}
