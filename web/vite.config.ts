import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';

/** Saves small copies of every file, so slow phones download far less. */
const compress = (): Plugin => ({
  name: 'compress', apply: 'build',
  closeBundle() {
    const dir = join(import.meta.dirname, 'dist/assets');
    for (const name of readdirSync(dir)) {
      if (!/\.(js|css|wasm)$/.test(name)) continue;
      const data = readFileSync(join(dir, name));
      writeFileSync(join(dir, name + '.br'), brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: name.endsWith('.wasm') ? 9 : 11 } }));
      writeFileSync(join(dir, name + '.gz'), gzipSync(data));
    }
  },
});

export default defineConfig({
  plugins: [solid(), compress()],
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 700 },
  optimizeDeps: { exclude: ['@matrix-org/matrix-sdk-crypto-wasm'] },
});
