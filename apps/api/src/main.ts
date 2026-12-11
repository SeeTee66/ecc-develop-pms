import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/error-filter';
import { applySecurityHeaders } from './common/security-headers';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.useGlobalFilters(new GlobalExceptionFilter());
  applySecurityHeaders(app);
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  console.log(`[api] listening on :${port}`);
}

void bootstrap();
