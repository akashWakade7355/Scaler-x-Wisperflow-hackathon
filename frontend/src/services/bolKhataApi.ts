import { apiRequest } from './apiClient';

export type TransactionType = 'UDHAAR' | 'JAMA';

export type VoiceIntent =
  | 'ADD_CREDIT'
  | 'RECORD_REPAYMENT'
  | 'REPAY_FULL_BALANCE'
  | 'CHECK_BALANCE'
  | 'GET_CUSTOMER_BALANCE'
  | 'GET_INITIAL_UDHAAR'
  | 'GET_CUSTOMER_TRANSACTIONS'
  | 'TODAY_SUMMARY'
  | 'TODAY_UDHAAR_CUSTOMERS'
  | 'ALL_OUTSTANDING_CUSTOMERS'
  | 'CREATE_CUSTOMER'
  | 'UNKNOWN';

export interface CustomerRecord {
  id: number;
  name: string;
  phone: string | null;
  createdAt: string;
}

export interface CustomerBalance {
  customerId: number;
  name: string;
  totalUdhaar: string;
  totalJama: string;
  outstandingBalance: string;
}

export interface CustomerLedgerTransaction {
  id: number;
  type: TransactionType;
  amount: string;
  signedAmount?: string;
  description: string | null;
  originalText: string | null;
  createdAt: string;
}

export interface CustomerLedger {
  customer: CustomerRecord;
  totalUdhaar: string;
  totalJama: string;
  outstandingBalance: string;
  transactions: CustomerLedgerTransaction[];
}

export interface TransactionRecord {
  id: number;
  customerId: number;
  type: TransactionType;
  amount: string;
  signedAmount?: string;
  description: string | null;
  originalText: string | null;
  idempotencyKey: string;
  createdAt: string;
  customer?: {
    id: number;
    name: string;
    phone: string | null;
  };
}

export interface VoiceCustomerCandidate {
  id: number;
  name: string;
  phone: string | null;
}

export interface VoiceClarificationParameters {
  customerId?: number | null;
  customerName?: string | null;
  amount?: string | null;
  transactionType?: TransactionType | null;
  description?: string | null;
}

export interface VoiceClarificationOption {
  id: string;
  title: string;
  description: string;
  intent: VoiceIntent;
  parameters: VoiceClarificationParameters;
}

export interface VoiceParseResult {
  status?: 'clarification_required' | 'confirmation_required' | 'ready';
  originalInput?: string;
  identifiedCustomer?: string | null;
  intent: VoiceIntent;
  customer: {
    id: number;
    name: string;
  } | null;
  customerName?: string | null;
  phone?: string | null;
  initialUdhaarAmount?: string | null;
  outstandingBalance?: string | null;
  customerCandidates?: VoiceCustomerCandidate[];
  amount: string | null;
  transactionType: TransactionType | null;
  description: string | null;
  requiresConfirmation: boolean;
  needsClarification: boolean;
  clarificationQuestion: string | null;
  options?: VoiceClarificationOption[];
}

export interface InitialUdhaarReport {
  customer: CustomerRecord;
  initialUdhaar: {
    id: number;
    customerId: number;
    type: TransactionType;
    amount: string;
    signedAmount: string;
    description: string | null;
    originalText: string | null;
    createdAt: string;
  } | null;
  totalUdhaar: string;
  totalJama: string;
  outstandingBalance: string;
}

export type VoiceClarificationResolution =
  | {
      status: 'resolved';
      selectedOptionId: string;
      intent: VoiceIntent;
      resultType: 'CUSTOMER_BALANCE';
      data: CustomerBalance;
    }
  | {
      status: 'resolved';
      selectedOptionId: string;
      intent: VoiceIntent;
      resultType: 'INITIAL_UDHAAR';
      data: InitialUdhaarReport;
    }
  | {
      status: 'resolved';
      selectedOptionId: string;
      intent: VoiceIntent;
      resultType: 'CUSTOMER_LEDGER';
      data: CustomerLedger;
    }
  | {
      status: 'resolved';
      selectedOptionId: string;
      intent: VoiceIntent;
      resultType: 'TODAY_SUMMARY';
      data: DashboardSummary;
    }
  | {
      status: 'resolved';
      selectedOptionId: string;
      intent: VoiceIntent;
      resultType: 'TODAY_UDHAAR_CUSTOMERS';
      data: TodayUdhaarCustomersReport;
    }
  | {
      status: 'resolved';
      selectedOptionId: string;
      intent: VoiceIntent;
      resultType: 'ALL_OUTSTANDING_CUSTOMERS';
      data: OutstandingCustomersReport;
    }
  | {
      status: 'confirmation_required' | 'clarification_required';
      selectedOptionId: string;
      intent: VoiceIntent;
      parsed: VoiceParseResult;
    };

