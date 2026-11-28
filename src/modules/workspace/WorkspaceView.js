/**
 * Universal Tools - Unified Workspace & Settings View (WP-UI-01 Gate B)
 * Consolidates My Workspace, Preferences (Theme, Language, Storage, Clear Local Data),
 * and Application Information into one coherent destination (#/workspace).
 * Removes development-only Web Worker test harness button from production UI.
 */

import { t } from '../../i18n/index.js';
import { fileManager } from '../../core/FileManager.js';
import { taskManager } from '../../core/TaskManager.js';
import { workerManager } from '../../core/WorkerManager.js';
import { storageManager } from '../../core/StorageManager.js';
import { settingsManager } from '../../core/SettingsManager.js';
import { resourceManager, ENGINE_CATALOG } from '../../core/ResourceManager.js';
import { downloadManager } from '../../core/DownloadManager.js';
import { mobileExportManager } from '../../shared/export/mobileExportManager.js';
import { showToast } from '../../components/Toast.js';
import { clearAllLocalApplicationData } from '../settings/localDataCleaner.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStatusBadgeClass(status) {
  if (status === 'completed') return 'badge-success';
  if (status === 'processing') return 'badge-primary';
  if (status === 'failed') return 'badge-danger';
  return 'badge-warning';
}

export async function renderWorkspace() {
  const files = fileManager.getAllFiles();
  const tasks = taskManager.getAllTasks();
  const history = await storageManager.getTaskHistory(10);
  const estimate = await storageManager.getStorageEstimate();
  const cachedEngines = resourceManager.getCachedResourcesList();
  const currentTheme = settingsManager.get('theme');
  const currentLang = settingsManager.get('language');
  const quotaDisplay = estimate.quotaMB !== 'N/A'
    ? `${estimate.quotaMB} MB`
    : t('settings.storageUnlimited');

  return `
    <div class="page-container workspace-page" id="workspace-root">
      <header class="page-header">
        <div>
          <h1 class="page-title">${t('workspace.title')}</h1>
          <p class="page-subtitle">${t('workspace.desc')}</p>
        </div>
        <div class="page-header-actions">
          <button type="button" class="btn btn-secondary" id="btn-clear-temp">
            ${t('workspace.clearTemp')}
          </button>
        </div>
      </header>

      <!-- Section 1: My Workspace -->
      <section class="workspace-section" id="workspace-my-workspace" aria-labelledby="heading-my-workspace">
        <div class="section-heading-row">
          <h2 class="section-title" id="heading-my-workspace">${t('workspace.sectionMyWorkspace')}</h2>
        </div>

        <!-- Storage Summary -->
        <div class="card card-flat workspace-storage-banner">
          <div>
            <div class="meta-label">${t('workspace.storageBannerTitle')}</div>
            <div class="storage-summary-value">
              ${t('workspace.storageUsedSummary', { used: estimate.usageMB })}
              <span class="storage-quota-note">(${t('workspace.storageQuotaLabel', { quota: quotaDisplay })})</span>
            </div>
          </div>
          <button type="button" class="btn btn-secondary" id="btn-request-persist">
            ${t('workspace.checkPersistenceBtn')}
          </button>
        </div>

        <!-- Session Files -->
        <div class="card card-flat">
          <div class="card-header-row">
            <h3 class="card-heading">${t('workspace.filesTitle')} (${files.length})</h3>
            ${files.length > 0 ? `<button type="button" class="btn btn-tertiary btn-sm" id="btn-clear-all-files">${t('workspace.clearAllFiles')}</button>` : ''}
          </div>

          ${files.length === 0 ? `
            <p class="empty-state-text">${t('workspace.noFiles')}</p>
          ` : `
            <div class="data-table-wrapper">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>${t('workspace.colFileName')}</th>
                    <th>${t('workspace.colSize')}</th>
                    <th>${t('workspace.colFormat')}</th>
                    <th>${t('workspace.colSignature')}</th>
                    <th>${t('workspace.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  ${files.map((f) => `
                    <tr>
                      <td class="cell-primary">${escapeHtml(f.name)}</td>
                      <td>${(f.size / 1024).toFixed(1)} KB</td>
                      <td><code class="mono-text">${escapeHtml(f.detectedType)}</code></td>
                      <td>
                        <span class="status-badge ${f.signatureValid ? 'badge-success' : 'badge-danger'}">
                          ${f.signatureValid ? t('workspace.sigValid') : t('workspace.sigMismatch')}
                        </span>
                      </td>
                      <td>
                        <button type="button" class="btn btn-outline btn-sm btn-remove-file" data-id="${escapeHtml(f.id)}">
                          ${t('actions.delete')}
                        </button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>

        <!-- Task Queue -->
        <div class="card card-flat">
          <div class="card-header-row">
            <h3 class="card-heading">${t('workspace.queueTitle')} (${tasks.length})</h3>
          </div>
          ${tasks.length === 0 ? `
            <p class="empty-state-text">${t('workspace.noTasks')}</p>
          ` : `
            <div class="data-table-wrapper">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>${t('workspace.colTaskId')}</th>
                    <th>${t('workspace.colModule')}</th>
                    <th>${t('workspace.colAction')}</th>
                    <th>${t('workspace.colStatus')}</th>
                    <th>${t('workspace.colProgress')}</th>
                    <th>${t('workspace.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  ${tasks.map((task) => `
                    <tr>
                      <td><code class="mono-text">${escapeHtml(task.id)}</code></td>
                      <td>${escapeHtml(task.moduleId)}</td>
                      <td>${escapeHtml(task.action)}</td>
                      <td>
                        <span class="status-badge ${getStatusBadgeClass(task.status)}">
                          ${escapeHtml(task.status.toUpperCase())}
                        </span>
                      </td>
                      <td>
                        <div class="inline-progress">
                          <div class="inline-progress-track">
                            <div class="inline-progress-fill" style="width: ${Number(task.progress) || 0}%;"></div>
                          </div>
                          <span class="mono-text">${Number(task.progress) || 0}%</span>
                        </div>
                        ${task.progressMessage ? `<div class="muted-caption">${escapeHtml(task.progressMessage)}</div>` : ''}
                      </td>
                      <td>
                        ${(task.status === 'pending' || task.status === 'processing') ? `
                          <button type="button" class="btn btn-danger-outline btn-sm btn-cancel-task" data-id="${escapeHtml(task.id)}">${t('actions.cancel')}</button>
                        ` : task.outputFile ? `
                          <button type="button" class="btn btn-primary btn-sm btn-download-task" data-id="${escapeHtml(task.id)}">${t('actions.download')}</button>
                        ` : `<span class="muted-caption">—</span>`}
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>

        <!-- Engine Resources -->
        <div class="card card-flat">
          <div class="card-header-row">
            <h3 class="card-heading">${t('workspace.resourceTitle')}</h3>
            <button type="button" class="btn btn-tertiary btn-sm" id="btn-clear-engine-cache">${t('workspace.clearEngineCache')}</button>
          </div>
          <p class="card-subdesc">${t('workspace.engineCacheDesc')}</p>
          <div class="resource-grid">
            ${Object.values(ENGINE_CATALOG).map((eng) => {
              const isCached = cachedEngines.some((c) => c.id === eng.id);
              return `
                <div class="resource-item">
                  <div class="resource-item-top">
                    <span class="resource-name">${escapeHtml(eng.name)}</span>
                    <span class="status-badge ${isCached ? 'badge-success' : 'badge-neutral'}">
                      ${isCached ? t('workspace.engineCached') : t('workspace.engineNotLoaded')}
                    </span>
                  </div>
                  <div class="muted-caption">${t('workspace.engineSize', { size: eng.sizeDisplay })}</div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Task History -->
        <div class="card card-flat">
          <div class="card-header-row">
            <h3 class="card-heading">${t('workspace.historyTitle')} (${history.length})</h3>
            ${history.length > 0 ? `<button type="button" class="btn btn-tertiary btn-sm" id="btn-clear-history">${t('workspace.clearHistory')}</button>` : ''}
          </div>
          ${history.length === 0 ? `
            <p class="empty-state-text">${t('workspace.noHistory')}</p>
          ` : `
            <div class="data-table-wrapper">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>${t('workspace.colTime')}</th>
                    <th>${t('workspace.colAction')}</th>
                    <th>${t('workspace.colInputFile')}</th>
                    <th>${t('workspace.colOutputFile')}</th>
                    <th>${t('workspace.colStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  ${history.map((h) => `
                    <tr>
                      <td class="muted-caption">${escapeHtml(new Date(h.completedAt).toLocaleTimeString())}</td>
                      <td class="cell-primary">${escapeHtml(h.action)}</td>
                      <td>${escapeHtml(h.inputFileName)}</td>
                      <td>${escapeHtml(h.outputFileName || '—')}</td>
                      <td>
                        <span class="status-badge ${h.status === 'completed' ? 'badge-success' : 'badge-danger'}">
                          ${escapeHtml(String(h.status || '').toUpperCase())}
                        </span>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </section>

      <!-- Section 2: Preferences -->
      <section class="workspace-section" id="workspace-preferences" aria-labelledby="heading-preferences">
        <div class="section-heading-row">
          <h2 class="section-title" id="heading-preferences">${t('workspace.sectionPreferences')}</h2>
        </div>

        <div class="preferences-grid">
          <!-- Appearance -->
          <div class="card card-flat">
            <h3 class="card-heading">${t('settings.theme')}</h3>
            <p class="card-subdesc">${t('settings.themeDesc')}</p>
            <div class="segmented-actions" role="group" aria-label="${t('settings.theme')}">
              <button type="button" class="btn ${currentTheme === 'dark' ? 'btn-primary' : 'btn-outline'} btn-set-theme" data-theme="dark" aria-pressed="${currentTheme === 'dark' ? 'true' : 'false'}">
                <span aria-hidden="true">🌙</span> ${t('settings.themeDark')}
              </button>
              <button type="button" class="btn ${currentTheme === 'light' ? 'btn-primary' : 'btn-outline'} btn-set-theme" data-theme="light" aria-pressed="${currentTheme === 'light' ? 'true' : 'false'}">
                <span aria-hidden="true">☀️</span> ${t('settings.themeLight')}
              </button>
            </div>
          </div>

          <!-- Language -->
          <div class="card card-flat">
            <h3 class="card-heading">${t('settings.language')}</h3>
            <p class="card-subdesc">${t('settings.languageDesc')}</p>
            <div class="segmented-actions" role="group" aria-label="${t('settings.language')}">
              <button type="button" class="btn ${currentLang === 'vi' ? 'btn-primary' : 'btn-outline'} btn-set-lang" data-lang="vi" aria-pressed="${currentLang === 'vi' ? 'true' : 'false'}">
                ${t('settings.langVi')}
              </button>
              <button type="button" class="btn ${currentLang === 'en' ? 'btn-primary' : 'btn-outline'} btn-set-lang" data-lang="en" aria-pressed="${currentLang === 'en' ? 'true' : 'false'}">
                ${t('settings.langEn')}
              </button>
            </div>
          </div>
        </div>

        <!-- Storage Architecture Details -->
        <div class="card card-flat">
          <h3 class="card-heading">${t('settings.storageInfo')}</h3>
          <p class="card-subdesc">${t('settings.storageDesc')}</p>
          <dl class="info-dl">
            <div class="info-dl-row">
              <dt>${t('settings.storageUsed')}</dt>
              <dd>${estimate.usageMB} MB</dd>
            </div>
            <div class="info-dl-row">
              <dt>${t('settings.storageQuota')}</dt>
              <dd>${quotaDisplay}</dd>
            </div>
            <div class="info-dl-row">
              <dt>${t('settings.storagePercent')}</dt>
              <dd>${estimate.percent}%</dd>
            </div>
            <div class="info-dl-row">
              <dt>${t('settings.storageArch')}</dt>
              <dd>${t('settings.storageArchVal')}</dd>
            </div>
          </dl>
        </div>

        <!-- Clear Local Application Data (WP-3.0 C3 Preserved) -->
        <div class="card card-flat card-danger">
          <h3 class="card-heading">${t('clearData.title')}</h3>
          <p class="card-subdesc">${t('clearData.desc')}</p>
          <div class="clear-data-notes">
            <div><strong>${t('clearData.willDeleteTitle')}:</strong> ${t('clearData.willDeleteList')}</div>
            <div><strong>${t('clearData.willRemainTitle')}:</strong> ${t('clearData.willRemainList')}</div>
          </div>
          <button type="button" class="btn btn-danger-outline" id="btn-open-clear-data">
            ${t('clearData.openBtn')}
          </button>

          <div id="clear-data-confirm-box" class="confirm-dialog-inline" role="dialog" aria-modal="true" aria-labelledby="clear-data-confirm-title" hidden>
            <h4 id="clear-data-confirm-title" class="confirm-dialog-title">
              ${t('clearData.confirmTitle')}
            </h4>
            <p class="confirm-dialog-body">
              ${t('clearData.confirmBody')}
            </p>
            <div class="confirm-dialog-actions">
              <button type="button" class="btn btn-danger" id="btn-confirm-clear-data">
                ${t('clearData.confirmBtn')}
              </button>
              <button type="button" class="btn btn-secondary" id="btn-cancel-clear-data">
                ${t('actions.cancel')}
              </button>
            </div>
          </div>
          <div id="clear-data-status" class="status-feedback-line" aria-live="polite"></div>
        </div>
      </section>

      <!-- Section 3: Application Information -->
      <section class="workspace-section" id="workspace-app-info" aria-labelledby="heading-app-info">
        <div class="section-heading-row">
          <h2 class="section-title" id="heading-app-info">${t('workspace.sectionAppInfo')}</h2>
        </div>

        <div class="card card-flat">
          <dl class="info-dl">
            <div class="info-dl-row">
              <dt>${t('workspace.appInfoVersion')}</dt>
              <dd>Universal Tools v1.0.0</dd>
            </div>
            <div class="info-dl-row">
              <dt>${t('workspace.appInfoArchitecture')}</dt>
              <dd>${t('workspace.appInfoArchitectureVal')}</dd>
            </div>
            <div class="info-dl-row">
              <dt>${t('workspace.appInfoPrivacy')}</dt>
              <dd>${t('workspace.appInfoPrivacyVal')}</dd>
            </div>
            <div class="info-dl-row">
              <dt>${t('workspace.appInfoCapabilities')}</dt>
              <dd>${t('workspace.appInfoCapabilitiesVal')}</dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  `;
}

export function bindWorkspaceEvents() {
  const ac = new AbortController();
  const { signal } = ac;

  // Clear temporary memory
  document.getElementById('btn-clear-temp')?.addEventListener('click', () => {
    fileManager.clearAllFiles();
    mobileExportManager.dismissExportSheet();
    mobileExportManager.revokeAll();
    showToast(t('workspace.toastTempCleared'), 'info');
    window.dispatchEvent(new CustomEvent('app:render'));
  }, { signal });

  // Request persistence
  document.getElementById('btn-request-persist')?.addEventListener('click', async () => {
    const ok = await storageManager.requestPersistence();
    showToast(ok ? t('workspace.persistenceGranted') : t('workspace.persistenceDenied'), ok ? 'success' : 'info');
  }, { signal });

  // Clear all files
  document.getElementById('btn-clear-all-files')?.addEventListener('click', () => {
    fileManager.clearAllFiles();
    window.dispatchEvent(new CustomEvent('app:render'));
  }, { signal });

  // Remove individual file buttons
  document.querySelectorAll('.btn-remove-file').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      fileManager.removeFile(id);
      window.dispatchEvent(new CustomEvent('app:render'));
    }, { signal });
  });

  // Cancel task buttons
  document.querySelectorAll('.btn-cancel-task').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      workerManager.terminateTask(id, t('status.cancelled'));
      taskManager.cancelTask(id);
      showToast(t('workspace.toastTaskCancelled', { id }), 'info');
      window.dispatchEvent(new CustomEvent('app:render'));
    }, { signal });
  });

  // Download completed task output buttons (routed through mobileExportManager for Android/iOS compatibility)
  document.querySelectorAll('.btn-download-task').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const id = btn.getAttribute('data-id');
      const task = taskManager.getAllTasks().find((item) => item.id === id);
      if (task?.outputFile?.blob) {
        btn.disabled = true;
        try {
          const artifactKey = `workspace_task_${id}`;
          const reusable = mobileExportManager.getReusableArtifact(artifactKey, id);
          const delivery = reusable
            ? await mobileExportManager.deliverOrReuseArtifact({
                artifactKey,
                sourceFingerprint: id,
                record: reusable,
                fallbackDownloadMgr: downloadManager
              })
            : await mobileExportManager.exportDocument({
                blob: task.outputFile.blob,
                filename: task.outputFile.name || `output_${id}`,
                artifactKey,
                sourceFingerprint: id,
                fallbackDownloadMgr: downloadManager
              });
          if (delivery?.message) {
            showToast(delivery.message, delivery.status === 'EXPORT_FAILED' ? 'error' : 'info');
          }
        } catch (err) {
          showToast(err?.message || t('export.failed'), 'error');
        } finally {
          btn.disabled = false;
        }
      }
    }, { signal });
  });

  // Clear history button
  document.getElementById('btn-clear-history')?.addEventListener('click', async () => {
    await storageManager.clearTaskHistory();
    showToast(t('workspace.toastHistoryCleared'), 'info');
    window.dispatchEvent(new CustomEvent('app:render'));
  }, { signal });

  // Clear engine cache button
  document.getElementById('btn-clear-engine-cache')?.addEventListener('click', async () => {
    await resourceManager.clearEngineCache();
    showToast(t('workspace.toastEngineCacheCleared'), 'info');
    window.dispatchEvent(new CustomEvent('app:render'));
  }, { signal });

  // Theme selection buttons
  document.querySelectorAll('.btn-set-theme').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const theme = btn.getAttribute('data-theme');
      await settingsManager.set('theme', theme);
      showToast(
        t('settings.themeChanged', { theme: theme === 'dark' ? t('settings.themeDark') : t('settings.themeLight') }),
        'info'
      );
      window.dispatchEvent(new CustomEvent('app:render'));
    }, { signal });
  });

  // Language selection buttons
  document.querySelectorAll('.btn-set-lang').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lang = btn.getAttribute('data-lang');
      await settingsManager.set('language', lang);
      showToast(
        t('settings.langChanged', { lang: lang === 'vi' ? t('settings.langVi') : t('settings.langEn') }),
        'info'
      );
      window.dispatchEvent(new CustomEvent('app:render'));
    }, { signal });
  });

  // Clear All Local Application Data controls
  const openBtn = document.getElementById('btn-open-clear-data');
  const confirmBox = document.getElementById('clear-data-confirm-box');
  const confirmBtn = document.getElementById('btn-confirm-clear-data');
  const cancelBtn = document.getElementById('btn-cancel-clear-data');
  const statusEl = document.getElementById('clear-data-status');

  if (openBtn && confirmBox) {
    openBtn.addEventListener('click', () => {
      confirmBox.hidden = false;
      confirmBtn?.focus?.();
    }, { signal });
  }
  if (cancelBtn && confirmBox) {
    cancelBtn.addEventListener('click', () => {
      confirmBox.hidden = true;
      openBtn?.focus?.();
    }, { signal });
  }
  if (confirmBtn && confirmBox) {
    confirmBtn.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      try {
        const res = await clearAllLocalApplicationData();
        confirmBox.hidden = true;
        const msg = t('clearData.successMsg', {
          caches: res.clearedCaches.length,
          files: res.clearedSessionFiles
        });
        if (statusEl) statusEl.textContent = msg;
        showToast(msg, 'success');
        window.dispatchEvent(new CustomEvent('app:render'));
      } catch (err) {
        const errMsg = t('clearData.failedMsg', { error: err?.message || String(err) });
        if (statusEl) statusEl.textContent = errMsg;
        showToast(errMsg, 'error');
      } finally {
        confirmBtn.disabled = false;
      }
    }, { signal });
  }

  return () => ac.abort();
}
