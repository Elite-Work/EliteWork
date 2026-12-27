import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

/**
 * Key used by the web TradeContext and by earlier mobile builds that stored
 * the draft in plain AsyncStorage. Kept only to migrate legacy drafts and
 * to delete them once they are written to encrypted storage.
 */
export const TRADE_DRAFT_KEY = 'amana:draft-trade';

/**
 * SecureStore keys may only contain alphanumeric characters, ".", "-" and "_",
 * so the encrypted copy uses its own safe key instead of the shared colon key.
 */
export const SECURE_TRADE_DRAFT_KEY = 'amana_trade_draft';

/** CreateTrade has three steps (0, 1, 2). Out-of-range steps are ignored. */
export const MAX_TRADE_DRAFT_STEP = 2;

/**
 * expo-secure-store documents a 2048-byte limit for stored values. Drafts only
 * hold short form fields, so anything larger is rejected as invalid input.
 */
export const MAX_TRADE_DRAFT_LENGTH = 2048;

export interface TradeDraft<T> {
  data: Partial<T>;
  step: number;
  savedAt: string;
}

export function isValidTradeDraftStep(step: unknown): step is number {
  return (
    typeof step === 'number' &&
    Number.isInteger(step) &&
    step >= 0 &&
    step <= MAX_TRADE_DRAFT_STEP
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses and validates a stored draft. Returns null for corrupt JSON, wrong
 * shapes, non-object data, or an out-of-range step instead of trusting the
 * payload.
 */
export function parseTradeDraft<T>(raw: string | null | undefined): TradeDraft<T> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    if (!isPlainObject(parsed.data)) return null;
    if (!isValidTradeDraftStep(parsed.step)) return null;

    return {
      data: parsed.data as Partial<T>,
      step: parsed.step,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

async function removeLegacyDraft(): Promise<void> {
  try {
    await AsyncStorage.removeItem(TRADE_DRAFT_KEY);
  } catch {
    // Removing the legacy copy is best effort. It stays out of the new flow.
  }
}

/**
 * Reads the encrypted CreateTrade draft, or null when absent, unreadable, or
 * invalid. A draft saved by an older build in plain AsyncStorage is migrated
 * to SecureStore and removed from plain storage on first load.
 */
export async function loadTradeDraft<T>(): Promise<TradeDraft<T> | null> {
  try {
    const secureRaw = await SecureStore.getItemAsync(SECURE_TRADE_DRAFT_KEY);
    if (secureRaw !== null) {
      const draft = parseTradeDraft<T>(secureRaw);
      if (!draft) {
        // Clean up corrupt encrypted data so it cannot fail every launch.
        try {
          await SecureStore.deleteItemAsync(SECURE_TRADE_DRAFT_KEY);
        } catch {
          // Ignore cleanup failure; the invalid draft is still ignored.
        }
      }
      return draft;
    }
  } catch {
    // Fall through to the legacy read so a SecureStore outage does not
    // discard an existing draft during the upgrade.
  }

  try {
    const legacyRaw = await AsyncStorage.getItem(TRADE_DRAFT_KEY);
    if (!legacyRaw) return null;

    const legacyDraft = parseTradeDraft<T>(legacyRaw);
    if (!legacyDraft) {
      await removeLegacyDraft();
      return null;
    }

    const payload = JSON.stringify(legacyDraft);
    if (payload.length <= MAX_TRADE_DRAFT_LENGTH) {
      try {
        await SecureStore.setItemAsync(SECURE_TRADE_DRAFT_KEY, payload);
        await removeLegacyDraft();
      } catch {
        // Migration write failed; keep the legacy copy for a later attempt
        // but still restore the user's draft for this session.
      }
    }
    return legacyDraft;
  } catch {
    return null;
  }
}

/**
 * Persists the in-progress draft in encrypted SecureStore storage.
 * Returns false for invalid input (bad step or oversized payload) and when
 * storage fails, so callers can surface or ignore the failure. Drafts are
 * never written to unencrypted storage.
 */
export async function saveTradeDraft<T>(data: T, step: number): Promise<boolean> {
  if (!isValidTradeDraftStep(step)) return false;
  if (!isPlainObject(data)) return false;

  const draft: TradeDraft<T> = {
    data: data as Partial<T>,
    step,
    savedAt: new Date().toISOString(),
  };
  const payload = JSON.stringify(draft);
  if (payload.length > MAX_TRADE_DRAFT_LENGTH) return false;

  try {
    await SecureStore.setItemAsync(SECURE_TRADE_DRAFT_KEY, payload);
    // Drop any plaintext copy left by an older build; ignore cleanup errors.
    void removeLegacyDraft();
    return true;
  } catch {
    return false;
  }
}

/** Drops both the encrypted draft and any stale legacy plaintext copy. */
export async function clearTradeDraft(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SECURE_TRADE_DRAFT_KEY);
  } catch {
    // Nothing to clean up if secure storage is unavailable.
  }
  await removeLegacyDraft();
}
