/**
 * EvidenceCaptureScreen.test.tsx — #784
 *
 * Covers camera-permission fallback behaviour: denied and blocked permissions
 * show explicit fallback actions, the photo library fallback works, cancelled
 * captures keep state unchanged, and capture errors are surfaced.
 */
import { Linking } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import EvidenceCaptureScreen from './EvidenceCaptureScreen';
import { useAuthStore } from '../stores/authStore';
import apiClient from '../api/client';
import {
  captureEvidence,
  pickEvidenceFromLibrary,
} from '../services/cameraCapture.service';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../stores/authStore', () => ({
  useAuthStore: jest.fn(),
}));

jest.mock('../api/client', () => ({
  __esModule: true,
  default: { post: jest.fn() },
}));

jest.mock('../services/cameraCapture.service', () => ({
  captureEvidence: jest.fn(),
  pickEvidenceFromLibrary: jest.fn(),
}));

const mockUseAuthStore = useAuthStore as unknown as jest.Mock;
const mockCapture = captureEvidence as jest.MockedFunction<typeof captureEvidence>;
const mockLibrary = pickEvidenceFromLibrary as jest.MockedFunction<
  typeof pickEvidenceFromLibrary
>;
const mockPost = apiClient.post as jest.Mock;

function renderScreen() {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const utils = render(
    <EvidenceCaptureScreen
      navigation={navigation as never}
      route={{ params: { tradeId: 'trade-1234567890' } } as never}
    />,
  );
  return { navigation, ...utils };
}

const photoMedia = {
  type: 'photo' as const,
  uri: 'file://proof.jpg',
  name: 'proof.jpg',
  mimeType: 'image/jpeg',
};

