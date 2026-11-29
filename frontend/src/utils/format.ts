/**
 * Format a decimal string or number in Indian Rupee (INR) notation while preserving decimals.
 */
export function formatINR(value: string | number | null | undefined): string {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric)) {
    return '0.00';
  }

  return numeric.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Format an ISO timestamp for readable display in the kirana ledger.
 */
export function formatDateTime(isoString?: string | null): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Generate a unique idempotency key for a transaction submission attempt.
 */
export function generateIdempotencyKey(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const extraPart = Math.random().toString(36).slice(2, 6);
  return `bk-${Date.now()}-${randomPart}${extraPart}`;
}
