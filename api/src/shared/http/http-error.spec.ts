import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { toHttpError } from './http-error';

// Every error the services throw ("CODE: message") becomes one JSON shape,
// { code, message }, with an HTTP status the app can rely on. The codes
// are the ones the SPECs and user stories name.

describe('toHttpError', () => {
  it.each([
    [
      'INVALID_INPUT: an idempotency key is required',
      400,
      'INVALID_INPUT',
      'an idempotency key is required',
    ],
    ['INVALID_AMOUNT: "abc"', 400, 'INVALID_AMOUNT', '"abc"'],
    ['UNAUTHENTICATED', 401, 'UNAUTHENTICATED', 'UNAUTHENTICATED'],
    ['SESSION_EXPIRED', 401, 'SESSION_EXPIRED', 'SESSION_EXPIRED'],
    [
      'INVALID_CREDENTIALS: Phone number or password is incorrect',
      401,
      'INVALID_CREDENTIALS',
      'Phone number or password is incorrect',
    ],
    ['FORBIDDEN', 403, 'FORBIDDEN', 'FORBIDDEN'],
    [
      'ACCOUNT_LOCKED: Too many attempts',
      403,
      'ACCOUNT_LOCKED',
      'Too many attempts',
    ],
    ['WALLET_NOT_FOUND', 404, 'WALLET_NOT_FOUND', 'WALLET_NOT_FOUND'],
    [
      'IDEMPOTENCY_KEY_REUSED',
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'IDEMPOTENCY_KEY_REUSED',
    ],
    [
      'PHONE_ALREADY_REGISTERED',
      409,
      'PHONE_ALREADY_REGISTERED',
      'PHONE_ALREADY_REGISTERED',
    ],
    ['INSUFFICIENT_FUNDS', 422, 'INSUFFICIENT_FUNDS', 'INSUFFICIENT_FUNDS'],
    [
      'INVALID_STATE_TRANSITION: Completed cannot refund',
      422,
      'INVALID_STATE_TRANSITION',
      'Completed cannot refund',
    ],
  ])('%s -> %i %s', (message, status, code, text) => {
    expect(toHttpError(new Error(message))).toEqual({
      status,
      body: { code, message: text },
    });
  });

  it('an error without a code -> 500 INTERNAL_ERROR, no internal details', () => {
    expect(
      toHttpError(new Error('connect ECONNREFUSED 127.0.0.1:5432')),
    ).toEqual({
      status: 500,
      body: { code: 'INTERNAL_ERROR', message: 'Something went wrong' },
    });
  });

  it('rate limit -> 429 TOO_MANY_REQUESTS', () => {
    expect(toHttpError(new ThrottlerException())).toEqual({
      status: 429,
      body: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Try again later.',
      },
    });
  });

  it('request validation errors -> 400 INVALID_INPUT with the reasons', () => {
    const error = new BadRequestException([
      'amount must be a string',
      'billerServiceId must be a UUID',
    ]);
    expect(toHttpError(error)).toEqual({
      status: 400,
      body: {
        code: 'INVALID_INPUT',
        message: 'amount must be a string; billerServiceId must be a UUID',
      },
    });
  });

  it('an unknown route -> 404 NOT_FOUND', () => {
    expect(toHttpError(new NotFoundException('Cannot GET /nope')).status).toBe(
      404,
    );
    expect(
      toHttpError(new NotFoundException('Cannot GET /nope')).body.code,
    ).toBe('NOT_FOUND');
  });
});
