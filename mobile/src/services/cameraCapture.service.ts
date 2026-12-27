import * as ImagePicker from 'expo-image-picker';

export type EvidenceMediaType = 'video' | 'photo';

export interface CapturedMedia {
  type: EvidenceMediaType;
  uri: string;
  name: string;
  mimeType: string;
}

export type PermissionOutcome = 'granted' | 'denied' | 'blocked';

export type EvidenceSource = 'camera' | 'library';

export type CaptureResult =
  | { status: 'captured'; media: CapturedMedia }
  | { status: 'cancelled' }
  | { status: 'permission-denied'; source: EvidenceSource; permission: PermissionOutcome }
  | { status: 'error'; message: string };

interface PermissionLike {
  status: string;
  canAskAgain?: boolean;
}

function toPermissionOutcome(permission: PermissionLike | null | undefined): PermissionOutcome {
  if (permission?.status === 'granted') return 'granted';
  // "blocked" means the OS will not show the prompt again; only Settings can help.
  return permission?.canAskAgain === false ? 'blocked' : 'denied';
}

function mediaTypeFor(type: EvidenceMediaType): ImagePicker.MediaTypeOptions {
  return type === 'video'
    ? ImagePicker.MediaTypeOptions.Videos
    : ImagePicker.MediaTypeOptions.Images;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return fallback;
}

function buildMedia(
  type: EvidenceMediaType,
  asset: ImagePicker.ImagePickerAsset | undefined,
  origin: EvidenceSource,
): CapturedMedia | null {
  if (!asset || typeof asset.uri !== 'string' || asset.uri.trim() === '') return null;

  const ext = type === 'video' ? 'mp4' : 'jpg';
  const fileName =
    typeof asset.fileName === 'string' && asset.fileName.trim() !== ''
      ? asset.fileName
      : `evidence-${origin}-${Date.now()}.${ext}`;
  const mimeType =
    typeof asset.mimeType === 'string' && asset.mimeType.trim() !== ''
      ? asset.mimeType
      : type === 'video'
        ? 'video/mp4'
        : 'image/jpeg';

  return { type, uri: asset.uri, name: fileName, mimeType };
}

async function getPermission(source: EvidenceSource): Promise<PermissionOutcome> {
  try {
    const current =
      source === 'camera'
        ? await ImagePicker.getCameraPermissionsAsync()
        : await ImagePicker.getMediaLibraryPermissionsAsync();
    if (current.status === 'granted') return 'granted';
    const requested =
      source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    return toPermissionOutcome(requested);
  } catch {
    // Permission APIs can reject on unsupported platforms/devices.
    return 'denied';
  }
}

async function launchPicker(
  source: EvidenceSource,
  type: EvidenceMediaType,
): Promise<CaptureResult> {
  const permission = await getPermission(source);
  if (permission !== 'granted') {
    return { status: 'permission-denied', source, permission };
  }

  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: mediaTypeFor(type),
    quality: 0.8,
    allowsMultipleSelection: false,
    ...(type === 'video' ? { videoMaxDuration: 60 } : {}),
  };

  try {
    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);

    if (result.canceled) return { status: 'cancelled' };

    const media = buildMedia(type, result.assets?.[0], source);
    if (!media) {
      return {
        status: 'error',
        message: 'The selected file is invalid. Please try again.',
      };
    }
    return { status: 'captured', media };
  } catch (error) {
    const fallback =
      source === 'camera'
        ? 'The camera could not be opened. Try the photo library instead.'
        : 'The photo library could not be opened. Please try again.';
    return { status: 'error', message: errorMessage(error, fallback) };
  }
}

/**
 * Requests camera permission and captures photo or video proof-of-delivery.
 * Every failure path returns a typed result instead of throwing so the screen
 * can show a fallback (library picker or Settings).
 */
export function captureEvidence(type: EvidenceMediaType): Promise<CaptureResult> {
  return launchPicker('camera', type);
}

/**
 * Fallback when the camera is denied, blocked, or unavailable: lets the user
 * choose an existing photo or video from the device library instead.
 */
export function pickEvidenceFromLibrary(type: EvidenceMediaType): Promise<CaptureResult> {
  return launchPicker('library', type);
}

/** Exported for deterministic unit tests of the permission mapping. */
export const __testables = { toPermissionOutcome };
