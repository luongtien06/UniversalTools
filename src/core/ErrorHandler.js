/**
 * Universal Tools - Centralized Error Handler
 * Classifies errors, prevents sensitive stack trace exposure to end-users,
 * and emits notifications for the UI Toast container.
 */

export const ERROR_SEVERITY = {
  INFO: 'info',
  WARNING: 'warning',
  ERROR: 'error',
  CRITICAL: 'critical'
};

class ErrorHandler {
  constructor() {
    this.logs = [];
    this.listeners = new Set();
  }

  handle(error, context = '') {
    const errorObj = error instanceof Error ? error : new Error(String(error));
    const timestamp = Date.now();

    const record = {
      message: errorObj.message || 'Lỗi không xác định',
      context,
      timestamp,
      stack: errorObj.stack || null
    };

    this.logs.push(record);
    if (this.logs.length > 50) this.logs.shift();

    console.error(`[ErrorHandler][${context || 'General'}]`, errorObj.message);

    // Provide sanitized message for UI
    const userFriendlyMessage = this.sanitizeMessage(errorObj.message);
    this.notify({
      severity: ERROR_SEVERITY.ERROR,
      message: userFriendlyMessage,
      context
    });
  }

  sanitizeMessage(msg) {
    if (!msg) return 'Đã xảy ra lỗi không xác định. Vui lòng thử lại.';
    // Remove local file paths if any leaked into error string
    const sanitized = msg.replace(/[A-Za-z]:\\[^:\n]+/g, '[File]');
    return sanitized;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(eventData) {
    for (const listener of this.listeners) {
      try {
        listener(eventData);
      } catch (err) {
        console.error('[ErrorHandler] Listener error:', err);
      }
    }
  }
}

export const errorHandler = new ErrorHandler();
