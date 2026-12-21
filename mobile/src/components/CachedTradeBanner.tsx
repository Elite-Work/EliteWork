import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface CachedTradeBannerProps {
  isOffline: boolean;
  isRefreshing?: boolean;
  onRefresh: () => void;
}

/**
 * Shown when TradeDetail renders saved/cached data instead of a fresh server
 * response. Once the device reconnects, the copy switches from an offline
 * notice to an explicit "needs refresh" prompt with a retry action.
 */
export function CachedTradeBanner({
  isOffline,
  isRefreshing = false,
  onRefresh,
}: CachedTradeBannerProps): React.JSX.Element {
  const headline = isOffline
    ? 'Offline — showing saved trade details'
    : 'Saved trade details need refresh';
  const body = isOffline
    ? "You're viewing previously saved details. Reconnect to load the latest trade status."
    : "You're back online. Refresh to get the latest trade status and actions.";

  return (
    <View
      testID="cached-trade-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={styles.banner}
    >
      <Text style={styles.headline}>{headline}</Text>
      <Text style={styles.body}>{body}</Text>
      {!isOffline ? (
        <TouchableOpacity
          testID="cached-trade-refresh"
          style={[styles.refreshBtn, isRefreshing && styles.refreshBtnDisabled]}
          onPress={onRefresh}
          disabled={isRefreshing}
          accessibilityRole="button"
          accessibilityLabel={
            isRefreshing ? 'Refreshing trade details' : 'Refresh trade details'
          }
          accessibilityState={{ disabled: isRefreshing, busy: isRefreshing }}
        >
          {isRefreshing ? (
            <View style={styles.refreshingRow}>
              <ActivityIndicator color="#fff" />
              <Text style={styles.refreshBtnText}>Refreshing…</Text>
            </View>
          ) : (
            <Text style={styles.refreshBtnText}>Refresh</Text>
          )}
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#fff4e1',
    borderColor: '#d99a2b',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
  },
  headline: {
    fontSize: 14,
    fontWeight: '700',
    color: '#7a4d00',
  },
  body: {
    fontSize: 13,
    color: '#7a4d00',
    lineHeight: 18,
  },
  refreshBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: '#b45309',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  refreshBtnDisabled: {
    opacity: 0.7,
  },
  refreshingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  refreshBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
});
