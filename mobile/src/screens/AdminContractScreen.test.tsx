import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';

import AdminContractScreen from './AdminContractScreen';
import { useAuthStore } from '../stores/authStore';
import { adminApi } from '../api/admin';
import { AdminApiError } from '../api/errors';
import {
  signAndSubmitXdr,
  TransactionSigningError,
} from '../services/freighterSigner';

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
    addMediator: jest.fn(),
    removeMediator: jest.fn(),
    updateContractFeeBps: jest.fn(),
  },
}));

jest.mock('../services/freighterSigner', () => ({
  ...jest.requireActual('../services/freighterSigner'),
  signAndSubmitXdr: jest.fn(),
}));

const mockSignAndSubmit = signAndSubmitXdr as jest.MockedFunction<
  typeof signAndSubmitXdr
>;

const mockAddMediator = adminApi.addMediator as jest.MockedFunction<
  typeof adminApi.addMediator
>;
const mockUpdateFee = adminApi.updateContractFeeBps as jest.MockedFunction<
  typeof adminApi.updateContractFeeBps
>;

const STELLAR_PUBKEY = 'G'.padEnd(56, 'A');
const ADMIN_WALLET = 'G'.padEnd(56, 'B');

const makeClearAuth = () => jest.fn().mockResolvedValue(undefined);

function makeNavigation() {
  return { goBack: jest.fn(), navigate: jest.fn() };
}

function renderScreen(navigation = makeNavigation()) {
  return render(
    <AdminContractScreen navigation={navigation as any} route={{} as any} />,
  );
}

