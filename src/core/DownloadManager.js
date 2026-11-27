/**
 * Universal Tools - Download Manager
 * Handles safe file downloads, naming conventions,
 * and robust deferred Object URL revocation.
 */

class DownloadManager {
  constructor() {
    this.activeDownloadUrls = new Map(); // url -> createdTimestamp
    this.cleanupRetentionMs = 60000; // 60 seconds safe window for mobile/slow prompts

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.revokeAll());
    }
  }

  /**
   * Generates a standardized, safe file name
   * Format: [originalName]_[action]_[timestamp].[ext]
   * @param {string} originalName
   * @param {string} action
   * @param {string} newExt
   * @returns {string}
   */
  generateSafeFileName(originalName, action, newExt) {
    const base = originalName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const timestamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const cleanExt = newExt.startsWith('.') ? newExt.slice(1) : newExt;
    return `${base}_${action}_${timestamp}.${cleanExt}`;
  }

  /**
   * Downloads a Blob or File directly to the user's device
   * Uses a safe deferred revocation strategy instead of an arbitrary 1.5s timeout
   * @param {Blob|File} blob
   * @param {string} filename
   * @returns {boolean}
   */
  downloadBlob(blob, filename) {
    if (!blob) {
      console.error('[DownloadManager] No blob provided for download');
      return false;
    }

    try {
      const url = URL.createObjectURL(blob);
      this.activeDownloadUrls.set(url, Date.now());

      const link = document.createElement('a');
      link.href = url;
      link.download = filename || 'download';
      link.style.display = 'none';

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Trigger automatic safe purging of old URLs
      this.purgeExpiredUrls();

      return true;
    } catch (err) {
      console.error('[DownloadManager] Download failed:', err);
      return false;
    }
  }

  /**
   * Purges object URLs older than retention window (60s)
   */
  purgeExpiredUrls() {
    const now = Date.now();
    for (const [url, timestamp] of this.activeDownloadUrls.entries()) {
      if (now - timestamp > this.cleanupRetentionMs) {
        URL.revokeObjectURL(url);
        this.activeDownloadUrls.delete(url);
      }
    }
  }

  /**
   * Explicitly revokes all tracked download URLs
   */
  revokeAll() {
    for (const url of this.activeDownloadUrls.keys()) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    this.activeDownloadUrls.clear();
  }
}

export const downloadManager = new DownloadManager();
