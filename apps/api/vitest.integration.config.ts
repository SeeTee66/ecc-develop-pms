import { defineConfig } from 'vitest/config';
import { swcDecoratorMetadata } from './vitest.swc';

/**
 * Integration suite: boots the real AppModule against a fresh embedded Postgres
 * per spec file (see test/integration/setup.ts). Run via `pnpm test:integration`.
 * Files run sequentially — one embedded cluster at a time on the fixed port.
 */
export default defineConfig({
  // NestJS resolves constructor dependencies from `design:paramtypes` metadata,
  // which esbuild (vitest's default TS transform) does not emit. SWC does — see
  // vitest.swc.ts for details. Without this, DI silently breaks under vitest.
  plugins: [swcDecoratorMetadata()],
  test: {
    environment: 'node',
    include: ['test/integration/**/*.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false, // one embedded Postgres cluster for all integration tests
    testTimeout: 120_000,
    hookTimeout: 180_000
  }
});
