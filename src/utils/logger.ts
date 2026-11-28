import winston from 'winston';

/** Placeholder used when a value is redacted in full. */
export const REDACTED = '[REDACTED]';

/**
 * Stellar Ed25519 public keys are 56-character base32 strings starting with a
 * `G`. This matches a standalone address anywhere inside a log string.
 */
const STELLAR_ADDRESS_PATTERN = /\bG[A-Z2-7]{55}\b/g;

/**
 * Whether wallet-address redaction is enabled. Opt-in via
 * `LOG_REDACT_WALLETS=true` so default deployments keep full addresses (useful
 * for support/debugging) while privacy-sensitive deployments can truncate PII.
 */
export function isWalletRedactionEnabled(): boolean {
  return (process.env.LOG_REDACT_WALLETS ?? '').trim().toLowerCase() === 'true';
}

/**
 * Truncate a wallet address to its first and last four characters
 * (e.g. `GABC…WXYZ`). Short values are redacted in full so no meaningful
 * fragment of an address is preserved.
 */
export function truncateWalletAddress(address: string): string {
  if (address.length <= 8) return REDACTED;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/**
 * Recursively replace every Stellar wallet address contained in `value` with
 * its {@link truncateWalletAddress truncated} form. Non-string leaves and
 * non-wallet strings are returned unchanged, so this is safe to apply to
 * arbitrary log metadata.
 */
export function redactWalletAddresses<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(STELLAR_ADDRESS_PATTERN, (address) =>
      truncateWalletAddress(address),
    ) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactWalletAddresses(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactWalletAddresses(entry);
    }
    return out as unknown as T;
  }
  return value;
}

/**
 * Winston format that truncates wallet addresses in every field of a log
 * record. A no-op unless `LOG_REDACT_WALLETS=true` (Issue #1042).
 */
const redactWallets = winston.format((info) => {
  if (!isWalletRedactionEnabled()) return info;

  const record = info as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (typeof value === 'string' || (value !== null && typeof value === 'object')) {
      record[key] = redactWalletAddresses(value);
    }
  }
  return info;
});

// Augment winston.Logger type to include our custom method
declare global {
  namespace Express {
    interface Logger {
      withRequestId(requestId?: string): winston.Logger;
    }
  }
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    redactWallets(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});

/**
 * Create a child logger with request ID context.
 * Adds requestId to all log entries for that context.
 */
(logger as any).withRequestId = function (requestId?: string): winston.Logger {
  if (!requestId) return this;

  return this.child({ requestId });
};

export default logger;
