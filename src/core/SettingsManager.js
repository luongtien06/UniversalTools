/**
 * Universal Tools - Settings Manager
 * Manages user preferences (Dark/Light mode, VI/EN language).
 * Persists settings to StorageManager and notifies subscribers.
 */

import { storageManager } from './StorageManager.js';

class SettingsManager {
  constructor() {
    this.settings = {
      theme: 'dark', // Default dark mode
      language: 'vi', // Default Vietnamese
      reduceAnimations: false,
      concurrencyLimit: 'auto'
    };
    this.listeners = new Set();
    this.isLoaded = false;
  }

  async init() {
    if (this.isLoaded) return this.settings;

    const savedTheme = await storageManager.getSetting('theme', 'dark');
    const savedLang = await storageManager.getSetting('language', 'vi');
    const savedAnim = await storageManager.getSetting('reduceAnimations', false);

    this.settings.theme = savedTheme;
    this.settings.language = savedLang;
    this.settings.reduceAnimations = savedAnim;
    this.isLoaded = true;

    this.applyTheme(this.settings.theme);
    return this.settings;
  }

  get(key) {
    return this.settings[key];
  }

  async set(key, value) {
    this.settings[key] = value;
    await storageManager.setSetting(key, value);

    if (key === 'theme') {
      this.applyTheme(value);
    }

    this.notify(key, value);
  }

  async toggleTheme() {
    const nextTheme = this.settings.theme === 'dark' ? 'light' : 'dark';
    await this.set('theme', nextTheme);
    return nextTheme;
  }

  async toggleLanguage() {
    const nextLang = this.settings.language === 'vi' ? 'en' : 'vi';
    await this.set('language', nextLang);
    return nextLang;
  }

  applyTheme(theme) {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
      // Update theme-color meta tag for PWA
      const metaThemeColor = document.querySelector('meta[name="theme-color"]');
      if (metaThemeColor) {
        metaThemeColor.setAttribute('content', theme === 'dark' ? '#0f172a' : '#f8fafc');
      }
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(key, value) {
    for (const listener of this.listeners) {
      try {
        listener(key, value, this.settings);
      } catch (err) {
        console.error('[SettingsManager] Listener error:', err);
      }
    }
  }
}

export const settingsManager = new SettingsManager();
