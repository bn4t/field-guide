// Bundles the main process and the sandboxed preload into electron-dist/ (CommonJS).
// Type checking is separate: `tsc -p tsconfig.electron.json` (see the electron:compile script).
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outdir = path.join(root, 'electron-dist');

await rm(outdir, { recursive: true, force: true });

const shared = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: 'linked',
  external: ['electron'],
  logLevel: 'info',
  legalComments: 'none',
};

await Promise.all([
  build({ ...shared, entryPoints: [path.join(root, 'electron/main.ts')], outfile: path.join(outdir, 'main.cjs') }),
  // Sandboxed preloads cannot require() anything but a few Electron modules, so this
  // bundle must be self-contained apart from `electron` itself.
  build({ ...shared, entryPoints: [path.join(root, 'electron/preload.ts')], outfile: path.join(outdir, 'preload.cjs') }),
]);
