/**
 * Universal Tools - File Manager
 * Handles file ingestion, Magic Bytes validation, metadata extraction,
 * and safe Object URL lifecycle management.
 */

import { validateFileSignature } from '../utils/magicBytes.js';

class FileManager {
  constructor() {
    this.files = new Map(); // id -> ManagedFile
    this.listeners = new Set();
  }

  /**
   * Registers a file into the manager after validation
   * @param {File|Blob} file
   * @param {string} [customName]
   * @returns {Promise<ManagedFile>}
   */
  async addFile(file, customName = null) {
    const id = `file_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const name = customName || file.name || `file_${Date.now()}`;
    const size = file.size;
    const type = file.type || 'application/octet-stream';
    const lastModified = file.lastModified || Date.now();

    // Verify magic bytes
    const signatureCheck = await validateFileSignature(file);

    // Create safe Object URL
    const objectUrl = URL.createObjectURL(file);

    const managedFile = {
      id,
      name,
      size,
      type,
      detectedType: signatureCheck.detectedType,
      signatureValid: signatureCheck.valid,
      warning: signatureCheck.reason || null,
      lastModified,
      source: file,
      objectUrl,
      createdAt: Date.now()
    };

    this.files.set(id, managedFile);
    this.notify('fileAdded', managedFile);
    return managedFile;
  }

  getFile(id) {
    return this.files.get(id) || null;
  }

  getAllFiles() {
    return Array.from(this.files.values());
  }

  removeFile(id) {
    const file = this.files.get(id);
    if (file) {
      if (file.objectUrl) {
        URL.revokeObjectURL(file.objectUrl);
      }
      this.files.delete(id);
      this.notify('fileRemoved', { id });
      return true;
    }
    return false;
  }

  clearAllFiles() {
    for (const file of this.files.values()) {
      if (file.objectUrl) {
        URL.revokeObjectURL(file.objectUrl);
      }
    }
    this.files.clear();
    this.notify('filesCleared');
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
        console.error('[FileManager] Notification error:', err);
      }
    }
  }
}

export const fileManager = new FileManager();
