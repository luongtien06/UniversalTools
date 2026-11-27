/**
 * Universal Tools - Legacy Settings View Compatibility Shim (WP-UI-01 Gate B)
 * Workspace and Settings are consolidated into WorkspaceView (#/workspace).
 * Re-exports unified renderer and binder to avoid duplicated state or listeners.
 */

export {
  renderWorkspace as renderSettingsView,
  bindWorkspaceEvents as bindSettingsEvents
} from '../workspace/WorkspaceView.js';
