import { fireEvent, render } from '@testing-library/react-native';
import { CachedTradeBanner } from './CachedTradeBanner';

describe('CachedTradeBanner', () => {
  it('explains saved data while offline and hides the refresh action', () => {
    const onRefresh = jest.fn();
    const { getByText, queryByTestId, getByTestId } = render(
      <CachedTradeBanner isOffline onRefresh={onRefresh} />,
    );

    expect(getByText('Offline — showing saved trade details')).toBeTruthy();
    expect(getByText(/Reconnect to load the latest trade status/)).toBeTruthy();
    expect(queryByTestId('cached-trade-refresh')).toBeNull();
    expect(getByTestId('cached-trade-banner').props.accessibilityRole).toBe('alert');
  });

  it('asks for a refresh after reconnection and calls onRefresh', () => {
    const onRefresh = jest.fn();
    const { getByText, getByTestId } = render(
      <CachedTradeBanner isOffline={false} onRefresh={onRefresh} />,
    );

    expect(getByText('Saved trade details need refresh')).toBeTruthy();
    expect(getByText(/You're back online/)).toBeTruthy();

    fireEvent.press(getByTestId('cached-trade-refresh'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('disables and labels the button as busy while refreshing', () => {
    const onRefresh = jest.fn();
    const { getByTestId, getByText } = render(
      <CachedTradeBanner isOffline={false} isRefreshing onRefresh={onRefresh} />,
    );

    const button = getByTestId('cached-trade-refresh');
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(getByText('Refreshing…')).toBeTruthy();

    fireEvent.press(button);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
