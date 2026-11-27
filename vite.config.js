import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

/**
 * Deterministic build-time PWA precache manifest plugin (WP-3.0 B1/B2).
 * Emits dist/precache-manifest.json listing shell + hashed Vite JS/CSS/MJS assets
 * while explicitly excluding /assets/ocr/* (owned by universal-tools-engines-v1)
 * and /assets/pdfjs/* (cached on demand).
 */
function emitPrecacheManifestPlugin() {
  return {
    name: 'universal-tools-precache-manifest',
    closeBundle() {
      const distDir = resolve(__dirname, 'dist');
      const assetsDir = resolve(distDir, 'assets');
      if (!fs.existsSync(distDir)) return;

      const shellAssets = [
        './',
        './index.html',
        './manifest.webmanifest',
        './icons/icon-192.svg',
        './icons/icon-512.svg'
      ];

      if (fs.existsSync(assetsDir)) {
        const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          // Precache all top-level hashed JS, MJS, and CSS bundles for cold-start offline
          if (/\.(?:js|mjs|css)$/i.test(entry.name)) {
            shellAssets.push(`./assets/${entry.name}`);
          }
        }
      }

      shellAssets.sort();
      const version = crypto
        .createHash('sha256')
        .update(JSON.stringify(shellAssets))
        .digest('hex')
        .slice(0, 12);

      const manifest = {
        version,
        shellCacheName: `universal-tools-shell-${version}`,
        enginesCacheName: 'universal-tools-engines-v1',
        shellAssets
      };

      fs.writeFileSync(
        resolve(distDir, 'precache-manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf8'
      );
    }
  };
}

export default defineConfig({
  base: './', // Ensures relative assets loading on GitHub Pages subpaths
  plugins: [emitPrecacheManifestPlugin()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    emptyOutDir: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html')
      }
    }
  },
  worker: {
    format: 'es'
  },
  server: {
    port: 3000,
    open: false
  }
});
