import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Linking,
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
  RecentTransaction,
  TransactionRecord,
  TransactionType,
  VoiceParseResult,
  VoiceCustomerCandidate,
} from './src/services/bolKhataApi';
import {
  formatINR,
  formatDateTime,
  generateIdempotencyKey,
} from './src/utils/format';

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

type DashboardFilter = 'RECENT' | 'ALL' | 'UDHAAR' | 'JAMA';

const getTxColor = (type: TransactionType) =>
  type === 'UDHAAR' ? '#DC2626' : '#16A34A';

const formatSignedTxAmount = (
  type: TransactionType,
  amount: string | number | null | undefined
) => {
  const magnitude = Math.abs(Number(amount ?? 0));
  const prefix = type === 'UDHAAR' ? '-' : '+';
  return `${prefix}₹${formatINR(Number.isFinite(magnitude) ? magnitude : 0)}`;
};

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
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const ignoreTextEventsUntilRef = useRef<number>(0);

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
  const [recentTransactions, setRecentTransactions] = useState<RecentTransaction[]>([]);
  const [filteredTransactions, setFilteredTransactions] = useState<TransactionRecord[]>([]);
  const [dashboardFilter, setDashboardFilter] = useState<DashboardFilter>('RECENT');
  const [isLoadingDashboardList, setIsLoadingDashboardList] = useState(false);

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
      if (filter === 'RECENT') {
        const res = await dashboardApi.getRecentTransactions();
        setRecentTransactions(res.data || []);
      } else {
        const res = await transactionApi.list(
          filter === 'ALL' ? undefined : { type: filter }
        );
        setFilteredTransactions(res.data || []);
      }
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
      Alert.alert('Customer Added', `${createdRes.data.name} (#${createdRes.data.id}) save ho gaya.`);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Customer save nahi ho paya.');
    } finally {
      setIsCreatingCustomer(false);
    }
  };

  // Fetch PostgreSQL balance for CHECK_BALANCE intent
  const fetchAndSpeakBalance = async (customerId: number) => {
    try {
      const balRes = await customerApi.getBalance(customerId);
      setVoiceBalanceResult(balRes.data);
      setVoiceSummaryResult(null);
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
      setVoiceSummaryResult(sumRes.data);
      setDashboardSummary(sumRes.data);
      setVoiceBalanceResult(null);
      setVoiceTodayUdhaarReport(null);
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
      setVoiceTodayUdhaarReport(report);
      setVoiceBalanceResult(null);
      setVoiceSummaryResult(null);
      setVoiceOutstandingReport(null);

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
      setVoiceOutstandingReport(report);
      setVoiceBalanceResult(null);
      setVoiceSummaryResult(null);
      setVoiceTodayUdhaarReport(null);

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

  // POST /api/voice/parse (Only interprets; never saves transactions directly)
  const handleAnalyzeVoice = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    // Immediately dismiss keyboard & blur TextInput without clearing dictated text
    Keyboard.dismiss();
    inputRef.current?.blur();

    setIsProcessingVoice(true);
    setVoiceError(null);
    setPendingVoice(null);
    setVoiceBalanceResult(null);
    setVoiceSummaryResult(null);
    setVoiceTodayUdhaarReport(null);
    setVoiceOutstandingReport(null);

    try {
      const res = await voiceApi.parse(trimmed);
      const parsed = res.data;

      setPendingVoice({
        originalText: trimmed,
        parsed,
        selectedCustomer: parsed.customer,
        idempotencyKey: generateIdempotencyKey(),
      });

      if (parsed.intent === 'CHECK_BALANCE' && parsed.customer && !parsed.needsClarification) {
        await fetchAndSpeakBalance(parsed.customer.id);
      } else if (parsed.intent === 'TODAY_SUMMARY') {
        await fetchAndSpeakSummary();
      } else if (parsed.intent === 'TODAY_UDHAAR_CUSTOMERS') {
        await fetchAndSpeakTodayUdhaarCustomers();
      } else if (parsed.intent === 'ALL_OUTSTANDING_CUSTOMERS') {
        await fetchAndSpeakOutstandingCustomers();
      } else if (parsed.needsClarification && parsed.clarificationQuestion) {
        Speech.speak(parsed.clarificationQuestion, { language: 'hi-IN' });
      }
    } catch (err: any) {
      setVoiceError(err?.message || 'Voice command parse nahi ho paya.');
    } finally {
      setIsProcessingVoice(false);
    }
  };

  // Candidate selection for duplicate customer names
  const handleSelectCandidate = async (candidate: VoiceCustomerCandidate) => {
    if (!pendingVoice) return;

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
        `${selectedCustomer.name} ke ${txRes.data.amount} rupaye ${
          txRes.data.type === 'UDHAAR' ? 'udhaar' : 'jama'
        } likh liye gaye hain.`,
        { language: 'hi-IN' }
      );

      Alert.alert(
        'Saved',
        `${selectedCustomer.name} (#${selectedCustomer.id}) ke ₹${formatINR(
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
          const partialMsg = `${targetCustomer.name} (#${targetCustomer.id}) create ho gaya hai, lekin ₹${formatINR(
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
        `${targetCustomer.name} (#${targetCustomer.id}) add ho gaya.`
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
        `${selectedCustomer.name} (#${selectedCustomer.id}) ke ₹${formatINR(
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

  const sendWhatsAppReminder = (customer: CustomerWithBalance) => {
    const outstanding = Number(customer.balance?.outstandingBalance || 0);
    const msg = `Namaste ${customer.name}, aapka ₹${formatINR(
      outstanding
    )} udhaar baki hai. Kripya UPI se payment kar dein: upi://pay?pa=kiranastore@upi&pn=BolKhata&am=${outstanding.toFixed(
      2
    )}`;
    const phoneDigits = (customer.phone || '').replace(/\D/g, '');
    const waTarget = phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits;
    const url = waTarget
      ? `https://wa.me/${waTarget}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    Linking.openURL(url).catch(() => Alert.alert('Error', 'WhatsApp open nahi ho paya'));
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
        <View>
          <View style={styles.brandRow}>
            <Text style={styles.headerTitle}>Bol-Khata</Text>
            <View style={styles.wisprPill}>
              <Ionicons name="mic" size={11} color="#38BDF8" />
              <Text style={styles.wisprPillText}>Wispr Flow</Text>
            </View>
          </View>
          <Text style={styles.headerSub}>Smart Voice Ledger • Gemini + PostgreSQL</Text>
        </View>

        <TouchableOpacity style={styles.liveStatus} onPress={() => syncAllData()}>
          {isSyncing ? (
            <ActivityIndicator size="small" color="#38BDF8" />
          ) : (
            <View
              style={[
                styles.greenDot,
                { backgroundColor: backendOnline ? '#22C55E' : '#EF4444' },
              ]}
            />
          )}
          <Text style={styles.liveText}>
            {isSyncing ? 'Syncing' : backendOnline ? 'API Live' : 'Offline'}
          </Text>
        </TouchableOpacity>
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
              : 'Backend offline — tap API status to retry'}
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
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>Bol Kar Entry Karein</Text>
              <Text style={styles.graceBadge}>Gemini AI Parser</Text>
            </View>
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
                    setVoiceText('');
                    setPendingVoice(null);
                    setVoiceError(null);
                    setVoiceBalanceResult(null);
                    setVoiceSummaryResult(null);
                    setVoiceTodayUdhaarReport(null);
                    setVoiceOutstandingReport(null);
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

            {/* Instant Test Prompts */}
            <Text style={styles.chipLabel}>INSTANT TEST PROMPTS</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.chipScroll}
            >
              <TouchableOpacity
                style={styles.chip}
                onPress={() => {
                  const sample = 'Amit ke 500 rupaye udhaar mein likh lo';
                  setVoiceText(sample);
                  handleAnalyzeVoice(sample);
                }}
              >
                <Text style={styles.chipText}>+ ₹500 Amit Udhaar</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.chip}
                onPress={() => {
                  const sample = 'Amit ne 200 rupaye jama kiye';
                  setVoiceText(sample);
                  handleAnalyzeVoice(sample);
                }}
              >
                <Text style={styles.chipText}>✓ ₹200 Amit Jama</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.chip}
                onPress={() => {
                  const sample = 'Amit ka kitna udhaar baaki hai?';
                  setVoiceText(sample);
                  handleAnalyzeVoice(sample);
                }}
              >
                <Text style={styles.chipText}>? Amit Balance</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.chip}
                onPress={() => {
                  const sample = 'Aaj ka hisaab batao';
                  setVoiceText(sample);
                  handleAnalyzeVoice(sample);
                }}
              >
                <Text style={styles.chipText}>Aaj Ka Summary</Text>
              </TouchableOpacity>
            </ScrollView>

            {voiceError ? (
              <View style={styles.voiceErrorCard}>
                <Ionicons name="alert-circle" size={18} color="#DC2626" />
                <Text style={styles.voiceErrorText}>{voiceError}</Text>
              </View>
            ) : null}

            {/* Clarification / Candidate Selection Card */}
            {pendingVoice &&
            !canConfirmPending &&
            !canConfirmCreateCustomer &&
            !canConfirmRepayFull &&
            !voiceBalanceResult &&
            !voiceSummaryResult &&
            !voiceTodayUdhaarReport &&
            !voiceOutstandingReport ? (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>Clarification Zaroori Hai</Text>
                  <View style={[styles.pillBadge, { backgroundColor: '#FEF3C7' }]}>
                    <Text style={[styles.pillText, { color: '#B45309' }]}>
                      {pendingVoice.parsed.intent}
                    </Text>
                  </View>
                </View>

                <Text style={styles.clarificationText}>
                  {pendingVoice.parsed.clarificationQuestion ||
                    'Kripya command clearly dobara bolein.'}
                </Text>

                {pendingVoice.parsed.customerCandidates &&
                pendingVoice.parsed.customerCandidates.length > 0 ? (
                  <View style={styles.candidateList}>
                    <Text style={styles.candidateTitle}>Customer Select Karein:</Text>
                    {pendingVoice.parsed.customerCandidates.map((cand) => (
                      <TouchableOpacity
                        key={cand.id}
                        style={styles.candidateBtn}
                        onPress={() => handleSelectCandidate(cand)}
                      >
                        <View>
                          <Text style={styles.candidateName}>
                            #{cand.id} • {cand.name}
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
                        ? `#${pendingVoice.createdCustomerForRetry.id} • ${pendingVoice.createdCustomerForRetry.name}`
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
                      #{pendingVoice.selectedCustomer?.id} •{' '}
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
                      #{pendingVoice.selectedCustomer?.id} •{' '}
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
                    #{voiceBalanceResult.customerId} • {voiceBalanceResult.name}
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
                  style={[styles.waButton, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}
                  onPress={() => openCustomerLedger(voiceBalanceResult.customerId)}
                >
                  <Ionicons name="receipt-outline" size={16} color="#2563EB" />
                  <Text style={[styles.waButtonText, { color: '#2563EB' }]}>
                    Open Full Ledger
                  </Text>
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
                            #{row.customerId} {row.customerName}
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
                            #{row.customerId} {row.customerName}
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
                        <View style={styles.nameRow}>
                          <Text style={styles.customerName}>{c.name}</Text>
                          <View style={styles.tagChip}>
                            <Text style={styles.tagChipText}>ID #{c.id}</Text>
                          </View>
                        </View>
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

                    {outstanding > 0 && (
                      <TouchableOpacity
                        style={styles.waButton}
                        onPress={(e) => {
                          e.stopPropagation();
                          sendWhatsAppReminder(c);
                        }}
                      >
                        <Ionicons name="logo-whatsapp" size={16} color="#16A34A" />
                        <Text style={styles.waButtonText}>WhatsApp + UPI Reminder Bhejein</Text>
                      </TouchableOpacity>
                    )}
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

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 12 }}
            >
              {(['RECENT', 'ALL', 'UDHAAR', 'JAMA'] as DashboardFilter[]).map((filter) => (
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
                    {filter === 'RECENT'
                      ? 'Recent (10)'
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
            ) : dashboardFilter === 'RECENT' ? (
              recentTransactions.length > 0 ? (
                recentTransactions.map((tx) => (
                  <TouchableOpacity
                    key={String(tx.id)}
                    style={styles.customerCard}
                    onPress={() => openCustomerLedger(tx.customerId)}
                  >
                    <View style={styles.customerHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.customerName}>
                          {tx.customerName} (#{tx.customerId})
                        </Text>
                        <Text style={styles.customerItem}>
                          {tx.description || `${tx.type} entry`}
                        </Text>
                        <Text style={styles.customerTime}>
                          {formatDateTime(tx.createdAt)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.balanceAmt,
                          { color: getTxColor(tx.type) },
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
                    {backendOnline
                      ? 'Abhi koi recent transaction nahi hai.'
                      : 'Backend offline hai.'}
                  </Text>
                </View>
              )
            ) : filteredTransactions.length > 0 ? (
              filteredTransactions.map((tx) => (
                <TouchableOpacity
                  key={String(tx.id)}
                  style={styles.customerCard}
                  onPress={() => openCustomerLedger(tx.customerId)}
                >
                  <View style={styles.customerHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.customerName}>
                        {tx.customer?.name || 'Customer'} (#{tx.customerId})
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
                        { color: getTxColor(tx.type) },
                      ]}
                    >
                      {formatSignedTxAmount(tx.type, tx.signedAmount ?? tx.amount)}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>Koi matching transaction nahi mila.</Text>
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
                  ? `${customerLedger.customer.name} (#${customerLedger.customer.id})`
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
                      <View style={{ flex: 1 }}>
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
                          { color: getTxColor(tx.type) },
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
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontFamily: 'JakartaExtraBold',
    letterSpacing: -0.4,
  },
  wisprPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 20,
    gap: 4,
  },
  wisprPillText: { color: '#38BDF8', fontSize: 10, fontFamily: 'JakartaBold' },
  headerSub: { color: '#94A3B8', fontSize: 12, fontFamily: 'JakartaMedium', marginTop: 2 },
  liveStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111827',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    gap: 6,
  },
  greenDot: { width: 7, height: 7, borderRadius: 4 },
  liveText: { color: '#E2E8F0', fontSize: 11, fontFamily: 'JakartaSemiBold' },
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
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  sectionTitle: { fontSize: 17, fontFamily: 'JakartaBold', color: '#0F172A' },
  graceBadge: {
    fontSize: 11,
    fontFamily: 'JakartaSemiBold',
    color: '#2563EB',
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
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
  chipLabel: {
    fontSize: 11,
    fontFamily: 'JakartaBold',
    color: '#94A3B8',
    letterSpacing: 0.6,
    marginTop: 16,
    marginBottom: 8,
  },
  chipScroll: { flexDirection: 'row', marginBottom: 16 },
  chip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
  },
  chipText: { fontSize: 12, fontFamily: 'JakartaSemiBold', color: '#334155' },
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
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  customerName: { fontSize: 15, fontFamily: 'JakartaBold', color: '#0F172A' },
  tagChip: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  tagChipText: { fontSize: 10, fontFamily: 'JakartaBold', color: '#2563EB' },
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
  waButton: {
    marginTop: 12,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingVertical: 10,
    borderRadius: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  waButtonText: { color: '#15803D', fontFamily: 'JakartaBold', fontSize: 13 },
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
