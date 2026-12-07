import { transform } from '@swc/core';

/**
 * Vite plugin: transpile project TypeScript with SWC, emitting decorator
 * metadata (`design:paramtypes`) exactly like tsc does.
 *
 * Why: Vitest's default esbuild transform does NOT emit decorator metadata, so
 * NestJS constructor injection silently breaks — every bare-type parameter
 * resolves to `undefined` (the app boots, then every request 500s in guards
 * and services). Production builds use tsc, which emits the metadata; this
 * keeps test-time DI behavior identical to production.
 *
 * Only project `.ts` files are transformed (node_modules is excluded), so
 * dependencies keep their published form.
 */
export function swcDecoratorMetadata() {
  return {
    name: 'resmart:swc-decorator-metadata',
    enforce: 'pre' as const,
    async transform(code: string, id: string) {
      if (id.includes('node_modules') || !/\.ts$/.test(id)) return null;
      const result = await transform(code, {
        filename: id,
        sourceMaps: true,
        jsc: {
          parser: { syntax: 'typescript', decorators: true },
          transform: { decoratorMetadata: true, legacyDecorator: true }
        },
        module: { type: 'es6' }
      });
      return { code: result.code, map: result.map };
    }
  };
}
