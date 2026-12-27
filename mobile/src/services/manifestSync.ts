/**
 * Offline manifest edit reconciliation (#791).
 *
 * A seller may edit the delivery manifest offline while the server copy
 * changes underneath (e.g. edited on another device). Before syncing, the
 * local draft is three-way merged against the server copy using the snapshot
 * (`base`) the draft was started from:
 *
 * - field changed only locally  -> keep the local value
 * - field changed only remotely -> keep the server value
 * - changed on both sides to different values -> conflict; nothing is synced
 *   until the user picks a side per field.
 */

export const MANIFEST_FIELDS = [
  'driverName',
  'driverIdNumber',
  'vehicleRegistration',
  'routeDescription',
] as const;

export type ManifestField = (typeof MANIFEST_FIELDS)[number];
export type ManifestFields = Record<ManifestField, string>;

export interface ManifestConflict {
  field: ManifestField;
  base: string;
  local: string;
  remote: string;
}

export type ManifestMergeResult =
  | { status: 'clean'; merged: ManifestFields; needsPush: boolean }
  | { status: 'conflict'; merged: Partial<ManifestFields>; conflicts: ManifestConflict[] };

export type ManifestResolution = Partial<Record<ManifestField, 'local' | 'remote'>>;

export function mergeManifestEdits(
  base: ManifestFields,
  local: ManifestFields,
  remote: ManifestFields,
): ManifestMergeResult {
  const merged: Partial<ManifestFields> = {};
  const conflicts: ManifestConflict[] = [];
  let needsPush = false;

  for (const field of MANIFEST_FIELDS) {
    const b = base[field];
    const l = local[field];
    const r = remote[field];
    if (l === r) {
      merged[field] = l;
    } else if (l === b) {
      merged[field] = r;
    } else if (r === b) {
      merged[field] = l;
      needsPush = true;
    } else {
      conflicts.push({ field, base: b, local: l, remote: r });
    }
  }

  if (conflicts.length > 0) return { status: 'conflict', merged, conflicts };
  return { status: 'clean', merged: merged as ManifestFields, needsPush };
}

/**
 * Apply explicit per-field choices to a conflicted merge. Throws if any
 * conflicting field has no (or an invalid) choice, so an unresolved conflict
 * can never be synced by accident.
 */
export function resolveManifestConflicts(
  result: Extract<ManifestMergeResult, { status: 'conflict' }>,
  resolution: ManifestResolution,
): ManifestFields {
  const merged: Partial<ManifestFields> = { ...result.merged };
  for (const c of result.conflicts) {
    const choice = resolution[c.field];
    if (choice !== 'local' && choice !== 'remote') {
      throw new Error(`Unresolved manifest conflict: ${c.field}`);
    }
    merged[c.field] = choice === 'local' ? c.local : c.remote;
  }
  return merged as ManifestFields;
}
