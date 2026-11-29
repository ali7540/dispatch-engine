// Structured JSON logger (pino). Use `logger.child({ module: 'orders' })` in each module.
import { pino, type Logger } from 'pino';

export type { Logger };

export function createLogger(level: string, pretty = false): Logger {
  return pino({
    level,
    base: undefined, // no pid/hostname noise
    redact: {
      // Never log secrets or personal data (security.md).
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.phone',
        '*.email',
      ],
      censor: '[redacted]',
    },
    ...(pretty ? { transport: { target: 'pino-pretty', options: { colorize: true } } } : {}),
  });
}

/** A logger that prints nothing — used by tests. */
export const silentLogger: Logger = pino({ level: 'silent' });
