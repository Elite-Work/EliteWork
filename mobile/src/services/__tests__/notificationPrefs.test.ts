import { pushEnabledMap, withPushToggled } from '../notificationPrefs';

describe('notification push categories (#789)', () => {
  it('defaults unset categories to on and reads the push channel', () => {
    const m = pushEnabledMap({ dispute_updates: ['email'], payments: ['push', 'sms'] });
    expect(m).toEqual({
      trade_updates: true,
      dispute_updates: false,
      evidence_requests: true,
      payments: true,
    });
  });

  it('turning push off keeps other channels', () => {
    expect(withPushToggled({ payments: ['push', 'sms'] }, 'payments', false)).toEqual({
      payments: ['sms'],
    });
  });

  it('turning push on adds it once', () => {
    expect(withPushToggled({ payments: ['email'] }, 'payments', true)).toEqual({
      payments: ['email', 'push'],
    });
    expect(withPushToggled({}, 'trade_updates', true)).toEqual({ trade_updates: ['push'] });
  });

  it('rejects unknown categories', () => {
    expect(() => withPushToggled({}, 'nope' as never, true)).toThrow(/Unknown/);
  });
});
