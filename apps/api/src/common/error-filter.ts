import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { DomainError } from '@resmart/domain';
import { ValidationError } from './errors';

/** Single error envelope for the whole API: { code, message }. */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof DomainError) {
      res.status(409).json({ code: exception.code, message: exception.message });
      return;
    }
    if (exception instanceof ValidationError) {
      res.status(422).json({ code: 'VALIDATION', message: exception.message });
      return;
    }
    const isZodError = exception instanceof ZodError || (
      exception instanceof Error
      && exception.name === 'ZodError'
      && Array.isArray((exception as ZodError).issues)
    );
    if (isZodError) {
      const message = (exception as ZodError).issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
      res.status(422).json({ code: 'VALIDATION', message });
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as { code?: string; message?: string } | string;
      const payload = typeof body === 'string' ? { code: 'HTTP_ERROR', message: body } : body;
      res.status(status).json({ code: payload.code ?? 'HTTP_ERROR', message: payload.message ?? exception.message });
      return;
    }
    console.error('[api] unhandled error:', exception);
    res.status(500).json({ code: 'INTERNAL', message: 'internal error' });
  }
}
