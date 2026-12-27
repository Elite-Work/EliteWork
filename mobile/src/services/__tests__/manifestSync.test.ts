import {
  mergeManifestEdits,
  resolveManifestConflicts,
  type ManifestFields,
} from '../manifestSync';

const base: ManifestFields = {
  driverName: 'Ada',
  driverIdNumber: 'ID-1',
  vehicleRegistration: 'ABC-123',
  routeDescription: 'Lagos to Abuja',
};

describe('mergeManifestEdits (#791)', () => {
  it('is clean and needs no push when nothing changed', () => {
    const r = mergeManifestEdits(base, base, base);
    expect(r).toEqual({ status: 'clean', merged: base, needsPush: false });
  });

  it('keeps local-only edits and flags a push', () => {
    const local = { ...base, driverName: 'Bola' };
    const r = mergeManifestEdits(base, local, base);
    expect(r).toEqual({ status: 'clean', merged: local, needsPush: true });
  });

  it('takes remote-only edits without pushing', () => {
    const remote = { ...base, routeDescription: 'Kano to Abuja' };
    const r = mergeManifestEdits(base, base, remote);
    expect(r).toEqual({ status: 'clean', merged: remote, needsPush: false });
  });

  it('merges edits to different fields on both sides', () => {
    const local = { ...base, driverName: 'Bola' };
    const remote = { ...base, vehicleRegistration: 'XYZ-9' };
    const r = mergeManifestEdits(base, local, remote);
    expect(r).toEqual({
      status: 'clean',
      merged: { ...base, driverName: 'Bola', vehicleRegistration: 'XYZ-9' },
      needsPush: true,
    });
  });

  it('treats identical edits on both sides as no conflict', () => {
    const both = { ...base, driverName: 'Bola' };
    const r = mergeManifestEdits(base, both, both);
    expect(r.status).toBe('clean');
  });

  it('reports a conflict when both sides change the same field differently', () => {
    const local = { ...base, driverName: 'Bola' };
    const remote = { ...base, driverName: 'Chi', routeDescription: 'Kano' };
    const r = mergeManifestEdits(base, local, remote);
    expect(r.status).toBe('conflict');
    if (r.status !== 'conflict') return;
    expect(r.conflicts).toEqual([
      { field: 'driverName', base: 'Ada', local: 'Bola', remote: 'Chi' },
    ]);
    expect(r.merged.routeDescription).toBe('Kano');
    expect(r.merged.driverName).toBeUndefined();
  });
});

describe('resolveManifestConflicts (#791)', () => {
  const local = { ...base, driverName: 'Bola' };
  const remote = { ...base, driverName: 'Chi' };
  const conflicted = mergeManifestEdits(base, local, remote);

  it('applies explicit choices', () => {
    if (conflicted.status !== 'conflict') throw new Error('expected conflict');
    expect(resolveManifestConflicts(conflicted, { driverName: 'local' }).driverName).toBe('Bola');
    expect(resolveManifestConflicts(conflicted, { driverName: 'remote' }).driverName).toBe('Chi');
  });

  it('refuses to resolve when a conflicting field has no valid choice', () => {
    if (conflicted.status !== 'conflict') throw new Error('expected conflict');
    expect(() => resolveManifestConflicts(conflicted, {})).toThrow(/driverName/);
    expect(() =>
      resolveManifestConflicts(conflicted, { driverName: 'both' as never }),
    ).toThrow(/driverName/);
  });
});
