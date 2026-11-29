// HTTP helpers: Zod parsing for body/query/params and small response utilities.
// Express 5 makes req.query read-only, so handlers parse explicitly:
//   const body = parseBody(CreateOrderRequest, req);
import type { Request } from 'express';
import type { z } from 'zod';
import { AppError } from './errors.ts';

function validationError(error: z.ZodError): AppError {
  return new AppError('VALIDATION_ERROR', 'Request validation failed', {
    issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw validationError(r.error);
  return r.data;
}

export const parseBody = <T extends z.ZodType>(schema: T, req: Request): z.infer<T> => parse(schema, req.body ?? {});
export const parseQuery = <T extends z.ZodType>(schema: T, req: Request): z.infer<T> => parse(schema, req.query);
export const parseParams = <T extends z.ZodType>(schema: T, req: Request): z.infer<T> => parse(schema, req.params);

/** Opaque pagination cursor: base64url of JSON. Never trust its contents for authorization. */
export function encodeCursor(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
export function decodeCursor<T>(cursor: string | undefined): T | null {
  if (!cursor) return null;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as T;
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Invalid cursor');
  }
}