describe('AdminContractScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      walletAddress: ADMIN_WALLET,
      clearAuth: makeClearAuth(),
    });
  });

  // ── Access guard ────────────────────────────────────────────────────────────

  it('shows an access message for non-admin users', () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({ role: 'user' });
    const { getByText } = renderScreen();
    expect(getByText('Admin access required')).toBeTruthy();
  });

  it('shows a go-back button for non-admin users that calls navigation.goBack', () => {
    (useAuthStore as unknown as jest.Mock).mockReturnValue({ role: 'user' });
    const navigation = makeNavigation();
    const { getByText } = renderScreen(navigation);
    fireEvent.press(getByText('Go back'));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('renders the contract admin form for admin users', () => {
    const { getByTestId } = renderScreen();
    expect(getByTestId('admin-contract-add-input')).toBeTruthy();
    expect(getByTestId('admin-contract-add')).toBeTruthy();
    expect(getByTestId('admin-contract-fee-input')).toBeTruthy();
    expect(getByTestId('admin-contract-fee')).toBeTruthy();
  });

  it('shows a Back link in the header that calls navigation.goBack', () => {
    const navigation = makeNavigation();
    const { getByText } = renderScreen(navigation);
    fireEvent.press(getByText('Back'));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  // ── Add-mediator section ────────────────────────────────────────────────────

  it('disables the add-mediator button when the input is empty', () => {
    const { getByTestId } = renderScreen();
    const btn = getByTestId('admin-contract-add');
    expect(btn.props.accessibilityState?.disabled ?? btn.props.disabled).toBeTruthy();
  });

  it('enables the add-mediator button once a non-empty address is typed', () => {
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    const btn = getByTestId('admin-contract-add');
    expect(btn.props.accessibilityState?.disabled ?? btn.props.disabled).toBeFalsy();
  });

  it('surfaces the add-mediator unsignedXdr after a successful call', async () => {
    mockAddMediator.mockResolvedValue({ unsignedXdr: 'XDR_ADD_MEDIATOR' });

    const { getByTestId, findByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    expect(mockAddMediator).toHaveBeenCalledWith(STELLAR_PUBKEY);
    expect(await findByTestId('admin-contract-add-xdr')).toBeTruthy();
  });

  it('shows the tx card with unsignedXdr text after a successful add-mediator call', async () => {
    mockAddMediator.mockResolvedValue({ unsignedXdr: 'XDR_ADD_MEDIATOR' });

    const { getByTestId, findByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    const xdrText = await findByTestId('admin-contract-add-xdr');
    expect(xdrText.props.children).toBe('XDR_ADD_MEDIATOR');
    expect(await findByTestId('admin-contract-add-tx')).toBeTruthy();
  });

  it('clears the mediator input field after a successful add-mediator call', async () => {
    mockAddMediator.mockResolvedValue({ unsignedXdr: 'XDR_ADD_MEDIATOR' });

    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    await waitFor(() => {
      expect(getByTestId('admin-contract-add-input').props.value).toBe('');
    });
  });

  it('shows a banner when addMediator throws an AdminApiError', async () => {
    mockAddMediator.mockRejectedValueOnce(
      new AdminApiError({
        code: 'NOT_FOUND',
        message: 'Mediator address not found',
        status: 404,
      }),
    );

    const { getByTestId, findByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    expect(await findByTestId('admin-error-banner')).toBeTruthy();
  });

  it('keeps the mediator input value when addMediator throws an error', async () => {
    mockAddMediator.mockRejectedValueOnce(
      new AdminApiError({ code: 'INTERNAL_ERROR', message: 'Server error', status: 500 }),
    );

    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    await waitFor(() =>
      expect(getByTestId('admin-contract-add-input').props.value).toBe(STELLAR_PUBKEY),
    );
  });

  it('calls addMediator again when the retry action is triggered from the error banner', async () => {
    mockAddMediator
      .mockRejectedValueOnce(
        new AdminApiError({ code: 'INTERNAL_ERROR', message: 'err', status: 500 }),
      )
      .mockResolvedValueOnce({ unsignedXdr: 'XDR_RETRY' });

    const { getByTestId, findByTestId, findByText } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    // Retry via the banner
    const retryBtn = await findByText('Retry');
    await act(async () => {
      fireEvent.press(retryBtn);
    });

    expect(mockAddMediator).toHaveBeenCalledTimes(2);
    expect(await findByTestId('admin-contract-add-xdr')).toBeTruthy();
  });

  it('calls clearAuth and goBack when sign-out is triggered from the add-mediator error banner', async () => {
    const clearAuth = makeClearAuth();
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      walletAddress: ADMIN_WALLET,
      clearAuth,
    });
    mockAddMediator.mockRejectedValueOnce(
      new AdminApiError({ code: 'AUTH_ERROR', message: 'Session expired', status: 401 }),
    );

    const navigation = makeNavigation();
    const { getByTestId, findByText } = renderScreen(navigation);
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    const signOutBtn = await findByText('Sign out');
    await act(async () => {
      fireEvent.press(signOutBtn);
    });

    expect(clearAuth).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  });

  it('opens mailto link when contact support is pressed from the add-mediator error banner', async () => {
    mockAddMediator.mockRejectedValueOnce(
      new AdminApiError({ code: 'INTERNAL_ERROR', message: 'Server error', status: 500 }),
    );

    const { getByTestId, findByText } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });

    const contactBtn = await findByText('Contact support');
    await act(async () => {
      fireEvent.press(contactBtn);
    });

    expect(Linking.openURL).toHaveBeenCalledWith(
      expect.stringContaining('mailto:'),
    );
  });

  // ── Fee section ─────────────────────────────────────────────────────────────

  it('renders the fee input pre-filled with 100', () => {
    const { getByTestId } = renderScreen();
    expect(getByTestId('admin-contract-fee-input').props.value).toBe('100');
  });

  it('surfaces the update-fee unsignedXdr after a successful call', async () => {
    mockUpdateFee.mockResolvedValue({ unsignedXdr: 'XDR_UPDATE_FEE' });

    const { getByTestId, findByTestId } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });

    expect(mockUpdateFee).toHaveBeenCalledWith(100);
    expect(await findByTestId('admin-contract-fee-xdr')).toBeTruthy();
  });

  it('shows the fee tx card with the unsignedXdr text', async () => {
    mockUpdateFee.mockResolvedValue({ unsignedXdr: 'XDR_FEE_XDR' });

    const { getByTestId, findByTestId } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });

    const xdrText = await findByTestId('admin-contract-fee-xdr');
    expect(xdrText.props.children).toBe('XDR_FEE_XDR');
    expect(await findByTestId('admin-contract-fee-tx')).toBeTruthy();
  });

  it('shows a banner and recovers when the fee update throws VALIDATION_ERROR', async () => {
    mockUpdateFee.mockRejectedValueOnce(
      new AdminApiError({
        code: 'VALIDATION_ERROR',
        message: 'feeBps out of range',
        status: 400,
      }),
    );

    const { getByTestId, findByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-fee-input'), '500');
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });

    expect(await findByTestId('admin-error-banner')).toBeTruthy();
    await waitFor(() => expect(mockUpdateFee).toHaveBeenCalledWith(500));
  });

  it('does not call updateContractFeeBps when bps is below 1', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-fee-input'), '0');
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    expect(mockUpdateFee).not.toHaveBeenCalled();
  });

  it('does not call updateContractFeeBps when bps is above 500', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-fee-input'), '501');
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    expect(mockUpdateFee).not.toHaveBeenCalled();
  });

  it('does not call updateContractFeeBps when the fee input is non-numeric', async () => {
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-fee-input'), 'abc');
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    expect(mockUpdateFee).not.toHaveBeenCalled();
  });

  it('calls updateContractFeeBps with the boundary value 1', async () => {
    mockUpdateFee.mockResolvedValue({ unsignedXdr: 'XDR_MIN' });
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-fee-input'), '1');
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    expect(mockUpdateFee).toHaveBeenCalledWith(1);
  });

  it('calls updateContractFeeBps with the boundary value 500', async () => {
    mockUpdateFee.mockResolvedValue({ unsignedXdr: 'XDR_MAX' });
    const { getByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-fee-input'), '500');
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    expect(mockUpdateFee).toHaveBeenCalledWith(500);
  });

  it('shows a banner when updateFee throws an INTERNAL_ERROR', async () => {
    mockUpdateFee.mockRejectedValueOnce(
      new AdminApiError({ code: 'INTERNAL_ERROR', message: 'Server error', status: 500 }),
    );

    const { getByTestId, findByTestId } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });

    expect(await findByTestId('admin-error-banner')).toBeTruthy();
  });

  it('calls clearAuth and goBack when sign-out is triggered from the fee error banner', async () => {
    const clearAuth = makeClearAuth();
    (useAuthStore as unknown as jest.Mock).mockReturnValue({
      role: 'admin',
      walletAddress: ADMIN_WALLET,
      clearAuth,
    });
    mockUpdateFee.mockRejectedValueOnce(
      new AdminApiError({ code: 'AUTH_ERROR', message: 'Session expired', status: 401 }),
    );

    const navigation = makeNavigation();
    const { getByTestId, findByText } = renderScreen(navigation);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });

    const signOutBtn = await findByText('Sign out');
    await act(async () => {
      fireEvent.press(signOutBtn);
    });

    expect(clearAuth).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  });

  it('opens mailto link when contact support is pressed from the fee error banner', async () => {
    mockUpdateFee.mockRejectedValueOnce(
      new AdminApiError({ code: 'INTERNAL_ERROR', message: 'Server error', status: 500 }),
    );

    const { getByTestId, findByText } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });

    const contactBtn = await findByText('Contact support');
    await act(async () => {
      fireEvent.press(contactBtn);
    });

    expect(Linking.openURL).toHaveBeenCalledWith(
      expect.stringContaining('mailto:'),
    );
  });

  // ── Section independence ────────────────────────────────────────────────────

  it('showing a fee error banner does not interfere with the mediator section', async () => {
    mockUpdateFee.mockRejectedValueOnce(
      new AdminApiError({ code: 'INTERNAL_ERROR', message: 'err', status: 500 }),
    );

    const { getByTestId, findByTestId, queryByTestId } = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    await findByTestId('admin-error-banner');

    // mediator input is still editable and shows no tx card
    expect(queryByTestId('admin-contract-add-tx')).toBeNull();
    expect(getByTestId('admin-contract-add-input').props.editable).not.toBe(false);
  });

  it('showing a mediator error banner does not interfere with the fee section', async () => {
    mockAddMediator.mockRejectedValueOnce(
      new AdminApiError({ code: 'INTERNAL_ERROR', message: 'err', status: 500 }),
    );

    const { getByTestId, findByTestId, queryByTestId } = renderScreen();
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });
    await findByTestId('admin-error-banner');

    // fee input is still editable and shows no tx card
    expect(queryByTestId('admin-contract-fee-tx')).toBeNull();
    expect(getByTestId('admin-contract-fee-input').props.editable).not.toBe(false);
  });

  it('can build both add-mediator and fee XDRs in the same session', async () => {
    mockAddMediator.mockResolvedValue({ unsignedXdr: 'XDR_ADD' });
    mockUpdateFee.mockResolvedValue({ unsignedXdr: 'XDR_FEE' });

    const { getByTestId, findByTestId } = renderScreen();

    // Build add-mediator XDR
    fireEvent.changeText(getByTestId('admin-contract-add-input'), STELLAR_PUBKEY);
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-add'));
    });
    expect(await findByTestId('admin-contract-add-xdr')).toBeTruthy();

    // Build fee XDR
    await act(async () => {
      fireEvent.press(getByTestId('admin-contract-fee'));
    });
    expect(await findByTestId('admin-contract-fee-xdr')).toBeTruthy();

    // Both tx cards visible simultaneously
    expect(getByTestId('admin-contract-add-tx')).toBeTruthy();
    expect(getByTestId('admin-contract-fee-tx')).toBeTruthy();
  });

  // ── Freighter signing ───────────────────────────────────────────────────────

  describe('Freighter signing', () => {
    async function buildAddMediatorTx(utils: ReturnType<typeof renderScreen>) {
      mockAddMediator.mockResolvedValue({ unsignedXdr: 'XDR_ADD_MEDIATOR' });
      fireEvent.changeText(
        utils.getByTestId('admin-contract-add-input'),
        STELLAR_PUBKEY,
      );
      await act(async () => {
        fireEvent.press(utils.getByTestId('admin-contract-add'));
      });
    }

    async function buildFeeTx(utils: ReturnType<typeof renderScreen>) {
      mockUpdateFee.mockResolvedValue({ unsignedXdr: 'XDR_UPDATE_FEE' });
      await act(async () => {
        fireEvent.press(utils.getByTestId('admin-contract-fee'));
      });
    }

    it('offers no signing action until an XDR has been built', () => {
      const { queryByTestId } = renderScreen();
      expect(queryByTestId('admin-contract-add-sign')).toBeNull();
      expect(queryByTestId('admin-contract-fee-sign')).toBeNull();
    });

    it('signs and submits the add-mediator XDR with the admin wallet', async () => {
      mockSignAndSubmit.mockResolvedValue({ hash: 'HASH_ADD' });
      const utils = renderScreen();
      await buildAddMediatorTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });

      expect(mockSignAndSubmit).toHaveBeenCalledWith('XDR_ADD_MEDIATOR', {
        address: ADMIN_WALLET,
      });
      expect(utils.getByTestId('admin-contract-add-hash').props.children).toBe(
        'HASH_ADD',
      );
      // The XDR stays visible/copyable after signing.
      expect(utils.getByTestId('admin-contract-add-xdr')).toBeTruthy();
    });

    it('signs and submits the update-fee XDR with the admin wallet', async () => {
      mockSignAndSubmit.mockResolvedValue({ hash: 'HASH_FEE' });
      const utils = renderScreen();
      await buildFeeTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-fee-sign'));
      });

      expect(mockSignAndSubmit).toHaveBeenCalledWith('XDR_UPDATE_FEE', {
        address: ADMIN_WALLET,
      });
      expect(utils.getByTestId('admin-contract-fee-hash').props.children).toBe(
        'HASH_FEE',
      );
    });

    it('keeps the two sections independent', async () => {
      mockSignAndSubmit.mockResolvedValue({ hash: 'HASH_ADD' });
      const utils = renderScreen();
      await buildAddMediatorTx(utils);
      await buildFeeTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });

      expect(mockSignAndSubmit).toHaveBeenCalledTimes(1);
      expect(utils.queryByTestId('admin-contract-fee-hash')).toBeNull();
      expect(utils.getByTestId('admin-contract-fee-sign')).toBeTruthy();
    });

    it('shows an inline error and keeps the copyable XDR when Freighter is unavailable', async () => {
      mockSignAndSubmit.mockRejectedValue(
        new TransactionSigningError(
          'WALLET_UNAVAILABLE',
          "Freighter isn't available on this device.",
        ),
      );
      const utils = renderScreen();
      await buildAddMediatorTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });

      expect(utils.getByTestId('admin-contract-add-error')).toBeTruthy();
      expect(utils.getByText('Freighter unavailable')).toBeTruthy();
      expect(utils.getByTestId('admin-contract-add-xdr')).toBeTruthy();
      // Signing problems are not backend errors, so no banner is raised.
      expect(utils.queryByTestId('admin-error-banner')).toBeNull();
    });

    it('shows "Signature declined" when the user rejects in Freighter', async () => {
      mockSignAndSubmit.mockRejectedValue(
        new TransactionSigningError('USER_REJECTED', 'User cancelled the request.'),
      );
      const utils = renderScreen();
      await buildAddMediatorTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });

      expect(utils.getByTestId('admin-contract-add-error')).toBeTruthy();
      expect(utils.getByText('Signature declined')).toBeTruthy();
      // The XDR remains so the admin can try again.
      expect(utils.getByTestId('admin-contract-add-xdr')).toBeTruthy();
    });

    it('shows "Submission failed" when the signed tx is rejected by the network', async () => {
      mockSignAndSubmit.mockRejectedValue(
        new TransactionSigningError(
          'SUBMISSION_FAILED',
          'The transaction was rejected by the Stellar network.',
        ),
      );
      const utils = renderScreen();
      await buildAddMediatorTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });

      expect(utils.getByTestId('admin-contract-add-error')).toBeTruthy();
      expect(utils.getByText('Submission failed')).toBeTruthy();
    });

    it('shows "Signing failed" for a generic signing error code', async () => {
      mockSignAndSubmit.mockRejectedValue(
        new TransactionSigningError('SIGNING_FAILED', 'Unknown signing failure.'),
      );
      const utils = renderScreen();
      await buildFeeTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-fee-sign'));
      });

      expect(utils.getByTestId('admin-contract-fee-error')).toBeTruthy();
      expect(utils.getByText('Signing failed')).toBeTruthy();
    });

    it('offers a retry button after a signing error', async () => {
      mockSignAndSubmit
        .mockRejectedValueOnce(
          new TransactionSigningError('SIGNING_FAILED', 'Failed.'),
        )
        .mockResolvedValueOnce({ hash: 'HASH_RETRY' });

      const utils = renderScreen();
      await buildAddMediatorTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });
      // Error shown — the button now reads "Try signing again"
      expect(utils.getByText('Try signing again')).toBeTruthy();

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });

      expect(mockSignAndSubmit).toHaveBeenCalledTimes(2);
      expect(utils.getByTestId('admin-contract-add-hash').props.children).toBe(
        'HASH_RETRY',
      );
    });

    it('drops the previous signing result when a new XDR is built', async () => {
      mockSignAndSubmit.mockResolvedValue({ hash: 'HASH_FIRST' });
      const utils = renderScreen();
      await buildAddMediatorTx(utils);
      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-add-sign'));
      });
      expect(utils.getByTestId('admin-contract-add-hash')).toBeTruthy();

      await buildAddMediatorTx(utils);

      expect(utils.queryByTestId('admin-contract-add-hash')).toBeNull();
      expect(utils.getByTestId('admin-contract-add-sign')).toBeTruthy();
    });

    it('shows the submitted hash for the fee section and hides the sign button', async () => {
      mockSignAndSubmit.mockResolvedValue({ hash: 'HASH_FEE_SUBMIT' });
      const utils = renderScreen();
      await buildFeeTx(utils);

      await act(async () => {
        fireEvent.press(await utils.findByTestId('admin-contract-fee-sign'));
      });

      expect(utils.getByTestId('admin-contract-fee-hash').props.children).toBe(
        'HASH_FEE_SUBMIT',
      );
      // Sign button should be hidden after a successful submission.
      expect(utils.queryByTestId('admin-contract-fee-sign')).toBeNull();
    });
  });
});
