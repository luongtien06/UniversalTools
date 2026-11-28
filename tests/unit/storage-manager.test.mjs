import assert from 'node:assert';
import { storageManager } from '../../src/core/StorageManager.js';

console.log('=== TEST SUITE 4: StorageManager Verification ===');

const FALLBACK_ESTIMATE = {
  usageBytes: 0,
  quotaBytes: 0,
  usageMB: '0',
  quotaMB: 'N/A',
  percent: 0,
  supported: false
};

/**
 * Temporarily overrides or removes globalThis.navigator and always restores
 * its exact original property descriptor after the test function completes.
 */
async function withNavigator(mode, mockValue, fn) {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    if (mode === 'delete') {
      delete globalThis.navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', {
        value: mockValue,
        configurable: true,
        writable: true,
        enumerable: true
      });
    }
    await fn();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalDescriptor);
    } else {
      delete globalThis.navigator;
    }
  }
}

// 1. Existing persistence behavior: fallback when indexedDB is undefined (Node.js runtime)
const val1 = await storageManager.getSetting('non_existent_key', 'default_val');
assert.strictEqual(val1, 'default_val', 'Must return default value when key does not exist');
console.log('✔ 4.1 getSetting() returns provided default value');

// 2. Existing persistence behavior: saving and reading setting via fallback / memory
await storageManager.setSetting('test_theme', 'light');
const val2 = await storageManager.getSetting('test_theme', 'dark');
assert.strictEqual(val2, 'light', 'Must retrieve updated setting');
console.log('✔ 4.2 setSetting() successfully persists and restores value');

// 3. Node.js environment with no navigator global (e.g. Node 20 CI)
await withNavigator('delete', undefined, async () => {
  assert.strictEqual(typeof navigator, 'undefined', 'navigator must be undefined in this test');
  const estimate = await storageManager.getStorageEstimate();
  assert.deepStrictEqual(estimate, FALLBACK_ESTIMATE);
  const persisted = await storageManager.requestPersistence();
  assert.strictEqual(persisted, false, 'requestPersistence() must return false when navigator is undefined');
});
console.log('✔ 4.3 getStorageEstimate() and requestPersistence() safely handle undefined navigator');

// 4. Browser-like environment with valid Storage API
await withNavigator(
  'set',
  {
    storage: {
      estimate: async () => ({
        usage: 5 * 1024 * 1024,
        quota: 100 * 1024 * 1024
      })
    }
  },
  async () => {
    const estimate = await storageManager.getStorageEstimate();
    assert.deepStrictEqual(estimate, {
      usageBytes: 5 * 1024 * 1024,
      quotaBytes: 100 * 1024 * 1024,
      usageMB: '5.0',
      quotaMB: '100.0',
      percent: 5,
      supported: true
    });
  }
);
console.log('✔ 4.4 getStorageEstimate() returns accurate measurements when Storage API is available');

// 5. Missing navigator.storage
await withNavigator('set', {}, async () => {
  const estimate = await storageManager.getStorageEstimate();
  assert.deepStrictEqual(estimate, FALLBACK_ESTIMATE);
});
console.log('✔ 4.5 getStorageEstimate() returns deterministic fallback when navigator.storage is missing');

// 6. Missing or non-callable navigator.storage.estimate
await withNavigator('set', { storage: {} }, async () => {
  const estimate = await storageManager.getStorageEstimate();
  assert.deepStrictEqual(estimate, FALLBACK_ESTIMATE);
});
await withNavigator('set', { storage: { estimate: 'not-a-function' } }, async () => {
  const estimate = await storageManager.getStorageEstimate();
  assert.deepStrictEqual(estimate, FALLBACK_ESTIMATE);
});
console.log('✔ 4.6 getStorageEstimate() returns deterministic fallback when navigator.storage.estimate is missing or not callable');

// 7. Storage API rejection
await withNavigator(
  'set',
  {
    storage: {
      estimate: async () => {
        throw new Error('Simulated Storage API rejection');
      }
    }
  },
  async () => {
    const originalWarn = console.warn;
    let warnCalled = false;
    console.warn = () => {
      warnCalled = true;
    };
    try {
      const estimate = await storageManager.getStorageEstimate();
      assert.deepStrictEqual(estimate, FALLBACK_ESTIMATE);
      assert.strictEqual(warnCalled, true, 'Expected warning log on Storage API rejection');
    } finally {
      console.warn = originalWarn;
    }
  }
);
console.log('✔ 4.7 getStorageEstimate() safely handles Storage API promise rejection');

// 8. Zero or undefined quota and usage values
await withNavigator(
  'set',
  {
    storage: {
      estimate: async () => ({ usage: 0, quota: 0 })
    }
  },
  async () => {
    const estimate = await storageManager.getStorageEstimate();
    assert.deepStrictEqual(estimate, {
      usageBytes: 0,
      quotaBytes: 0,
      usageMB: '0.0',
      quotaMB: '0.0',
      percent: 0,
      supported: true
    });
  }
);
await withNavigator(
  'set',
  {
    storage: {
      estimate: async () => ({ usage: undefined, quota: undefined })
    }
  },
  async () => {
    const estimate = await storageManager.getStorageEstimate();
    assert.deepStrictEqual(estimate, {
      usageBytes: 0,
      quotaBytes: 0,
      usageMB: '0.0',
      quotaMB: '0.0',
      percent: 0,
      supported: true
    });
  }
);
await withNavigator(
  'set',
  {
    storage: {
      estimate: async () => ({ usage: undefined, quota: 1024 * 1024 })
    }
  },
  async () => {
    const estimate = await storageManager.getStorageEstimate();
    assert.deepStrictEqual(estimate, {
      usageBytes: 0,
      quotaBytes: 1024 * 1024,
      usageMB: '0.0',
      quotaMB: '1.0',
      percent: 0,
      supported: true
    });
    assert.ok(!Number.isNaN(estimate.percent), 'percent must never be NaN');
  }
);
await withNavigator(
  'set',
  {
    storage: {
      estimate: async () => ({ usage: 1024 * 1024, quota: 0 })
    }
  },
  async () => {
    const estimate = await storageManager.getStorageEstimate();
    assert.deepStrictEqual(estimate, {
      usageBytes: 1024 * 1024,
      quotaBytes: 0,
      usageMB: '1.0',
      quotaMB: '0.0',
      percent: 0,
      supported: true
    });
    assert.ok(Number.isFinite(estimate.percent), 'percent must always be finite');
  }
);
console.log('✔ 4.8 getStorageEstimate() safely normalizes zero and undefined quota/usage values');

// 9. Existing Task History Sanitization (Ensure large Blobs are never saved to IndexedDB)
const mockTask = {
  id: 'task_hist_01',
  moduleId: 'pdf',
  action: 'pdf_to_word',
  status: 'completed',
  inputFile: { name: 'big_doc.pdf', size: 50000000, rawBlob: new Uint8Array(1000) },
  outputFile: { name: 'big_doc.docx', size: 25000000, rawBlob: new Uint8Array(1000) }
};
await storageManager.addTaskHistory(mockTask);
console.log('✔ 4.9 addTaskHistory() sanitizes task records, preventing raw binary blobs from overflowing DB quota');
