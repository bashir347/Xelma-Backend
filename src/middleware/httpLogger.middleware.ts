import { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';

/** Placeholder written in place of any credential that must not be logged. */
export const REDACTED = '[REDACTED]';

/**
 * Header names whose values must never be written to logs verbatim. Matched
 * case-insensitively because Node lowercases all incoming header names.
 */
const SENSITIVE_HEADERS = ['authorization'] as const;

/**
 * Build the log-safe view of a request's credential-bearing headers.
 *
 * Every present sensitive header is replaced with {@link REDACTED}; the raw
 * value (Bearer token, JWT, …) is never returned. Headers that are absent are
 * omitted entirely, so the log shape is unchanged for unauthenticated
 * requests and no leak can be introduced by a future call site.
 */
export function redactSensitiveHeaders(
  headers: Record<string, unknown>,
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const name of SENSITIVE_HEADERS) {
    const value = headers[name];
    if (typeof value === 'string' && value.length > 0) {
      safe[name] = REDACTED;
    }
  }
  return safe;
}

/**
 * Structured HTTP request logging middleware.
 *
 * Logs a single `http request` entry on every response with consistent fields:
 *
 *   method, path, status, durationMs, requestId
 *
 * When the request carries a credential header (currently `Authorization`) a
 * `headers` field is attached with the value redacted to `[REDACTED]` so tokens
 * can never leak into the logs (Issue #1041).
 *
 * The log line is emitted on the response `finish` event so durationMs
 * reflects the full request lifecycle.
 */
export function httpLoggerMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const startMs = Date.now();
  const path = req.originalUrl.split('?')[0];

  res.on('finish', () => {
    const meta: Record<string, unknown> = {
      requestId: req.requestId,
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Date.now() - startMs,
    };

    const redactedHeaders = redactSensitiveHeaders(
      req.headers as Record<string, unknown>,
    );
    if (Object.keys(redactedHeaders).length > 0) {
      meta.headers = redactedHeaders;
    }

    logger.info('http request', meta);
  });

  next();
}
