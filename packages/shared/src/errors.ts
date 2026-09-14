/**
 * A single error taxonomy shared by the API, the dashboard, and the CLI, so that clients can
 * branch on a stable machine-readable code instead of parsing prose or guessing from a status.
 */

export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  TARGET_BLOCKED: 'TARGET_BLOCKED',
  AGENT_NOT_CONNECTED: 'AGENT_NOT_CONNECTED',
  UPSTREAM_TIMEOUT: 'UPSTREAM_TIMEOUT',
  UPSTREAM_FAILED: 'UPSTREAM_FAILED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ErrorDetail {
  /** Dotted path to the offending field, when the error is a validation failure. */
  readonly path?: string;
  readonly message: string;
}

export interface ErrorEnvelope {
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    readonly details?: readonly ErrorDetail[];
    readonly requestId?: string;
  };
}

interface AppErrorOptions {
  readonly details?: readonly ErrorDetail[];
  readonly cause?: unknown;
  readonly retryAfterSeconds?: number;
  /**
   * Whether the message is safe to return to the caller. Internal failures are logged with their
   * real message and reported generically.
   */
  readonly expose?: boolean;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details: readonly ErrorDetail[] | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly expose: boolean;

  constructor(code: ErrorCode, httpStatus: number, message: string, options?: AppErrorOptions) {
    super(message, { cause: options?.cause });
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = options?.details;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.expose = options?.expose ?? httpStatus < 500;
  }

  /**
   * Renders the wire format. The message is only included when it is safe to expose; otherwise the
   * caller sees a generic string and the real message stays in the logs.
   */
  toEnvelope(requestId?: string): ErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.expose ? this.message : 'An unexpected error occurred.',
        ...(this.details !== undefined ? { details: this.details } : {}),
        ...(requestId !== undefined ? { requestId } : {}),
      },
    };
  }

  static validationFailed(message: string, details?: readonly ErrorDetail[]): AppError {
    return new AppError(ERROR_CODES.VALIDATION_FAILED, 400, message, {
      ...(details !== undefined ? { details } : {}),
    });
  }

  static unauthorized(message = 'Missing or invalid inbox token.'): AppError {
    return new AppError(ERROR_CODES.UNAUTHORIZED, 401, message);
  }

  static notFound(message = 'Resource not found.'): AppError {
    return new AppError(ERROR_CODES.NOT_FOUND, 404, message);
  }

  static methodNotAllowed(message = 'HTTP method not allowed.'): AppError {
    return new AppError(ERROR_CODES.METHOD_NOT_ALLOWED, 405, message);
  }

  static conflict(message: string): AppError {
    return new AppError(ERROR_CODES.CONFLICT, 409, message);
  }

  static payloadTooLarge(message: string): AppError {
    return new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, 413, message);
  }

  static rateLimited(message: string, retryAfterSeconds: number): AppError {
    return new AppError(ERROR_CODES.RATE_LIMITED, 429, message, { retryAfterSeconds });
  }

  /** The replay target failed the SSRF guard (Requirement 6.6). */
  static targetBlocked(message: string): AppError {
    return new AppError(ERROR_CODES.TARGET_BLOCKED, 400, message);
  }

  static agentNotConnected(message = 'No agent is currently connected to this inbox.'): AppError {
    return new AppError(ERROR_CODES.AGENT_NOT_CONNECTED, 409, message);
  }

  static upstreamTimeout(message: string): AppError {
    return new AppError(ERROR_CODES.UPSTREAM_TIMEOUT, 504, message);
  }

  static upstreamFailed(message: string, cause?: unknown): AppError {
    return new AppError(ERROR_CODES.UPSTREAM_FAILED, 502, message, {
      ...(cause !== undefined ? { cause } : {}),
    });
  }

  static serviceUnavailable(message: string, cause?: unknown): AppError {
    return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 503, message, {
      ...(cause !== undefined ? { cause } : {}),
    });
  }

  static internal(message: string, cause?: unknown): AppError {
    return new AppError(ERROR_CODES.INTERNAL, 500, message, {
      expose: false,
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}
