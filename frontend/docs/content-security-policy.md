# Frontend Content-Security-Policy (#814)

`frontend/src/middleware.ts` sends a restrictive Content-Security-Policy on
every matched frontend route. The policy is **enforced by default**.

## Policy summary

- `default-src 'self'`
- `script-src 'self' 'nonce-<per-request>' 'strict-dynamic'` — no broad `https:`,
  `'unsafe-inline'`, or `'unsafe-eval'`
- `script-src-attr 'none'`
- `style-src 'self' 'unsafe-inline'` (required by existing inline style blocks)
- `img-src 'self' data: blob:`, `font-src 'self'`, `media-src 'self' blob:`
- `connect-src` — `'self'` plus only the origins from `NEXT_PUBLIC_API_URL` and
  `NEXT_PUBLIC_STELLAR_RPC_URL` (plus matching `ws:`/`wss:` origins)
- `frame-src` — `'self'` plus explicitly allowlisted wallet origins
- `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'`
- `worker-src 'self'`, `manifest-src 'self'`
- `report-uri /api/csp-report`

A fresh nonce is generated per request and passed to Server Components through
the `x-nonce` request header. `src/app/layout.tsx` attaches it to the inline
theme bootstrap script; Next.js applies the request CSP nonce to its own
scripts.

## Operations and rollback

- Enforcing mode is fail-closed. Setting the legacy `CSP_ENFORCE=false` does
  **not** disable enforcement.
- Temporary rollback to observation mode requires the explicit
  `CSP_REPORT_ONLY=true` environment variable. Remove it as soon as telemetry
  confirms the policy is clean.
- Wallet embed frames require an entry in `WALLET_FRAME_ALLOWLIST`
  (comma-separated bare `https://host[:port]` origins). Invalid, wildcard,
  credentialed, path-bearing, or non-HTTP(S) entries are ignored. Production
  only accepts `https:` origins. Changes require security sign-off.

## Violation reporting

`POST /api/csp-report` accepts legacy `application/csp-report` and Reporting
API `application/reports+json` payloads and always returns `204`. It logs only
an allowlist of fields: directive, disposition, blocked URI, document URI, and
status code. It does not log the original policy (which contains the nonce),
referrer, script sample, query strings, fragments, or identifier-shaped path
segments.

## Verification

Regression tests live in `src/__tests__/middleware.csp.test.ts` and
`src/app/api/csp-report/__tests__/route.test.ts`.
