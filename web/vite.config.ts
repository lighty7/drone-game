import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function optionalWasmPkgPlugin(): Plugin {
  const virtualId = '\0virtual:missing-game-wasm';
  const pkgDir = path.resolve(__dirname, '../crates/game-wasm/pkg');

  function resolvePkgEntry(): string | null {
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8')) as {
          module?: string;
          main?: string;
        };
        const entry = pkg.module ?? pkg.main ?? 'game_wasm.js';
        const full = path.join(pkgDir, entry);
        if (fs.existsSync(full)) return full;
      } catch {
        // Fall through to common filename checks
      }
    }
    for (const candidate of ['game_wasm.js', 'index.js']) {
      const full = path.join(pkgDir, candidate);
      if (fs.existsSync(full)) return full;
    }
    return null;
  }

  return {
    name: 'optional-game-wasm-pkg',
    resolveId(source) {
      if (
        source === '../../../crates/game-wasm/pkg' ||
        source.endsWith('crates/game-wasm/pkg')
      ) {
        return resolvePkgEntry() ?? virtualId;
      }
      return null;
    },
    load(id) {
      if (id === virtualId) {
        return `
          export default async function init() {
            throw new Error('crates/game-wasm/pkg not built; using built-in mock sim');
          }
          export class GameSim {
            constructor() {
              throw new Error('GameSim wasm pkg unavailable');
            }
          }
        `;
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [react(), optionalWasmPkgPlugin()],
  worker: {
    format: 'es',
    plugins: () => [optionalWasmPkgPlugin()],
  },
  optimizeDeps: {
    exclude: ['../../../crates/game-wasm/pkg'],
  },
  server: {
    fs: {
      allow: [path.resolve(__dirname, '..')],
    },
  },
});