describe('EvidenceCaptureScreen camera fallback (#784)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuthStore.mockReturnValue({ token: 'token' });
    mockPost.mockResolvedValue({ data: {} });
  });

  it('captures a photo, falls back to library when camera permission is denied', async () => {
    mockCapture.mockResolvedValueOnce({
      status: 'permission-denied',
      source: 'camera',
      permission: 'denied',
    });
    mockLibrary.mockResolvedValueOnce({ status: 'captured', media: photoMedia });

    const { findByText, findByLabelText } = renderScreen();

    // Switch to photo and tap the capture area.
    fireEvent.press(await findByLabelText('Photo evidence type'));
    fireEvent.press(await findByLabelText('Tap to capture a photo'));

    expect(await findByText('Camera permission needed')).toBeTruthy();
    fireEvent.press(await findByLabelText('Choose from photo library'));

    await waitFor(() => expect(mockLibrary).toHaveBeenCalledWith('photo'));
    expect(await findByText('Ready to upload')).toBeTruthy();
  });

  it('shows Open Settings and no camera prompt when permission is blocked', async () => {
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockCapture.mockResolvedValueOnce({
      status: 'permission-denied',
      source: 'camera',
      permission: 'blocked',
    });

    const { findByText, findByLabelText, queryByLabelText } = renderScreen();

    fireEvent.press(await findByLabelText('Tap to record a video'));

    expect(await findByText('Camera access is blocked')).toBeTruthy();
    // Blocked permission cannot show the OS prompt again.
    expect(queryByLabelText('Allow camera access')).toBeNull();

    fireEvent.press(await findByLabelText('Open device settings'));
    await waitFor(() => expect(openSettings).toHaveBeenCalledTimes(1));
    openSettings.mockRestore();
  });

  it('shows library fallback permission state when photo access is blocked', async () => {
    mockCapture.mockResolvedValueOnce({
      status: 'permission-denied',
      source: 'camera',
      permission: 'denied',
    });
    mockLibrary.mockResolvedValueOnce({
      status: 'permission-denied',
      source: 'library',
      permission: 'blocked',
    });

    const { findByText, findByLabelText, queryByLabelText } = renderScreen();

    fireEvent.press(await findByLabelText('Tap to record a video'));
    fireEvent.press(await findByLabelText('Choose from photo library'));

    expect(await findByText('Photo library access needed')).toBeTruthy();
    expect(queryByLabelText('Allow photo library access')).toBeNull();
  });

  it('keeps the idle state when the user cancels the camera', async () => {
    mockCapture.mockResolvedValueOnce({ status: 'cancelled' });

    const { findByLabelText, queryByText } = renderScreen();
    fireEvent.press(await findByLabelText('Tap to record a video'));

    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith('video'));
    expect(queryByText('Ready to upload')).toBeNull();
    expect(queryByText('Camera permission needed')).toBeNull();
  });

  it('surfaces camera failure with retry and library fallback actions', async () => {
    mockCapture.mockResolvedValueOnce({
      status: 'error',
      message: 'The camera could not be opened. Try the photo library instead.',
    });
    mockLibrary.mockResolvedValueOnce({ status: 'captured', media: photoMedia });

    const { findByText, findByLabelText } = renderScreen();
    fireEvent.press(await findByLabelText('Tap to record a video'));

    expect(
      await findByText('The camera could not be opened. Try the photo library instead.'),
    ).toBeTruthy();

    fireEvent.press(await findByLabelText('Choose from photo library'));
    await waitFor(() => expect(mockLibrary).toHaveBeenCalledWith('video'));
    expect(await findByText('Ready to upload')).toBeTruthy();
  });

  it('surfaces an error when Settings cannot be opened', async () => {
    const openSettings = jest
      .spyOn(Linking, 'openSettings')
      .mockRejectedValueOnce(new Error('unavailable'));
    mockCapture.mockResolvedValueOnce({
      status: 'permission-denied',
      source: 'camera',
      permission: 'blocked',
    });

    const { findByText, findByLabelText } = renderScreen();
    fireEvent.press(await findByLabelText('Tap to record a video'));
    fireEvent.press(await findByLabelText('Open device settings'));

    expect(await findByText(/Could not open device settings/i)).toBeTruthy();
    openSettings.mockRestore();
  });

  it('uploads the captured media using its resolved mime type', async () => {
    mockCapture.mockResolvedValueOnce({ status: 'captured', media: photoMedia });

    const { findByText, findByLabelText } = renderScreen();
    fireEvent.press(await findByLabelText('Photo evidence type'));
    fireEvent.press(await findByLabelText('Tap to capture a photo'));
    expect(await findByText('Ready to upload')).toBeTruthy();

    fireEvent.press(await findByLabelText('Upload photo'));

    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    const [url, body, config] = mockPost.mock.calls[0];
    expect(url).toBe('/trades/trade-1234567890/evidence');
    expect(body).toBeInstanceOf(FormData);
    expect(config.headers.Authorization).toBe('Bearer token');
    expect(await findByText('Evidence Uploaded')).toBeTruthy();
  });

  describe('Enlarged text support', () => {
    it('stacks the header and media selector at large font scales', () => {
      mockLargeText.mockReturnValue({ fontScale: 2, isLargeText: true });
      const props = createProps();
      const { getByTestId, getByRole, getByText } = render(
        <EvidenceCaptureScreen {...props} />
      );

      const headerStyle = StyleSheet.flatten(
        getByTestId('evidence-header').props.style
      );
      expect(headerStyle.flexDirection).toBe('column');

      const typeRowStyle = StyleSheet.flatten(
        getByTestId('evidence-type-row').props.style
      );
      expect(typeRowStyle.flexDirection).toBe('column');

      expect(getByRole('radio', { name: 'Video evidence type' })).toBeTruthy();
      expect(getByRole('radio', { name: 'Photo evidence type' })).toBeTruthy();
      expect(getByText('Upload Evidence')).toBeTruthy();
      expect(getByText('Record Delivery Video')).toBeTruthy();
    });

    it('keeps guidance and captured text uncapped and scrollable', async () => {
      mockLargeText.mockReturnValue({ fontScale: 2, isLargeText: true });
      const alertSpy = jest.spyOn(Alert, 'alert');
      const props = createProps();
      const { getByTestId, getByText, getByRole } = render(
        <EvidenceCaptureScreen {...props} />
      );

      expect(getByTestId('evidence-scroll')).toBeTruthy();
      const hint = getByText(
        'Record a video showing the goods and their condition. The driver should be present.'
      );
      expect(hint.props.numberOfLines).toBeUndefined();
      expect(hint.props.allowFontScaling).not.toBe(false);

      await act(async () => {
        fireEvent.press(getByRole('button', { name: 'Tap to record a video' }));
      });
      const simulateBtn = alertSpy.mock.calls[0][2]?.find(
        (b) => b.text === 'Simulate Capture'
      );
      act(() => {
        simulateBtn?.onPress?.();
      });

      const capturedName = getByText(
        new RegExp(`evidence-${mockTradeId}-.*\\.mp4`)
      );
      expect(capturedName.props.numberOfLines).toBeUndefined();
      expect(capturedName.props.allowFontScaling).not.toBe(false);
      expect(getByText('Ready to upload')).toBeTruthy();

      alertSpy.mockRestore();
    });
  });
});
