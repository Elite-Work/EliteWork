import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Linking,
  Share,
  StyleSheet,
  TextInput,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import type { Trade, TradeStatus } from '../types/trade';
import { useTradeStore } from '../stores/tradeStore';
import { useAuthStore } from '../stores/authStore';
import { AdminErrorBanner } from '../components/AdminErrorBanner';
import { CachedTradeBanner } from '../components/CachedTradeBanner';
import { buildSupportMailto } from '../constants/support';
import { buildTradeReceiptUrl } from '../api/trade';
import type { AdminErrorView } from '../api/errors';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useLargeTextLayout } from '../hooks/useLargeTextLayout';

type Props = StackScreenProps<RootStackParamList, 'TradeDetail'>;

const STATUS_COLORS: Record<TradeStatus, string> = {
  PENDING: '#F59E0B',
  FUNDED: '#3B82F6',
  IN_TRANSIT: '#14B8A6',
  DELIVERED: '#34D399',
  DISPUTED: '#EF4444',
  COMPLETED: '#34D399',
  REFUNDED: '#6B7280',
};

const STATUS_LABELS: Record<TradeStatus, string> = {
  PENDING: 'Pending',
  FUNDED: 'Funded',
  IN_TRANSIT: 'In Transit',
  DELIVERED: 'Delivered',
  DISPUTED: 'Disputed',
  COMPLETED: 'Completed',
  REFUNDED: 'Refunded',
};

