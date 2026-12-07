import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { AppModule } from '../../src/app.module';
import { AuthGuard } from '../../src/auth/auth.guard';
import { startTestDatabase, stopTestDatabase } from './setup';

describe('di probe', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const meta = Reflect.getMetadata('design:paramtypes', AuthGuard);
    console.log('[probe] design:paramtypes for AuthGuard =', meta?.map((c) => c?.name ?? String(c)));
    await startTestDatabase();
    app = await NestFactory.create(AppModule, { logger: false });
    const reflector = app.get(Reflector);
    console.log('[probe] Reflector resolvable from injector:', !!reflector, typeof reflector?.getAllAndOverride);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    await stopTestDatabase();
  });

  it('boots', () => {
    expect(app).toBeDefined();
  });
});
