import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { Response } from 'express';
import { toHttpError } from './http-error';

/** Sends every error as { code, message } (see toHttpError). */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');

  catch(error: unknown, host: ArgumentsHost): void {
    const { status, body } = toHttpError(error);
    if (status === 500) {
      this.logger.error(error instanceof Error ? error.stack : String(error));
    }
    host.switchToHttp().getResponse<Response>().status(status).json(body);
  }
}
