/**
 * Issue #1041 — Authorization (bearer token / JWT) must never be written to
 * the HTTP request logs. The `http request` line may record *that* a
 * credential was present, but only as `[REDACTED]`.
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { EventEmitter } from 'events';

const mockLogInfo = jest.fn();

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: {
    info: (...args: any[]) => mockLogInfo(...args),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import {
  httpLoggerMiddleware,
  redactSensitiveHeaders,
  REDACTED,
} from '../middleware/httpLogger.middleware';

function makeReqRes(headers: Record<string, unknown>) {
  const res = new EventEmitter() as any;
  res.statusCode = 204;
  const req = {
    headers,
    method: 'GET',
    originalUrl: '/api/private/thing?token=leaky',
    requestId: 'req-1',
  } as any;
  return { req, res };
}

function lastHttpLog(): Record<string, any> | undefined {
  const calls = mockLogInfo.mock.calls;
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i][0] === 'http request') return calls[i][1];
  }
  return undefined;
}

describe('http logger redacts credentials (Issue #1041)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('replaces a present Authorization header with [REDACTED]', () => {
    expect(
      redactSensitiveHeaders({ authorization: 'Bearer super-secret' }),
    ).toEqual({ authorization: REDACTED });
  });

  it('omits headers that are not present', () => {
    expect(redactSensitiveHeaders({})).toEqual({});
    expect(redactSensitiveHeaders({ accept: 'application/json' })).toEqual({});
  });

  it('never writes the raw token when a request carries Authorization', () => {
    const { req, res } = makeReqRes({ authorization: 'Bearer super-secret' });

    httpLoggerMiddleware(req, res, () => {});
    res.emit('finish');

    const log = lastHttpLog();
    expect(log).toBeDefined();
    expect(log!.headers.authorization).toBe(REDACTED);
    expect(JSON.stringify(log)).not.toContain('super-secret');
  });

  it('adds no headers field when no credential header is present', () => {
    const { req, res } = makeReqRes({ 'x-request-id': 'abc' });

    httpLoggerMiddleware(req, res, () => {});
    res.emit('finish');

    const log = lastHttpLog();
    expect(log).not.toHaveProperty('headers');
    // Query string is still stripped from the logged path.
    expect(log!.path).toBe('/api/private/thing');
  });
});
