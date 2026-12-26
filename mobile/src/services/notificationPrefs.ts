import apiClient from '../api/client';

/**
 * Push notification categories a participant can toggle (#789).
 * Stored through `/notifications/preferences` as `eventKey -> channels[]`;
 * this module only ever adds or removes the `push` channel and leaves the
 * other channels (email, sms, in-app) untouched.
 */
export const PUSH_CATEGORIES = [
  { key: 'trade_updates', label: 'Trade updates' },
  { key: 'dispute_updates', label: 'Dispute updates' },
  { key: 'evidence_requests', label: 'Evidence requests' },
  { key: 'payments', label: 'Payments & releases' },
] as const;

export type PushCategoryKey = (typeof PUSH_CATEGORIES)[number]['key'];
export type Channel = 'email' | 'push' | 'in-app' | 'sms';
export type Preferences = Record<string, Channel[]>;

const KEYS: ReadonlySet<string> = new Set(PUSH_CATEGORIES.map((c) => c.key));

/** Which categories currently deliver by push. Unset categories default to on. */
export function pushEnabledMap(prefs: Preferences): Record<PushCategoryKey, boolean> {
  const out = {} as Record<PushCategoryKey, boolean>;
  for (const { key } of PUSH_CATEGORIES) {
    out[key] = prefs[key] ? prefs[key].includes('push') : true;
  }
  return out;
}

/** The single-category update body to PUT, preserving non-push channels. */
export function withPushToggled(
  prefs: Preferences,
  key: PushCategoryKey,
  enabled: boolean,
): Preferences {
  if (!KEYS.has(key)) throw new Error(`Unknown notification category: ${key}`);
  const current = (prefs[key] ?? ['push']).filter((c) => c !== 'push');
  return { [key]: enabled ? [...current, 'push'] : current };
}

export const notificationPrefsApi = {
  async get(): Promise<Preferences> {
    const res = await apiClient.get<{ preferences?: Preferences }>('/notifications/preferences');
    return res.data?.preferences ?? {};
  },
  async setPush(
    prefs: Preferences,
    key: PushCategoryKey,
    enabled: boolean,
  ): Promise<Preferences> {
    const res = await apiClient.put<{ preferences?: Preferences }>(
      '/notifications/preferences',
      withPushToggled(prefs, key, enabled),
    );
    return res.data?.preferences ?? { ...prefs, ...withPushToggled(prefs, key, enabled) };
  },
};
