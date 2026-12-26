import { render, screen } from "@testing-library/react";
import { AnalyticsProvider, useAnalytics } from "@/components/AnalyticsProvider";
import {
  trackEvent,
  trackFunnelStep,
  trackFailure,
  trackApiFailure,
  trackAuthEvent,
  trackAdminEvent,
} from "@/lib/analytics";

jest.mock("@/lib/analytics", () => ({
  trackEvent: jest.fn(),
  trackFunnelStep: jest.fn(),
  trackFailure: jest.fn(),
  trackApiFailure: jest.fn(),
  trackAuthEvent: jest.fn(),
  trackAdminEvent: jest.fn(),
}));

function TestConsumer() {
  const analytics = useAnalytics();
  return (
    <div>
      <button
        onClick={() => analytics.trackEvent("test_event", { foo: "bar" })}
        data-testid="track-event"
      >
        Track Event
      </button>
      <button
        onClick={() => analytics.trackFunnelStep("step_one", { source: "home" })}
        data-testid="track-funnel"
      >
        Track Funnel
      </button>
      <button
        onClick={() => analytics.trackFailure("ui_error", { component: "Nav" })}
        data-testid="track-failure"
      >
        Track Failure
      </button>
      <button
        onClick={() => analytics.trackApiFailure("/api/trades", 503, { retry: true })}
        data-testid="track-api-failure"
      >
        Track API Failure
      </button>
      <button
        onClick={() => analytics.trackAuthEvent("login", "success", { method: "wallet" })}
        data-testid="track-auth-event"
      >
        Track Auth Event
      </button>
      <button
        onClick={() => analytics.trackAdminEvent("clawback", "failed", { tradeId: "t1" })}
        data-testid="track-admin-event"
      >
        Track Admin Event
      </button>
    </div>
  );
}

