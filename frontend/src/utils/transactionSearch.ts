import {
  RecentTransaction,
  TransactionRecord,
  TransactionType,
} from '../services/bolKhataApi';
import { formatDateTime, formatINR, formatSignedTxAmount } from './format';

export type DashboardFilter = 'TODAY' | 'ALL' | 'UDHAAR' | 'JAMA';

const IST_TIMEZONE = 'Asia/Kolkata';

export interface SearchableTransaction {
  id: number;
  customerId: number;
  customerName: string;
  type: TransactionType;
  amount: string;
  signedAmount?: string;
  description: string | null;
  originalText?: string | null;
  createdAt: string;
}

/**
 * Format a Date as YYYY-MM-DD in the Asia/Kolkata timezone.
 */
export function getISTDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Return true when an ISO timestamp falls on the current Asia/Kolkata calendar date.
 */
export function isTodayIST(
  isoString?: string | null,
  now: Date = new Date()
): boolean {
  if (!isoString) return false;
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return false;
  return getISTDateString(parsed) === getISTDateString(now);
}

/**
 * Normalize RecentTransaction and TransactionRecord into one uniform shape for display and search.
 */
export function normalizeDashboardTransaction(
  tx: RecentTransaction | TransactionRecord
): SearchableTransaction {
  const customerName =
    'customerName' in tx
      ? tx.customerName
      : tx.customer?.name || 'Customer';

  return {
    id: tx.id,
    customerId: tx.customerId,
    customerName,
    type: tx.type,
    amount: tx.amount,
    signedAmount: tx.signedAmount,
    description: tx.description,
    originalText: 'originalText' in tx ? tx.originalText : null,
    createdAt: tx.createdAt,
  };
}

/**
 * Check whether a transaction matches a user search query across customer, ID, amount, description, type, and date.
 */
export function matchesTransactionSearch(
  tx: SearchableTransaction,
  rawQuery: string
): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;

  const formattedAmount = formatINR(tx.amount);
  const sign = tx.type === 'UDHAAR' ? '-' : '+';
  const signedFormattedAmount = formatSignedTxAmount(tx.type, tx.signedAmount ?? tx.amount);
  const signedDecimal = tx.signedAmount || `${sign}${tx.amount}`;

  const searchableValues = [
    tx.customerName,
    String(tx.customerId),
    `#${tx.customerId}`,
    tx.amount,
    formattedAmount,
    signedDecimal,
    signedFormattedAmount,
    tx.description || '',
    tx.originalText || '',
    tx.type,
    formatDateTime(tx.createdAt),
    tx.createdAt,
  ];

  return searchableValues.some((value) =>
    value.toLowerCase().includes(query)
  );
}

/**
 * Return transactions belonging strictly to the selected dashboard tab, sorted newest first and filtered by search query.
 */
export function getVisibleDashboardTransactions({
  filter,
  transactions,
  query,
  now = new Date(),
}: {
  filter: DashboardFilter;
  transactions: Array<RecentTransaction | TransactionRecord>;
  query: string;
  now?: Date;
}): SearchableTransaction[] {
  const scopedList = transactions
    .map(normalizeDashboardTransaction)
    .filter((tx) => {
      if (filter === 'TODAY') return isTodayIST(tx.createdAt, now);
      if (filter === 'UDHAAR') return tx.type === 'UDHAAR';
      if (filter === 'JAMA') return tx.type === 'JAMA';
      return true;
    })
    .sort((a, b) => {
      const diff =
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return diff !== 0 ? diff : b.id - a.id;
    });

  if (!query.trim()) {
    return scopedList;
  }

  return scopedList.filter((tx) => matchesTransactionSearch(tx, query));
}

/**
 * Return the tab-appropriate empty state message for the Dashboard Transactions list.
 */
export function getEmptyTransactionsMessage(
  filter: DashboardFilter,
  backendOnline: boolean
): string {
  if (!backendOnline && filter === 'TODAY') {
    return 'Backend offline hai.';
  }
  if (filter === 'UDHAAR') {
    return 'No Udhaar transactions found.';
  }
  if (filter === 'JAMA') {
    return 'No Jama transactions found.';
  }
  return 'No transactions found.';
}
