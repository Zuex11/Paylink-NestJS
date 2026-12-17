import { HttpException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';

export interface HttpError {
  status: number;
  body: { code: string; message: string };
}

/**
 * The HTTP status for each error code the services throw. Codes not listed
 * are business refusals (422): the request was understood but a rule says
 * no, e.g. INSUFFICIENT_FUNDS or INVALID_STATE_TRANSITION.
 */
const STATUS_BY_CODE: Record<string, number> = {
  INVALID_INPUT: 400,
  INVALID_AMOUNT: 400,
  INVALID_RATE: 400,
  INVALID_OTP: 400,
  UNAUTHENTICATED: 401,
  INVALID_SIGNATURE: 401,
  SESSION_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  ACCOUNT_LOCKED: 403,
  ACCOUNT_BLOCKED: 403,
  ACCOUNT_NOT_VERIFIED: 403,
  NOT_FOUND: 404,
  IDEMPOTENCY_KEY_REUSED: 409,
  PHONE_ALREADY_REGISTERED: 409,
  VERIFICATION_ALREADY_PENDING: 409,
  BILLER_ALREADY_EXISTS: 409,
  BILL_AMOUNT_CHANGED: 409,
  BILL_NOT_FOUND: 422,
  BILLER_TIMEOUT: 504,
  TOO_MANY_REQUESTS: 429,
};

const CODED = /^([A-Z][A-Z0-9_]+)(?::\s*(.*))?$/s;

/**
 * Turns any error into { code, message } and an HTTP status.
 * - "CODE: message" (what the services throw) keeps its code and message;
 *   *_NOT_FOUND codes are 404.
 * - Nest's own exceptions (unknown route, validation, rate limit) get a
 *   code from their status.
 * - Anything else is a bug: 500, and its text is never sent to the client.
 */
export function toHttpError(error: unknown): HttpError {
  if (error instanceof ThrottlerException) {
    return {
      status: 429,
      body: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Try again later.',
      },
    };
  }
  if (error instanceof HttpException) {
    const status = error.getStatus();
    const response = error.getResponse();
    const raw =
      typeof response === 'object' && response && 'message' in response
        ? response.message
        : error.message;
    const message = Array.isArray(raw) ? raw.join('; ') : String(raw);
    const code =
      status === 400
        ? 'INVALID_INPUT'
        : status === 404
          ? 'NOT_FOUND'
          : status === 401
            ? 'UNAUTHENTICATED'
            : status === 403
              ? 'FORBIDDEN'
              : 'HTTP_ERROR';
    return { status, body: { code, message } };
  }
  const match = error instanceof Error ? CODED.exec(error.message) : null;
  if (match) {
    const code = match[1];
    const status =
      STATUS_BY_CODE[code] ?? (code.endsWith('_NOT_FOUND') ? 404 : 422);
    return { status, body: { code, message: match[2] || code } };
  }
  return {
    status: 500,
    body: { code: 'INTERNAL_ERROR', message: 'Something went wrong' },
  };
}
