import {
  RecentTransaction,
  TransactionRecord,
  TransactionType,
} from '../services/bolKhataApi';
import { formatDateTime, formatINR } from './format';

export type DashboardFilter = 'RECENT' | 'ALL' | 'UDHAAR' | 'JAMA';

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
  const signedFormattedAmount = `${sign}₹${formattedAmount}`;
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
 * Return transactions belonging strictly to the selected dashboard tab, filtered by the active search query.
 */
export function getVisibleDashboardTransactions({
  filter,
  recentTransactions,
  filteredTransactions,
  query,
}: {
  filter: DashboardFilter;
  recentTransactions: RecentTransaction[];
  filteredTransactions: TransactionRecord[];
  query: string;
}): SearchableTransaction[] {
  const scopedList: SearchableTransaction[] =
    filter === 'RECENT'
      ? recentTransactions.slice(0, 10).map(normalizeDashboardTransaction)
      : filteredTransactions
          .map(normalizeDashboardTransaction)
          .filter((tx) => (filter === 'ALL' ? true : tx.type === filter));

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
  if (!backendOnline && filter === 'RECENT') {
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