type TimelineStep = {
  label: string;
  done: boolean;
  active: boolean;
};

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const { isLargeText } = useLargeTextLayout();

  return (
    <View style={[styles.infoRow, isLargeText && styles.infoRowLargeText]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text
        style={[
          styles.infoValue,
          mono && styles.mono,
          isLargeText && styles.infoValueLargeText,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

function ContractCard({ trade }: { trade: Trade }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Contract</Text>
      <InfoRow label="Loss Ratio" value={`Buyer ${trade.buyerLossBps ?? 5000} / Seller ${trade.sellerLossBps ?? 5000} bps`} />
      <InfoRow label="Fee" value="1% (seller)" />
      <InfoRow label="Token" value="cNGN" />
      {trade.commodity && <InfoRow label="Commodity" value={trade.commodity} />}
      {trade.quantity && <InfoRow label="Quantity" value={`${trade.quantity} ${trade.unit ?? ''}`} />}
    </View>
  );
}

function TradeTimeline({ trade }: { trade: Trade }) {
  const statusOrder: TradeStatus[] = ['PENDING', 'FUNDED', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED'];
  const currentIdx = statusOrder.indexOf(trade.status);

  const steps: TimelineStep[] = [
    { label: 'Created', done: true, active: false },
    { label: 'Funded', done: currentIdx >= 1, active: currentIdx === 1 },
    { label: 'In Transit', done: currentIdx >= 2, active: currentIdx === 2 },
    { label: 'Delivered', done: currentIdx >= 3, active: currentIdx === 3 },
    { label: 'Completed', done: currentIdx >= 4, active: currentIdx === 4 },
  ];

  if (trade.status === 'DISPUTED') {
    steps.push({ label: 'Disputed', done: true, active: true });
  }
  if (trade.status === 'REFUNDED') {
    steps.push({ label: 'Refunded', done: true, active: true });
  }

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Timeline</Text>
      {steps.map((step, i) => (
        <View key={i} style={styles.timelineRow}>
          <View style={styles.timelineDot}>
            {step.done && <View style={[styles.timelineDotInner, step.active && styles.timelineDotActive]} />}
          </View>
          <Text style={[styles.timelineLabel, step.active && styles.timelineLabelActive]}>
            {step.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

export default function TradeDetailScreen({ route, navigation }: Props) {
  const { tradeId } = route.params;
  const insets = useSafeAreaInsets();
  const { isOffline } = useNetworkStatus();
  const { isLargeText } = useLargeTextLayout();
  const {
    currentTrade,
    currentTradeIsCached,
    isLoading,
    errorView,
    lastActionErrorView,
    fetchTrade,
    confirmDelivery,
    initiateDispute,
    releaseFunds,
    deposit,
    clearErrorView,
  } = useTradeStore();
  const { clearAuth } = useAuthStore();

  const [disputeModalVisible, setDisputeModalVisible] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    fetchTrade(tradeId);
  }, [tradeId, fetchTrade]);

  // Action errors take precedence over stale load errors so a
  // background poll doesn't bury a still-relevant mutation banner —
  // mirrors the dual-state pattern used by the admin screens.
  const visibleErrorView: AdminErrorView | null =
    lastActionErrorView ?? errorView;

  const isActionError = lastActionErrorView !== null;

  const openSupportMailto = useCallback(
    (view: AdminErrorView | null) => {
      void Linking.openURL(buildSupportMailto(view, 'trade detail'));
    },
    []
  );

  const handleDeposit = useCallback(() => {
    Alert.alert(
      'Deposit Funds',
      'Send the trade amount to the escrow contract?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Deposit',
          style: 'default',
          onPress: async () => {
            setActionLoading(true);
            await deposit(tradeId);
            setActionLoading(false);
          },
        },
      ]
    );
  }, [tradeId, deposit]);

  const handleConfirmDelivery = useCallback(() => {
    Alert.alert(
      'Confirm Delivery',
      'Are you sure you received the goods in good condition?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          style: 'default',
          onPress: async () => {
            setActionLoading(true);
            await confirmDelivery(tradeId);
            setActionLoading(false);
          },
        },
      ]
    );
  }, [tradeId, confirmDelivery]);

  const handleReleaseFunds = useCallback(() => {
    Alert.alert(
      'Release Funds',
      'Release funds to the seller? This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Release',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(true);
            await releaseFunds(tradeId);
            setActionLoading(false);
          },
        },
      ]
    );
  }, [tradeId, releaseFunds]);

  // #501: hand the receipt link to the native iOS/Android share sheet so it
  // can go out over any messaging app the device has installed.
  const handleShareReceipt = useCallback(async () => {
    const url = buildTradeReceiptUrl(tradeId);
    try {
      await Share.share({
        title: 'Trade receipt',
        message: `Trade receipt for #${tradeId}: ${url}`,
        url,
      });
    } catch {
      Alert.alert('Unable to share', 'The share sheet could not be opened.');
    }
  }, [tradeId]);

  const handleDisputeSubmit = useCallback(async () => {
    if (!disputeReason.trim()) {
      Alert.alert('Reason required', 'Please describe the issue before submitting a dispute.');
      return;
    }
    setActionLoading(true);
    await initiateDispute(tradeId, disputeReason.trim());
    setActionLoading(false);
    setDisputeModalVisible(false);
    setDisputeReason('');
  }, [tradeId, disputeReason, initiateDispute]);

  const status = currentTrade?.status ?? 'PENDING';
  const canDeposit = status === 'PENDING';
  const canConfirm = status === 'IN_TRANSIT' || status === 'FUNDED';
  const canRelease = status === 'DELIVERED';
  const canDispute =
    status === 'IN_TRANSIT' ||
    status === 'FUNDED' ||
    status === 'DELIVERED';
  const canUploadEvidence = status === 'DISPUTED';
  // Receipts are only meaningful once a trade is completed or disputed.
  const canShareReceipt = status === 'COMPLETED' || status === 'DISPUTED';

  // Defense in depth: only treat a missing flag as "not cached" so older
  // test/store mocks keep working without the new field.
  const isShowingCachedTrade = currentTradeIsCached === true;

  if (isLoading && !currentTrade) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#2d6a2d" />
      </View>
    );
  }

  if (!currentTrade) {
    // Fallback banner for trades the server won't return (404, removed,
    // etc.). When `errorView` is null (e.g. cold-load race) we surface a
    // synthetic `TRADE_NOT_FOUND` view so the banner buttons are still
    // meaningful; `action === 'go_back'` renders a single "Go back" CTA.
    const notFoundView: AdminErrorView = errorView ?? {
      title: 'Trade not found',
      message:
        'This trade could not be loaded. It may have been completed or removed — go back to your trade list and try again.',
      action: 'go_back',
      code: 'TRADE_NOT_FOUND',
    };

    // Banner wires the same set of hooks as the inline banner below so
    // any action in the map (sign-out, retry, etc.) renders correctly.
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View
          testID="trade-detail-header"
          style={[styles.header, isLargeText && styles.headerStacked]}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Text style={styles.backText}>← Back</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, isLargeText && styles.headerTitleStacked]}>
            Trade Detail
          </Text>
          {!isLargeText ? <View style={styles.headerSpacer} /> : null}
        </View>
        <View style={styles.bannerWrap}>
          <AdminErrorBanner
            view={notFoundView}
            onGoBack={() => navigation.goBack()}
            onRetry={
              notFoundView.action === 'retry' || notFoundView.action === 'wait_then_retry'
                ? () => void fetchTrade(tradeId)
                : undefined
            }
            onSignOut={
              notFoundView.action === 'sign_out_required'
                ? () => void clearAuth()
                : undefined
            }
            onContactSupport={() => openSupportMailto(notFoundView)}
          />
        </View>
      </View>
    );
  }

  const statusColor = STATUS_COLORS[status] ?? '#6B7280';

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View
        testID="trade-detail-header"
        style={[styles.header, isLargeText && styles.headerStacked]}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, isLargeText && styles.headerTitleStacked]}>
          Trade Detail
        </Text>
        {!isLargeText ? <View style={styles.headerSpacer} /> : null}
      </View>

      <ScrollView
        testID="trade-detail-scroll"
        contentContainerStyle={[styles.content, isLargeText && styles.contentLargeText]}
      >
        {/* Status card */}
        <View style={styles.statusCard}>
          <Text style={styles.tradeIdText}>#{currentTrade.tradeId.slice(0, 12)}…</Text>
          <View style={[styles.statusBadge, { backgroundColor: `${statusColor}22` }]}>
            <Text style={[styles.statusText, { color: statusColor }]}>{STATUS_LABELS[status]}</Text>
          </View>
          <Text style={styles.amountText}>{currentTrade.amountUsdc} USDC</Text>
          {currentTrade.commodity && (
            <Text style={styles.commodityText}>{currentTrade.commodity}{currentTrade.quantity ? ` — ${currentTrade.quantity} ${currentTrade.unit ?? ''}` : ''}</Text>
          )}
        </View>

        {/* Cached trade banner: stays visible while saved data is shown,
            then asks for a refresh once the device reconnects. */}
        {isShowingCachedTrade ? (
          <View style={styles.bannerWrap}>
            <CachedTradeBanner
              isOffline={isOffline}
              isRefreshing={isLoading}
              onRefresh={() => void fetchTrade(tradeId)}
            />
          </View>
        ) : null}

        {/* Error banner — dual-slot display via `lastActionErrorView
            ?? errorView` above. Successful loads do NOT wipe a stale
            action banner, so we explicitly clear as needed. */}
        {visibleErrorView ? (
          <View style={styles.bannerWrap}>
            <AdminErrorBanner
              view={visibleErrorView}
              // Only offer "Try again" when the error came from a load
              // action; action errors must be re-fired from the action
              // row itself (which the user still sees intact).
              onRetry={
                !isActionError && visibleErrorView.action !== 'go_back'
                  ? () => void fetchTrade(tradeId)
                  : undefined
              }
              onSignOut={
                visibleErrorView.action === 'sign_out_required'
                  ? () => void clearAuth()
                  : undefined
              }
              onGoBack={clearErrorView}
              onContactSupport={() => openSupportMailto(visibleErrorView)}
            />
          </View>
        ) : null}

        {/* Trade info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Trade Info</Text>
          <InfoRow label="Trade ID" value={currentTrade.tradeId} mono />
          <InfoRow label="Buyer" value={currentTrade.buyerAddress} mono />
          <InfoRow label="Seller" value={currentTrade.sellerAddress} mono />
          {currentTrade.createdAt && (
            <InfoRow label="Created" value={new Date(currentTrade.createdAt).toLocaleDateString()} />
          )}
          {currentTrade.updatedAt && (
            <InfoRow label="Updated" value={new Date(currentTrade.updatedAt).toLocaleDateString()} />
          )}
        </View>

        {/* Contract card */}
        <ContractCard trade={currentTrade} />

        {/* Timeline */}
        <TradeTimeline trade={currentTrade} />

        {/* Actions */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Actions</Text>

          {canDeposit && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.depositBtn, actionLoading && styles.btnDisabled]}
              onPress={handleDeposit}
              disabled={actionLoading}
            >
              {actionLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.actionBtnText}>💰 Deposit Funds</Text>
              )}
            </TouchableOpacity>
          )}

          {canConfirm && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.confirmBtn, actionLoading && styles.btnDisabled]}
              onPress={handleConfirmDelivery}
              disabled={actionLoading}
            >
              {actionLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.actionBtnText}>✅ Confirm Delivery</Text>
              )}
            </TouchableOpacity>
          )}

          {canRelease && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.releaseBtn, actionLoading && styles.btnDisabled]}
              onPress={handleReleaseFunds}
              disabled={actionLoading}
            >
              {actionLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.actionBtnText}>💸 Release Funds</Text>
              )}
            </TouchableOpacity>
          )}

          {canDispute && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.disputeBtn, actionLoading && styles.btnDisabled]}
              onPress={() => setDisputeModalVisible(true)}
              disabled={actionLoading}
            >
              <Text style={styles.actionBtnText}>⚠️ Initiate Dispute</Text>
            </TouchableOpacity>
          )}

          {canUploadEvidence && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.evidenceBtn]}
              onPress={() => navigation.navigate('EvidenceCapture', { tradeId: currentTrade.tradeId })}
            >
              <Text style={styles.actionBtnText}>📹 Upload Evidence</Text>
            </TouchableOpacity>
          )}

          {canShareReceipt && (
            <TouchableOpacity
              testID="trade-share-receipt"
              style={[styles.actionBtn, styles.shareBtn]}
              onPress={() => void handleShareReceipt()}
            >
              <Text style={styles.actionBtnText}>🧾 Share Receipt</Text>
            </TouchableOpacity>
          )}

          {!canDeposit && !canConfirm && !canRelease && !canDispute && !canUploadEvidence && !canShareReceipt && (
            <Text style={styles.noActionsText}>No actions available for this trade status.</Text>
          )}
        </View>
      </ScrollView>

      {/* Dispute reason modal */}
      <Modal
        visible={disputeModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDisputeModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, isLargeText && styles.modalCardLargeText]}>
            <ScrollView
              testID="trade-dispute-modal-scroll"
              contentContainerStyle={styles.modalContent}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.modalTitle}>Initiate Dispute</Text>
              <Text style={styles.modalBody}>Describe the issue with this trade:</Text>
              <TextInput
                testID="trade-dispute-reason-input"
                style={styles.textInput}
                multiline
                numberOfLines={4}
                placeholder="e.g. Goods arrived damaged, quantity mismatch…"
                value={disputeReason}
                onChangeText={setDisputeReason}
                textAlignVertical="top"
              />
              <View
                testID="trade-dispute-modal-actions"
                style={[styles.modalActions, isLargeText && styles.modalActionsStacked]}
              >
                <TouchableOpacity
                  style={[styles.modalBtn, styles.cancelBtn]}
                  onPress={() => { setDisputeModalVisible(false); setDisputeReason(''); }}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel dispute"
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalBtn, styles.submitBtn, actionLoading && styles.btnDisabled]}
                  onPress={handleDisputeSubmit}
                  disabled={actionLoading}
                  accessibilityRole="button"
                  accessibilityLabel="Submit dispute"
                >
                  {actionLoading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.submitBtnText}>Submit</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f0' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e8e0',
  },
  headerStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  backBtn: { minHeight: 44, minWidth: 60, justifyContent: 'center' },
  backText: { fontSize: 14, color: '#2d6a2d', fontWeight: '500', flexShrink: 1 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a', flex: 1, textAlign: 'center' },
  headerTitleStacked: { flex: 0, textAlign: 'left' },
  headerSpacer: { width: 60 },
  content: { padding: 16, gap: 16 },
  contentLargeText: { padding: 12, gap: 20 },
  statusCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  tradeIdText: { fontSize: 12, color: '#888', fontFamily: 'monospace', textAlign: 'center' },
  statusBadge: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 16 },
  statusText: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  amountText: { fontSize: 28, fontWeight: '800', color: '#1a3a1a', textAlign: 'center', flexShrink: 1 },
  commodityText: { fontSize: 14, color: '#555', marginTop: 4, textAlign: 'center', flexShrink: 1 },
  bannerWrap: { paddingHorizontal: 0 },
  section: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#1a3a1a', marginBottom: 4, flexShrink: 1 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  infoRowLargeText: { flexDirection: 'column', alignItems: 'stretch' },
  infoLabel: { fontSize: 13, color: '#888', flex: 1 },
  infoValue: { fontSize: 13, color: '#1a3a1a', flex: 2, textAlign: 'right' },
  infoValueLargeText: { flex: 0, textAlign: 'left' },
  mono: { fontFamily: 'monospace', fontSize: 11 },
  timelineRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timelineDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: '#d0d8d0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  timelineDotInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2d6a2d',
  },
  timelineDotActive: {
    backgroundColor: '#14B8A6',
  },
  timelineLabel: { fontSize: 13, color: '#888' },
  timelineLabelActive: { color: '#1a3a1a', fontWeight: '600' },
  actionBtn: {
    borderRadius: 10,
    minHeight: 44,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  depositBtn: { backgroundColor: '#3B82F6' },
  confirmBtn: { backgroundColor: '#2d6a2d' },
  releaseBtn: { backgroundColor: '#14B8A6' },
  disputeBtn: { backgroundColor: '#DC2626' },
  evidenceBtn: { backgroundColor: '#2563EB' },
  shareBtn: { backgroundColor: '#7C3AED' },
  btnDisabled: { opacity: 0.6 },
  actionBtnText: { color: '#fff', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  noActionsText: { fontSize: 14, color: '#888', textAlign: 'center', paddingVertical: 8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '90%',
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 12,
  },
  modalCardLargeText: {
    paddingHorizontal: 16,
    paddingTop: 20,
  },
  modalContent: { gap: 12, paddingBottom: 12 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a', flexShrink: 1 },
  modalBody: { fontSize: 14, color: '#555', flexShrink: 1 },
  textInput: {
    borderWidth: 1,
    borderColor: '#d0d8d0',
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    color: '#1a3a1a',
    minHeight: 100,
  },
  modalActions: { flexDirection: 'row', gap: 12 },
  modalActionsStacked: { flexDirection: 'column' },
  modalBtn: { flex: 1, minHeight: 44, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  cancelBtn: { backgroundColor: '#f0f4f0' },
  cancelBtnText: { color: '#555', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  submitBtn: { backgroundColor: '#DC2626' },
  submitBtnText: { color: '#fff', fontSize: 15, fontWeight: '600', textAlign: 'center' },
});
