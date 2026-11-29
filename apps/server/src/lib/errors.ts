// AppError: the one error type business code throws. The error middleware turns it into the
// standard envelope `{ error: { code, message, details, requestId } }` (docs/API.md §1.2).
import { ERROR_HTTP_STATUS, type ErrorCode } from '@de/shared';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;
  /** Extra response headers, e.g. Retry-After for RATE_LIMITED. */
  readonly headers: Record<string, string> | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
    headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_HTTP_STATUS[code];
    this.details = details;
    this.headers = headers;
  }
}

// Small helpers so call sites read like sentences.
export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
export const forbidden = (msg = 'You are not allowed to do this') => new AppError('FORBIDDEN', msg);
export const conflict = (msg: string, details?: Record<string, unknown>) => new AppError('CONFLICT', msg, details);