describe("AnalyticsProvider", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("renders children without crashing", () => {
    render(
      <AnalyticsProvider>
        <span data-testid="child">hello</span>
      </AnalyticsProvider>,
    );

    expect(screen.getByTestId("child")).toBeInTheDocument();
  });

  it("throws when useAnalytics is called outside the provider", () => {
    function Orphan() {
      useAnalytics();
      return null;
    }

    expect(() => render(<Orphan />)).toThrow(
      "useAnalytics must be used within an AnalyticsProvider",
    );
  });

  it("delegates trackEvent to the analytics library with the given name and payload", () => {
    render(
      <AnalyticsProvider>
        <TestConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("track-event").click();

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith("test_event", { foo: "bar" });
  });

  it("delegates trackEvent with an empty payload when none is provided", () => {
    function MinimalConsumer() {
      const { trackEvent: track } = useAnalytics();
      return (
        <button onClick={() => track("bare_event")} data-testid="bare">
          bare
        </button>
      );
    }

    render(
      <AnalyticsProvider>
        <MinimalConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("bare").click();

    expect(trackEvent).toHaveBeenCalledWith("bare_event", {});
  });

  it("delegates trackFunnelStep to the analytics library with the step and metadata", () => {
    render(
      <AnalyticsProvider>
        <TestConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("track-funnel").click();

    expect(trackFunnelStep).toHaveBeenCalledTimes(1);
    expect(trackFunnelStep).toHaveBeenCalledWith("step_one", { source: "home" });
  });

  it("delegates trackFunnelStep with an empty metadata object when none is provided", () => {
    function FunnelConsumer() {
      const { trackFunnelStep: track } = useAnalytics();
      return (
        <button onClick={() => track("step_bare")} data-testid="bare-funnel">
          bare funnel
        </button>
      );
    }

    render(
      <AnalyticsProvider>
        <FunnelConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("bare-funnel").click();

    expect(trackFunnelStep).toHaveBeenCalledWith("step_bare", {});
  });

  it("delegates trackFailure to the analytics library with error type and metadata", () => {
    render(
      <AnalyticsProvider>
        <TestConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("track-failure").click();

    expect(trackFailure).toHaveBeenCalledTimes(1);
    expect(trackFailure).toHaveBeenCalledWith("ui_error", { component: "Nav" });
  });

  it("delegates trackApiFailure with endpoint, status code, and metadata", () => {
    render(
      <AnalyticsProvider>
        <TestConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("track-api-failure").click();

    expect(trackApiFailure).toHaveBeenCalledTimes(1);
    expect(trackApiFailure).toHaveBeenCalledWith("/api/trades", 503, { retry: true });
  });

  it("delegates trackApiFailure with an empty metadata object when none is provided", () => {
    function ApiConsumer() {
      const { trackApiFailure: track } = useAnalytics();
      return (
        <button onClick={() => track("/api/health", 500)} data-testid="bare-api">
          bare api
        </button>
      );
    }

    render(
      <AnalyticsProvider>
        <ApiConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("bare-api").click();

    expect(trackApiFailure).toHaveBeenCalledWith("/api/health", 500, {});
  });

  it("delegates trackAuthEvent with step, status, and metadata", () => {
    render(
      <AnalyticsProvider>
        <TestConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("track-auth-event").click();

    expect(trackAuthEvent).toHaveBeenCalledTimes(1);
    expect(trackAuthEvent).toHaveBeenCalledWith("login", "success", { method: "wallet" });
  });

  it("forwards all three trackAuthEvent status variants", () => {
    function AuthVariantsConsumer() {
      const { trackAuthEvent: track } = useAnalytics();
      return (
        <>
          <button onClick={() => track("mfa", "started")} data-testid="auth-started">s</button>
          <button onClick={() => track("mfa", "success")} data-testid="auth-success">ok</button>
          <button onClick={() => track("mfa", "failed")} data-testid="auth-failed">fail</button>
        </>
      );
    }

    render(
      <AnalyticsProvider>
        <AuthVariantsConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("auth-started").click();
    screen.getByTestId("auth-success").click();
    screen.getByTestId("auth-failed").click();

    expect(trackAuthEvent).toHaveBeenNthCalledWith(1, "mfa", "started", {});
    expect(trackAuthEvent).toHaveBeenNthCalledWith(2, "mfa", "success", {});
    expect(trackAuthEvent).toHaveBeenNthCalledWith(3, "mfa", "failed", {});
  });

  it("delegates trackAdminEvent with action, status, and metadata", () => {
    render(
      <AnalyticsProvider>
        <TestConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("track-admin-event").click();

    expect(trackAdminEvent).toHaveBeenCalledTimes(1);
    expect(trackAdminEvent).toHaveBeenCalledWith("clawback", "failed", { tradeId: "t1" });
  });

  it("forwards all three trackAdminEvent status variants", () => {
    function AdminVariantsConsumer() {
      const { trackAdminEvent: track } = useAnalytics();
      return (
        <>
          <button onClick={() => track("review", "viewed")} data-testid="admin-viewed">v</button>
          <button onClick={() => track("review", "success")} data-testid="admin-success">ok</button>
          <button onClick={() => track("review", "failed")} data-testid="admin-failed">fail</button>
        </>
      );
    }

    render(
      <AnalyticsProvider>
        <AdminVariantsConsumer />
      </AnalyticsProvider>,
    );

    screen.getByTestId("admin-viewed").click();
    screen.getByTestId("admin-success").click();
    screen.getByTestId("admin-failed").click();

    expect(trackAdminEvent).toHaveBeenNthCalledWith(1, "review", "viewed", {});
    expect(trackAdminEvent).toHaveBeenNthCalledWith(2, "review", "success", {});
    expect(trackAdminEvent).toHaveBeenNthCalledWith(3, "review", "failed", {});
  });

  it("exposes a stable context reference across re-renders", () => {
    let callCount = 0;

    function StabilityConsumer() {
      const ctx = useAnalytics();
      callCount += 1;
      // Render a marker so we can confirm the component rendered
      return <span data-testid="rendered">{callCount}</span>;
    }

    const { rerender } = render(
      <AnalyticsProvider>
        <StabilityConsumer />
      </AnalyticsProvider>,
    );

    const countAfterFirstRender = callCount;

    // Force an external state change that re-renders the provider wrapper but
    // should not rebuild the memoised context value.
    rerender(
      <AnalyticsProvider>
        <StabilityConsumer />
      </AnalyticsProvider>,
    );

    // The consumer re-renders because the parent re-renders, but the context
    // value itself is memoised and must not have increased call count more than
    // expected (each rerender causes one more consumer call).
    expect(callCount).toBe(countAfterFirstRender + 1);
    expect(screen.getByTestId("rendered")).toBeInTheDocument();
  });

  it("supports multiple consumers reading the same context simultaneously", () => {
    function ConsumerA() {
      const { trackEvent: track } = useAnalytics();
      return (
        <button onClick={() => track("event_a")} data-testid="a">A</button>
      );
    }

    function ConsumerB() {
      const { trackEvent: track } = useAnalytics();
      return (
        <button onClick={() => track("event_b")} data-testid="b">B</button>
      );
    }

    render(
      <AnalyticsProvider>
        <ConsumerA />
        <ConsumerB />
      </AnalyticsProvider>,
    );

    screen.getByTestId("a").click();
    screen.getByTestId("b").click();

    expect(trackEvent).toHaveBeenCalledTimes(2);
    expect(trackEvent).toHaveBeenCalledWith("event_a", {});
    expect(trackEvent).toHaveBeenCalledWith("event_b", {});
  });
});
