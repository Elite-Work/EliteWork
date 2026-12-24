import { validateWebhookDestination, webhookLogHost } from "../lib/webhookEgressPolicy";

describe("webhook egress policy (#813)", () => {
  const allowlist = ["hooks.example.com", "*.notify.example.org"];

  it("allows an HTTPS destination on the approved allowlist", () => {
    expect(validateWebhookDestination("https://hooks.example.com/amana", { allowlist })).toMatchObject({
      allowed: true,
      hostname: "hooks.example.com",
    });
    expect(
      validateWebhookDestination("https://team.notify.example.org/callback", { allowlist }),
    ).toMatchObject({ allowed: true, hostname: "team.notify.example.org" });
  });

  it("fails closed when no allowlist is configured", () => {
    const previous = process.env.WEBHOOK_EGRESS_ALLOWLIST;
    delete process.env.WEBHOOK_EGRESS_ALLOWLIST;
    try {
      expect(
        validateWebhookDestination("https://hooks.example.com/amana", { allowlist: [] }),
      ).toEqual({ allowed: false, reason: "not_allowlisted" });
    } finally {
      if (previous !== undefined) process.env.WEBHOOK_EGRESS_ALLOWLIST = previous;
    }
  });

  it("rejects hosts that are not on the approved allowlist", () => {
    expect(
      validateWebhookDestination("https://evil.example.net/hook", { allowlist }),
    ).toEqual({ allowed: false, reason: "not_allowlisted" });
    expect(
      validateWebhookDestination("https://notify.example.org.evil.net/hook", { allowlist }),
    ).toEqual({ allowed: false, reason: "not_allowlisted" });
  });

  it.each([
    ["http scheme", "http://hooks.example.com/hook", "unsupported_scheme"],
    ["file scheme", "file:///etc/passwd", "unsupported_scheme"],
    ["embedded credentials", "https://user:pass@hooks.example.com/hook", "embedded_credentials"],
    ["non-default port", "https://hooks.example.com:8443/hook", "unsupported_port"],
    ["localhost", "https://localhost/hook", "blocked_host"],
    ["localhost subdomain", "https://sub.localhost/hook", "blocked_host"],
    ["internal hostname", "https://metadata.google.internal/hook", "blocked_host"],
    ["single-label hostname", "https://redis/hook", "blocked_host"],
    ["loopback IPv4", "https://127.0.0.1/hook", "private_address"],
    ["cloud metadata IP", "https://169.254.169.254/latest/meta-data", "private_address"],
    ["RFC1918 IP", "https://10.0.0.5/hook", "private_address"],
    ["IPv6 loopback", "https://[::1]/hook", "private_address"],
    ["IPv6 ULA metadata", "https://[fd00:ec2::254]/hook", "private_address"],
    ["decimal loopback", "https://2130706433/hook", "private_address"],
    ["invalid URL", "not-a-url", "invalid_url"],
  ])("rejects %s", (_label, url, reason) => {
    expect(validateWebhookDestination(url, { allowlist: ["hooks.example.com", "localhost", "metadata.google.internal"] })).toEqual({
      allowed: false,
      reason,
    });
  });

  it("accepts a trailing-dot FQDN only when its normalized host is allowlisted", () => {
    expect(
      validateWebhookDestination("https://hooks.example.com./hook", { allowlist }),
    ).toMatchObject({ allowed: true, hostname: "hooks.example.com" });
    expect(
      validateWebhookDestination("https://evil.example.com./hook", { allowlist }),
    ).toEqual({ allowed: false, reason: "not_allowlisted" });
  });

  it("logs only the host and never the URL path or query", () => {
    expect(webhookLogHost("https://hooks.example.com/secret-path?token=abc123")).toBe(
      "hooks.example.com",
    );
    expect(webhookLogHost("not-a-url")).toBe("invalid");
  });
});
