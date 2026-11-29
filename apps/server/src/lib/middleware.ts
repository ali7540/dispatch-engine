// Cross-cutting Express middleware: request id, latency metrics, 404, central error handler.
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { Logger } from '../config/logger.ts';
import type { Metrics } from './metrics.ts';
import { AppError } from './errors.ts';
import { uuidv7 } from './ids.ts';

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    log: Logger;
  }
}

/** Accept a sane incoming x-request-id (from a proxy) or create one; attach a child logger. */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const incoming = req.header('x-request-id');
    req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : uuidv7();
    req.log = logger.child({ requestId: req.requestId });
    res.setHeader('x-request-id', req.requestId);
    next();
  };
}

/** Records latency per route pattern (not raw URL, to keep label cardinality low). */
export function httpMetrics(metrics: Metrics): RequestHandler {
  return (req, res, next) => {
    const end = metrics.httpDuration.startTimer();
    res.on('finish', () => {
      const route = (req.route?.path as string | undefined) ?? 'unmatched';
      end({ method: req.method, route: `${req.baseUrl}${route}`, status: String(res.statusCode) });
    });
    next();
  };
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError('NOT_FOUND', `Route ${req.method} ${req.path} not found`));
};

/** Maps errors to the API envelope. Unknown errors become 500 INTERNAL and are logged with the request id. */
export function errorHandler(): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    // Malformed JSON from express.json()
    if ((err as { type?: string }).type === 'entity.parse.failed') {
      err = new AppError('VALIDATION_ERROR', 'Malformed JSON body');
    }
    if ((err as { type?: string }).type === 'entity.too.large') {
      err = new AppError('VALIDATION_ERROR', 'Request body too large');
    }
    if (err instanceof AppError) {
      if (err.headers) for (const [k, v] of Object.entries(err.headers)) res.setHeader(k, v);
      if (err.status >= 500) req.log?.error({ err }, 'request failed');
      res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
          requestId: req.requestId,
        },
      });
      return;
    }
    req.log?.error({ err }, 'unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error', requestId: req.requestId } });
  };
}
