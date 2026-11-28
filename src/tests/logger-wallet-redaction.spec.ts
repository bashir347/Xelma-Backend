/**
 * Issue #1042 — Optional wallet-address (PII) redaction in logs, enabled with
 * `LOG_REDACT_WALLETS=true`. Addresses are truncated to `first4…last4` rather
 * than removed entirely so operators can still correlate events.
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import { Writable } from 'stream';
import winston from 'winston';
import logger, {
  REDACTED,
  isWalletRedactionEnabled,
  redactWalletAddresses,
  truncateWalletAddress,
} from '../utils/logger';

/** A well-formed Stellar address: 56 base32 chars starting with `G`. */
const WALLET = `G${'A'.repeat(55)}`;
const TRUNCATED = 'GAAA…AAAA';

function makeCapture() {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const transport = new winston.transports.Stream({
    stream: sink,
    format: winston.format.json(),
  });
  return { transport, lines };
}

describe('logger wallet-address redaction (Issue #1042)', () => {
  const original = process.env.LOG_REDACT_WALLETS;

  afterEach(() => {
    if (original === undefined) delete process.env.LOG_REDACT_WALLETS;
    else process.env.LOG_REDACT_WALLETS = original;
  });

  it('truncates an address to first4…last4', () => {
    expect(truncateWalletAddress(WALLET)).toBe(TRUNCATED);
  });

  it('fully redacts values too short to truncate', () => {
    expect(truncateWalletAddress('GABC')).toBe(REDACTED);
  });

  it('recursively redacts addresses in nested metadata', () => {
    const input = {
      message: `bet placed by ${WALLET}`,
      meta: { walletAddress: WALLET, amount: 5 },
      list: [WALLET],
    };

    const out = redactWalletAddresses(input) as typeof input;

    expect(out.message).toBe(`bet placed by ${TRUNCATED}`);
    expect(out.meta.walletAddress).toBe(TRUNCATED);
    expect(out.meta.amount).toBe(5);
    expect(out.list[0]).toBe(TRUNCATED);
    expect(JSON.stringify(out)).not.toContain(WALLET);
  });

  it('leaves non-wallet strings untouched', () => {
    expect(redactWalletAddresses({ path: '/api/rounds' })).toEqual({
      path: '/api/rounds',
    });
  });

  it('is enabled only for LOG_REDACT_WALLETS=true', () => {
    delete process.env.LOG_REDACT_WALLETS;
    expect(isWalletRedactionEnabled()).toBe(false);

    process.env.LOG_REDACT_WALLETS = 'true';
    expect(isWalletRedactionEnabled()).toBe(true);

    process.env.LOG_REDACT_WALLETS = 'TRUE';
    expect(isWalletRedactionEnabled()).toBe(true);

    process.env.LOG_REDACT_WALLETS = 'false';
    expect(isWalletRedactionEnabled()).toBe(false);
  });

  it('truncates wallet addresses in emitted records when enabled', async () => {
    process.env.LOG_REDACT_WALLETS = 'true';
    const { transport, lines } = makeCapture();
    logger.add(transport);
    try {
      logger.info('bet placed', { walletAddress: WALLET });
      await new Promise((resolve) => setImmediate(resolve));

      const record = JSON.parse(lines[lines.length - 1]);
      expect(record.walletAddress).toBe(TRUNCATED);
      expect(lines[lines.length - 1]).not.toContain(WALLET);
    } finally {
      logger.remove(transport);
    }
  });

  it('keeps full addresses when disabled', async () => {
    process.env.LOG_REDACT_WALLETS = 'false';
    const { transport, lines } = makeCapture();
    logger.add(transport);
    try {
      logger.info('bet placed', { walletAddress: WALLET });
      await new Promise((resolve) => setImmediate(resolve));

      const record = JSON.parse(lines[lines.length - 1]);
      expect(record.walletAddress).toBe(WALLET);
    } finally {
      logger.remove(transport);
    }
  });
});
