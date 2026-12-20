import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import AdminFeaturesScreen from './AdminFeaturesScreen';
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

jest.mock('../api/admin', () => ({
  adminApi: {
    listFeatureFlags: jest.fn(),
    setFeatureFlag: jest.fn(),
  },
}));

const mockList = adminApi.listFeatureFlags as jest.MockedFunction<
  typeof adminApi.listFeatureFlags
>;
const mockSet = adminApi.setFeatureFlag as jest.MockedFunction<
  typeof adminApi.setFeatureFlag
>;

describe('AdminFeaturesScreen', () => {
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
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );
    expect(getByText('Admin access required')).toBeTruthy();
  });

  it('lists feature flags from GET /admin/features', async () => {
    mockList.mockResolvedValue({
      flags: {
        beta_trades: { enabled: false },
        new_dispute_flow: { enabled: true, rolloutPercentage: 50 },
      },
    });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    expect(await findByTestId('admin-features-row-beta_trades')).toBeTruthy();
    expect(
      await findByTestId('admin-features-row-new_dispute_flow'),
    ).toBeTruthy();
    expect(mockList).toHaveBeenCalled();
  });

  it('optimistically toggles a flag and rolls back when PATCH fails', async () => {
    mockList.mockResolvedValue({
      flags: { beta_trades: { enabled: false } },
    });
    mockSet.mockRejectedValueOnce(
      new AdminApiError({
        code: 'INTERNAL_ERROR',
        message: 'rpc boom',
        status: 500,
      }),
    );

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    await findByTestId('admin-features-row-beta_trades');
    await act(async () => {
      fireEvent(
        await findByTestId('admin-features-toggle-beta_trades'),
        'onValueChange',
        true,
      );
    });

    expect(mockSet).toHaveBeenCalledWith('beta_trades', { enabled: true });
    await waitFor(async () =>
      expect((await findByTestId('admin-features-toggle-beta_trades')).props.value).toBe(false),
    );
    expect(await findByTestId('admin-error-banner')).toBeTruthy();
  });

  it('shows the "Loading flags…" indicator while the initial fetch is in flight', () => {
    mockList.mockReturnValue(new Promise(() => {}));

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { getByText } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    expect(getByText('Loading flags…')).toBeTruthy();
  });

  it('renders "No feature flags defined." when the API returns an empty flags object', async () => {
    mockList.mockResolvedValue({ flags: {} });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByText } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    expect(await findByText('No feature flags defined.')).toBeTruthy();
  });

  it('shows rollout percentage when the flag carries one', async () => {
    mockList.mockResolvedValue({
      flags: { new_dispute_flow: { enabled: true, rolloutPercentage: 50 } },
    });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByText } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    expect(await findByText('Rollout: 50%')).toBeTruthy();
  });

  it('surfaces an error banner when the initial flag load fails', async () => {
    mockList.mockRejectedValue(
      new AdminApiError({
        code: 'NETWORK_ERROR',
        message: 'Failed to load feature flags.',
        status: undefined,
      }),
    );

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    expect(await findByTestId('admin-error-banner')).toBeTruthy();
  });

  it('retries the flag load when the banner retry button is pressed after a load error', async () => {
    mockList
      .mockRejectedValueOnce(
        new AdminApiError({
          code: 'NETWORK_ERROR',
          message: 'Network error.',
          status: undefined,
        }),
      )
      .mockResolvedValueOnce({ flags: { beta_trades: { enabled: true } } });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    const retryBtn = await findByTestId('admin-error-banner-primary-retry');
    await act(async () => {
      fireEvent.press(retryBtn);
    });

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    expect(await findByTestId('admin-features-row-beta_trades')).toBeTruthy();
  });

  it('calls clearAuth and navigation.goBack when the sign-out banner action is triggered', async () => {
    const clearAuth = jest.fn().mockResolvedValue(undefined);
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      clearAuth,
    });
    mockList.mockRejectedValue(
      new AdminApiError({
        code: 'AUTH_ERROR',
        message: "Your account doesn't have permission for this admin action.",
        status: 403,
      }),
    );

    const goBack = jest.fn();
    const navigation = { goBack, navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    await findByTestId('admin-error-banner');
    const signOutBtn = await findByTestId('admin-error-banner-primary-sign_out_required');
    await act(async () => {
      fireEvent.press(signOutBtn);
    });

    expect(clearAuth).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
  });

  it('calls navigation.goBack when the banner go-back action is triggered', async () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      clearAuth: jest.fn(),
    });
    mockList.mockRejectedValue(
      new AdminApiError({
        code: 'NOT_FOUND',
        message: 'Resource not found.',
        status: 404,
      }),
    );

    const goBack = jest.fn();
    const navigation = { goBack, navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    await findByTestId('admin-error-banner');
    const goBackBtn = await findByTestId('admin-error-banner-primary-go_back');
    await act(async () => {
      fireEvent.press(goBackBtn);
    });

    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('opens a support mailto link when the contact-support banner action is triggered', async () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      clearAuth: jest.fn(),
    });
    mockList.mockRejectedValue(
      new AdminApiError({
        code: 'NETWORK_ERROR',
        message: 'Network error.',
        status: undefined,
      }),
    );

    const { Linking } = require('react-native');
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    await findByTestId('admin-error-banner');
    const contactBtn = await findByTestId('admin-error-banner-secondary');
    await act(async () => {
      fireEvent.press(contactBtn);
    });

    expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining('mailto:'));
  });

  it('calls navigation.goBack when the Back header button is pressed', async () => {
    mockList.mockResolvedValue({ flags: {} });

    const goBack = jest.fn();
    const navigation = { goBack, navigate: jest.fn() };
    const { getByText } = render(
      <AdminFeaturesScreen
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
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );
    fireEvent.press(getByText('Go back'));
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('shows a spinner in the row while a toggle is pending', async () => {
    mockList.mockResolvedValue({
      flags: { beta_trades: { enabled: false } },
    });
    // Never resolves so the pending state stays on screen
    mockSet.mockReturnValue(new Promise(() => {}));

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const { findByTestId, queryByTestId } = render(
      <AdminFeaturesScreen
        navigation={navigation as any}
        route={{} as any}
      />,
    );

    await findByTestId('admin-features-row-beta_trades');
    await act(async () => {
      fireEvent(
        await findByTestId('admin-features-toggle-beta_trades'),
        'onValueChange',
        true,
      );
    });

    // While the PATCH is pending the Switch is replaced by an ActivityIndicator
    await waitFor(() => {
      expect(queryByTestId('admin-features-toggle-beta_trades')).toBeNull();
    });
  });
});
