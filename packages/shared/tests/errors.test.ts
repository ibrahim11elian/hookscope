import { describe, expect, it } from 'vitest';

import { AppError, ERROR_CODES, isAppError } from '../src/errors.js';

describe('AppError', () => {
  it('maps each factory to the intended status code', () => {
    expect(AppError.validationFailed('bad').httpStatus).toBe(400);
    expect(AppError.unauthorized().httpStatus).toBe(401);
    expect(AppError.notFound().httpStatus).toBe(404);
    expect(AppError.methodNotAllowed().httpStatus).toBe(405);
    expect(AppError.conflict('nope').httpStatus).toBe(409);
    expect(AppError.payloadTooLarge('too big').httpStatus).toBe(413);
    expect(AppError.rateLimited('slow down', 30).httpStatus).toBe(429);
    expect(AppError.targetBlocked('private range').httpStatus).toBe(400);
    expect(AppError.agentNotConnected().httpStatus).toBe(409);
    expect(AppError.upstreamFailed('bad gateway').httpStatus).toBe(502);
    expect(AppError.serviceUnavailable('db down').httpStatus).toBe(503);
    expect(AppError.upstreamTimeout('timed out').httpStatus).toBe(504);
    expect(AppError.internal('boom').httpStatus).toBe(500);
  });

  it('carries a retry hint for rate limiting', () => {
    expect(AppError.rateLimited('slow down', 30).retryAfterSeconds).toBe(30);
    expect(AppError.notFound().retryAfterSeconds).toBeUndefined();
  });

  it('exposes 4xx messages and hides 5xx messages', () => {
    const clientError = AppError.validationFailed('name is too long');
    expect(clientError.toEnvelope().error.message).toBe('name is too long');

    const serverError = AppError.internal('connection string leaked in here');
    expect(serverError.expose).toBe(false);
    expect(serverError.toEnvelope().error.message).toBe('An unexpected error occurred.');
    // The real message is still available for the log stream.
    expect(serverError.message).toBe('connection string leaked in here');
  });

  it('includes details and the correlation id when present', () => {
    const error = AppError.validationFailed('invalid body', [
      { path: 'name', message: 'too long' },
    ]);

    expect(error.toEnvelope('req-123')).toEqual({
      error: {
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'invalid body',
        details: [{ path: 'name', message: 'too long' }],
        requestId: 'req-123',
      },
    });
  });

  it('omits absent optional envelope fields rather than emitting undefined', () => {
    const envelope = AppError.notFound().toEnvelope();
    expect(Object.keys(envelope.error)).toEqual(['code', 'message']);
  });

  it('preserves the cause for logging', () => {
    const cause = new Error('socket hang up');
    expect(AppError.upstreamFailed('replay failed', cause).cause).toBe(cause);
  });

  it('narrows unknown values', () => {
    expect(isAppError(AppError.notFound())).toBe(true);
    expect(isAppError(new Error('plain'))).toBe(false);
    expect(isAppError('nope')).toBe(false);
  });
});
