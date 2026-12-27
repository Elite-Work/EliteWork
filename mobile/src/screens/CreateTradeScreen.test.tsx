/**
 * CreateTradeScreen.test.tsx — #785
 *
 * Covers secure draft restore, safe sanitisation of stored fields, debounced
 * best-effort persistence after restore, and draft clearing only on success.
 */
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import CreateTradeScreen, { sanitizeDraftData } from './CreateTradeScreen';
import { useTradeStore } from '../stores/tradeStore';
import {
  clearTradeDraft,
  loadTradeDraft,
  saveTradeDraft,
} from '../utils/tradeDraft';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../stores/tradeStore', () => ({
  useTradeStore: jest.fn(),
}));

jest.mock('../utils/tradeDraft', () => ({
  clearTradeDraft: jest.fn(),
  isValidTradeDraftStep: (step: unknown) =>
    typeof step === 'number' && Number.isInteger(step) && step >= 0 && step <= 2,
  loadTradeDraft: jest.fn(),
  saveTradeDraft: jest.fn(),
}));

const mockUseTradeStore = useTradeStore as unknown as jest.Mock;
const mockLoadTradeDraft = loadTradeDraft as jest.MockedFunction<typeof loadTradeDraft>;
const mockSaveTradeDraft = saveTradeDraft as jest.MockedFunction<typeof saveTradeDraft>;
const mockClearTradeDraft = clearTradeDraft as jest.MockedFunction<typeof clearTradeDraft>;

function renderScreen() {
  const navigation = {
    goBack: jest.fn(),
    replace: jest.fn(),
  };
  const utils = render(
    <CreateTradeScreen
      navigation={navigation as never}
      route={{} as never}
    />,
  );
  return { navigation, ...utils };
}

describe('CreateTradeScreen drafts (#785)', () => {
  const mockCreateTrade = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseTradeStore.mockReturnValue({ createTrade: mockCreateTrade });
    mockLoadTradeDraft.mockResolvedValue(null);
    mockSaveTradeDraft.mockResolvedValue(true);
    mockClearTradeDraft.mockResolvedValue(undefined);
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('restores a saved draft and its step after restart', async () => {
    mockLoadTradeDraft.mockResolvedValueOnce({
      data: {
        commodity: 'Rice',
        quantity: '25',
        unit: 'tonnes',
        pricePerUnit: '450',
        sellerAddress: 'G' + 'A'.repeat(55),
        buyerRatio: 60,
        sellerRatio: 40,
        deliveryDays: '10',
      },
      step: 1,
      savedAt: '2026-01-01T00:00:00.000Z',
    });

    const { findByText, findByDisplayValue } = renderScreen();

    expect(await findByText('Step 2: Negotiation')).toBeTruthy();
    expect(await findByText(/Buyer 60% \/ Seller 40%/)).toBeTruthy();
    expect(await findByDisplayValue('10')).toBeTruthy();
  });

  it('sanitises invalid restored fields instead of trusting stored data', async () => {
    mockLoadTradeDraft.mockResolvedValueOnce({
      data: {
        commodity: 'Gold',
        quantity: 123 as never,
        unit: 'barrels',
        pricePerUnit: '450',
        sellerAddress: null as never,
        buyerRatio: 70,
        sellerRatio: 40,
        deliveryDays: '7',
      } as never,
      step: 1,
      savedAt: 'x',
    });

    const { findByText } = renderScreen();

    // Bad commodity, unit and mismatched ratios fall back to defaults.
    expect(await findByText('Step 2: Negotiation')).toBeTruthy();
    expect(await findByText(/Buyer 50% \/ Seller 50%/)).toBeTruthy();
  });

  it('does not overwrite the saved draft before restore has finished', async () => {
    let resolveDraft: (value: null) => void = () => undefined;
    mockLoadTradeDraft.mockReturnValueOnce(
      new Promise<null>((resolve) => {
        resolveDraft = resolve;
      }),
    );

    const { findByText } = renderScreen();

    await waitFor(() => expect(mockLoadTradeDraft).toHaveBeenCalledTimes(1));
    expect(mockSaveTradeDraft).not.toHaveBeenCalled();

    resolveDraft(null);
    await waitFor(() => expect(mockSaveTradeDraft).toHaveBeenCalledTimes(1));
    expect(await findByText('Step 1: Details')).toBeTruthy();
  });

  it('persists form changes after the draft loads', async () => {
    mockLoadTradeDraft.mockResolvedValueOnce({
      data: { commodity: 'Maize' },
      step: 0,
      savedAt: 'x',
    });

    const { findByPlaceholderText } = renderScreen();
    const quantityInput = await findByPlaceholderText('e.g. 500');

    await waitFor(() => expect(mockSaveTradeDraft).toHaveBeenCalled());
    mockSaveTradeDraft.mockClear();

    fireEvent.changeText(quantityInput, '12');

    await waitFor(() =>
      expect(mockSaveTradeDraft).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: '12', commodity: 'Maize' }),
        0,
      ),
    );
  });

  it('clears the draft and navigates to the trade after a successful create', async () => {
    mockLoadTradeDraft.mockResolvedValueOnce({
      data: {
        commodity: 'Rice',
        quantity: '10',
        pricePerUnit: '100',
        sellerAddress: 'G' + 'A'.repeat(55),
      },
      step: 2,
      savedAt: 'x',
    });
    mockCreateTrade.mockResolvedValueOnce({ tradeId: 'TRADE-1', unsignedXdr: 'xdr' });

    const { findByLabelText, navigation } = renderScreen();
    fireEvent.press(await findByLabelText('Create trade'));

    await waitFor(() => expect(mockClearTradeDraft).toHaveBeenCalledTimes(1));
    expect(navigation.replace).toHaveBeenCalledWith('TradeDetail', {
      tradeId: 'TRADE-1',
    });
  });

  it('keeps the draft when trade creation fails', async () => {
    mockLoadTradeDraft.mockResolvedValueOnce({
      data: {
        commodity: 'Rice',
        quantity: '10',
        pricePerUnit: '100',
        sellerAddress: 'G' + 'A'.repeat(55),
      },
      step: 2,
      savedAt: 'x',
    });
    mockCreateTrade.mockResolvedValueOnce(null);

    const { findByLabelText, navigation } = renderScreen();
    fireEvent.press(await findByLabelText('Create trade'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(mockClearTradeDraft).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('sanitizes draft fields for type, range and ratio consistency', () => {
    expect(
      sanitizeDraftData({
        commodity: 'Maize',
        quantity: '5',
        unit: 'kg',
        buyerRatio: 25,
        sellerRatio: 75,
      }),
    ).toEqual({
      commodity: 'Maize',
      quantity: '5',
      unit: 'kg',
      buyerRatio: 25,
      sellerRatio: 75,
    });

    expect(
      sanitizeDraftData({
        commodity: 'NotACrop',
        unit: 'crates',
        buyerRatio: 101,
        sellerRatio: -1,
        deliveryDays: 7 as never,
      }),
    ).toEqual({});

    expect(sanitizeDraftData(null)).toEqual({});
  });
});
