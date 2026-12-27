import * as ImagePicker from 'expo-image-picker';
import {
  __testables,
  captureEvidence,
  pickEvidenceFromLibrary,
} from '../cameraCapture.service';

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'images', Videos: 'videos' },
  getCameraPermissionsAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
  getMediaLibraryPermissionsAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

const mocked = ImagePicker as unknown as {
  getCameraPermissionsAsync: jest.Mock;
  requestCameraPermissionsAsync: jest.Mock;
  getMediaLibraryPermissionsAsync: jest.Mock;
  requestMediaLibraryPermissionsAsync: jest.Mock;
  launchCameraAsync: jest.Mock;
  launchImageLibraryAsync: jest.Mock;
};

const granted = { status: 'granted', canAskAgain: true };
const deniedCanAsk = { status: 'denied', canAskAgain: true };
const deniedBlocked = { status: 'denied', canAskAgain: false };

describe('cameraCapture.service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocked.getCameraPermissionsAsync.mockResolvedValue(granted);
    mocked.requestCameraPermissionsAsync.mockResolvedValue(granted);
    mocked.getMediaLibraryPermissionsAsync.mockResolvedValue(granted);
    mocked.requestMediaLibraryPermissionsAsync.mockResolvedValue(granted);
  });

  it('does not re-request permission when camera access is already granted', async () => {
    mocked.launchCameraAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file://photo.jpg', fileName: 'proof.jpg', mimeType: 'image/jpeg' }],
    });

    const result = await captureEvidence('photo');

    expect(mocked.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(mocked.launchCameraAsync).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      status: 'captured',
      media: {
        type: 'photo',
        uri: 'file://photo.jpg',
        name: 'proof.jpg',
        mimeType: 'image/jpeg',
      },
    });
  });

  it('requests camera permission on first use and captures video', async () => {
    mocked.getCameraPermissionsAsync.mockResolvedValueOnce({ status: 'undetermined', canAskAgain: true });
    mocked.requestCameraPermissionsAsync.mockResolvedValueOnce(granted);
    mocked.launchCameraAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file://video.mp4' }],
    });

    const result = await captureEvidence('video');

    expect(mocked.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mocked.launchCameraAsync).toHaveBeenCalledWith(
      expect.objectContaining({ mediaTypes: 'videos', videoMaxDuration: 60 }),
    );
    expect(result.status).toBe('captured');
    if (result.status === 'captured') {
      expect(result.media.type).toBe('video');
      expect(result.media.mimeType).toBe('video/mp4');
      expect(result.media.name).toMatch(/^evidence-camera-\d+\.mp4$/);
    }
  });

  it('returns a denied permission result that can still prompt', async () => {
    mocked.getCameraPermissionsAsync.mockResolvedValueOnce(deniedCanAsk);
    mocked.requestCameraPermissionsAsync.mockResolvedValueOnce(deniedCanAsk);

    const result = await captureEvidence('photo');

    expect(result).toEqual({
      status: 'permission-denied',
      source: 'camera',
      permission: 'denied',
    });
    expect(mocked.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('returns a blocked permission result when the OS will not prompt again', async () => {
    mocked.getCameraPermissionsAsync.mockResolvedValueOnce(deniedBlocked);
    mocked.requestCameraPermissionsAsync.mockResolvedValueOnce(deniedBlocked);

    const result = await captureEvidence('video');

    expect(result).toEqual({
      status: 'permission-denied',
      source: 'camera',
      permission: 'blocked',
    });
  });

  it('returns cancelled when the user closes the camera', async () => {
    mocked.launchCameraAsync.mockResolvedValueOnce({ canceled: true, assets: null });

    expect(await captureEvidence('photo')).toEqual({ status: 'cancelled' });
  });

  it('returns an error when the camera returns an asset without a uri', async () => {
    mocked.launchCameraAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: '   ' }],
    });

    const result = await captureEvidence('photo');

    expect(result.status).toBe('error');
    if (result.status === 'error') {
      expect(result.message).toMatch(/invalid/i);
    }
  });

  it('returns an error instead of throwing when the camera fails to open', async () => {
    mocked.launchCameraAsync.mockRejectedValueOnce(new Error('camera unavailable'));

    const result = await captureEvidence('photo');

    expect(result).toEqual({ status: 'error', message: 'camera unavailable' });
  });

  it('uses the photo library as a fallback when library access is granted', async () => {
    mocked.launchImageLibraryAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file://existing.jpg', fileName: 'old.jpg', mimeType: 'image/jpeg' }],
    });

    const result = await pickEvidenceFromLibrary('photo');

    expect(mocked.launchImageLibraryAsync).toHaveBeenCalledWith(
      expect.objectContaining({ mediaTypes: 'images' }),
    );
    expect(result.status).toBe('captured');
    if (result.status === 'captured') {
      expect(result.media.uri).toBe('file://existing.jpg');
    }
  });

  it('returns a library permission denial when photo access is blocked', async () => {
    mocked.getMediaLibraryPermissionsAsync.mockResolvedValueOnce(deniedBlocked);
    mocked.requestMediaLibraryPermissionsAsync.mockResolvedValueOnce(deniedBlocked);

    const result = await pickEvidenceFromLibrary('photo');

    expect(result).toEqual({
      status: 'permission-denied',
      source: 'library',
      permission: 'blocked',
    });
    expect(mocked.launchImageLibraryAsync).not.toHaveBeenCalled();
  });

  it('returns an error when the library picker throws', async () => {
    mocked.launchImageLibraryAsync.mockRejectedValueOnce(new Error('library crashed'));

    expect(await pickEvidenceFromLibrary('video')).toEqual({
      status: 'error',
      message: 'library crashed',
    });
  });

  it('maps permission responses deterministically', () => {
    expect(__testables.toPermissionOutcome(granted)).toBe('granted');
    expect(__testables.toPermissionOutcome(deniedCanAsk)).toBe('denied');
    expect(__testables.toPermissionOutcome(deniedBlocked)).toBe('blocked');
    expect(__testables.toPermissionOutcome(null)).toBe('denied');
  });
});
