/**
 * Universal Tools - Main Application Entry Point
 */

import { bootstrap } from './app/bootstrap.js';
import { App } from './app/App.js';

async function start() {
  try {
    await bootstrap();
    const app = new App();
    app.init();
  } catch (err) {
    console.error('[Main] Critical initialization error:', err);
    const root = document.getElementById('app-root');
    if (root) {
      root.innerHTML = `
        <div style="padding: 2rem; color: #ef4444; font-family: sans-serif; text-align: center;">
          <h2>Lỗi khởi tạo ứng dụng</h2>
          <p>${err.message}</p>
        </div>
      `;
    }
  }
}

// Start application when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start);
} else {
  start();
}
