import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  Platform,
  Modal,
  ActivityIndicator,
  Keyboard,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  SafeAreaProvider,
  initialWindowMetrics,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { ApiError } from './src/services/apiClient';
import {
  healthApi,
  customerApi,
  transactionApi,
  voiceApi,
  dashboardApi,
  CustomerRecord,
  CustomerBalance,
  CustomerLedger,
  DashboardSummary,
  TodayUdhaarCustomersReport,
  OutstandingCustomersReport,
  InitialUdhaarReport,
  TransactionRecord,
  TransactionType,
  VoiceParseResult,
  VoiceCustomerCandidate,
  VoiceClarificationOption,
  VoiceClarificationResolution,
} from './src/services/bolKhataApi';
import {
  formatINR,
  formatDateTime,
  formatSignedTxAmount,
  generateIdempotencyKey,
  getTxColor,
} from './src/utils/format';
import {
  DashboardFilter,
  getEmptyTransactionsMessage,
  getVisibleDashboardTransactions,
} from './src/utils/transactionSearch';

interface CustomerWithBalance extends CustomerRecord {
  balance: CustomerBalance | null;
}

interface PendingVoiceState {
  originalText: string;
  parsed: VoiceParseResult;
  selectedCustomer: { id: number; name: string } | null;
  idempotencyKey: string;
  createdCustomerForRetry?: CustomerRecord | null;
  partialFailureMessage?: string | null;
}