export interface DashboardSummary {
  totalOutstanding: string;
  todayUdhaar: string;
  todayJama: string;
  totalCustomers: number;
}

export interface RecentTransaction {
  id: number;
  customerId: number;
  customerName: string;
  type: TransactionType;
  amount: string;
  signedAmount?: string;
  description: string | null;
  createdAt: string;
}

export interface TodayUdhaarCustomerItem {
  customerId: number;
  customerName: string;
  totalUdhaar: string;
  transactionCount: number;
  lastTransactionAt: string;
}

export interface TodayUdhaarCustomersReport {
  success: boolean;
  date: string;
  totalCustomers: number;
  totalUdhaar: string;
  customers: TodayUdhaarCustomerItem[];
}

export interface OutstandingCustomerItem {
  customerId: number;
  customerName: string;
  totalUdhaar: string;
  totalJama: string;
  outstandingBalance: string;
}

export interface OutstandingCustomersReport {
  success: boolean;
  totalCustomers: number;
  totalOutstanding: string;
  customers: OutstandingCustomerItem[];
}

interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data: T;
}

export const healthApi = {
  check: () =>
    apiRequest<{ success: boolean; message: string; database: string }>('/health', {
      timeoutMs: 8000,
    }),
};

export const customerApi = {
  list: (search?: string) => {
    const trimmed = search?.trim();
    const query = trimmed ? `?search=${encodeURIComponent(trimmed)}` : '';
    return apiRequest<ApiResponse<CustomerRecord[]>>(`/api/customers${query}`);
  },

  create: (input: { name: string; phone?: string | null }) =>
    apiRequest<ApiResponse<CustomerRecord>>('/api/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        ...(input.phone ? { phone: input.phone } : {}),
      }),
    }),

  getById: (id: number) =>
    apiRequest<ApiResponse<CustomerRecord>>(`/api/customers/${id}`),

  getBalance: (id: number) =>
    apiRequest<ApiResponse<CustomerBalance>>(`/api/customers/${id}/balance`),

  getLedger: (id: number) =>
    apiRequest<ApiResponse<CustomerLedger>>(`/api/customers/${id}/ledger`),
};

export const transactionApi = {
  create: (input: {
    customerId: number;
    type: TransactionType;
    amount: string | number;
    description?: string | null;
    originalText?: string | null;
    idempotencyKey: string;
  }) =>
    apiRequest<ApiResponse<TransactionRecord>>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  repayFull: (input: {
    customerId: number;
    description?: string | null;
    originalText?: string | null;
    idempotencyKey: string;
  }) =>
    apiRequest<ApiResponse<TransactionRecord>>('/api/transactions/repay-full', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  list: (filters?: {
    customerId?: number;
    type?: TransactionType;
    period?: 'today';
  }) => {
    const params = new URLSearchParams();
    if (filters?.customerId !== undefined) {
      params.set('customerId', String(filters.customerId));
    }
    if (filters?.type) {
      params.set('type', filters.type);
    }
    if (filters?.period) {
      params.set('period', filters.period);
    }
    const qs = params.toString();
    return apiRequest<ApiResponse<TransactionRecord[]>>(
      `/api/transactions${qs ? `?${qs}` : ''}`
    );
  },
};

export const voiceApi = {
  parse: (text: string) =>
    apiRequest<ApiResponse<VoiceParseResult>>('/api/voice/parse', {
      method: 'POST',
      body: JSON.stringify({ text }),
      timeoutMs: 25000,
    }),

  resolveClarification: (input: {
    originalInput?: string;
    selectedOptionId: string;
    intent: VoiceIntent;
    parameters?: VoiceClarificationParameters;
  }) =>
    apiRequest<ApiResponse<VoiceClarificationResolution>>(
      '/api/voice/resolve-clarification',
      {
        method: 'POST',
        body: JSON.stringify(input),
        timeoutMs: 20000,
      }
    ),
};

export const dashboardApi = {
  getSummary: () =>
    apiRequest<ApiResponse<DashboardSummary>>('/api/dashboard/summary'),

  getRecentTransactions: () =>
    apiRequest<ApiResponse<RecentTransaction[]>>('/api/dashboard/recent-transactions'),

  getTodayUdhaarCustomers: () =>
    apiRequest<TodayUdhaarCustomersReport>('/api/dashboard/today-udhaar-customers'),

  getOutstandingCustomers: () =>
    apiRequest<OutstandingCustomersReport>('/api/dashboard/outstanding-customers'),
};
