import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TradesPage from "@/app/trades/page";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";

const mockAddToast = jest.fn();

jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/components/AnalyticsProvider", () => ({
  useAnalytics: () => ({ trackApiFailure: jest.fn(), trackFunnelStep: jest.fn() }),
}));
jest.mock("@/hooks/useToast", () => ({
  useToast: () => ({ addToast: mockAddToast }),
}));
jest.mock("@/lib/api", () => ({
  api: { trades: { list: jest.fn(), downloadArchive: jest.fn() } },
  ApiError: class ApiError extends Error {},
}));

const mockList = api.trades.list as jest.MockedFunction<typeof api.trades.list>;
const mockDownloadArchive = api.trades.downloadArchive as jest.MockedFunction<
  typeof api.trades.downloadArchive
>;
const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;

const AUTH = {
  token: "test-token",
  address: null,
  shortAddress: null,
  isAuthenticated: true,
  isWalletConnected: true,
  isWalletDetected: true,
  isLoading: false,
  error: null,
  connectWallet: jest.fn(),
  authenticate: jest.fn(),
  logout: jest.fn(),
  refreshAuth: jest.fn(),
} as unknown as ReturnType<typeof useAuth>;

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TradesPage />
    </QueryClientProvider>,
  );
}

describe("trade archive download", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue(AUTH);
    mockList.mockResolvedValue({
      items: [],
      pageInfo: { nextCursor: null, hasNextPage: false, limit: 20 },
    });
  });

  it("downloads the authenticated participant's trade archive", async () => {
    mockDownloadArchive.mockResolvedValue(new Blob(["tradeId,status"]));
    const createObjectURL = jest.fn().mockReturnValue("blob:trades");
    const revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    Object.defineProperty(window.URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(window.URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Download trade records" }));

    await waitFor(() => expect(mockDownloadArchive).toHaveBeenCalledWith("test-token"));
    expect(click).toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:trades");
    click.mockRestore();
  });

  it("reports download failures to the participant", async () => {
    mockDownloadArchive.mockRejectedValue(new Error("Export unavailable"));

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Download trade records" }));

    await waitFor(() =>
      expect(mockAddToast).toHaveBeenCalledWith({
        type: "error",
        title: "Download failed",
        message: "Export unavailable",
      }),
    );
  });
});
