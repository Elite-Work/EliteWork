import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import AdminTradesBatchScreen from './AdminTradesBatchScreen';
import { useAuthStore } from '../stores/authStore';
import { adminApi } from '../api/admin';
import { AdminApiError } from '../api/errors';

jest.mock('../stores/authStore', () => ({
  useAuthStore: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native/Libraries/Linking/Linking', () => ({
  openURL: jest.fn().mockResolvedValue(true),
}));

jest.mock('../api/admin', () => {
  // Partial mock — only stub the network method we observe. The re-exported
  // `TRADE_STATUSES` / `TradeStatus` flow through transparently from
  // '../constants/admin' so the test no longer has to mirror the array
  // here (which used to drift whenever statuses were added/removed).
  const actual = jest.requireActual('../api/admin');
  return {
    ...actual,
    adminApi: {
      updateTradeStatusesBatch: jest.fn(),
    },
  };
});

const mockUpdate = adminApi.updateTradeStatusesBatch as jest.MockedFunction<
  typeof adminApi.updateTradeStatusesBatch
>;

describe('AdminTradesBatchScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      clearAuth: jest.fn().mockResolvedValue(undefined),
    });
  });

  it('shows an access message for non-admin users', () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({ role: 'user' });
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByText } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );
    expect(getByText('Admin access required')).toBeTruthy();
  });

  it('submits a batch update and renders succeeded/failed rows', async () => {
    mockUpdate.mockResolvedValue({
      succeeded: ['trade-001'],
      failed: [{ tradeId: 'trade-002', reason: 'Invalid transition' }],
    });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId, findByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.changeText(
      getByTestId('admin-trades-batch-input'),
      'trade-001\ntrade-002',
    );
    fireEvent.press(getByTestId('admin-trades-batch-status-CANCELLED'));
    await act(async () => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    expect(mockUpdate).toHaveBeenCalledWith([
      { tradeId: 'trade-001', status: 'CANCELLED' },
      { tradeId: 'trade-002', status: 'CANCELLED' },
    ]);
    const result = await findByTestId('admin-trades-batch-result');
    expect(result).toBeTruthy();
  });

  it('surfaces a NETWORK_ERROR banner and retries on press', async () => {
    mockUpdate
      .mockRejectedValueOnce(
        new AdminApiError({
          code: 'NETWORK_ERROR',
          message: 'You appear to be offline.',
        }),
      )
      .mockResolvedValueOnce({
        succeeded: ['trade-001'],
        failed: [],
      });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId, findByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.changeText(
      getByTestId('admin-trades-batch-input'),
      'trade-001',
    );
    await act(async () => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    await findByTestId('admin-error-banner');
    await act(async () => {
      fireEvent.press(
        await findByTestId('admin-error-banner-primary-retry'),
      );
    });
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
  });

  it('does not call the API when the trade-IDs input is empty', async () => {
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    // Run button is disabled when input is empty; press it anyway to confirm
    // the client-side guard works
    await act(async () => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('renders only the succeeded row when all trades succeed', async () => {
    mockUpdate.mockResolvedValue({
      succeeded: ['trade-001', 'trade-002'],
      failed: [],
    });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId, findByTestId, queryByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.changeText(
      getByTestId('admin-trades-batch-input'),
      'trade-001\ntrade-002',
    );
    await act(async () => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    expect(await findByTestId('admin-trades-batch-succeeded')).toBeTruthy();
    expect(queryByTestId('admin-trades-batch-failed')).toBeNull();
  });

  it('calls navigation.goBack when the Back header button is pressed', () => {
    const goBack = jest.fn();
    const navigation = { goBack, navigate: jest.fn() };
    const { getByText } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );
    fireEvent.press(getByText('Back'));
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('calls navigation.goBack when the non-admin "Go back" button is pressed', () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({ role: 'user' });
    const goBack = jest.fn();
    const navigation = { goBack, navigate: jest.fn() };
    const { getByText } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );
    fireEvent.press(getByText('Go back'));
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('calls clearAuth and navigation.goBack when the sign-out banner action is triggered', async () => {
    const clearAuth = jest.fn().mockResolvedValue(undefined);
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      clearAuth,
    });
    mockUpdate.mockRejectedValue(
      new AdminApiError({
        code: 'AUTH_ERROR',
        message: "Your account doesn't have permission for this admin action.",
        status: 403,
      }),
    );

    const goBack = jest.fn();
    const navigation = { goBack, navigate: jest.fn() };
    const { getByTestId, findByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.changeText(getByTestId('admin-trades-batch-input'), 'trade-001');
    await act(async () => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    await findByTestId('admin-error-banner');
    const signOutBtn = await findByTestId('admin-error-banner-primary-sign_out_required');
    await act(async () => {
      fireEvent.press(signOutBtn);
    });

    expect(clearAuth).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
  });

  it('opens a support mailto link when the contact-support banner action is triggered', async () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      clearAuth: jest.fn(),
    });
    mockUpdate.mockRejectedValue(
      new AdminApiError({
        code: 'NETWORK_ERROR',
        message: 'Network error.',
        status: undefined,
      }),
    );

    const { Linking } = require('react-native');
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId, findByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.changeText(getByTestId('admin-trades-batch-input'), 'trade-001');
    await act(async () => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    await findByTestId('admin-error-banner');
    const contactBtn = await findByTestId('admin-error-banner-secondary');
    await act(async () => {
      fireEvent.press(contactBtn);
    });

    expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining('mailto:'));
  });

  it('allows switching the target status before submitting', () => {
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.press(getByTestId('admin-trades-batch-status-COMPLETED'));
    // No assertion needed beyond "it doesn't throw"; the COMPLETED button
    // being pressed without error confirms the status chip is rendered.
    expect(getByTestId('admin-trades-batch-status-COMPLETED')).toBeTruthy();
  });

  it('shows a loading spinner in the run button while the batch is in flight', async () => {
    // Never resolves so busy state stays on screen
    mockUpdate.mockReturnValue(new Promise(() => {}));

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByTestId, queryByText } = render(
      <AdminTradesBatchScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    fireEvent.changeText(
      getByTestId('admin-trades-batch-input'),
      'trade-001',
    );

    // Start the batch but don't await completion
    act(() => {
      fireEvent.press(getByTestId('admin-trades-batch-run'));
    });

    // While busy the "Run batch update" text is replaced by an ActivityIndicator
    await waitFor(() => {
      expect(queryByText('Run batch update')).toBeNull();
    });
  });
});