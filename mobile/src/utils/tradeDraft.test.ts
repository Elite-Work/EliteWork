import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  MAX_TRADE_DRAFT_LENGTH,
  SECURE_TRADE_DRAFT_KEY,
  TRADE_DRAFT_KEY,
  clearTradeDraft,
  loadTradeDraft,
  parseTradeDraft,
  saveTradeDraft,
} from './tradeDraft';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const secure = SecureStore as unknown as {
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

const legacy = AsyncStorage as unknown as {
  getItem: jest.Mock;
  setItem: jest.Mock;
  removeItem: jest.Mock;
};

describe('tradeDraft', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    secure.getItemAsync.mockResolvedValue(null);
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.deleteItemAsync.mockResolvedValue(undefined);
    legacy.getItem.mockResolvedValue(null);
    legacy.removeItem.mockResolvedValue(undefined);
  });

  describe('saveTradeDraft', () => {
    it('writes the draft to encrypted SecureStore under the safe key', async () => {
      const saved = await saveTradeDraft({ commodity: 'Maize' }, 1);

      expect(saved).toBe(true);
      expect(secure.setItemAsync).toHaveBeenCalledTimes(1);
      const [key, value] = secure.setItemAsync.mock.calls[0];
      expect(key).toBe(SECURE_TRADE_DRAFT_KEY);
      expect(JSON.parse(value)).toMatchObject({
        data: { commodity: 'Maize' },
        step: 1,
      });
      expect(typeof JSON.parse(value).savedAt).toBe('string');
      // New drafts must never be written to plaintext storage.
      expect(legacy.setItem).not.toHaveBeenCalled();
    });

    it('removes a stale legacy plaintext copy after a secure save', async () => {
      legacy.removeItem.mockResolvedValueOnce(undefined);

      await saveTradeDraft({ commodity: 'Rice' }, 0);

      expect(legacy.removeItem).toHaveBeenCalledWith(TRADE_DRAFT_KEY);
    });

    it.each([-1, 3, 1.5, Number.NaN])(
      'rejects out-of-range or non-integer step %p',
      async (step) => {
        const saved = await saveTradeDraft({ commodity: 'Maize' }, step);

        expect(saved).toBe(false);
        expect(secure.setItemAsync).not.toHaveBeenCalled();
      },
    );

    it.each([null, undefined, 'text', 42, []])(
      'rejects non-object draft data %p',
      async (data) => {
        const saved = await saveTradeDraft(data as never, 0);

        expect(saved).toBe(false);
        expect(secure.setItemAsync).not.toHaveBeenCalled();
      },
    );

    it('rejects a draft larger than the SecureStore value limit', async () => {
      const saved = await saveTradeDraft(
        { sellerAddress: 'G'.repeat(MAX_TRADE_DRAFT_LENGTH) },
        0,
      );

      expect(saved).toBe(false);
      expect(secure.setItemAsync).not.toHaveBeenCalled();
    });

    it('returns false when secure storage fails and does not fall back to plaintext', async () => {
      secure.setItemAsync.mockRejectedValueOnce(new Error('keychain unavailable'));

      const saved = await saveTradeDraft({ commodity: 'Maize' }, 0);

      expect(saved).toBe(false);
      expect(legacy.setItem).not.toHaveBeenCalled();
    });
  });

  describe('loadTradeDraft', () => {
    it('loads a valid encrypted draft', async () => {
      secure.getItemAsync.mockResolvedValueOnce(
        JSON.stringify({ data: { commodity: 'Rice' }, step: 2, savedAt: '2026-01-01' }),
      );

      const draft = await loadTradeDraft<{ commodity: string }>();

      expect(draft).toEqual({
        data: { commodity: 'Rice' },
        step: 2,
        savedAt: '2026-01-01',
      });
      expect(secure.getItemAsync).toHaveBeenCalledWith(SECURE_TRADE_DRAFT_KEY);
    });

    it.each([
      ['corrupt JSON', '{not json'],
      ['a non-object payload', '[]'],
      ['non-object data', JSON.stringify({ data: 'x', step: 0, savedAt: 'x' })],
      ['array data', JSON.stringify({ data: [], step: 0, savedAt: 'x' })],
      ['an out-of-range step', JSON.stringify({ data: { a: 1 }, step: 9, savedAt: 'x' })],
    ])('returns null and clears corrupt encrypted data (%s)', async (_label, raw) => {
      secure.getItemAsync.mockResolvedValueOnce(raw);

      expect(await loadTradeDraft()).toBeNull();
      expect(secure.deleteItemAsync).toHaveBeenCalledWith(SECURE_TRADE_DRAFT_KEY);
    });

    it('returns null when nothing is stored', async () => {
      expect(await loadTradeDraft()).toBeNull();
      expect(secure.deleteItemAsync).not.toHaveBeenCalled();
    });

    it('migrates a legacy plaintext draft into SecureStore and deletes the plaintext copy', async () => {
      const legacyPayload = JSON.stringify({
        data: { commodity: 'Sorghum' },
        step: 1,
        savedAt: '2025-12-01',
      });
      legacy.getItem.mockResolvedValueOnce(legacyPayload);

      const draft = await loadTradeDraft<{ commodity: string }>();

      expect(draft?.data.commodity).toBe('Sorghum');
      expect(legacy.getItem).toHaveBeenCalledWith(TRADE_DRAFT_KEY);
      expect(secure.setItemAsync).toHaveBeenCalledWith(
        SECURE_TRADE_DRAFT_KEY,
        legacyPayload,
      );
      expect(legacy.removeItem).toHaveBeenCalledWith(TRADE_DRAFT_KEY);
    });

    it('keeps the legacy copy when the migration write fails but still restores the draft', async () => {
      legacy.getItem.mockResolvedValueOnce(
        JSON.stringify({ data: { commodity: 'Millet' }, step: 0, savedAt: 'x' }),
      );
      secure.setItemAsync.mockRejectedValueOnce(new Error('keychain locked'));

      const draft = await loadTradeDraft<{ commodity: string }>();

      expect(draft?.data.commodity).toBe('Millet');
      expect(legacy.removeItem).not.toHaveBeenCalled();
    });

    it('deletes an invalid legacy draft and returns null', async () => {
      legacy.getItem.mockResolvedValueOnce('{corrupt');

      expect(await loadTradeDraft()).toBeNull();
      expect(secure.setItemAsync).not.toHaveBeenCalled();
      expect(legacy.removeItem).toHaveBeenCalledWith(TRADE_DRAFT_KEY);
    });

    it('returns null when both storages throw', async () => {
      secure.getItemAsync.mockRejectedValueOnce(new Error('secure failed'));
      legacy.getItem.mockRejectedValueOnce(new Error('plain failed'));

      expect(await loadTradeDraft()).toBeNull();
    });
  });

  describe('clearTradeDraft', () => {
    it('removes the encrypted draft and any legacy plaintext copy', async () => {
      await clearTradeDraft();

      expect(secure.deleteItemAsync).toHaveBeenCalledWith(SECURE_TRADE_DRAFT_KEY);
      expect(legacy.removeItem).toHaveBeenCalledWith(TRADE_DRAFT_KEY);
    });

    it('does not throw when storage cleanup fails', async () => {
      secure.deleteItemAsync.mockRejectedValueOnce(new Error('secure failed'));
      legacy.removeItem.mockRejectedValueOnce(new Error('plain failed'));

      await expect(clearTradeDraft()).resolves.toBeUndefined();
    });
  });

  describe('parseTradeDraft boundaries', () => {
    it('accepts step 0 and step 2, and defaults a missing savedAt', () => {
      expect(parseTradeDraft(JSON.stringify({ data: { a: 1 }, step: 0 }))).toEqual({
        data: { a: 1 },
        step: 0,
        savedAt: new Date(0).toISOString(),
      });
      expect(parseTradeDraft(JSON.stringify({ data: { a: 1 }, step: 2, savedAt: 's' }))?.step).toBe(2);
    });

    it('rejects null/empty raw input', () => {
      expect(parseTradeDraft(null)).toBeNull();
      expect(parseTradeDraft('')).toBeNull();
    });
  });
});
