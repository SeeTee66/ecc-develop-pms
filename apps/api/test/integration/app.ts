/**
 * Integration-test application bootstrap: boots the real AppModule against a
 * fresh embedded Postgres (see ./setup) and returns its base URL. Mirrors the
 * wiring in src/main.ts (global exception filter, no global prefix).
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../src/app.module';
import { GlobalExceptionFilter } from '../../src/common/error-filter';
import { applySecurityHeaders } from '../../src/common/security-headers';
import { startTestDatabase, stopTestDatabase, type TestDatabaseOptions } from './setup';

// Integration tests drive the webhook worker deterministically via runOnce();
// production keeps the default (on, 60 s timer).
process.env.WEBHOOK_SCHEDULER ??= 'off';
process.env.AUTOMATION_SCHEDULER ??= 'off';

export interface TestApp {
  app: INestApplication;
  baseUrl: string;
}

export async function bootApp(options?: TestDatabaseOptions): Promise<TestApp> {
  await startTestDatabase(options); // sets DATABASE_URL, runs migrations before the app boots
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false, rawBody: true });
  app.useGlobalFilters(new GlobalExceptionFilter()); // main.ts does this manually; tests must too
  applySecurityHeaders(app);
  await app.listen(0); // ephemeral port
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('test app did not bind a TCP port');
  return { app, baseUrl: `http://127.0.0.1:${address.port}` };
}

export async function shutdownApp(testApp?: TestApp): Promise<void> {
  try {
    if (testApp) await testApp.app.close(); // closes the pg pool (DbModule onModuleDestroy)
  } finally {
    await stopTestDatabase();
  }
}
