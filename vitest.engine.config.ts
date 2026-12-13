// Fast loop for the pure rules engine (no Angular). `ng test` runs these too.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/engine/**/*.spec.ts'], globals: true, environment: 'node' },
});
