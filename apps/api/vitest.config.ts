import { defineConfig } from 'vitest/config';
import { swcDecoratorMetadata } from './vitest.swc';

export default defineConfig({
  // Same DI-metadata fix as vitest.integration.config.ts: esbuild (vitest's
  // default TS transform) does not emit `design:paramtypes`, which NestJS needs
  // for constructor injection. SWC emits it exactly like tsc does — see
  // vitest.swc.ts for details.
  plugins: [swcDecoratorMetadata()],
  test: {
    environment: 'node',
    include: ['test/**/*.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'test/integration/**'], // integration runs via `pnpm test:integration`
    fileParallelism: false, // one embedded Postgres cluster for all integration tests
    testTimeout: 120_000,
    hookTimeout: 180_000
  }
});
