import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import apiClient from '../api/client';
import { useAuthStore } from '../stores/authStore';
import {
  captureEvidence,
  pickEvidenceFromLibrary,
} from '../services/cameraCapture.service';
import type {
  CaptureResult,
  CapturedMedia,
  EvidenceMediaType,
  EvidenceSource,
  PermissionOutcome,
} from '../services/cameraCapture.service';

type Props = StackScreenProps<RootStackParamList, 'EvidenceCapture'>;

type UploadState = 'idle' | 'captured' | 'uploading' | 'done' | 'error';

interface PermissionFallback {
  source: EvidenceSource;
  permission: PermissionOutcome;
}

export default function EvidenceCaptureScreen({ route, navigation }: Props) {
  const { tradeId } = route.params;
  const insets = useSafeAreaInsets();
  const { token } = useAuthStore();
  const { isLargeText } = useLargeTextLayout();

  const [selectedType, setSelectedType] = useState<EvidenceMediaType>('video');
  const [captured, setCaptured] = useState<CapturedMedia | null>(null);
  const [storageChecking, setStorageChecking] = useState(false);
  const [uploadState, setUploadState] = useState<UploadState>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [permissionFallback, setPermissionFallback] = useState<PermissionFallback | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const applyCaptureResult = (result: CaptureResult) => {
    if (result.status === 'captured') {
      setCaptured(result.media);
      setPermissionFallback(null);
      setCaptureError(null);
      setUploadState('captured');
      return;
    }
    if (result.status === 'permission-denied') {
      setPermissionFallback({
        source: result.source,
        permission: result.permission,
      });
      setUploadState('idle');
      return;
    }
    if (result.status === 'error') {
      setCaptureError(result.message);
      setUploadState('idle');
    }
    // A cancelled picker leaves the current state untouched.
  };

  const handleCapture = async () => {
    setCaptureError(null);
    setPermissionFallback(null);
    applyCaptureResult(await captureEvidence(selectedType));
  };

  const handleLibraryFallback = async () => {
    setCaptureError(null);
    setPermissionFallback(null);
    applyCaptureResult(await pickEvidenceFromLibrary(selectedType));
  };

  const handleOpenSettings = () => {
    Linking.openSettings().catch(() => {
      setCaptureError(
        'Could not open device settings. Open Settings manually and allow camera access for Amana.',
      );
    });
  };

  // In a production build this would call expo-image-picker or expo-camera.
  // Those packages are not yet installed; this placeholder simulates the capture step.
  // Before opening capture, warn when the device does not have enough free
  // space for the selected media type.
  const handleCapture = async () => {
    if (storageChecking || uploadState === 'uploading' || uploadState === 'captured') {
      return;
    }

    setStorageChecking(true);
    try {
      const storage = await checkEvidenceStorage(selectedType);

      if (storage.status === 'insufficient') {
        const freeLabel = formatStorageBytes(storage.freeBytes ?? 0);
        const requiredLabel = formatStorageBytes(storage.requiredBytes);
        Alert.alert(
          'Not enough storage',
          `${selectedType === 'video' ? 'Video' : 'Photo'} evidence needs at least ${requiredLabel} of free space. This device has ${freeLabel} free. Free up space and try again.`,
          [{ text: 'OK', style: 'default' }]
        );
        return;
      }

      if (storage.status === 'unknown') {
        Alert.alert(
          'Storage check failed',
          'Amana could not check this device\'s free space. Continue only if you have enough room for the evidence file.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Continue anyway', onPress: openCapturePrompt },
          ]
        );
        return;
      }

      openCapturePrompt();
    } finally {
      setStorageChecking(false);
    }
  };

  const handleUpload = async () => {
    if (!captured) return;
    setUploadState('uploading');
    setUploadError(null);

    try {
      const formData = new FormData();
      // React Native FormData accepts { uri, name, type } objects
      formData.append('file', {
        uri: captured.uri,
        name: captured.name,
        type: captured.mimeType,
      } as unknown as Blob);
      formData.append('tradeId', tradeId);
      formData.append('mediaType', captured.type);

      await apiClient.post(`/trades/${tradeId}/evidence`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      setUploadState('done');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadError(msg);
      setUploadState('error');
    }
  };

  const handleReset = () => {
    setCaptured(null);
    setUploadState('idle');
    setUploadError(null);
    setPermissionFallback(null);
    setCaptureError(null);
  };

  const fallbackTitle =
    permissionFallback?.source === 'library'
      ? 'Photo library access needed'
      : permissionFallback?.permission === 'blocked'
        ? 'Camera access is blocked'
        : 'Camera permission needed';

  const fallbackBody =
    permissionFallback?.source === 'library'
      ? 'Amana needs access to your photo library to attach proof of delivery. Allow access or open Settings to enable it.'
      : permissionFallback?.permission === 'blocked'
        ? 'Camera access is turned off for Amana. Open Settings to allow the camera, or choose an existing photo or video from your library.'
        : 'Amana needs camera access to capture proof of delivery. Allow access when prompted, or choose an existing photo or video from your library.';

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View
        testID="evidence-header"
        style={[styles.header, isLargeText && styles.headerStacked]}
      >
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text
          style={[styles.headerTitle, isLargeText && styles.headerTitleStacked]}
          accessibilityRole="header"
        >
          Upload Evidence
        </Text>
        {!isLargeText ? <View style={styles.headerSpacer} /> : null}
      </View>

      <ScrollView
        testID="evidence-scroll"
        contentContainerStyle={[styles.content, isLargeText && styles.contentLargeText]}
      >
        <Text style={styles.tradeRef}>Trade: #{tradeId.slice(0, 12)}…</Text>

        {/* Success state */}
        {uploadState === 'done' ? (
          <View style={[styles.successCard, isLargeText && styles.successCardLargeText]}>
            <Text style={styles.successIcon}>✅</Text>
            <Text style={styles.successTitle}>Evidence Uploaded</Text>
            <Text style={styles.successBody}>
              Your {captured?.type} has been submitted. A mediator will review it shortly.
            </Text>
            <TouchableOpacity
              style={styles.doneBtn}
              onPress={() => navigation.navigate('TradeDetail', { tradeId })}
              accessibilityRole="button"
              accessibilityLabel="Back to trade"
            >
              <Text style={styles.doneBtnText}>Back to Trade</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Media type selector */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Evidence Type</Text>
              <View style={styles.typeRow}>
                {(['video', 'photo'] as EvidenceMediaType[]).map((t) => (
                  <TouchableOpacity
                    key={t}
                    style={[
                      styles.typeBtn,
                      isLargeText && styles.typeBtnLargeText,
                      selectedType === t && styles.typeBtnActive,
                    ]}
                    onPress={() => { setSelectedType(t); handleReset(); }}
                    accessibilityRole="radio"
                    accessibilityLabel={`${t === 'video' ? 'Video' : 'Photo'} evidence type`}
                    accessibilityState={{ selected: selectedType === t }}
                  >
                    <Text style={styles.typeIcon} accessibilityElementsHidden importantForAccessibility="no">
                      {t === 'video' ? '🎥' : '📷'}
                    </Text>
                    <Text style={[styles.typeLabel, selectedType === t && styles.typeLabelActive]}>
                      {t === 'video' ? 'Video' : 'Photo'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Capture area */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>
                {selectedType === 'video' ? 'Record Delivery Video' : 'Take Delivery Photo'}
              </Text>
              <Text style={styles.hint}>
                {selectedType === 'video'
                  ? 'Record a video showing the goods and their condition. The driver should be present.'
                  : 'Take a clear photo of the goods showing any damage or discrepancy.'}
              </Text>

              {/* Capture preview / placeholder */}
              <TouchableOpacity
                style={[styles.captureArea, captured && styles.captureAreaDone]}
                onPress={
                  uploadState === 'idle' || uploadState === 'error'
                    ? () => {
                        void handleCapture();
                      }
                    : undefined
                }
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={
                  captured
                    ? `${selectedType === 'video' ? 'Video' : 'Photo'} captured: ${captured.name}`
                    : `Tap to ${selectedType === 'video' ? 'record a video' : 'capture a photo'}`
                }
                accessibilityHint={captured ? undefined : 'Opens the device camera'}
                accessibilityState={{
                  disabled:
                    storageChecking ||
                    uploadState === 'uploading' ||
                    uploadState === 'captured',
                  busy: storageChecking,
                }}
              >
                {captured ? (
                  <View style={styles.capturedPreview}>
                    <Text style={styles.capturedIcon} accessibilityElementsHidden importantForAccessibility="no">
                      {selectedType === 'video' ? '🎬' : '🖼️'}
                    </Text>
                    <Text style={styles.capturedName}>{captured.name}</Text>
                    <Text style={styles.capturedReady}>Ready to upload</Text>
                  </View>
                ) : (
                  <View style={styles.capturePlaceholder}>
                    <Text style={styles.captureIcon} accessibilityElementsHidden importantForAccessibility="no">
                      {selectedType === 'video' ? '🎥' : '📷'}
                    </Text>
                    <Text style={styles.captureLabel}>
                      {storageChecking
                        ? 'Checking free space…'
                        : `Tap to ${selectedType === 'video' ? 'record' : 'capture'}`}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>

              {captured && uploadState !== 'uploading' && (
                <TouchableOpacity
                  style={styles.retakeBtn}
                  onPress={handleReset}
                  accessibilityRole="button"
                  accessibilityLabel="Retake"
                  accessibilityHint={`Discards the captured ${selectedType} and returns to capture`}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                >
                  <Text style={styles.retakeBtnText}>↩ Retake</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Camera permission / capture fallback */}
            {permissionFallback && (
              <View
                style={styles.fallbackCard}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
              >
                <Text style={styles.fallbackTitle}>{fallbackTitle}</Text>
                <Text style={styles.fallbackBody}>{fallbackBody}</Text>
                {permissionFallback.permission !== 'blocked' &&
                  (permissionFallback.source === 'camera' ? (
                    <TouchableOpacity
                      style={styles.fallbackPrimaryBtn}
                      onPress={() => {
                        void handleCapture();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Allow camera access"
                    >
                      <Text style={styles.fallbackPrimaryText}>Allow Camera Access</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={styles.fallbackPrimaryBtn}
                      onPress={() => {
                        void handleLibraryFallback();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Allow photo library access"
                    >
                      <Text style={styles.fallbackPrimaryText}>Allow Photo Access</Text>
                    </TouchableOpacity>
                  ))}
                {permissionFallback.source === 'camera' &&
                  permissionFallback.permission !== 'blocked' && (
                    <TouchableOpacity
                      style={styles.fallbackSecondaryBtn}
                      onPress={() => {
                        void handleLibraryFallback();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Choose from photo library"
                    >
                      <Text style={styles.fallbackSecondaryText}>Choose from Library</Text>
                    </TouchableOpacity>
                  )}
                <TouchableOpacity
                  style={styles.fallbackSecondaryBtn}
                  onPress={handleOpenSettings}
                  accessibilityRole="button"
                  accessibilityLabel="Open device settings"
                >
                  <Text style={styles.fallbackSecondaryText}>Open Settings</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Capture error */}
            {captureError && (
              <View
                style={styles.errorBanner}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
              >
                <Text style={styles.errorText}>{captureError}</Text>
                <View style={styles.fallbackActions}>
                  <TouchableOpacity
                    style={styles.fallbackSecondaryBtn}
                    onPress={() => {
                      void handleCapture();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Try camera again"
                  >
                    <Text style={styles.fallbackSecondaryText}>Try Again</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.fallbackSecondaryBtn}
                    onPress={() => {
                      void handleLibraryFallback();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Choose from photo library"
                  >
                    <Text style={styles.fallbackSecondaryText}>Choose from Library</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Error */}
            {uploadState === 'error' && uploadError && (
              <View style={styles.errorBanner} accessibilityRole="alert" accessibilityLiveRegion="assertive">
                <Text style={styles.errorText}>Upload failed: {uploadError}</Text>
              </View>
            )}

            {/* Upload button */}
            {captured && (
              <TouchableOpacity
                style={[styles.uploadBtn, uploadState === 'uploading' && styles.btnDisabled]}
                onPress={handleUpload}
                disabled={uploadState === 'uploading'}
                accessibilityRole="button"
                accessibilityLabel={
                  uploadState === 'uploading'
                    ? 'Uploading, please wait'
                    : `Upload ${selectedType === 'video' ? 'video' : 'photo'}`
                }
                accessibilityState={{ disabled: uploadState === 'uploading', busy: uploadState === 'uploading' }}
              >
                {uploadState === 'uploading' ? (
                  <View style={styles.uploadingRow}>
                    <ActivityIndicator color="#fff" />
                    <Text style={styles.uploadBtnText}>Uploading…</Text>
                  </View>
                ) : (
                  <Text style={styles.uploadBtnText}>
                    ☁️ Upload {selectedType === 'video' ? 'Video' : 'Photo'}
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f0' },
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
  tradeRef: { fontSize: 12, color: '#888', fontFamily: 'monospace' },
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
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#1a3a1a', flexShrink: 1 },
  hint: { fontSize: 13, color: '#666', lineHeight: 20 },
  typeRow: { flexDirection: 'row', gap: 12 },
  typeRowStacked: { flexDirection: 'column' },
  typeBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#e0e8e0',
    padding: 16,
    alignItems: 'center',
    gap: 6,
  },
  typeBtnLargeText: {
    flex: 0,
    width: '100%',
    paddingVertical: 12,
  },
  typeBtnActive: { borderColor: '#2d6a2d', backgroundColor: '#f0f8f0' },
  typeIcon: { fontSize: 28 },
  typeLabel: { fontSize: 14, fontWeight: '600', color: '#888', flexShrink: 1, textAlign: 'center' },
  typeLabelActive: { color: '#2d6a2d' },
  captureArea: {
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#d0d8d0',
    borderStyle: 'dashed',
    minHeight: 160,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f8faf8',
  },
  captureAreaDone: { borderColor: '#2d6a2d', borderStyle: 'solid', backgroundColor: '#f0f8f0' },
  capturePlaceholder: { alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  captureIcon: { fontSize: 48 },
  captureLabel: { fontSize: 14, color: '#888', textAlign: 'center', flexShrink: 1 },
  capturedPreview: { alignItems: 'center', gap: 6, padding: 16, width: '100%' },
  capturedIcon: { fontSize: 40 },
  capturedName: { fontSize: 12, color: '#555', fontFamily: 'monospace', textAlign: 'center', width: '100%' },
  capturedReady: { fontSize: 13, color: '#2d6a2d', fontWeight: '600', textAlign: 'center' },
  retakeBtn: { alignSelf: 'center', minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 12 },
  retakeBtnText: { color: '#888', fontSize: 13, textAlign: 'center' },
  errorBanner: { backgroundColor: '#FEE2E2', padding: 12, borderRadius: 8, gap: 10 },
  errorText: { color: '#DC2626', fontSize: 13 },
  fallbackCard: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 10,
  },
  fallbackTitle: { fontSize: 15, fontWeight: '700', color: '#7C2D12' },
  fallbackBody: { fontSize: 13, color: '#9A3412', lineHeight: 20 },
  fallbackActions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  fallbackPrimaryBtn: {
    backgroundColor: '#2d6a2d',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  fallbackPrimaryText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  fallbackSecondaryBtn: {
    backgroundColor: '#fff',
    borderColor: '#d0d8d0',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  fallbackSecondaryText: { color: '#333', fontSize: 13, fontWeight: '600' },
  uploadBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    minHeight: 44,
    paddingVertical: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  btnDisabled: { opacity: 0.6 },
  uploadBtnText: { color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  uploadingRow: { flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' },
  successCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 32,
    alignItems: 'center',
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  successCardLargeText: { padding: 20 },

  successIcon: { fontSize: 56 },
  successTitle: { fontSize: 22, fontWeight: '700', color: '#1a3a1a' },
  successBody: { fontSize: 14, color: '#555', textAlign: 'center', lineHeight: 22 },
  doneBtn: {
    backgroundColor: '#2d6a2d',
    borderRadius: 10,
    minHeight: 44,
    paddingVertical: 14,
    paddingHorizontal: 32,
    marginTop: 8,
    maxWidth: '100%',
  },
  doneBtnText: { color: '#fff', fontSize: 15, fontWeight: '600', textAlign: 'center' },
});
