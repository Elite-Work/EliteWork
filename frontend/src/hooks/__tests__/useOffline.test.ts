import { renderHook, act } from "@testing-library/react";
import { getApiBaseUrl } from "@/lib/api/env";
import { useOffline } from "../useOffline";

jest.mock("@/lib/api/env", () => ({ getApiBaseUrl: jest.fn() }));

const mockGetApiBaseUrl = getApiBaseUrl as jest.Mock;

const POLL_INTERVAL_MS = 5000;
const PROBE_TIMEOUT_MS = 3000;

const respondWith = (status: number) => ({
  status,
  ok: status >= 200 && status < 300,
});

describe("useOffline", () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;
  let navigatorOnLine: boolean;

  beforeEach(() => {
    jest.useFakeTimers();
    navigatorOnLine = true;
    jest
      .spyOn(window.navigator, "onLine", "get")
      .mockImplementation(() => navigatorOnLine);
    mockGetApiBaseUrl.mockReturnValue("https://api.test");
    fetchMock = jest.fn().mockResolvedValue(respondWith(200));
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** Mounts the hook and lets the probe it sends on mount settle. */
  async function renderOffline() {
    const view = renderHook(() => useOffline());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    return view;
  }

  async function advance(ms: number) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }

  async function changeConnection(type: "online" | "offline") {
    navigatorOnLine = type === "online";
    await act(async () => {
      window.dispatchEvent(new Event(type));
    });
  }

  describe("health probe", () => {
    it("reports online when the API health endpoint responds", async () => {
      const { result } = await renderOffline();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.test/health",
        expect.objectContaining({
          method: "GET",
          cache: "no-cache",
          headers: { "X-Offline-Probe": "1" },
        }),
      );
      expect(result.current.isOffline).toBe(false);
      expect(result.current.isOnline).toBe(true);
      expect(result.current.wasOffline).toBe(false);
    });

    it("falls back to the same-origin endpoint when the API URL cannot be resolved", async () => {
      mockGetApiBaseUrl.mockImplementation(() => {
        throw new Error("API URL is not configured");
      });

      await renderOffline();

      expect(fetchMock).toHaveBeenCalledWith("/api/health", expect.anything());
    });

    it.each([
      [0, false],
      [204, false],
      [401, false],
      [499, false],
      [500, true],
      [503, true],
    ])("with status %i sets isOffline to %s", async (status, expected) => {
      fetchMock.mockResolvedValue(respondWith(status));

      const { result } = await renderOffline();

      expect(result.current.isOffline).toBe(expected);
      expect(result.current.isOnline).toBe(!expected);
      expect(result.current.wasOffline).toBe(expected);
    });

    it("reports offline when the request fails even if the browser claims to be online", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

      const { result } = await renderOffline();

      expect(result.current.isOffline).toBe(true);
      expect(result.current.wasOffline).toBe(true);
    });

    it("aborts a hanging request after the timeout and reports offline", async () => {
      fetchMock.mockImplementation(
        (_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(new Error("Aborted")));
          }),
      );
      const { result } = await renderOffline();

      await advance(PROBE_TIMEOUT_MS - 1);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
      expect(result.current.isOffline).toBe(false);

      await advance(1);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
      expect(result.current.isOffline).toBe(true);
    });

    it("is skipped when the browser reports being offline", async () => {
      navigatorOnLine = false;

      const { result } = await renderOffline();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.current.isOffline).toBe(true);
      expect(result.current.wasOffline).toBe(true);
    });
  });

  describe("polling", () => {
    it("probes again once every interval", async () => {
      await renderOffline();

      await advance(POLL_INTERVAL_MS - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await advance(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("detects lost and restored connectivity, remembering that it was offline", async () => {
      const { result } = await renderOffline();

      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      await advance(POLL_INTERVAL_MS);
      expect(result.current.isOffline).toBe(true);

      fetchMock.mockResolvedValue(respondWith(200));
      await advance(POLL_INTERVAL_MS);
      expect(result.current.isOffline).toBe(false);
      expect(result.current.wasOffline).toBe(true);
    });
  });

  it("reacts to browser offline and online events without waiting for a poll", async () => {
    const { result } = await renderOffline();

    await changeConnection("offline");
    expect(result.current.isOffline).toBe(true);
    expect(result.current.wasOffline).toBe(true);

    await changeConnection("online");
    expect(result.current.isOffline).toBe(false);
    // Kept until the consumer has replayed its queue and calls retryOnline.
    expect(result.current.wasOffline).toBe(true);
  });

  describe("retryOnline", () => {
    it("clears wasOffline once the probe succeeds", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      const { result } = await renderOffline();

      fetchMock.mockResolvedValue(respondWith(200));
      await act(async () => {
        await result.current.retryOnline();
      });

      expect(result.current.isOffline).toBe(false);
      expect(result.current.wasOffline).toBe(false);
    });

    it("stays offline without rejecting when the probe still fails", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      const { result } = await renderOffline();

      await act(async () => {
        await expect(result.current.retryOnline()).resolves.toBeUndefined();
      });

      expect(result.current.isOffline).toBe(true);
      expect(result.current.wasOffline).toBe(true);
    });
  });

  it("stops polling and removes its listeners on unmount", async () => {
    const removeSpy = jest.spyOn(window, "removeEventListener");
    const { unmount } = await renderOffline();

    unmount();
    await advance(POLL_INTERVAL_MS * 3);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledWith("online", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("offline", expect.any(Function));
  });
});
