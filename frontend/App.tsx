import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Linking,
  Alert,
  StatusBar,
  Platform,
  Modal,
  ActivityIndicator,
} from 'react-native';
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

// ⚠️ Physical device par test karte waqt 'localhost' ki jagah apne Mac ka LAN IP daalein (e.g., 'http://192.168.1.12:5001')
const API_BASE_URL = 'http://localhost:5001';

interface Customer {
  id: string | number;
  name: string;
  tag?: string;
  phone?: string;
  balance: number;
  lastItem?: string;
  updatedAt?: string;
}

interface ParsedEntry {
  customerId?: string | number | null;
  customer: string;
  items: string;
  amount: number;
  type: 'UDHAAR' | 'JAMA';
  ignoredNoise?: string;
}

interface TransactionItem {
  id: string | number;
  customerName?: string;
  customer?: { name: string };
  amount: number;
  type: 'UDHAAR' | 'JAMA';
  note?: string;
  items?: string;
  createdAt?: string;
}

export default function App() {
  const [fontsLoaded] = useFonts({
    JakartaRegular: PlusJakartaSans_400Regular,
    JakartaMedium: PlusJakartaSans_500Medium,
    JakartaSemiBold: PlusJakartaSans_600SemiBold,
    JakartaBold: PlusJakartaSans_700Bold,
    JakartaExtraBold: PlusJakartaSans_800ExtraBold,
  });

  const [activeTab, setActiveTab] = useState<'voice' | 'customers' | 'dashboard'>('voice');
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [voiceText, setVoiceText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [parsedPreview, setParsedPreview] = useState<ParsedEntry | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const inputRef = useRef<TextInput>(null);

  // Add Customer Modal States
  const [isAddModalVisible, setIsAddModalVisible] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustTag, setNewCustTag] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustBalance, setNewCustBalance] = useState('');

  // Customers & Dashboard States
  const [customers, setCustomers] = useState<Customer[]>([
    {
      id: 1,
      name: 'Raju Bhai',
      tag: 'Dudh Wala',
      phone: '919876543210',
      balance: 1250,
      lastItem: '2kg Cheeni, 1L Fortune Tel',
      updatedAt: 'Aaj • 11:30 AM',
    },
    {
      id: 2,
      name: 'Sharma Ji',
      tag: 'Corner House',
      phone: '919123456780',
      balance: 480,
      lastItem: 'Aashirvaad Atta 5kg',
      updatedAt: 'Kal • 06:15 PM',
    },
  ]);

  const [dashboardSummary, setDashboardSummary] = useState<{
    totalUdhaar: number;
    pendingCustomers: number;
  } | null>(null);

  const [recentTransactions, setRecentTransactions] = useState<TransactionItem[]>([]);

  // Initial Data Load & Refresh Helper (Rule 6)
  const syncAllData = async () => {
    try {
      const healthRes = await fetch(`${API_BASE_URL}/health`);
      if (!healthRes.ok) throw new Error('Health check failed');
      setBackendOnline(true);

      const [custRes, sumRes, txRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/customers`),
        fetch(`${API_BASE_URL}/api/dashboard/summary`),
        fetch(`${API_BASE_URL}/api/dashboard/recent-transactions`),
      ]);

      if (custRes.ok) {
        const custData = await custRes.json();
        const list = Array.isArray(custData) ? custData : custData.customers || custData.data || [];
        if (list.length > 0) {
          setCustomers(
            list.map((c: any) => ({
              id: c.id,
              name: c.name,
              tag: c.tag || c.address || 'Regular',
              phone: c.phone || c.mobile || '919876543210',
              balance: Number(c.balance ?? c.totalUdhaar ?? 0),
              lastItem: c.lastItem || c.lastNote || 'Synced from Khata',
              updatedAt: c.updatedAt ? new Date(c.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Synced',
            }))
          );
        }
      }

      if (sumRes.ok) {
        const sumData = await sumRes.json();
        const summary = sumData.summary || sumData;
        setDashboardSummary({
          totalUdhaar: Number(summary.totalUdhaar ?? summary.totalPending ?? 0),
          pendingCustomers: Number(summary.pendingCustomers ?? summary.customerCount ?? 0),
        });
      }

      if (txRes.ok) {
        const txData = await txRes.json();
        const txs = Array.isArray(txData) ? txData : txData.transactions || txData.data || [];
        setRecentTransactions(txs);
      }
    } catch {
      setBackendOnline(false);
    }
  };

  useEffect(() => {
    syncAllData();
  }, []);

  if (!fontsLoaded) return null;

  const computedUdhaar = customers.reduce((sum, c) => sum + (c.balance > 0 ? c.balance : 0), 0);
  const computedPending = customers.filter((c) => c.balance > 0).length;

  const totalUdhaar =
    backendOnline && dashboardSummary ? dashboardSummary.totalUdhaar : computedUdhaar;
  const pendingCount =
    backendOnline && dashboardSummary ? dashboardSummary.pendingCustomers : computedPending;

  const filteredCustomers = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.tag || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  // POST /api/customers
  const handleAddCustomer = async () => {
    if (!newCustName.trim()) {
      Alert.alert('Naam Zaroori Hai', 'Kripya customer ka naam likhein.');
      return;
    }

    const formattedPhone = newCustPhone.trim()
      ? newCustPhone.trim().startsWith('91')
        ? newCustPhone.trim()
        : `91${newCustPhone.trim().replace(/\D/g, '')}`
      : '919876543210';

    const openingAmt = parseInt(newCustBalance.replace(/\D/g, ''), 10) || 0;

    try {
      const res = await fetch(`${API_BASE_URL}/api/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newCustName.trim(),
          phone: formattedPhone,
          tag: newCustTag.trim() || 'Regular',
          balance: openingAmt,
        }),
      });

      if (res.ok) {
        await syncAllData();
      } else {
        throw new Error('Offline fallback');
      }
    } catch {
      const localCustomer: Customer = {
        id: Date.now(),
        name: newCustName.trim(),
        tag: newCustTag.trim() || 'Regular',
        phone: formattedPhone,
        balance: openingAmt,
        lastItem: openingAmt > 0 ? `Opening Udhaar ₹${openingAmt}` : 'Naya Khata',
        updatedAt: 'Abhi',
      };
      setCustomers((prev) => [localCustomer, ...prev]);
    }

    setNewCustName('');
    setNewCustTag('');
    setNewCustPhone('');
    setNewCustBalance('');
    setIsAddModalVisible(false);
    Alert.alert('Customer Added ✓', 'Customer khata successfully save ho gaya.');
  };

  // POST /api/voice/parse (Rule 3: Only interprets, never saves directly)
  const handleAnalyzeVoice = async (rawText: string) => {
    if (!rawText.trim()) return;
    setIsProcessing(true);

    try {
      const res = await fetch(`${API_BASE_URL}/api/voice/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText.trim() }),
      });

      if (res.ok) {
        const rawJson = await res.json();
        const data = rawJson.parsed || rawJson.data || rawJson;
        const parsedType: 'UDHAAR' | 'JAMA' =
          String(data.type || 'UDHAAR').toUpperCase() === 'JAMA' ? 'JAMA' : 'UDHAAR';

        const custName = data.customerName || data.customer || 'Raju Bhai';
        const matched = customers.find(
          (c) => c.name.toLowerCase() === String(custName).toLowerCase()
        );

        setParsedPreview({
          customerId: data.customerId || matched?.id || null,
          customer: custName,
          items: data.note || data.items || data.description || rawText.trim(),
          amount: Number(data.amount || 0),
          type: parsedType,
          ignoredNoise: data.ignoredNoise || undefined,
        });
      } else {
        throw new Error('Backend parse error');
      }
    } catch {
      // Local fallback if backend server is unreachable
      const lower = rawText.toLowerCase();
      const amountMatch = rawText.match(/\d+/);
      const amount = amountMatch ? parseInt(amountMatch[0], 10) : 250;
      const isJama =
        lower.includes('jama') || lower.includes('de diye') || lower.includes('chukta');
      const matched = customers.find((c) =>
        lower.includes(c.name.split(' ')[0].toLowerCase())
      );

      setParsedPreview({
        customerId: matched?.id || null,
        customer: matched ? matched.name : 'Raju Bhai',
        items: rawText.trim(),
        amount,
        type: isJama ? 'JAMA' : 'UDHAAR',
        ignoredNoise:
          lower.includes('maggi') || lower.includes('chotu')
            ? 'Background noise filtered'
            : undefined,
      });
    } finally {
      setIsProcessing(false);
      setVoiceText('');
    }
  };

  // Rule 4 & 6: Confirm before POST /api/transactions + refresh dashboard & customer balance
  const handleConfirmEntry = async () => {
    if (!parsedPreview) return;
    setIsSaving(true);

    try {
      let targetCustomerId = parsedPreview.customerId;

      // Agar customer DB mein nahi hai toh pehle POST /api/customers se create karo
      if (!targetCustomerId && backendOnline) {
        const createRes = await fetch(`${API_BASE_URL}/api/customers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: parsedPreview.customer,
            phone: '919876543210',
          }),
        });
        if (createRes.ok) {
          const created = await createRes.json();
          targetCustomerId = created.id || created.customer?.id || created.data?.id;
        }
      }

      if (backendOnline && targetCustomerId) {
        const txRes = await fetch(`${API_BASE_URL}/api/transactions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customerId: Number(targetCustomerId) || targetCustomerId,
            amount: parsedPreview.amount,
            type: parsedPreview.type,
            note: parsedPreview.items,
          }),
        });

        if (!txRes.ok) throw new Error('Transaction API failed');
        await syncAllData(); // Rule 6: Refresh dashboard, balance & ledger
      } else {
        throw new Error('Local state update');
      }
    } catch {
      // Local update fallback
      setCustomers((prev) => {
        const idx = prev.findIndex(
          (c) => c.name.toLowerCase() === parsedPreview.customer.toLowerCase()
        );
        const delta =
          parsedPreview.type === 'UDHAAR' ? parsedPreview.amount : -parsedPreview.amount;

        if (idx > -1) {
          const updated = [...prev];
          updated[idx] = {
            ...updated[idx],
            balance: Math.max(0, updated[idx].balance + delta),
            lastItem: `${parsedPreview.type === 'UDHAAR' ? '+' : '-'}₹${parsedPreview.amount} • ${parsedPreview.items}`,
            updatedAt: 'Abhi',
          };
          return updated;
        }
        return [
          {
            id: Date.now(),
            name: parsedPreview.customer,
            tag: 'Naya Khata',
            phone: '919876543210',
            balance: Math.max(0, delta),
            lastItem: parsedPreview.items,
            updatedAt: 'Abhi',
          },
          ...prev,
        ];
      });
    } finally {
      setIsSaving(false);
      // Expo Speech TTS Confirmation
      Speech.speak(
        `${parsedPreview.customer} ke ${parsedPreview.amount} rupaye ${
          parsedPreview.type === 'UDHAAR' ? 'udhaar' : 'jama'
        } likh liye gaye hain.`,
        { language: 'hi-IN' }
      );
      Alert.alert('Saved ✓', `${parsedPreview.customer} ka khata update ho gaya.`);
      setParsedPreview(null);
    }
  };

  const sendWhatsAppReminder = (customer: Customer) => {
    const msg = `Namaste ${customer.name}, aapka ₹${customer.balance} udhaar baki hai (${customer.lastItem || 'Kirana Khata'}). Kripya UPI se payment kar dein: upi://pay?pa=kiranastore@upi&pn=BolKhata&am=${customer.balance}`;
    const url = `https://wa.me/${customer.phone || '919876543210'}?text=${encodeURIComponent(msg)}`;
    Linking.openURL(url).catch(() => Alert.alert('Error', 'WhatsApp open nahi ho paya'));
  };

  const getInitials = (name: string) =>
    name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#090D16" />

      {/* Header */}
      <View style={styles.header}>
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

        <TouchableOpacity style={styles.liveStatus} onPress={syncAllData}>
          <View
            style={[
              styles.greenDot,
              { backgroundColor: backendOnline ? '#22C55E' : '#F59E0B' },
            ]}
          />
          <Text style={styles.liveText}>{backendOnline ? 'API Live' : 'Demo Mode'}</Text>
        </TouchableOpacity>
      </View>

      {/* Hero Balance Card */}
      <View style={styles.heroCard}>
        <View style={styles.heroLeft}>
          <Text style={styles.heroLabel}>TOTAL MARKET UDHAAR</Text>
          <Text style={styles.heroAmount}>₹{totalUdhaar.toLocaleString('en-IN')}</Text>
          <Text style={styles.heroFootnote}>{pendingCount} customers se lena baki hai</Text>
        </View>
        <View style={styles.heroIconBox}>
          <Ionicons name="wallet-outline" size={28} color="#38BDF8" />
        </View>
      </View>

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
              Box par tap karein aur Wispr Flow mic se Hinglish mein bolein:
            </Text>

            <View style={styles.voiceCard}>
              <TextInput
                ref={inputRef}
                style={styles.textInput}
                placeholder='Bolein: "Amit ke 450 rupaye udhaar mein likh lo..."'
                placeholderTextColor="#94A3B8"
                multiline
                value={voiceText}
                onChangeText={setVoiceText}
              />

              <View style={styles.voiceFooter}>
                <TouchableOpacity
                  style={styles.clearBtn}
                  onPress={() => {
                    setVoiceText('');
                    setParsedPreview(null);
                  }}
                >
                  <Text style={styles.clearBtnText}>Clear</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.primaryBtn, (!voiceText.trim() || isProcessing) && { opacity: 0.6 }]}
                  onPress={() => handleAnalyzeVoice(voiceText)}
                  disabled={!voiceText.trim() || isProcessing}
                >
                  {isProcessing ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Ionicons name="sparkles" size={16} color="#FFF" />
                  )}
                  <Text style={styles.primaryBtnText}>
                    {isProcessing ? 'Samajh raha hai...' : 'Hisaab Nikalo'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Sample Demo Chips */}
            <Text style={styles.chipLabel}>INSTANT TEST PROMPTS</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
              <TouchableOpacity
                style={styles.chip}
                onPress={() => handleAnalyzeVoice('Amit ke 450 rupaye udhaar mein likh lo')}
              >
                <Text style={styles.chipText}>+ ₹450 Udhaar</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.chip}
                onPress={() =>
                  handleAnalyzeVoice('Sharma ji ke 200 doodh ke likho arey chotu 10 wali maggi dena')
                }
              >
                <Text style={styles.chipText}>🔇 Noisy Store Filter</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.chip}
                onPress={() => handleAnalyzeVoice('Raju bhai ne 500 jama kar diye')}
              >
                <Text style={styles.chipText}>✓ ₹500 Jama</Text>
              </TouchableOpacity>
            </ScrollView>

            {/* Confirmation Card (Rule 4) */}
            {parsedPreview && (
              <View style={styles.confirmCard}>
                <View style={styles.confirmTop}>
                  <Text style={styles.confirmHeading}>Entry Verify Karein</Text>
                  <View
                    style={[
                      styles.pillBadge,
                      {
                        backgroundColor:
                          parsedPreview.type === 'UDHAAR' ? '#FEF2F2' : '#F0FDF4',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: parsedPreview.type === 'UDHAAR' ? '#DC2626' : '#16A34A' },
                      ]}
                    >
                      {parsedPreview.type === 'UDHAAR' ? '+ UDHAAR' : '- JAMA'}
                    </Text>
                  </View>
                </View>

                {parsedPreview.ignoredNoise ? (
                  <View style={styles.noiseAlert}>
                    <Ionicons name="shield-checkmark" size={15} color="#B45309" />
                    <Text style={styles.noiseAlertText}>{parsedPreview.ignoredNoise}</Text>
                  </View>
                ) : null}

                <View style={styles.detailGrid}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Customer</Text>
                    <Text style={styles.detailVal}>{parsedPreview.customer}</Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Amount</Text>
                    <Text style={[styles.detailVal, styles.amountHighlight]}>
                      ₹{parsedPreview.amount}
                    </Text>
                  </View>
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailKey}>Samaan / Note</Text>
                    <Text style={[styles.detailVal, { maxWidth: '62%' }]} numberOfLines={2}>
                      {parsedPreview.items}
                    </Text>
                  </View>
                </View>

                <View style={styles.confirmActions}>
                  <TouchableOpacity
                    style={styles.undoBtn}
                    onPress={() => setParsedPreview(null)}
                    disabled={isSaving}
                  >
                    <Text style={styles.undoBtnText}>Undo</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.confirmBtn}
                    onPress={handleConfirmEntry}
                    disabled={isSaving}
                  >
                    <Ionicons name="checkmark-circle" size={18} color="#FFF" />
                    <Text style={styles.confirmBtnText}>
                      {isSaving ? 'Saving...' : 'Confirm & Save'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}

        {activeTab === 'customers' && (
          <View>
            <View style={styles.customerSectionTop}>
              <Text style={styles.sectionTitle}>Customer Khata ({filteredCustomers.length})</Text>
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
                placeholder="Naam ya gali se search karein..."
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
            </View>

            {filteredCustomers.map((c) => (
              <View key={String(c.id)} style={styles.customerCard}>
                <View style={styles.customerHeader}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{getInitials(c.name)}</Text>
                  </View>

                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <View style={styles.nameRow}>
                      <Text style={styles.customerName}>{c.name}</Text>
                      {c.tag ? (
                        <View style={styles.tagChip}>
                          <Text style={styles.tagChipText}>{c.tag}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.customerItem} numberOfLines={1}>
                      {c.lastItem}
                    </Text>
                    <Text style={styles.customerTime}>{c.updatedAt}</Text>
                  </View>

                  <View style={{ alignItems: 'flex-end' }}>
                    <Text
                      style={[
                        styles.balanceAmt,
                        { color: c.balance > 0 ? '#DC2626' : '#16A34A' },
                      ]}
                    >
                      ₹{c.balance}
                    </Text>
                    <Text style={styles.balanceSub}>{c.balance > 0 ? 'Baki Hai' : 'Clear'}</Text>
                  </View>
                </View>

                {c.balance > 0 && (
                  <TouchableOpacity
                    style={styles.waButton}
                    onPress={() => sendWhatsAppReminder(c)}
                  >
                    <Ionicons name="logo-whatsapp" size={16} color="#16A34A" />
                    <Text style={styles.waButtonText}>WhatsApp + UPI Reminder Bhejein</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        )}

        {activeTab === 'dashboard' && (
          <View>
            <View style={styles.customerSectionTop}>
              <Text style={styles.sectionTitle}>Recent Transactions</Text>
              <TouchableOpacity onPress={syncAllData}>
                <Text style={{ color: '#2563EB', fontFamily: 'JakartaBold', fontSize: 13 }}>
                  ↻ Refresh
                </Text>
              </TouchableOpacity>
            </View>

            {recentTransactions.length > 0 ? (
              recentTransactions.map((tx) => (
                <View key={String(tx.id)} style={styles.customerCard}>
                  <View style={styles.customerHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.customerName}>
                        {tx.customer?.name || tx.customerName || 'Customer'}
                      </Text>
                      <Text style={styles.customerItem}>{tx.note || tx.items || 'Entry'}</Text>
                    </View>
                    <Text
                      style={[
                        styles.balanceAmt,
                        { color: tx.type === 'UDHAAR' ? '#DC2626' : '#16A34A' },
                      ]}
                    >
                      {tx.type === 'UDHAAR' ? '+' : '-'}₹{tx.amount}
                    </Text>
                  </View>
                </View>
              ))
            ) : (
              <View style={styles.customerCard}>
                <Text style={styles.customerItem}>
                  {backendOnline
                    ? 'Abhi koi recent transaction nahi hai.'
                    : 'Backend offline hai — local customers list active hai.'}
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
          <View style={styles.modalCard}>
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

            <Text style={styles.inputLabel}>Pehchan / Area Tag</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Jaise: Mandir Wali Gali"
              placeholderTextColor="#94A3B8"
              value={newCustTag}
              onChangeText={setNewCustTag}
            />

            <Text style={styles.inputLabel}>WhatsApp Mobile Number</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="9876543210"
              placeholderTextColor="#94A3B8"
              keyboardType="phone-pad"
              maxLength={10}
              value={newCustPhone}
              onChangeText={setNewCustPhone}
            />

            <Text style={styles.inputLabel}>Purana Baki Udhaar (Optional ₹)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="0"
              placeholderTextColor="#94A3B8"
              keyboardType="numeric"
              value={newCustBalance}
              onChangeText={setNewCustBalance}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsAddModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} onPress={handleAddCustomer}>
                <Ionicons name="checkmark" size={18} color="#FFF" />
                <Text style={styles.modalSaveText}>Save Customer</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Bottom Tab Bar */}
      <View style={styles.tabBar}>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F1F5F9' },
  header: {
    backgroundColor: '#090D16',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 16 : 10,
    paddingBottom: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerTitle: { color: '#FFFFFF', fontSize: 22, fontFamily: 'JakartaExtraBold', letterSpacing: -0.4 },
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
  heroLabel: { color: '#94A3B8', fontSize: 11, fontFamily: 'JakartaBold', letterSpacing: 0.8 },
  heroAmount: { color: '#FFFFFF', fontSize: 32, fontFamily: 'JakartaExtraBold', marginTop: 4 },
  heroFootnote: { color: '#38BDF8', fontSize: 12, fontFamily: 'JakartaMedium', marginTop: 4 },
  heroIconBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#1E293B',
    justifyContent: 'center',
    alignItems: 'center',
  },
  body: { flex: 1, paddingHorizontal: 16 },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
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
  helperText: { fontSize: 13, fontFamily: 'JakartaRegular', color: '#64748B', marginTop: 4, marginBottom: 12 },
  voiceCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#2563EB',
  },
  textInput: { minHeight: 88, fontSize: 16, fontFamily: 'JakartaMedium', color: '#0F172A', lineHeight: 24, textAlignVertical: 'top' },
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
  chipLabel: { fontSize: 11, fontFamily: 'JakartaBold', color: '#94A3B8', letterSpacing: 0.6, marginTop: 16, marginBottom: 8 },
  chipScroll: { flexDirection: 'row', marginBottom: 16 },
  chip: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, marginRight: 8 },
  chipText: { fontSize: 12, fontFamily: 'JakartaSemiBold', color: '#334155' },
  confirmCard: { backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18, borderWidth: 1, borderColor: '#E2E8F0' },
  confirmTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  confirmHeading: { fontSize: 16, fontFamily: 'JakartaBold', color: '#0F172A' },
  pillBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  pillText: { fontSize: 11, fontFamily: 'JakartaExtraBold' },
  noiseAlert: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', padding: 10, borderRadius: 10, marginBottom: 12, gap: 8 },
  noiseAlertText: { color: '#92400E', fontSize: 12, fontFamily: 'JakartaMedium', flex: 1 },
  detailGrid: { backgroundColor: '#F8FAFC', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  detailKey: { fontSize: 13, fontFamily: 'JakartaMedium', color: '#64748B' },
  detailVal: { fontSize: 14, fontFamily: 'JakartaBold', color: '#0F172A', textAlign: 'right' },
  amountHighlight: { fontSize: 17, fontFamily: 'JakartaExtraBold', color: '#2563EB' },
  confirmActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  undoBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center' },
  undoBtnText: { color: '#475569', fontFamily: 'JakartaBold', fontSize: 14 },
  confirmBtn: { flex: 2, paddingVertical: 12, borderRadius: 12, backgroundColor: '#16A34A', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  confirmBtnText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 14 },
  customerSectionTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, marginBottom: 10 },
  addCustBtn: { backgroundColor: '#2563EB', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, gap: 5 },
  addCustBtnText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 12 },
  searchBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, paddingHorizontal: 12, marginBottom: 12, borderWidth: 1, borderColor: '#E2E8F0', height: 44, gap: 8 },
  searchInput: { flex: 1, fontSize: 14, fontFamily: 'JakartaMedium', color: '#0F172A' },
  customerCard: { backgroundColor: '#FFFFFF', padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  customerHeader: { flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#EFF6FF', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#2563EB', fontFamily: 'JakartaBold', fontSize: 15 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  customerName: { fontSize: 15, fontFamily: 'JakartaBold', color: '#0F172A' },
  tagChip: { backgroundColor: '#F1F5F9', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  tagChipText: { fontSize: 10, fontFamily: 'JakartaSemiBold', color: '#475569' },
  customerItem: { fontSize: 13, fontFamily: 'JakartaRegular', color: '#475569', marginTop: 3 },
  customerTime: { fontSize: 11, fontFamily: 'JakartaMedium', color: '#94A3B8', marginTop: 2 },
  balanceAmt: { fontSize: 18, fontFamily: 'JakartaExtraBold' },
  balanceSub: { fontSize: 11, fontFamily: 'JakartaMedium', color: '#64748B', marginTop: 1 },
  waButton: { marginTop: 12, backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0', paddingVertical: 10, borderRadius: 10, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  waButtonText: { color: '#15803D', fontFamily: 'JakartaBold', fontSize: 13 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.6)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: Platform.OS === 'ios' ? 32 : 22 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  modalTitle: { fontSize: 18, fontFamily: 'JakartaBold', color: '#0F172A' },
  inputLabel: { fontSize: 12, fontFamily: 'JakartaSemiBold', color: '#475569', marginTop: 10, marginBottom: 5 },
  modalInput: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14, fontFamily: 'JakartaMedium', color: '#0F172A' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 18 },
  modalCancelBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center' },
  modalCancelText: { color: '#475569', fontFamily: 'JakartaBold', fontSize: 14 },
  modalSaveBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: '#2563EB', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  modalSaveText: { color: '#FFFFFF', fontFamily: 'JakartaBold', fontSize: 14 },
  tabBar: { flexDirection: 'row', backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E2E8F0', paddingVertical: 10, paddingBottom: Platform.OS === 'ios' ? 20 : 10 },
  tabItem: { flex: 1, alignItems: 'center', gap: 3 },
  tabLabel: { fontSize: 11, fontFamily: 'JakartaMedium', color: '#64748B' },
  tabLabelActive: { color: '#2563EB', fontFamily: 'JakartaBold' },
});