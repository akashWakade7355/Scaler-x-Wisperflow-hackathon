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
 * Return the standard UI colour for a transaction type: red for UDHAAR, green for JAMA.
 */
export function getTxColor(type: 'UDHAAR' | 'JAMA' | string): string {
  const normalizedType = String(type || '').trim().toUpperCase();
  return normalizedType === 'UDHAAR' ? '#DC2626' : '#16A34A';
}

/**
 * Format a transaction amount in INR with the shopkeeper sign convention:
 * '-' before UDHAAR (money out) and '+' before JAMA (money in).
 */
export function formatSignedTxAmount(
  type: 'UDHAAR' | 'JAMA' | string,
  amount: string | number | null | undefined
): string {
  const normalizedType = String(type || '').trim().toUpperCase();
  const cleaned =
    typeof amount === 'string' ? amount.replace(/[₹,\s]/g, '') : amount;
  const magnitude = Math.abs(Number(cleaned ?? 0));
  const prefix = normalizedType === 'UDHAAR' ? '-' : '+';
  return `${prefix}₹${formatINR(Number.isFinite(magnitude) ? magnitude : 0)}`;
}

/**
 * Generate a unique idempotency key for a transaction submission attempt.
 */
export function generateIdempotencyKey(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const extraPart = Math.random().toString(36).slice(2, 6);
  return `bk-${Date.now()}-${randomPart}${extraPart}`;
}