function BolKhataScreen() {
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({
    JakartaRegular: PlusJakartaSans_400Regular,
    JakartaMedium: PlusJakartaSans_500Medium,
    JakartaSemiBold: PlusJakartaSans_600SemiBold,
    JakartaBold: PlusJakartaSans_700Bold,
    JakartaExtraBold: PlusJakartaSans_800ExtraBold,
  });

  const [activeTab, setActiveTab] = useState<'voice' | 'customers' | 'dashboard'>('voice');
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // Voice tab state
  const [voiceText, setVoiceText] = useState('');
  const [voiceInputKey, setVoiceInputKey] = useState(0);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [isSavingTx, setIsSavingTx] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [pendingVoice, setPendingVoice] = useState<PendingVoiceState | null>(null);
  const [voiceBalanceResult, setVoiceBalanceResult] = useState<CustomerBalance | null>(null);
  const [voiceSummaryResult, setVoiceSummaryResult] = useState<DashboardSummary | null>(null);
  const [voiceTodayUdhaarReport, setVoiceTodayUdhaarReport] =
    useState<TodayUdhaarCustomersReport | null>(null);
  const [voiceOutstandingReport, setVoiceOutstandingReport] =
    useState<OutstandingCustomersReport | null>(null);
  const [voiceInitialUdhaarResult, setVoiceInitialUdhaarResult] =
    useState<InitialUdhaarReport | null>(null);
  const [voiceCustomerLedgerResult, setVoiceCustomerLedgerResult] =
    useState<CustomerLedger | null>(null);
  const [selectedClarificationOptionId, setSelectedClarificationOptionId] =
    useState<string | null>(null);
  const [isResolvingClarification, setIsResolvingClarification] =
    useState<boolean>(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const ignoreTextEventsUntilRef = useRef<number>(0);
  const voiceRequestSeqRef = useRef<number>(0);

  // Customers state
  const [customers, setCustomers] = useState<CustomerWithBalance[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchingCustomers, setIsSearchingCustomers] = useState(false);

  // Add Customer Modal state
  const [isAddModalVisible, setIsAddModalVisible] = useState(false);
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustOpeningUdhaar, setNewCustOpeningUdhaar] = useState('');

  // Customer Ledger Modal state
  const [selectedLedgerCustomerId, setSelectedLedgerCustomerId] = useState<number | null>(null);
  const [customerLedger, setCustomerLedger] = useState<CustomerLedger | null>(null);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [showManualTxForm, setShowManualTxForm] = useState(false);
  const [manualTxType, setManualTxType] = useState<TransactionType>('UDHAAR');
  const [manualTxAmount, setManualTxAmount] = useState('');
  const [manualTxDescription, setManualTxDescription] = useState('');
  const [manualTxIdempotencyKey, setManualTxIdempotencyKey] = useState<string | null>(null);
  const [isSavingManualTx, setIsSavingManualTx] = useState(false);

  // Dashboard state
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);
  const [dashboardTransactions, setDashboardTransactions] = useState<TransactionRecord[]>([]);
  const [dashboardFilter, setDashboardFilter] = useState<DashboardFilter>('TODAY');
  const [txSearchQuery, setTxSearchQuery] = useState('');
  const [isLoadingDashboardList, setIsLoadingDashboardList] = useState(false);

  const visibleDashboardTransactions = useMemo(
    () =>
      getVisibleDashboardTransactions({
        filter: dashboardFilter,
        transactions: dashboardTransactions,
        query: txSearchQuery,
      }),
    [dashboardFilter, dashboardTransactions, txSearchQuery]
  );

  const loadCustomersWithBalances = useCallback(async (query?: string) => {
    const custRes = await customerApi.list(query);
    const list = custRes.data || [];

    const enriched = await Promise.all(
      list.map(async (cust) => {
        try {
          const balRes = await customerApi.getBalance(cust.id);
          return { ...cust, balance: balRes.data };
        } catch {
          return { ...cust, balance: null };
        }
      })
    );

    setCustomers(enriched);
  }, []);

  const loadDashboardTransactions = useCallback(async (filter: DashboardFilter) => {
    setIsLoadingDashboardList(true);
    try {
      const res = await transactionApi.list(
        filter === 'TODAY'
          ? { period: 'today' }
          : filter === 'ALL'
            ? undefined
            : { type: filter }
      );
      setDashboardTransactions(res.data || []);
    } finally {
      setIsLoadingDashboardList(false);
    }
  }, []);

  const syncAllData = useCallback(
    async (overrideSearch?: string) => {
      setIsSyncing(true);
      try {
        await healthApi.check();
        setBackendOnline(true);
        setConnectionError(null);

        const activeSearch = overrideSearch !== undefined ? overrideSearch : searchQuery;
        const [summaryRes] = await Promise.all([
          dashboardApi.getSummary(),
          loadCustomersWithBalances(activeSearch),
          loadDashboardTransactions(dashboardFilter),
        ]);

        setDashboardSummary(summaryRes.data);
      } catch (err: any) {
        setBackendOnline(false);
        setConnectionError(
          err instanceof ApiError
            ? err.message
            : 'Unable to reach Bol-Khata backend.'
        );
      } finally {
        setIsSyncing(false);
      }
    },
    [searchQuery, dashboardFilter, loadCustomersWithBalances, loadDashboardTransactions]
  );

  useEffect(() => {
    syncAllData('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Backend search for customers
  useEffect(() => {
    if (!backendOnline) return;
    const timer = setTimeout(async () => {
      setIsSearchingCustomers(true);
      try {
        await loadCustomersWithBalances(searchQuery);
      } catch (err: any) {
        if (err instanceof ApiError && err.status === 0) {
          setBackendOnline(false);
          setConnectionError(err.message);
        }
      } finally {
        setIsSearchingCustomers(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery, backendOnline, loadCustomersWithBalances]);

  // Reload transactions when dashboard filter changes
  const handleSelectDashboardFilter = async (filter: DashboardFilter) => {
    setDashboardFilter(filter);
    if (!backendOnline) return;
    try {
      await loadDashboardTransactions(filter);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Transactions load nahi ho payi.');
    }
  };

  // Open customer ledger modal
  const openCustomerLedger = async (customerId: number) => {
    setSelectedLedgerCustomerId(customerId);
    setCustomerLedger(null);
    setLedgerError(null);
    setShowManualTxForm(false);
    setManualTxAmount('');
    setManualTxDescription('');
    setManualTxIdempotencyKey(null);
    setIsLoadingLedger(true);

    try {
      const [, ledgerRes] = await Promise.all([
        customerApi.getById(customerId),
        customerApi.getLedger(customerId),
      ]);
      setCustomerLedger(ledgerRes.data);
    } catch (err: any) {
      setLedgerError(err?.message || 'Customer ledger load nahi ho paya.');
    } finally {
      setIsLoadingLedger(false);
    }
  };

  const refreshOpenLedger = async (customerId: number) => {
    try {
      const ledgerRes = await customerApi.getLedger(customerId);
      setCustomerLedger(ledgerRes.data);
    } catch {
      // Ignore silent refresh errors when closing
    }
  };

  // POST /api/customers
  const handleAddCustomer = async () => {
    const trimmedName = newCustName.trim();
    if (!trimmedName) {
      Alert.alert('Naam Zaroori Hai', 'Kripya customer ka naam likhein.');
      return;
    }

    const trimmedPhone = newCustPhone.trim();
    const openingAmount = newCustOpeningUdhaar.trim();

    if (openingAmount && (!/^\d+(?:\.\d{1,2})?$/.test(openingAmount) || Number(openingAmount) <= 0)) {
      Alert.alert('Invalid Amount', 'Opening udhaar positive number hona chahiye.');
      return;
    }

    setIsCreatingCustomer(true);
    try {
      const createdRes = await customerApi.create({
        name: trimmedName,
        phone: trimmedPhone || null,
      });

      if (openingAmount && createdRes.data?.id) {
        await transactionApi.create({
          customerId: createdRes.data.id,
          type: 'UDHAAR',
          amount: openingAmount,
          description: 'Opening balance',
          idempotencyKey: generateIdempotencyKey(),
        });
      }

      await syncAllData();
      setNewCustName('');
      setNewCustPhone('');
      setNewCustOpeningUdhaar('');
      setIsAddModalVisible(false);
      Alert.alert('Customer Added', `${createdRes.data.name} save ho gaya.`);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Customer save nahi ho paya.');
    } finally {
      setIsCreatingCustomer(false);
    }
  };

  const resetVoiceDisplayResults = () => {
    setVoiceBalanceResult(null);
    setVoiceSummaryResult(null);
    setVoiceTodayUdhaarReport(null);
    setVoiceOutstandingReport(null);
    setVoiceInitialUdhaarResult(null);
    setVoiceCustomerLedgerResult(null);
  };

  // Fetch PostgreSQL balance for CHECK_BALANCE intent
  const fetchAndSpeakBalance = async (customerId: number) => {
    try {
      const balRes = await customerApi.getBalance(customerId);
      resetVoiceDisplayResults();
      setVoiceBalanceResult(balRes.data);
      Speech.speak(
        `${balRes.data.name} ka kul baki udhaar ${balRes.data.outstandingBalance} rupaye hai.`,
        { language: 'hi-IN' }
      );
    } catch (err: any) {
      setVoiceError(err?.message || 'Balance fetch nahi ho paya.');
    }
  };

  // Fetch PostgreSQL summary for TODAY_SUMMARY intent
  const fetchAndSpeakSummary = async () => {
    try {
      const sumRes = await dashboardApi.getSummary();
      resetVoiceDisplayResults();
      setVoiceSummaryResult(sumRes.data);
      setDashboardSummary(sumRes.data);
      Speech.speak(
        `Aaj ka udhaar ${sumRes.data.todayUdhaar} rupaye, jama ${sumRes.data.todayJama} rupaye, aur kul baki ${sumRes.data.totalOutstanding} rupaye hai.`,
        { language: 'hi-IN' }
      );
    } catch (err: any) {
      setVoiceError(err?.message || 'Dashboard summary fetch nahi ho paya.');
    }
  };

  // Fetch PostgreSQL report for TODAY_UDHAAR_CUSTOMERS intent
  const fetchAndSpeakTodayUdhaarCustomers = async () => {
    try {
      const report = await dashboardApi.getTodayUdhaarCustomers();
      resetVoiceDisplayResults();
      setVoiceTodayUdhaarReport(report);

      if (report.totalCustomers === 0) {
        Speech.speak('Aaj kisi customer ne udhaar nahi liya hai.', { language: 'hi-IN' });
      } else {
        Speech.speak(
          `Aaj ${report.totalCustomers} customers ne kul ${report.totalUdhaar} rupaye ka udhaar liya hai.`,
          { language: 'hi-IN' }
        );
      }
    } catch (err: any) {
      setVoiceError(err?.message || "Today's udhaar report fetch nahi ho paya.");
    }
  };

  // Fetch PostgreSQL report for ALL_OUTSTANDING_CUSTOMERS intent
  const fetchAndSpeakOutstandingCustomers = async () => {
    try {
      const report = await dashboardApi.getOutstandingCustomers();
      resetVoiceDisplayResults();
      setVoiceOutstandingReport(report);

      if (report.totalCustomers === 0) {
        Speech.speak('Abhi kisi bhi customer par koi udhaar baaki nahi hai.', {
          language: 'hi-IN',
        });
      } else {
        Speech.speak(
          `Kul ${report.totalCustomers} customers par ${report.totalOutstanding} rupaye ka udhaar baaki hai.`,
          { language: 'hi-IN' }
        );
      }
    } catch (err: any) {
      setVoiceError(err?.message || 'Outstanding customers report fetch nahi ho paya.');
    }
  };

  // Apply backend-resolved clarification result cleanly across read-only & confirmation flows
  const applyClarificationResolution = (
    resolution: VoiceClarificationResolution,
    originalText: string
  ) => {
    if (resolution.status === 'resolved') {
      setPendingVoice(null);
      setSelectedClarificationOptionId(null);
      resetVoiceDisplayResults();

      if (resolution.resultType === 'CUSTOMER_BALANCE') {
        const bal = resolution.data;
        setVoiceBalanceResult(bal);
        Speech.speak(
          `${bal.name} ka kul baki udhaar ${bal.outstandingBalance} rupaye hai.`,
          { language: 'hi-IN' }
        );
      } else if (resolution.resultType === 'INITIAL_UDHAAR') {
        const initialReport = resolution.data;
        setVoiceInitialUdhaarResult(initialReport);
        if (initialReport.initialUdhaar) {
          Speech.speak(
            `${initialReport.customer.name} ka pehla udhaar ${initialReport.initialUdhaar.amount} rupaye tha.`,
            { language: 'hi-IN' }
          );
        } else {
          Speech.speak(
            `${initialReport.customer.name} ka koi udhaar transaction nahi mila.`,
            { language: 'hi-IN' }
          );
        }
      } else if (resolution.resultType === 'CUSTOMER_LEDGER') {
        const ledger = resolution.data;
        setVoiceCustomerLedgerResult(ledger);
        Speech.speak(
          `${ledger.customer.name} ke kul ${ledger.transactions.length} transactions hain aur baki ${ledger.outstandingBalance} rupaye hai.`,
          { language: 'hi-IN' }
        );
      } else if (resolution.resultType === 'TODAY_SUMMARY') {
        setVoiceSummaryResult(resolution.data);
        setDashboardSummary(resolution.data);
        Speech.speak(
          `Aaj ka udhaar ${resolution.data.todayUdhaar} rupaye, jama ${resolution.data.todayJama} rupaye, aur kul baki ${resolution.data.totalOutstanding} rupaye hai.`,
          { language: 'hi-IN' }
        );
      } else if (resolution.resultType === 'TODAY_UDHAAR_CUSTOMERS') {
        setVoiceTodayUdhaarReport(resolution.data);
      } else if (resolution.resultType === 'ALL_OUTSTANDING_CUSTOMERS') {
        setVoiceOutstandingReport(resolution.data);
      }
      return;
    }

    // confirmation_required or follow-up clarification_required (e.g., duplicate customer candidates)
    setSelectedClarificationOptionId(null);
    setPendingVoice({
      originalText,
      parsed: resolution.parsed,
      selectedCustomer: resolution.parsed.customer,
      idempotencyKey: generateIdempotencyKey(),
    });
    if (resolution.parsed.needsClarification && resolution.parsed.clarificationQuestion) {
      Speech.speak(resolution.parsed.clarificationQuestion, { language: 'hi-IN' });
    }
  };

  // POST /api/voice/parse (Only interprets; never saves transactions directly)
  const handleAnalyzeVoice = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const reqSeq = ++voiceRequestSeqRef.current;

    // Immediately dismiss keyboard & blur TextInput without clearing dictated text
    Keyboard.dismiss();
    inputRef.current?.blur();

    setIsProcessingVoice(true);
    setIsResolvingClarification(false);
    setSelectedClarificationOptionId(null);
    setVoiceError(null);
    setPendingVoice(null);
    resetVoiceDisplayResults();

    try {
      const res = await voiceApi.parse(trimmed);
      if (reqSeq !== voiceRequestSeqRef.current) return;

      const parsed = res.data;

      setPendingVoice({
        originalText: trimmed,
        parsed,
        selectedCustomer: parsed.customer,
        idempotencyKey: generateIdempotencyKey(),
      });

      if (parsed.intent === 'CHECK_BALANCE' && parsed.customer && !parsed.needsClarification) {
        await fetchAndSpeakBalance(parsed.customer.id);
      } else if (
        parsed.intent === 'GET_INITIAL_UDHAAR' &&
        parsed.customer &&
        !parsed.needsClarification
      ) {
        const resolvedRes = await voiceApi.resolveClarification({
          originalInput: trimmed,
          selectedOptionId: 'direct_initial_udhaar',
          intent: 'GET_INITIAL_UDHAAR',
          parameters: { customerId: parsed.customer.id, customerName: parsed.customer.name },
        });
        if (reqSeq !== voiceRequestSeqRef.current) return;
        applyClarificationResolution(resolvedRes.data, trimmed);
      } else if (
        parsed.intent === 'GET_CUSTOMER_TRANSACTIONS' &&
        parsed.customer &&
        !parsed.needsClarification
      ) {
        const resolvedRes = await voiceApi.resolveClarification({
          originalInput: trimmed,
          selectedOptionId: 'direct_customer_transactions',
          intent: 'GET_CUSTOMER_TRANSACTIONS',
          parameters: { customerId: parsed.customer.id, customerName: parsed.customer.name },
        });
        if (reqSeq !== voiceRequestSeqRef.current) return;
        applyClarificationResolution(resolvedRes.data, trimmed);
      } else if (parsed.intent === 'TODAY_SUMMARY' && !parsed.needsClarification) {
        await fetchAndSpeakSummary();
      } else if (parsed.intent === 'TODAY_UDHAAR_CUSTOMERS' && !parsed.needsClarification) {
        await fetchAndSpeakTodayUdhaarCustomers();
      } else if (parsed.intent === 'ALL_OUTSTANDING_CUSTOMERS' && !parsed.needsClarification) {
        await fetchAndSpeakOutstandingCustomers();
      } else if (parsed.needsClarification && parsed.clarificationQuestion) {
        Speech.speak(parsed.clarificationQuestion, { language: 'hi-IN' });
      }
    } catch (err: any) {
      if (reqSeq !== voiceRequestSeqRef.current) return;
      setVoiceError(err?.message || 'Voice command parse nahi ho paya.');
    } finally {
      if (reqSeq === voiceRequestSeqRef.current) {
        setIsProcessingVoice(false);
      }
    }
  };

  // POST /api/voice/resolve-clarification when user taps one of the 3 suggestion cards
  const handleSelectClarificationOption = async (option: VoiceClarificationOption) => {
    if (!pendingVoice || isResolvingClarification) return;

    const reqSeq = ++voiceRequestSeqRef.current;
    const originalText = pendingVoice.originalText;

    setSelectedClarificationOptionId(option.id);
    setIsResolvingClarification(true);
    setVoiceError(null);

    try {
      const res = await voiceApi.resolveClarification({
        originalInput: originalText,
        selectedOptionId: option.id,
        intent: option.intent,
        parameters: option.parameters,
      });

      if (reqSeq !== voiceRequestSeqRef.current) return;
      applyClarificationResolution(res.data, originalText);
    } catch (err: any) {
      if (reqSeq !== voiceRequestSeqRef.current) return;
      setSelectedClarificationOptionId(null);
      setVoiceError(
        err?.message || 'Option execute nahi ho paya. Kripya dobara try karein.'
      );
    } finally {
      if (reqSeq === voiceRequestSeqRef.current) {
        setIsResolvingClarification(false);
      }
    }
  };

  // Candidate selection for duplicate customer names
  const handleSelectCandidate = async (candidate: VoiceCustomerCandidate) => {
    if (!pendingVoice || isResolvingClarification) return;

    if (
      pendingVoice.parsed.intent === 'GET_INITIAL_UDHAAR' ||
      pendingVoice.parsed.intent === 'GET_CUSTOMER_TRANSACTIONS'
    ) {
      const reqSeq = ++voiceRequestSeqRef.current;
      setIsResolvingClarification(true);
      setVoiceError(null);
      try {
        const res = await voiceApi.resolveClarification({
          originalInput: pendingVoice.originalText,
          selectedOptionId: 'candidate_resolution',
          intent: pendingVoice.parsed.intent,
          parameters: {
            customerId: candidate.id,
            customerName: candidate.name,
          },
        });
        if (reqSeq !== voiceRequestSeqRef.current) return;
        applyClarificationResolution(res.data, pendingVoice.originalText);
      } catch (err: any) {
        if (reqSeq !== voiceRequestSeqRef.current) return;
        setVoiceError(err?.message || 'Customer record fetch nahi ho paya.');
      } finally {
        if (reqSeq === voiceRequestSeqRef.current) {
          setIsResolvingClarification(false);
        }
      }
      return;
    }

    if (pendingVoice.parsed.intent === 'REPAY_FULL_BALANCE') {
      try {
        const balRes = await customerApi.getBalance(candidate.id);
        const outstanding = balRes.data.outstandingBalance;
        const hasDebt = Number(outstanding) > 0;

        const updatedParsed: VoiceParseResult = {
          ...pendingVoice.parsed,
          customer: { id: candidate.id, name: candidate.name },
          amount: outstanding,
          outstandingBalance: outstanding,
          transactionType: 'JAMA',
          needsClarification: !hasDebt,
          clarificationQuestion: hasDebt
            ? null
            : `${candidate.name} ka koi udhaar baaki nahi hai (Current balance: ₹0.00).`,
          requiresConfirmation: hasDebt,
        };

        setPendingVoice({
          ...pendingVoice,
          parsed: updatedParsed,
          selectedCustomer: { id: candidate.id, name: candidate.name },
        });
      } catch (err: any) {
        setVoiceError(err?.message || 'Customer balance fetch nahi ho paya.');
      }
      return;
    }

    const updatedParsed: VoiceParseResult = {
      ...pendingVoice.parsed,
      customer: { id: candidate.id, name: candidate.name },
      needsClarification:
        (pendingVoice.parsed.intent === 'ADD_CREDIT' ||
          pendingVoice.parsed.intent === 'RECORD_REPAYMENT') &&
        !pendingVoice.parsed.amount,
      clarificationQuestion:
        (pendingVoice.parsed.intent === 'ADD_CREDIT' ||
          pendingVoice.parsed.intent === 'RECORD_REPAYMENT') &&
          !pendingVoice.parsed.amount
          ? 'Amount missing hai. Kripya amount batayein.'
          : null,
    };

    updatedParsed.requiresConfirmation =
      (updatedParsed.intent === 'ADD_CREDIT' ||
        updatedParsed.intent === 'RECORD_REPAYMENT') &&
      !updatedParsed.needsClarification &&
      updatedParsed.amount !== null;

    setPendingVoice({
      ...pendingVoice,
      parsed: updatedParsed,
      selectedCustomer: { id: candidate.id, name: candidate.name },
    });

    if (updatedParsed.intent === 'CHECK_BALANCE') {
      await fetchAndSpeakBalance(candidate.id);
    }
  };

  const handleVoiceTextChange = (text: string) => {
    if (Date.now() < ignoreTextEventsUntilRef.current) {
      return;
    }
    setVoiceText(text);
  };

  const clearVoiceInputAfterSuccess = () => {
    // Ignore delayed native Android IME / EditText blur or clear onChangeText events
    ignoreTextEventsUntilRef.current = Date.now() + 400;
    Keyboard.dismiss();
    inputRef.current?.blur();
    inputRef.current?.clear();
    setVoiceText('');
    setPendingVoice(null);
    setVoiceError(null);
    setSelectedClarificationOptionId(null);
    setIsResolvingClarification(false);
    setVoiceInputKey((prev) => prev + 1);
  };

  // POST /api/transactions only after shopkeeper confirmation (reusing idempotencyKey on retry)
  const handleConfirmEntry = async () => {
    if (!pendingVoice) return;

    const { parsed, selectedCustomer, originalText, idempotencyKey } = pendingVoice;
    if (!selectedCustomer || !parsed.amount || !parsed.transactionType) {
      Alert.alert('Incomplete Entry', 'Customer aur valid amount zaroori hai.');
      return;
    }

    setIsSavingTx(true);
    setVoiceError(null);

    try {
      const txRes = await transactionApi.create({
        customerId: selectedCustomer.id,
        type: parsed.transactionType,
        amount: parsed.amount,
        description: parsed.description,
        originalText,
        idempotencyKey,
      });

      clearVoiceInputAfterSuccess();

      try {
        await syncAllData();
        if (selectedLedgerCustomerId === selectedCustomer.id) {
          await refreshOpenLedger(selectedCustomer.id);
        }
      } catch {
        // Post-save refresh failure should not revert input clearing or trigger retry
      }

      Speech.speak(
        `${selectedCustomer.name} ke ${txRes.data.amount} rupaye ${txRes.data.type === 'UDHAAR' ? 'udhaar' : 'jama'
        } likh liye gaye hain.`,
        { language: 'hi-IN' }
      );

      Alert.alert(
        'Saved',
        `${selectedCustomer.name} ke ₹${formatINR(
          txRes.data.amount
        )} ${txRes.data.type} save ho gaye.`
      );
    } catch (err: any) {
      const msg = err?.message || 'Transaction save nahi ho paya.';
      setVoiceError(msg);
      Alert.alert('Transaction Failed', msg);
      // Note: pendingVoice, voiceText, and idempotencyKey are intentionally preserved for safe retry
    } finally {
      setIsSavingTx(false);
    }
  };

  // POST /api/customers (+ optional initial UDHAAR transaction) after shopkeeper confirmation
  const handleConfirmCreateCustomer = async () => {
    if (!pendingVoice || pendingVoice.parsed.intent !== 'CREATE_CUSTOMER') return;

    const customerName = pendingVoice.parsed.customerName?.trim();
    if (!customerName) {
      Alert.alert('Incomplete Entry', 'Customer ka naam zaroori hai.');
      return;
    }

    const initialUdhaarAmount = pendingVoice.parsed.initialUdhaarAmount;
    const txDescription = pendingVoice.parsed.description;

    setIsSavingTx(true);
    setVoiceError(null);

    try {
      let targetCustomer = pendingVoice.createdCustomerForRetry || null;

      if (!targetCustomer) {
        const createdRes = await customerApi.create({
          name: customerName,
          phone: pendingVoice.parsed.phone || null,
        });
        targetCustomer = createdRes.data;
      }

      if (initialUdhaarAmount) {
        try {
          const txRes = await transactionApi.create({
            customerId: targetCustomer.id,
            type: 'UDHAAR',
            amount: initialUdhaarAmount,
            description: txDescription || 'Initial udhaar',
            originalText: pendingVoice.originalText,
            idempotencyKey: pendingVoice.idempotencyKey,
          });

          clearVoiceInputAfterSuccess();

          try {
            await syncAllData();
          } catch {
            // Post-save refresh failure should not revert input clearing
          }

          Speech.speak(
            `${targetCustomer.name} add ho gaya aur ${txRes.data.amount} rupaye udhaar likh liya gaya hai.`,
            { language: 'hi-IN' }
          );

          Alert.alert(
            'Customer & Udhaar Saved',
            `${targetCustomer.name} added successfully with ₹${formatINR(
              txRes.data.amount
            )} initial udhaar.`
          );
          return;
        } catch (txErr: any) {
          // If retry gets 409 duplicate, the initial transaction already exists in DB
          if (txErr instanceof ApiError && txErr.status === 409) {
            clearVoiceInputAfterSuccess();
            try {
              await syncAllData();
            } catch {
              // Ignore silent refresh error
            }
            Alert.alert(
              'Already Recorded',
              `${targetCustomer.name} aur uska ₹${formatINR(
                initialUdhaarAmount
              )} initial udhaar pehle hi record ho chuka hai.`
            );
            return;
          }

          const txMsg = txErr?.message || 'Initial udhaar save nahi ho paya.';
          const partialMsg = `${targetCustomer.name} create ho gaya hai, lekin ₹${formatINR(
            initialUdhaarAmount
          )} initial udhaar record nahi ho paya (${txMsg}). Retry dabayein — naya customer nahi banega.`;

          setPendingVoice((prev) =>
            prev
              ? {
                ...prev,
                selectedCustomer: {
                  id: targetCustomer!.id,
                  name: targetCustomer!.name,
                },
                createdCustomerForRetry: targetCustomer,
                partialFailureMessage: partialMsg,
              }
              : null
          );
          setVoiceError(partialMsg);

          try {
            await syncAllData();
          } catch {
            // Ignore silent refresh error
          }

          Alert.alert('Partial Save — Retry Udhaar', partialMsg);
          return;
        }
      }

      clearVoiceInputAfterSuccess();

      try {
        await syncAllData();
      } catch {
        // Ignore silent refresh error after customer creation succeeded
      }

      Speech.speak(
        `Naya customer ${targetCustomer.name} add ho gaya hai.`,
        { language: 'hi-IN' }
      );

      Alert.alert(
        'Customer Created',
        `${targetCustomer.name} add ho gaya.`
      );
    } catch (err: any) {
      const msg = err?.message || 'Customer save nahi ho paya.';
      setVoiceError(msg);
      Alert.alert('Customer Creation Failed', msg);
    } finally {
      setIsSavingTx(false);
    }
  };

  // POST /api/transactions/repay-full only after shopkeeper confirms REPAY_FULL_BALANCE
  const handleConfirmRepayFull = async () => {
    if (!pendingVoice || pendingVoice.parsed.intent !== 'REPAY_FULL_BALANCE') return;

    const { selectedCustomer, parsed, originalText, idempotencyKey } = pendingVoice;
    if (!selectedCustomer) {
      Alert.alert('Incomplete Entry', 'Customer zaroori hai.');
      return;
    }

    setIsSavingTx(true);
    setVoiceError(null);

    try {
      const txRes = await transactionApi.repayFull({
        customerId: selectedCustomer.id,
        description: parsed.description || 'Full outstanding balance cleared',
        originalText,
        idempotencyKey,
      });

      clearVoiceInputAfterSuccess();

      try {
        await syncAllData();
        if (selectedLedgerCustomerId === selectedCustomer.id) {
          await refreshOpenLedger(selectedCustomer.id);
        }
      } catch {
        // Post-save refresh failure should not revert input clearing
      }

      Speech.speak(
        `${selectedCustomer.name} ka poora ${txRes.data.amount} rupaye jama ho gaya hai. Hisaab clear hai.`,
        { language: 'hi-IN' }
      );

      Alert.alert(
        'Hisaab Cleared',
        `${selectedCustomer.name} ke ₹${formatINR(
          txRes.data.amount
        )} JAMA save ho gaye. Balance ab ₹0.00 hai.`
      );
    } catch (err: any) {
      const msg = err?.message || 'Full repayment save nahi ho paya.';
      setVoiceError(msg);
      Alert.alert('Repayment Failed', msg);
    } finally {
      setIsSavingTx(false);
    }
  };

  // Manual transaction inside Customer Ledger modal (reuses idempotencyKey on retry)
  const handleSaveManualTransaction = async () => {
    if (!selectedLedgerCustomerId) return;
    const trimmedAmt = manualTxAmount.trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(trimmedAmt) || Number(trimmedAmt) <= 0) {
      Alert.alert('Invalid Amount', 'Kripya 0 se zyada valid amount daalein.');
      return;
    }

    const keyToUse = manualTxIdempotencyKey || generateIdempotencyKey();
    if (!manualTxIdempotencyKey) {
      setManualTxIdempotencyKey(keyToUse);
    }

    setIsSavingManualTx(true);
    try {
      await transactionApi.create({
        customerId: selectedLedgerCustomerId,
        type: manualTxType,
        amount: trimmedAmt,
        description: manualTxDescription.trim() || null,
        idempotencyKey: keyToUse,
      });

      await Promise.all([refreshOpenLedger(selectedLedgerCustomerId), syncAllData()]);
      setManualTxAmount('');
      setManualTxDescription('');
      setManualTxIdempotencyKey(null);
      setShowManualTxForm(false);
      Alert.alert('Saved', 'Transaction successfully record ho gaya.');
    } catch (err: any) {
      Alert.alert('Transaction Rejected', err?.message || 'Transaction save nahi ho paya.');
    } finally {
      setIsSavingManualTx(false);
    }
  };

  const getInitials = (name: string) =>
    name
      .split(' ')
      .filter(Boolean)
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?';

  if (!fontsLoaded) return null;

  const pendingCustomersCount = customers.filter(
    (c) => Number(c.balance?.outstandingBalance || 0) > 0
  ).length;

  const canConfirmPending =
    pendingVoice !== null &&
    (pendingVoice.parsed.intent === 'ADD_CREDIT' ||
      pendingVoice.parsed.intent === 'RECORD_REPAYMENT') &&
    pendingVoice.selectedCustomer !== null &&
    pendingVoice.parsed.amount !== null &&
    pendingVoice.parsed.transactionType !== null;

  const canConfirmCreateCustomer =
    pendingVoice !== null &&
    pendingVoice.parsed.intent === 'CREATE_CUSTOMER' &&
    !pendingVoice.parsed.needsClarification &&
    Boolean(pendingVoice.parsed.customerName);

  const canConfirmRepayFull =
    pendingVoice !== null &&
    pendingVoice.parsed.intent === 'REPAY_FULL_BALANCE' &&
    !pendingVoice.parsed.needsClarification &&
    pendingVoice.selectedCustomer !== null &&
    Number(pendingVoice.parsed.amount || 0) > 0;

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + (Platform.OS === 'android' ? 14 : 10),
            paddingLeft: Math.max(20, insets.left),
            paddingRight: Math.max(20, insets.right),
          },
        ]}
      >
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Bol-Khata</Text>
          <Text style={styles.headerSub}>Smart Voice Ledger</Text>
        </View>
      </View>

      {/* Hero Balance Card */}
      <View style={styles.heroCard}>
        <View style={styles.heroLeft}>
          <Text style={styles.heroLabel}>TOTAL MARKET UDHAAR</Text>
          <Text style={styles.heroAmount}>
            ₹{dashboardSummary ? formatINR(dashboardSummary.totalOutstanding) : '0.00'}
          </Text>
          <Text style={styles.heroFootnote}>
            {backendOnline
              ? `${pendingCustomersCount} pending • ${dashboardSummary?.totalCustomers ?? customers.length} total customers`
              : 'Backend offline — tap Retry below'}
          </Text>
        </View>
        <View style={styles.heroIconBox}>
          <Ionicons name="wallet-outline" size={28} color="#38BDF8" />
        </View>
      </View>

      {connectionError ? (
        <View style={styles.errorBanner}>
          <Ionicons name="warning-outline" size={16} color="#B91C1C" />
          <Text style={styles.errorBannerText}>{connectionError}</Text>
          <TouchableOpacity onPress={() => syncAllData()}>
            <Text style={styles.retryLink}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView
        style={styles.body}
        contentContainerStyle={{ paddingBottom: 28 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {activeTab === 'voice' && (
          <View>
            <Text style={[styles.sectionTitle, { marginTop: 4 }]}>
              Bol Kar Entry Karein
            </Text>
            <Text style={styles.helperText}>
              Box par tap karein aur Wispr Flow mic se Hindi/Hinglish/English mein bolein:
            </Text>

            <View style={styles.voiceCard}>
              <TextInput
                key={voiceInputKey}
                ref={inputRef}
                style={styles.textInput}
                placeholder='Bolein: "Amit ke 500 rupaye udhaar mein likh lo..."'
                placeholderTextColor="#94A3B8"
                multiline
                value={voiceText}
                onChangeText={handleVoiceTextChange}
                onFocus={() => {
                  ignoreTextEventsUntilRef.current = 0;
                }}
              />

              <View style={styles.voiceFooter}>
                <TouchableOpacity
                  style={styles.clearBtn}
                  onPress={() => {
                    ignoreTextEventsUntilRef.current = Date.now() + 300;
                    Keyboard.dismiss();
                    inputRef.current?.blur();
                    inputRef.current?.clear();
                    voiceRequestSeqRef.current += 1;
                    setVoiceText('');
                    setPendingVoice(null);
                    setVoiceError(null);
                    setSelectedClarificationOptionId(null);
                    setIsResolvingClarification(false);
                    resetVoiceDisplayResults();
                    setVoiceInputKey((prev) => prev + 1);
                  }}
                >
                  <Text style={styles.clearBtnText}>Clear</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    (!voiceText.trim() || isProcessingVoice) && { opacity: 0.6 },
                  ]}
                  onPress={() => handleAnalyzeVoice(voiceText)}
                  disabled={!voiceText.trim() || isProcessingVoice}
                >
                  {isProcessingVoice ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Ionicons name="sparkles" size={16} color="#FFF" />
                  )}
                  <Text style={styles.primaryBtnText}>
                    {isProcessingVoice ? 'Samajh raha hai...' : 'Hisaab Nikalo'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {voiceError ? (
              <View style={styles.voiceErrorCard}>
                <Ionicons name="alert-circle" size={18} color="#DC2626" />
                <Text style={styles.voiceErrorText}>{voiceError}</Text>
              </View>
            ) : null}

            {/* Clarification / Interactive AI Options / Candidate Selection Card */}
            {pendingVoice &&
              !canConfirmPending &&
              !canConfirmCreateCustomer &&
              !canConfirmRepayFull &&
              !voiceBalanceResult &&
              !voiceSummaryResult &&
              !voiceTodayUdhaarReport &&
              !voiceOutstandingReport &&
              !voiceInitialUdhaarResult &&
              !voiceCustomerLedgerResult ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>Clarification Zaroori Hai</Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#FEF3C7' }]}>
                    <Text style={[styles.pillText, { color: '#B45309' }]}>
                      {pendingVoice.parsed.options && pendingVoice.parsed.options.length > 0
                        ? 'CHOOSE OPTION'
                        : pendingVoice.parsed.intent}
                    </Text>
                  </View>
                </View>

                <Text style={styles.clarificationText}>
                  {pendingVoice.parsed.clarificationQuestion ||
                    'Kripya neeche diye gaye options mein se ek select karein:'}
                </Text>

                {pendingVoice.parsed.options &&
                  pendingVoice.parsed.options.length > 0 &&
                  !pendingVoice.parsed.customerCandidates ? (
                  <View style={styles.candidateList}>
                    <Text style={styles.candidateTitle}>
                      Aap kya dekhna ya karna chahte hain?
                    </Text>
                    {pendingVoice.parsed.options.map((opt) => {
                      const isSelected = selectedClarificationOptionId === opt.id;
                      return (
                        <TouchableOpacity
                          key={opt.id}
                          style={[
                            styles.optionCard,
                            isSelected && styles.optionCardSelected,
                            isResolvingClarification && !isSelected && { opacity: 0.65 },
                          ]}
                          activeOpacity={0.85}
                          disabled={isResolvingClarification}
                          onPress={() => handleSelectClarificationOption(opt)}
                        >
                          <View style={{ flex: 1, marginRight: 10 }}>
                            <Text style={styles.optionTitle}>{opt.title}</Text>
                            <Text style={styles.optionDesc}>{opt.description}</Text>
                          </View>
                          {isSelected && isResolvingClarification ? (
                            <ActivityIndicator size="small" color="#2563EB" />
                          ) : (
                            <Ionicons
                              name="chevron-forward"
                              size={18}
                              color={isSelected ? '#2563EB' : '#64748B'}
                            />
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ) : null}

                {pendingVoice.parsed.customerCandidates &&
                  pendingVoice.parsed.customerCandidates.length > 0 ? (
                  <View style={styles.candidateList}>
                    <Text style={styles.candidateTitle}>Customer Select Karein:</Text>
                    {pendingVoice.parsed.customerCandidates.map((cand) => (
                      <TouchableOpacity
                        key={cand.id}
                        style={styles.candidateBtn}
                        disabled={isResolvingClarification}
                        onPress={() => handleSelectCandidate(cand)}
                      >
                        <View>
                          <Text style={styles.candidateName}>
                            {cand.name}
                          </Text>
                          <Text style={styles.candidatePhone}>
                            {cand.phone || 'No phone saved'}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color="#2563EB" />
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}

                {pendingVoice.parsed.customerCandidates &&
                  pendingVoice.parsed.customerCandidates.length === 0 ? (
                  <TouchableOpacity
                    style={[styles.addCustBtn, { marginTop: 12, alignSelf: 'flex-start' }]}
                    onPress={() => setIsAddModalVisible(true)}
                  >
                    <Ionicons name="person-add" size={15} color="#FFF" />
                    <Text style={styles.addCustBtnText}>+ Naya Customer Banayein</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {/* Confirmation Card for CREATE_CUSTOMER */}
            {canConfirmCreateCustomer && pendingVoice ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>
                    {pendingVoice.createdCustomerForRetry
                      ? 'Initial Udhaar Retry Karein'
                      : 'Naya Customer Verify Karein'}
                  </Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#EFF6FF' }]}>
                    <Text style={[styles.pillText, { color: '#2563EB' }]}>
                      {pendingVoice.parsed.initialUdhaarAmount
                        ? '+ CUSTOMER & UDHAAR'
                        : '+ NEW CUSTOMER'}
                    </Text>
                  </View>
                </View>

                {pendingVoice.partialFailureMessage ? (
                  <View style={[styles.voiceErrorCard, { marginBottom: 12 }]}>
                    <Ionicons name="warning" size={18} color="#DC2626" />
                    <Text style={styles.voiceErrorText}>
                      {pendingVoice.partialFailureMessage}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Customer</Text>
                    <Text style={styles.detailVal}>
                      {pendingVoice.createdCustomerForRetry
                        ? pendingVoice.createdCustomerForRetry.name
                        : pendingVoice.parsed.customerName}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.detailRow,
                      !pendingVoice.parsed.initialUdhaarAmount && { borderBottomWidth: 0 },
                    ]}
                  >
                    <Text style={styles.detailKey}>Phone</Text>
                    <Text style={styles.detailVal}>
                      {pendingVoice.parsed.phone || 'Not provided'}
                    </Text>
                  </View>
                  {pendingVoice.parsed.initialUdhaarAmount ? (
                    <View
                      style={[
                        styles.detailRow,
                        !pendingVoice.parsed.description && { borderBottomWidth: 0 },
                      ]}
                    >
                      <Text style={styles.detailKey}>Initial Udhaar</Text>
                      <Text style={[styles.detailVal, { color: getTxColor('UDHAAR') }]}>
                        {formatSignedTxAmount('UDHAAR', pendingVoice.parsed.initialUdhaarAmount)}
                      </Text>
                    </View>
                  ) : null}
                  {pendingVoice.parsed.initialUdhaarAmount &&
                    pendingVoice.parsed.description ? (
                    <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                      <Text style={styles.detailKey}>Description</Text>
                      <Text style={[styles.detailVal, { maxWidth: '62%' }]} numberOfLines={2}>
                        {pendingVoice.parsed.description}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.confirmActions}>
                  <TouchableOpacity
                    style={styles.undoBtn}
                    onPress={() => {
                      setPendingVoice(null);
                      setVoiceError(null);
                    }}
                    disabled={isSavingTx}
                  >
                    <Text style={styles.undoBtnText}>Cancel</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.confirmBtn, isSavingTx && { opacity: 0.7 }]}
                    onPress={handleConfirmCreateCustomer}
                    disabled={isSavingTx}
                  >
                    {isSavingTx ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Ionicons name="person-add" size={18} color="#FFF" />
                    )}
                    <Text style={styles.confirmBtnText}>
                      {isSavingTx
                        ? 'Saving...'
                        : pendingVoice.createdCustomerForRetry
                          ? 'Retry Initial Udhaar'
                          : 'Confirm & Create'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* Confirmation Card for REPAY_FULL_BALANCE */}
            {canConfirmRepayFull && pendingVoice ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>Poora Hisaab Clear Karein</Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#F0FDF4' }]}>
                    <Text style={[styles.pillText, { color: '#16A34A' }]}>
                      FULL JAMA
                    </Text>
                  </View>
                </View>

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Customer</Text>
                    <Text style={styles.detailVal}>
                      {pendingVoice.selectedCustomer?.name}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Current Outstanding</Text>
                    <Text style={[styles.detailVal, { color: '#DC2626' }]}>
                      ₹{formatINR(pendingVoice.parsed.outstandingBalance || pendingVoice.parsed.amount)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Repayment Amount</Text>
                    <Text style={[styles.detailVal, { color: getTxColor('JAMA') }]}>
                      {formatSignedTxAmount('JAMA', pendingVoice.parsed.amount)}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Transaction Type</Text>
                    <Text style={[styles.detailVal, { color: '#16A34A' }]}>JAMA</Text>
                  </View>
                </View>

                <View style={styles.confirmActions}>
                  <TouchableOpacity
                    style={styles.undoBtn}
                    onPress={() => {
                      setPendingVoice(null);
                      setVoiceError(null);
                    }}
                    disabled={isSavingTx}
                  >
                    <Text style={styles.undoBtnText}>Cancel</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.confirmBtn, isSavingTx && { opacity: 0.7 }]}
                    onPress={handleConfirmRepayFull}
                    disabled={isSavingTx}
                  >
                    {isSavingTx ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Ionicons name="checkmark-done-circle" size={18} color="#FFF" />
                    )}
                    <Text style={styles.confirmBtnText}>
                      {isSavingTx ? 'Clearing...' : 'Confirm Full Jama'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* Confirmation Card for ADD_CREDIT & RECORD_REPAYMENT */}
            {canConfirmPending && pendingVoice ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>Entry Verify Karein</Text>
                  <View
                    style={[
                      styles.pillBadge,
                      {
                        backgroundColor:
                          pendingVoice.parsed.transactionType === 'UDHAAR'
                            ? '#FEF2F2'
                            : '#F0FDF4',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        {
                          color:
                            pendingVoice.parsed.transactionType === 'UDHAAR'
                              ? '#DC2626'
                              : '#16A34A',
                        },
                      ]}
                    >
                      {pendingVoice.parsed.transactionType === 'UDHAAR'
                        ? '- UDHAAR'
                        : '+ JAMA'}
                    </Text>
                  </View>
                </View>

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Customer</Text>
                    <Text style={styles.detailVal}>
                      {pendingVoice.selectedCustomer?.name}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Amount</Text>
                    <Text
                      style={[
                        styles.detailVal,
                        { color: getTxColor(pendingVoice.parsed.transactionType!) },
                      ]}
                    >
                      {formatSignedTxAmount(
                        pendingVoice.parsed.transactionType!,
                        pendingVoice.parsed.amount
                      )}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Note / Command</Text>
                    <Text style={[styles.detailVal, { maxWidth: '62%' }]} numberOfLines={2}>
                      {pendingVoice.parsed.description || pendingVoice.originalText}
                    </Text>
                  </View>
                </View>

                <View style={styles.confirmActions}>
                  <TouchableOpacity
                    style={styles.undoBtn}
                    onPress={() => {
                      setPendingVoice(null);
                      setVoiceError(null);
                    }}
                    disabled={isSavingTx}
                  >
                    <Text style={styles.undoBtnText}>Cancel</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.confirmBtn, isSavingTx && { opacity: 0.7 }]}
                    onPress={handleConfirmEntry}
                    disabled={isSavingTx}
                  >
                    {isSavingTx ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Ionicons name="checkmark-circle" size={18} color="#FFF" />
                    )}
                    <Text style={styles.confirmBtnText}>
                      {isSavingTx ? 'Saving...' : 'Confirm & Save'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* CHECK_BALANCE PostgreSQL Result Card */}
            {voiceBalanceResult ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>
                    {voiceBalanceResult.name}
                  </Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#EFF6FF' }]}>
                    <Text style={[styles.pillText, { color: '#2563EB' }]}>LIVE BALANCE</Text>
                  </View>
                </View>

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Udhaar</Text>
                    <Text style={styles.detailVal}>
                      ₹{formatINR(voiceBalanceResult.totalUdhaar)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Jama</Text>
                    <Text style={[styles.detailVal, { color: '#16A34A' }]}>
                      ₹{formatINR(voiceBalanceResult.totalJama)}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Outstanding Balance</Text>
                    <Text style={[styles.detailVal, styles.amountHighlight]}>
                      ₹{formatINR(voiceBalanceResult.outstandingBalance)}
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  style={styles.secondaryCardBtn}
                  onPress={() => openCustomerLedger(voiceBalanceResult.customerId)}
                >
                  <Ionicons name="receipt-outline" size={16} color="#2563EB" />
                  <Text style={styles.secondaryCardBtnText}>
                    Open Full Ledger
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* GET_INITIAL_UDHAAR PostgreSQL Result Card */}
            {voiceInitialUdhaarResult ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>
                    {voiceInitialUdhaarResult.customer.name}
                  </Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#FEF2F2' }]}>
                    <Text style={[styles.pillText, { color: '#DC2626' }]}>INITIAL UDHAAR</Text>
                  </View>
                </View>

                {voiceInitialUdhaarResult.initialUdhaar ? (
                  <View style={styles.detailGrid}>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>First Udhaar</Text>
                      <Text style={[styles.detailVal, { color: getTxColor('UDHAAR') }]}>
                        {formatSignedTxAmount(
                          'UDHAAR',
                          voiceInitialUdhaarResult.initialUdhaar.signedAmount ??
                            voiceInitialUdhaarResult.initialUdhaar.amount
                        )}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Date</Text>
                      <Text style={styles.detailVal}>
                        {formatDateTime(voiceInitialUdhaarResult.initialUdhaar.createdAt)}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Note</Text>
                      <Text style={[styles.detailVal, { maxWidth: '62%' }]} numberOfLines={2}>
                        {voiceInitialUdhaarResult.initialUdhaar.description ||
                          voiceInitialUdhaarResult.initialUdhaar.originalText ||
                          'Initial udhaar'}
                      </Text>
                    </View>
                    <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                      <Text style={styles.detailKey}>Current Outstanding</Text>
                      <Text style={[styles.detailVal, styles.amountHighlight]}>
                        ₹{formatINR(voiceInitialUdhaarResult.outstandingBalance)}
                      </Text>
                    </View>
                  </View>
                ) : (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      {voiceInitialUdhaarResult.customer.name} ka abhi koi udhaar record nahi hai.
                    </Text>
                  </View>
                )}

                <TouchableOpacity
                  style={styles.secondaryCardBtn}
                  onPress={() => openCustomerLedger(voiceInitialUdhaarResult.customer.id)}
                >
                  <Ionicons name="receipt-outline" size={16} color="#2563EB" />
                  <Text style={styles.secondaryCardBtnText}>Open Full Ledger</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* GET_CUSTOMER_TRANSACTIONS PostgreSQL Result Card */}
            {voiceCustomerLedgerResult ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>
                    {voiceCustomerLedgerResult.customer.name}
                  </Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#EFF6FF' }]}>
                    <Text style={[styles.pillText, { color: '#2563EB' }]}>
                      {voiceCustomerLedgerResult.transactions.length} ENTRIES
                    </Text>
                  </View>
                </View>

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Udhaar</Text>
                    <Text style={[styles.detailVal, { color: '#DC2626' }]}>
                      ₹{formatINR(voiceCustomerLedgerResult.totalUdhaar)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Jama</Text>
                    <Text style={[styles.detailVal, { color: '#16A34A' }]}>
                      ₹{formatINR(voiceCustomerLedgerResult.totalJama)}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Outstanding Balance</Text>
                    <Text style={[styles.detailVal, styles.amountHighlight]}>
                      ₹{formatINR(voiceCustomerLedgerResult.outstandingBalance)}
                    </Text>
                  </View>
                </View>

                {voiceCustomerLedgerResult.transactions.length === 0 ? (
                  <View style={[styles.emptyCard, { marginTop: 10 }]}>
                    <Text style={styles.emptyText}>
                      Is customer ka abhi koi transaction nahi hai.
                    </Text>
                  </View>
                ) : (
                  <View style={{ marginTop: 8 }}>
                    {voiceCustomerLedgerResult.transactions.slice(0, 6).map((tx) => (
                      <View key={tx.id} style={styles.ledgerRow}>
                        <View style={{ flex: 1, marginRight: 12 }}>
                          <Text style={styles.customerName}>{tx.type}</Text>
                          <Text style={styles.customerItem}>
                            {tx.description || tx.originalText || 'Entry'}
                          </Text>
                          <Text style={styles.customerTime}>
                            {formatDateTime(tx.createdAt)}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.balanceAmt,
                            { color: getTxColor(tx.type), flexShrink: 0, textAlign: 'right' },
                          ]}
                        >
                          {formatSignedTxAmount(tx.type, tx.signedAmount ?? tx.amount)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                <TouchableOpacity
                  style={styles.secondaryCardBtn}
                  onPress={() => openCustomerLedger(voiceCustomerLedgerResult.customer.id)}
                >
                  <Ionicons name="receipt-outline" size={16} color="#2563EB" />
                  <Text style={styles.secondaryCardBtnText}>Open Full Ledger</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* TODAY_SUMMARY PostgreSQL Result Card */}
            {voiceSummaryResult ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>Aaj Ka Khata Summary</Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#EFF6FF' }]}>
                    <Text style={[styles.pillText, { color: '#2563EB' }]}>TODAY IST</Text>
                  </View>
                </View>

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Today's Udhaar</Text>
                    <Text style={[styles.detailVal, { color: '#DC2626' }]}>
                      ₹{formatINR(voiceSummaryResult.todayUdhaar)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Today's Jama</Text>
                    <Text style={[styles.detailVal, { color: '#16A34A' }]}>
                      ₹{formatINR(voiceSummaryResult.todayJama)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Outstanding</Text>
                    <Text style={[styles.detailVal, styles.amountHighlight]}>
                      ₹{formatINR(voiceSummaryResult.totalOutstanding)}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Total Customers</Text>
                    <Text style={styles.detailVal}>{voiceSummaryResult.totalCustomers}</Text>
                  </View>
                </View>
              </View>
            ) : null}

            {/* TODAY_UDHAAR_CUSTOMERS PostgreSQL Report Table */}
            {voiceTodayUdhaarReport ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <View>
                    <Text style={styles.confirmHeading}>Aaj Udhaar Lene Wale Customers</Text>
                    <Text style={styles.customerTime}>
                      Date (IST): {voiceTodayUdhaarReport.date}
                    </Text>
                  </View>
                  <View style={[styles.pillBadge, { backgroundColor: '#FEF2F2' }]}>
                    <Text style={[styles.pillText, { color: '#DC2626' }]}>
                      {voiceTodayUdhaarReport.totalCustomers} CUSTOMERS
                    </Text>
                  </View>
                </View>

                <View style={styles.reportTotalsRow}>
                  <Text style={styles.detailKey}>Aaj Ka Kul Udhaar</Text>
                  <Text style={[styles.detailVal, { color: '#DC2626', fontSize: 16 }]}>
                    ₹{formatINR(voiceTodayUdhaarReport.totalUdhaar)}
                  </Text>
                </View>

                {voiceTodayUdhaarReport.customers.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      Aaj kisi bhi customer ne udhaar nahi liya hai.
                    </Text>
                  </View>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator>
                    <View style={styles.reportTable}>
                      <View style={styles.reportTableHeader}>
                        <Text style={[styles.reportHeaderCell, { width: 150 }]}>Customer</Text>
                        <Text style={[styles.reportHeaderCell, { width: 115, textAlign: 'right' }]}>
                          Today&apos;s Udhaar
                        </Text>
                        <Text style={[styles.reportHeaderCell, { width: 95, textAlign: 'right' }]}>
                          Transactions
                        </Text>
                      </View>

                      {voiceTodayUdhaarReport.customers.map((row) => (
                        <TouchableOpacity
                          key={row.customerId}
                          style={styles.reportTableRow}
                          onPress={() => openCustomerLedger(row.customerId)}
                        >
                          <Text
                            style={[styles.reportCellName, { width: 150 }]}
                            numberOfLines={1}
                          >
                            {row.customerName}
                          </Text>
                          <Text
                            style={[
                              styles.reportCellAmount,
                              { width: 115, textAlign: 'right' },
                            ]}
                          >
                            ₹{formatINR(row.totalUdhaar)}
                          </Text>
                          <Text
                            style={[
                              styles.reportCellCount,
                              { width: 95, textAlign: 'right' },
                            ]}
                          >
                            {row.transactionCount}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                )}
              </View>
            ) : null}

            {/* ALL_OUTSTANDING_CUSTOMERS PostgreSQL Report Table */}
            {voiceOutstandingReport ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <View>
                    <Text style={styles.confirmHeading}>Udhaar Baaki Customers</Text>
                    <Text style={styles.customerTime}>Sorted by highest pending debt</Text>
                  </View>
                  <View style={[styles.pillBadge, { backgroundColor: '#FEF2F2' }]}>
                    <Text style={[styles.pillText, { color: '#DC2626' }]}>
                      {voiceOutstandingReport.totalCustomers} CUSTOMERS
                    </Text>
                  </View>
                </View>

                <View style={styles.reportTotalsRow}>
                  <Text style={styles.detailKey}>Combined Outstanding</Text>
                  <Text style={[styles.detailVal, { color: '#DC2626', fontSize: 16 }]}>
                    ₹{formatINR(voiceOutstandingReport.totalOutstanding)}
                  </Text>
                </View>

                {voiceOutstandingReport.customers.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      Abhi kisi bhi customer par koi udhaar baaki nahi hai.
                    </Text>
                  </View>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator>
                    <View style={styles.reportTable}>
                      <View style={styles.reportTableHeader}>
                        <Text style={[styles.reportHeaderCell, { width: 135 }]}>Customer</Text>
                        <Text style={[styles.reportHeaderCell, { width: 95, textAlign: 'right' }]}>
                          Total Udhaar
                        </Text>
                        <Text style={[styles.reportHeaderCell, { width: 90, textAlign: 'right' }]}>
                          Total Jama
                        </Text>
                        <Text style={[styles.reportHeaderCell, { width: 100, textAlign: 'right' }]}>
                          Outstanding
                        </Text>
                      </View>

                      {voiceOutstandingReport.customers.map((row) => (
                        <TouchableOpacity
                          key={row.customerId}
                          style={styles.reportTableRow}
                          onPress={() => openCustomerLedger(row.customerId)}
                        >
                          <Text
                            style={[styles.reportCellName, { width: 135 }]}
                            numberOfLines={1}
                          >
                            {row.customerName}
                          </Text>
                          <Text
                            style={[
                              styles.reportCellCount,
                              { width: 95, textAlign: 'right' },
                            ]}
                          >
                            ₹{formatINR(row.totalUdhaar)}
                          </Text>
                          <Text
                            style={[
                              styles.reportCellJama,
                              { width: 90, textAlign: 'right' },
                            ]}
                          >
                            ₹{formatINR(row.totalJama)}
                          </Text>
                          <Text
                            style={[
                              styles.reportCellAmount,
                              { width: 100, textAlign: 'right' },
                            ]}
                          >
                            ₹{formatINR(row.outstandingBalance)}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                )}
              </View>
            ) : null}
          </View>
        )}

        {activeTab === 'customers' && (
          <View>
            <View style={styles.customerSectionTop}>
              <Text style={styles.sectionTitle}>Customer Khata ({customers.length})</Text>
              <TouchableOpacity
                style={styles.addCustBtn}
                onPress={() => setIsAddModalVisible(true)}
              >
                <Ionicons name="person-add" size={15} color="#FFF" />
                <Text style={styles.addCustBtnText}>+ Add Customer</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.searchBox}>
              <Ionicons name="search" size={18} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                placeholder="Customer naam se search karein..."
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {isSearchingCustomers ? (
                <ActivityIndicator size="small" color="#2563EB" />
              ) : searchQuery ? (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Ionicons name="close-circle" size={18} color="#94A3B8" />
                </TouchableOpacity>
              ) : null}
            </View>

            {isSyncing && customers.length === 0 ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator size="small" color="#2563EB" />
                <Text style={styles.emptyText}>Customers load ho rahe hain...</Text>
              </View>
            ) : customers.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>
                  {searchQuery.trim()
                    ? `"${searchQuery.trim()}" naam ka koi customer nahi mila.`
                    : 'Abhi koi customer nahi hai. "+ Add Customer" se shuru karein.'}
                </Text>
              </View>
            ) : (
              customers.map((c) => {
                const outstanding = Number(c.balance?.outstandingBalance || 0);
                return (
                  <TouchableOpacity
                    key={String(c.id)}
                    style={styles.customerCard}
                    activeOpacity={0.85}
                    onPress={() => openCustomerLedger(c.id)}
                  >
                    <View style={styles.customerHeader}>
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{getInitials(c.name)}</Text>
                      </View>

                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <Text style={styles.customerName}>{c.name}</Text>
                        <Text style={styles.customerItem} numberOfLines={1}>
                          {c.phone || 'Phone not added'}
                        </Text>
                        <Text style={styles.customerTime}>
                          Tap to view ledger • {formatDateTime(c.createdAt)}
                        </Text>
                      </View>

                      <View style={{ alignItems: 'flex-end' }}>
                        <Text
                          style={[
                            styles.balanceAmt,
                            { color: outstanding > 0 ? '#DC2626' : '#16A34A' },
                          ]}
                        >
                          ₹{formatINR(c.balance?.outstandingBalance || '0.00')}
                        </Text>
                        <Text style={styles.balanceSub}>
                          {outstanding > 0 ? 'Baki Hai' : 'Clear'}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        )}

        {activeTab === 'dashboard' && (
          <View>
            {/* 4 Live Summary Metric Cards */}
            <View style={styles.statsGrid}>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>TOTAL OUTSTANDING</Text>
                <Text style={[styles.statValue, { color: '#DC2626' }]}>
                  ₹{dashboardSummary ? formatINR(dashboardSummary.totalOutstanding) : '0.00'}
                </Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>TOTAL CUSTOMERS</Text>
                <Text style={[styles.statValue, { color: '#2563EB' }]}>
                  {dashboardSummary ? dashboardSummary.totalCustomers : 0}
                </Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>TODAY'S UDHAAR</Text>
                <Text style={[styles.statValue, { color: '#EA580C' }]}>
                  ₹{dashboardSummary ? formatINR(dashboardSummary.todayUdhaar) : '0.00'}
                </Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>TODAY'S JAMA</Text>
                <Text style={[styles.statValue, { color: '#16A34A' }]}>
                  ₹{dashboardSummary ? formatINR(dashboardSummary.todayJama) : '0.00'}
                </Text>
              </View>
            </View>

            <View style={styles.customerSectionTop}>
              <Text style={styles.sectionTitle}>Transactions</Text>
              <TouchableOpacity onPress={() => syncAllData()}>
                <Text style={{ color: '#2563EB', fontFamily: 'JakartaBold', fontSize: 13 }}>
                  ↻ Refresh
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.searchBox}>
              <Ionicons name="search" size={18} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                placeholder="Search customer, amount, description..."
                placeholderTextColor="#94A3B8"
                value={txSearchQuery}
                onChangeText={setTxSearchQuery}
                returnKeyType="search"
                autoCorrect={false}
              />
              {txSearchQuery ? (
                <TouchableOpacity onPress={() => setTxSearchQuery('')}>
                  <Ionicons name="close-circle" size={18} color="#94A3B8" />
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 12 }}
            >
              {(['TODAY', 'ALL', 'UDHAAR', 'JAMA'] as DashboardFilter[]).map((filter) => (
                <TouchableOpacity
                  key={filter}
                  style={[
                    styles.filterChip,
                    dashboardFilter === filter && styles.filterChipActive,
                  ]}
                  onPress={() => handleSelectDashboardFilter(filter)}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      dashboardFilter === filter && styles.filterChipTextActive,
                    ]}
                  >
                    {filter === 'TODAY'
                      ? 'Today'
                      : filter === 'ALL'
                        ? 'All'
                        : filter}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {isLoadingDashboardList ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator size="small" color="#2563EB" />
                <Text style={styles.emptyText}>Transactions load ho rahe hain...</Text>
              </View>
            ) : visibleDashboardTransactions.length > 0 ? (
              visibleDashboardTransactions.map((tx) => (
                <TouchableOpacity
                  key={String(tx.id)}
                  style={styles.customerCard}
                  onPress={() => openCustomerLedger(tx.customerId)}
                >
                  <View style={styles.customerHeader}>
                    <View style={{ flex: 1, marginRight: 12 }}>
                      <Text style={styles.customerName}>
                        {tx.customerName}
                      </Text>
                      <Text style={styles.customerItem}>
                        {tx.description || tx.originalText || `${tx.type} entry`}
                      </Text>
                      <Text style={styles.customerTime}>
                        {formatDateTime(tx.createdAt)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.balanceAmt,
                        { color: getTxColor(tx.type), flexShrink: 0, textAlign: 'right' },
                      ]}
                    >
                      {formatSignedTxAmount(tx.type, tx.signedAmount ?? tx.amount)}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>
                  {getEmptyTransactionsMessage(dashboardFilter, backendOnline)}
                </Text>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {/* Add Customer Modal */}
      <Modal
        visible={isAddModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setIsAddModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(22, insets.bottom + 16) }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Naya Customer Jodein</Text>
              <TouchableOpacity onPress={() => setIsAddModalVisible(false)}>
                <Ionicons name="close" size={24} color="#64748B" />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Customer Ka Naam *</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Jaise: Verma Ji"
              placeholderTextColor="#94A3B8"
              value={newCustName}
              onChangeText={setNewCustName}
            />

            <Text style={styles.inputLabel}>Mobile Number (Optional)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="9876543210"
              placeholderTextColor="#94A3B8"
              keyboardType="phone-pad"
              maxLength={14}
              value={newCustPhone}
              onChangeText={setNewCustPhone}
            />

            <Text style={styles.inputLabel}>Opening Udhaar (Optional ₹)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="0"
              placeholderTextColor="#94A3B8"
              keyboardType="decimal-pad"
              value={newCustOpeningUdhaar}
              onChangeText={setNewCustOpeningUdhaar}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsAddModalVisible(false)}
                disabled={isCreatingCustomer}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSaveBtn, isCreatingCustomer && { opacity: 0.7 }]}
                onPress={handleAddCustomer}
                disabled={isCreatingCustomer}
              >
                {isCreatingCustomer ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Ionicons name="checkmark" size={18} color="#FFF" />
                )}
                <Text style={styles.modalSaveText}>
                  {isCreatingCustomer ? 'Saving...' : 'Save Customer'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Customer Detail & Ledger Modal */}
      <Modal
        visible={selectedLedgerCustomerId !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedLedgerCustomerId(null)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              { maxHeight: '86%', paddingBottom: Math.max(22, insets.bottom + 16) },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {customerLedger
                  ? customerLedger.customer.name
                  : 'Customer Ledger'}
              </Text>
              <TouchableOpacity onPress={() => setSelectedLedgerCustomerId(null)}>
                <Ionicons name="close" size={24} color="#64748B" />
              </TouchableOpacity>
            </View>

            {isLoadingLedger ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator size="small" color="#2563EB" />
                <Text style={styles.emptyText}>Ledger load ho raha hai...</Text>
              </View>
            ) : ledgerError ? (
              <View style={styles.voiceErrorCard}>
                <Ionicons name="alert-circle" size={18} color="#DC2626" />
                <Text style={styles.voiceErrorText}>{ledgerError}</Text>
              </View>
            ) : customerLedger ? (
              <ScrollView showsVerticalScrollIndicator={false}>
                <Text style={styles.ledgerSubMeta}>
                  Phone: {customerLedger.customer.phone || 'Not added'} • Since{' '}
                  {formatDateTime(customerLedger.customer.createdAt)}
                </Text>

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Udhaar</Text>
                    <Text style={[styles.detailVal, { color: '#DC2626' }]}>
                      ₹{formatINR(customerLedger.totalUdhaar)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Total Jama</Text>
                    <Text style={[styles.detailVal, { color: '#16A34A' }]}>
                      ₹{formatINR(customerLedger.totalJama)}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Outstanding Balance</Text>
                    <Text style={[styles.detailVal, styles.amountHighlight]}>
                      ₹{formatINR(customerLedger.outstandingBalance)}
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  style={[styles.addCustBtn, { marginTop: 12, alignSelf: 'flex-start' }]}
                  onPress={() => {
                    setShowManualTxForm((prev) => !prev);
                    setManualTxIdempotencyKey(generateIdempotencyKey());
                  }}
                >
                  <Ionicons name="add-circle-outline" size={16} color="#FFF" />
                  <Text style={styles.addCustBtnText}>
                    {showManualTxForm ? 'Close Entry Form' : '+ Record Udhaar / Jama'}
                  </Text>
                </TouchableOpacity>

                {showManualTxForm ? (
                  <View style={styles.manualTxBox}>
                    <View style={styles.typeToggleRow}>
                      {(['UDHAAR', 'JAMA'] as TransactionType[]).map((t) => (
                        <TouchableOpacity
                          key={t}
                          style={[
                            styles.typeToggleBtn,
                            manualTxType === t &&
                            (t === 'UDHAAR'
                              ? styles.typeToggleUdhaar
                              : styles.typeToggleJama),
                          ]}
                          onPress={() => setManualTxType(t)}
                        >
                          <Text
                            style={[
                              styles.typeToggleText,
                              manualTxType === t && { color: '#FFF' },
                            ]}
                          >
                            {t}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <TextInput
                      style={styles.modalInput}
                      placeholder="Amount (₹)"
                      placeholderTextColor="#94A3B8"
                      keyboardType="decimal-pad"
                      value={manualTxAmount}
                      onChangeText={(val) => {
                        setManualTxAmount(val);
                        setManualTxIdempotencyKey(generateIdempotencyKey());
                      }}
                    />

                    <TextInput
                      style={[styles.modalInput, { marginTop: 8 }]}
                      placeholder="Description / Note (Optional)"
                      placeholderTextColor="#94A3B8"
                      value={manualTxDescription}
                      onChangeText={setManualTxDescription}
                    />

                    <TouchableOpacity
                      style={[
                        styles.confirmBtn,
                        { marginTop: 10 },
                        isSavingManualTx && { opacity: 0.7 },
                      ]}
                      onPress={handleSaveManualTransaction}
                      disabled={isSavingManualTx}
                    >
                      <Text style={styles.confirmBtnText}>
                        {isSavingManualTx ? 'Saving...' : `Save ${manualTxType}`}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                <Text style={[styles.sectionTitle, { marginTop: 16, marginBottom: 8 }]}>
                  Transaction History ({customerLedger.transactions.length})
                </Text>

                {customerLedger.transactions.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      Is customer ka abhi koi transaction nahi hai.
                    </Text>
                  </View>
                ) : (
                  customerLedger.transactions.map((tx) => (
                    <View key={tx.id} style={styles.ledgerRow}>
                      <View style={{ flex: 1, marginRight: 12 }}>
                        <Text style={styles.customerName}>{tx.type}</Text>
                        <Text style={styles.customerItem}>
                          {tx.description || tx.originalText || 'Entry'}
                        </Text>
                        <Text style={styles.customerTime}>
                          {formatDateTime(tx.createdAt)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.balanceAmt,
                          { color: getTxColor(tx.type), flexShrink: 0, textAlign: 'right' },
                        ]}
                      >
                        {formatSignedTxAmount(tx.type, tx.signedAmount ?? tx.amount)}
                      </Text>
                    </View>
                  ))
                )}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* Bottom Tab Bar */}
      <View
        style={[
          styles.tabBar,
          {
            paddingBottom: insets.bottom + 10,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('voice')}>
          <Ionicons
            name={activeTab === 'voice' ? 'mic' : 'mic-outline'}
            size={22}
            color={activeTab === 'voice' ? '#2563EB' : '#64748B'}
          />
          <Text style={[styles.tabLabel, activeTab === 'voice' && styles.tabLabelActive]}>
            Bol Kar Likho
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('customers')}>
          <Ionicons
            name={activeTab === 'customers' ? 'people' : 'people-outline'}
            size={22}
            color={activeTab === 'customers' ? '#2563EB' : '#64748B'}
          />
          <Text style={[styles.tabLabel, activeTab === 'customers' && styles.tabLabelActive]}>
            Customers
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('dashboard')}>
          <Ionicons
            name={activeTab === 'dashboard' ? 'pie-chart' : 'pie-chart-outline'}
            size={22}
            color={activeTab === 'dashboard' ? '#2563EB' : '#64748B'}
          />
          <Text style={[styles.tabLabel, activeTab === 'dashboard' && styles.tabLabelActive]}>
            Dashboard
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <BolKhataScreen />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F1F5F9' },
  header: {
    backgroundColor: '#090D16',
    paddingHorizontal: 20,
    paddingBottom: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontFamily: 'JakartaExtraBold',
    letterSpacing: -0.4,
  },
  headerSub: { color: '#94A3B8', fontSize: 12, fontFamily: 'JakartaMedium', marginTop: 2 },
  heroCard: {
    backgroundColor: '#111827',
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 12,
    padding: 20,
    borderRadius: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroLeft: { flex: 1 },
  heroLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontFamily: 'JakartaBold',
    letterSpacing: 0.8,
  },
  heroAmount: {
    color: '#FFFFFF',
    fontSize: 30,
    fontFamily: 'JakartaExtraBold',
    marginTop: 4,
  },
  heroFootnote: {
    color: '#38BDF8',
    fontSize: 12,
    fontFamily: 'JakartaMedium',
    marginTop: 4,
  },
  heroIconBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#1E293B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorBanner: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorBannerText: { flex: 1, color: '#991B1B', fontSize: 12, fontFamily: 'JakartaMedium' },
  retryLink: { color: '#2563EB', fontSize: 12, fontFamily: 'JakartaBold' },
  body: { flex: 1, paddingHorizontal: 16 },
  sectionTitle: { fontSize: 17, fontFamily: 'JakartaBold', color: '#0F172A' },
  helperText: {
    fontSize: 13,
    fontFamily: 'JakartaRegular',
    color: '#64748B',
    marginTop: 4,
    marginBottom: 12,
  },
  voiceCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#2563EB',
    marginBottom: 14,
  },
  textInput: {
    minHeight: 88,
    fontSize: 16,
    fontFamily: 'JakartaMedium',
    color: '#0F172A',
    lineHeight: 24,
    textAlignVertical: 'top',
  },
  voiceFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 12,
  },
  clearBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  clearBtnText: { color: '#64748B', fontFamily: 'JakartaSemiBold', fontSize: 13 },
  primaryBtn: {
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
    gap: 6,
  },
  primaryBtnText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 14 },
  voiceErrorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    gap: 8,
  },
  voiceErrorText: { flex: 1, color: '#991B1B', fontSize: 13, fontFamily: 'JakartaMedium' },
  confirmCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  confirmTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  confirmHeading: { fontSize: 16, fontFamily: 'JakartaBold', color: '#0F172A' },
  pillBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  pillText: { fontSize: 11, fontFamily: 'JakartaExtraBold' },
  clarificationText: {
    fontSize: 14,
    fontFamily: 'JakartaMedium',
    color: '#334155',
    lineHeight: 20,
  },
  candidateList: { marginTop: 12, gap: 8 },
  candidateTitle: { fontSize: 12, fontFamily: 'JakartaBold', color: '#64748B' },
  candidateBtn: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
  },
  candidateName: { fontSize: 14, fontFamily: 'JakartaBold', color: '#0F172A' },
  candidatePhone: { fontSize: 12, fontFamily: 'JakartaRegular', color: '#64748B' },
  optionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  optionCardSelected: {
    backgroundColor: '#EFF6FF',
    borderColor: '#2563EB',
  },
  optionTitle: {
    fontSize: 14,
    fontFamily: 'JakartaBold',
    color: '#0F172A',
  },
  optionDesc: {
    fontSize: 12,
    fontFamily: 'JakartaRegular',
    color: '#64748B',
    marginTop: 2,
    lineHeight: 17,
  },
  detailGrid: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  detailKey: { fontSize: 13, fontFamily: 'JakartaMedium', color: '#64748B' },
  detailVal: {
    fontSize: 14,
    fontFamily: 'JakartaBold',
    color: '#0F172A',
    textAlign: 'right',
  },
  amountHighlight: { fontSize: 17, fontFamily: 'JakartaExtraBold', color: '#2563EB' },
  confirmActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  undoBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  undoBtnText: { color: '#475569', fontFamily: 'JakartaBold', fontSize: 14 },
  confirmBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#16A34A',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  confirmBtnText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 14 },
  customerSectionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 10,
  },
  addCustBtn: {
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 5,
  },
  addCustBtnText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 12 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    height: 44,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14, fontFamily: 'JakartaMedium', color: '#0F172A' },
  customerCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  customerHeader: { flexDirection: 'row', alignItems: 'center' },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: { color: '#2563EB', fontFamily: 'JakartaBold', fontSize: 15 },
  customerName: { fontSize: 15, fontFamily: 'JakartaBold', color: '#0F172A' },
  customerItem: {
    fontSize: 13,
    fontFamily: 'JakartaRegular',
    color: '#475569',
    marginTop: 3,
  },
  customerTime: {
    fontSize: 11,
    fontFamily: 'JakartaMedium',
    color: '#94A3B8',
    marginTop: 2,
  },
  balanceAmt: { fontSize: 17, fontFamily: 'JakartaExtraBold' },
  balanceSub: {
    fontSize: 11,
    fontFamily: 'JakartaMedium',
    color: '#64748B',
    marginTop: 1,
  },
  secondaryCardBtn: {
    marginTop: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingVertical: 10,
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  secondaryCardBtnText: { color: '#2563EB', fontFamily: 'JakartaBold', fontSize: 13 },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  statCard: {
    width: '48.4%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statLabel: {
    fontSize: 10,
    fontFamily: 'JakartaBold',
    color: '#64748B',
    letterSpacing: 0.5,
  },
  statValue: {
    fontSize: 18,
    fontFamily: 'JakartaExtraBold',
    marginTop: 6,
  },
  filterChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    marginRight: 8,
  },
  filterChipActive: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  filterChipText: { fontSize: 12, fontFamily: 'JakartaSemiBold', color: '#475569' },
  filterChipTextActive: { color: '#FFFFFF' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    fontFamily: 'JakartaMedium',
    color: '#64748B',
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 32 : 22,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  modalTitle: { fontSize: 18, fontFamily: 'JakartaBold', color: '#0F172A' },
  ledgerSubMeta: {
    fontSize: 12,
    fontFamily: 'JakartaMedium',
    color: '#64748B',
    marginBottom: 12,
  },
  manualTxBox: {
    marginTop: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  typeToggleRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  typeToggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
  },
  typeToggleUdhaar: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  typeToggleJama: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  typeToggleText: { fontSize: 12, fontFamily: 'JakartaBold', color: '#334155' },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  inputLabel: {
    fontSize: 12,
    fontFamily: 'JakartaSemiBold',
    color: '#475569',
    marginTop: 10,
    marginBottom: 5,
  },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    fontFamily: 'JakartaMedium',
    color: '#0F172A',
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 18 },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  modalCancelText: { color: '#475569', fontFamily: 'JakartaBold', fontSize: 14 },
  modalSaveBtn: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  modalSaveText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 14 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 10,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 3 },
  tabLabel: { fontSize: 11, fontFamily: 'JakartaMedium', color: '#64748B' },
  tabLabelActive: { color: '#2563EB', fontFamily: 'JakartaBold' },
  reportTotalsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  reportTable: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    overflow: 'hidden',
  },
  reportTableHeader: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  reportHeaderCell: {
    fontSize: 11,
    fontFamily: 'JakartaBold',
    color: '#475569',
  },
  reportTableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  reportCellName: {
    fontSize: 13,
    fontFamily: 'JakartaBold',
    color: '#0F172A',
  },
  reportCellAmount: {
    fontSize: 13,
    fontFamily: 'JakartaExtraBold',
    color: '#DC2626',
  },
  reportCellJama: {
    fontSize: 13,
    fontFamily: 'JakartaSemiBold',
    color: '#16A34A',
  },
  reportCellCount: {
    fontSize: 13,
    fontFamily: 'JakartaSemiBold',
    color: '#334155',
  },
});
