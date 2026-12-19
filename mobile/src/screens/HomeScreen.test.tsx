import { render } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import * as Notifications from 'expo-notifications';
import HomeScreen from './HomeScreen';

const mockSubscription = {
  remove: jest.fn(),
};

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(),
}));

describe('HomeScreen (#280)', () => {
  beforeEach(() => {
    mockSubscription.remove.mockClear();
    (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mockReset();
    (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mockReturnValue(mockSubscription);
  });

  describe('Notification handler configuration', () => {
    it('configures notification handler with alert, sound, and badge enabled', async () => {
      expect(Notifications.setNotificationHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          handleNotification: expect.any(Function),
        })
      );

      const handlerConfig = (
        Notifications.setNotificationHandler as jest.Mock
      ).mock.calls[0][0];
      const result = await handlerConfig.handleNotification();
      expect(result).toEqual({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      });
    });
  });

  describe('Primary render states', () => {
    it('renders the application title and subtitle', () => {
      const { getByText } = render(<HomeScreen />);
      expect(getByText('Amana Mobile')).toBeTruthy();
      expect(
        getByText('Trust as a Service for Agricultural Products')
      ).toBeTruthy();
    });

    it('renders the Getting Started section title and onboarding description', () => {
      const { getByText } = render(<HomeScreen />);
      expect(getByText('Getting Started')).toBeTruthy();
      expect(
        getByText(
          'This is your Amana mobile application. Connect your Stellar wallet to begin trading securely.'
        )
      ).toBeTruthy();
    });
  });

  describe('Key interactions and notification response lifecycle', () => {
    it('subscribes to notification responses on mount', () => {
      render(<HomeScreen />);
      expect(
        Notifications.addNotificationResponseReceivedListener
      ).toHaveBeenCalledTimes(1);
      expect(
        Notifications.addNotificationResponseReceivedListener
      ).toHaveBeenCalledWith(expect.any(Function));
    });

    it('logs incoming notification response when listener callback is invoked', () => {
      const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      render(<HomeScreen />);

      const listener = (
        Notifications.addNotificationResponseReceivedListener as jest.Mock
      ).mock.calls[0][0];

      const mockResponse = {
        actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
        notification: {
          request: {
            content: {
              title: 'Trade Update',
              body: 'Escrow payment received',
            },
          },
        },
      };

      listener(mockResponse);

      expect(consoleSpy).toHaveBeenCalledWith(
        'Notification received:',
        mockResponse
      );
      consoleSpy.mockRestore();
    });

    it('unsubscribes from notification responses when unmounted', () => {
      const { unmount } = render(<HomeScreen />);
      expect(mockSubscription.remove).not.toHaveBeenCalled();

      unmount();
      expect(mockSubscription.remove).toHaveBeenCalledTimes(1);
    });
  });
});

describe('HomeScreen render structure (#442)', () => {
  beforeEach(() => {
    mockSubscription.remove.mockClear();
    (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mockReset();
    (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mockReturnValue(mockSubscription);
  });

  it('renders the onboarding content inside a scrollable container', () => {
    const { UNSAFE_getByType, getByText } = render(<HomeScreen />);

    expect(UNSAFE_getByType(ScrollView)).toBeTruthy();
    expect(getByText('Amana Mobile')).toBeTruthy();
  });
});

describe('HomeScreen handler and listener lifecycle hardening (#442)', () => {
  beforeEach(() => {
    mockSubscription.remove.mockClear();
    (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mockReset();
    (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mockReturnValue(mockSubscription);
  });

  it('returns an identical presentation decision for every notification', async () => {
    render(<HomeScreen />);

    const handlerConfig = (
      Notifications.setNotificationHandler as jest.Mock
    ).mock.calls[0][0];
    const first = await handlerConfig.handleNotification();
    const second = await handlerConfig.handleNotification();

    expect(first).toEqual({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    });
    expect(second).toEqual(first);
  });

  it('registers a fresh listener on every mount and cleans each one up', () => {
    const addListener = Notifications
      .addNotificationResponseReceivedListener as jest.Mock;

    const first = render(<HomeScreen />);
    const afterFirstMount = addListener.mock.calls.length;
    expect(afterFirstMount).toBeGreaterThan(0);

    first.unmount();
    expect(mockSubscription.remove).toHaveBeenCalledTimes(1);

    const second = render(<HomeScreen />);
    expect(addListener.mock.calls.length).toBe(afterFirstMount + 1);

    second.unmount();
    expect(mockSubscription.remove).toHaveBeenCalledTimes(2);
  });

  it('logs malformed notification responses without throwing', () => {
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    render(<HomeScreen />);

    const listener = (
      Notifications.addNotificationResponseReceivedListener as jest.Mock
    ).mock.calls[0][0];

    expect(() => listener(undefined)).not.toThrow();
    expect(consoleSpy).toHaveBeenCalledWith('Notification received:', undefined);

    consoleSpy.mockRestore();
  });
});
