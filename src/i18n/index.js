/**
 * Universal Tools - Centralized i18n Engine
 */

import vi from './vi.json';
import en from './en.json';
import { settingsManager } from '../core/SettingsManager.js';

const dictionaries = { vi, en };

let currentLang = 'vi';

export function initI18n() {
  currentLang = settingsManager.get('language') || 'vi';
  settingsManager.subscribe((key, val) => {
    if (key === 'language') {
      currentLang = val;
    }
  });
}

/**
 * Translate a dot-notation key like 'app.title'
 * @param {string} pathKey
 * @param {Record<string, string|number>} [params]
 * @returns {string}
 */
export function t(pathKey, params = {}) {
  const dict = dictionaries[currentLang] || dictionaries.vi;
  const parts = pathKey.split('.');
  let current = dict;

  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = current[part];
    } else {
      // Fallback to Vietnamese dictionary if key missing
      let fallback = dictionaries.vi;
      for (const p of parts) {
        if (fallback && typeof fallback === 'object' && p in fallback) {
          fallback = fallback[p];
        } else {
          return pathKey;
        }
      }
      current = fallback;
      break;
    }
  }

  if (typeof current !== 'string') {
    return pathKey;
  }

  // Parameter replacement: {name} -> value
  return current.replace(/\{(\w+)\}/g, (_, k) => {
    return params[k] !== undefined ? params[k] : `{${k}}`;
  });
}

export function getCurrentLanguage() {
  return currentLang;
}
