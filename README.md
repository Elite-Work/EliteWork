# 🌾 EziAgric: Trust as a Service for Agricultural Products

![Stellar](https://img.shields.io/badge/Network-Stellar-black?style=for-the-badge&logo=stellar)
![Soroban](<https://img.shields.io/badge/Contracts-Soroban%20(Rust)-orange?style=for-the-badge>)
![License](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)

**EziAgric** is a decentralized escrow protocol designed to secure agricultural trade across different regions. By leveraging **Soroban Smart Contracts**, Amana eliminates the "Trust Gap" between buyers and sellers, ensuring fair trade even when parties are hundreds of miles apart.

This is the main repository containing the smart contracts and orchestration logic. Backend, frontend, and mobile applications are maintained in this monorepo for simpler development and unified deployment.


---

## 🚀 The Mission

To provide a programmable safety net for regional commodity trading. Amana ensures that the risk of "sending first" is eliminated, replaced by a secure, neutral vault that only releases funds when delivery is verified.

## 🛠 Features

- **Smart Escrow:** Secure funds holding using cNGN/stablecoins on the Stellar network.
- **Dynamic Loss Sharing:** Negotiable risk-sharing ratios (e.g., 50/50, 70/30) hardcoded into every trade to handle transit accidents or theft.
- **Proof-of-Delivery (PoD):** An optional video-based verification protocol involving the buyer and the driver to confirm the state of goods. Video evidence can be submitted and stored on IPFS for dispute resolution.
- **Volatility Protection:** Utilizes Stellar Path Payments to allow users to pay in local currency (NGN) while locking value in cNGN.
- **Automated Settlement:** A flat 1% platform fee is automatically deducted upon successful trade completion.

## 🏗 Technical Stack

- **Frontend:** [Next.js](https://nextjs.org/) (App Router)
- **Smart Contracts:** [Soroban](https://soroban.stellar.org/) (Rust)
- **Blockchain:** [Stellar Network](https://www.stellar.org/)
- **Wallet Connection:** [Freighter](https://www.freighter.app/) / [Albedo](https://albedo.link/)
- **Storage:** IPFS (via Pinata) for decentralized storage of video evidence.
- **Database:** Supabase (Off-chain metadata, driver logs, and user profiles).
- **Observability:** OpenTelemetry distributed tracing with correlation IDs for end-to-end request tracking.

## 🧭 System Context

The diagram below is a [C4 model](https://c4model.com/) **system-context** view of
the platform: who uses it, what we run, and which external systems we depend on.
It deliberately stops at the system boundary - package-level detail lives in the
stack READMEs and the [ADRs](./docs/adr).

```mermaid
C4Context
    title System context - EliteWork / Amana escrow platform

    Person(buyer, "Buyer", "Creates a trade - deposits funds - confirms delivery")
    Person(seller, "Seller", "Lists produce - submits the driver manifest - dispatches goods")
    Person(mediator, "Mediator / Admin", "Reviews evidence - resolves disputes - administers the contract")

    Enterprise_Boundary(platform, "EliteWork monorepo") {
        System(web, "Web app", "Next.js App Router client in frontend/")
        System(mobile, "Mobile app", "React Native Expo client in mobile/")
        System(api, "Backend API", "Node.js and TypeScript Express API in backend/")
    }

    System_Ext(wallet, "Stellar wallet", "Freighter or Albedo - holds keys - signs transactions")
    System_Ext(stellar, "Stellar network", "Horizon and Soroban RPC - ledger and transaction submission")
    System_Ext(escrow, "Amana escrow contract", "Soroban contract that holds escrowed funds and enforces trade rules")
    System_Ext(token, "USDC token contract", "Stellar asset contract moved by the escrow at settlement")
    System_Ext(ipfs, "IPFS via Pinata", "Pins proof-of-delivery video and dispute evidence")
    SystemDb_Ext(db, "Supabase Postgres", "Off-chain trades - manifests - evidence metadata - users")
    System_Ext(redis, "Redis", "Caches - rate limits - token denylist - stream state")

    Rel(buyer, web, "Creates trades - uploads evidence - releases funds")
    Rel(buyer, mobile, "Same flows on mobile")
    Rel(seller, web, "Lists produce - submits manifest - tracks trades")
    Rel(seller, mobile, "Same flows on mobile")
    Rel(mediator, web, "Reviews disputes - resolves trades")

    Rel(web, api, "Calls REST API", "HTTPS JSON")
    Rel(mobile, api, "Calls REST API", "HTTPS JSON")
    Rel(web, wallet, "Requests transaction signatures")
    Rel(mobile, wallet, "Requests transaction signatures")
    Rel(wallet, stellar, "Submits signed transactions")

    Rel(api, stellar, "Builds unsigned transactions - polls contract events - reads balances")
    Rel(stellar, escrow, "Executes invocations and emits events")
    Rel(escrow, token, "Transfers escrowed funds and platform fees")
    Rel(api, ipfs, "Pins evidence and resolves content identifiers")
    Rel(api, db, "Reads and writes trade state")
    Rel(api, redis, "Caches - rate limits - revocation denylist")

    UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")
```

| Component | Responsibility |
|---|---|
| `frontend/` (Next.js) | Trade creation, wallet connection and signing, evidence capture, mediator and admin dashboards |
| `mobile/` (Expo) | Field-first trade, manifest and evidence flows for buyers, sellers and drivers |
| `backend/` (Node/TypeScript) | REST API, unsigned-transaction building, Soroban event ingestion and mirroring, IPFS pinning, webhooks |
| `contracts/` (Soroban) | Escrow custody, trade state machine, loss-ratio settlement, mediator quorum and admin clawback |
| Stellar network | Ledger, Soroban RPC for simulation/submission and event polling, Horizon for balances, fees and path-payment quotes |
| Supabase Postgres | Prisma-managed off-chain state: trades, disputes, manifests, evidence metadata, users |
| IPFS via Pinata | Decentralized storage for proof-of-delivery video and dispute evidence; only CIDs go on-chain |
| Redis | Caching, rate limiting, JWT revocation denylist and stream state |

Full end-to-end trade flow, including contract calls and events: see
[docs/escrow-lifecycle.md](./docs/escrow-lifecycle.md). Off-chain event
processing is documented in [docs/event-flow.md](./docs/event-flow.md).

## 🧪 Local Environments (Folder-Based)




- `frontend/` → Next.js app environment (UI + wallet + Supabase/Pinata client integration)

- `backend/` → Node.js/TypeScript API environment (Supabase + Pinata + integration endpoints)

- `mobile/` → React Native Expo environment (mobile wallet, notification, and trade UX)

- `contracts/` → Rust/Soroban smart contract environment


### Frontend setup

1. `cd frontend`
2. `cp .env.example .env.local`
3. `pnpm install` (frontend is pnpm-managed — do not run `npm install` here, it creates a stray `package-lock.json`)
4. `pnpm dev`

### Backend setup


1. `cd backend`
2. `cp .env.example .env`
3. `cp .env.tracing.example .env.tracing` (for distributed tracing configuration)
4. `pnpm install` (backend is pnpm-managed — do not run `npm install` here)
5. `pnpm dev`

### Mobile setup


1. `cd mobile`
2. `cp .env.example .env.local`
3. `pnpm install` (mobile is pnpm-managed — do not run `npm install` here)
4. `pnpm start`

### Backend API docs

- Source of truth: `backend/src/docs/openapi.yaml`
- Dev Swagger UI: `http://localhost:4000/api/docs`
- JSON export: `http://localhost:4000/api/docs/openapi.json`

The backend writes `backend/src/docs/openapi.json` from the YAML spec in non-production runs so reviewers can inspect either format.

### Contracts setup

1. `cd contracts/amana_escrow`
2. `cargo build`

## 🔒 Required PR CI Gates

Amana enforces stack-level CI gates on pull requests through `.github/workflows/ci.yml`.

- **Lockfile Drift Check**: `./scripts/check-lockfile-drift.sh` — fails fast if a `pnpm-lock.yaml`/`package-lock.json` is out of sync with its `package.json`, or if a stray `package-lock.json` reappears in pnpm-managed `frontend/`/`backend/`/`mobile/`
- **Scripts Unit Tests**: `pnpm test:scripts` at the repo root — runs the unit tests for the CI gate scripts in `scripts/` (e.g. the quarantine registry validator and the contract determinism verifier), so a bug inside a gate cannot silently disable it
- **Frontend Required Gate**: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm build`, `pnpm test` in `frontend/`
- **Backend Required Gate**: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test` in `backend/`
- **Mobile Required Gate**: `pnpm install --frozen-lockfile`, `pnpm type-check`, `pnpm lint` in `mobile/`
- **Contracts Required Gate**: `cargo audit`, deployment safety checks, a test-coverage guard and `cargo test --locked` in `contracts/amana_escrow/` — the gate runs every integration suite in `contracts/amana_escrow/tests/` **and** the inline `#[cfg(test)]` modules in `contracts/amana_escrow/src/tests/`. `node scripts/check-contract-test-coverage.mjs` fails the gate if a test file is not wired into a cargo test target (it would never run) or if an inline test module is missing from the module tree. `node scripts/check-abi-parity.mjs` fails the gate if the contract removes a function from the backend's frozen ABI snapshot or changes its return type.
- **Contracts Required Gate**: `cargo audit`, deployment safety and event-schema drift checks, a test-coverage guard and `cargo test --locked` in `contracts/amana_escrow/` — the gate runs every integration suite in `contracts/amana_escrow/tests/` **and** the inline `#[cfg(test)]` modules in `contracts/amana_escrow/src/tests/`. `node scripts/check-contract-test-coverage.mjs` fails the gate if a test file is not wired into a cargo test target (it would never run) or if an inline test module is missing from the module tree.

Path-aware execution is enabled to avoid unnecessary runtime. If a stack has no changed files, the gate reports a skip-note and passes.

### Branch protection setup (GitHub)

For the protected branch (`main`), set these required status checks:

- `Frontend Required Gate`
- `Backend Required Gate`
- `Contracts Required Gate`

---

---

## 🔄 How It Works (The Amana Flow)

1. **Initiate:** The Seller lists products. The Buyer initiates a trade, depositing funds that are converted to cNGN via a Stellar Path Payment.
2. **Lock:** The Smart Contract locks the funds and stores the agreed-upon `Loss_Ratio`.
3. **Dispatch:** The Seller provides the driver's name, phone number, and vehicle manifest.
4. **Verification:** - **Success:** Buyer receives goods and uploads a confirmation video. Funds release to Seller.
   - **Dispute:** Buyer uploads a video of loss/damage with driver affirmation. A mediator reviews the evidence.
5. **Settlement:** Based on the outcome, funds are distributed (either 100% to one party or split via the `Loss_Ratio`).

For the full sequence - API endpoints, contract functions, emitted events and
off-chain mirrors at each step - see
[docs/escrow-lifecycle.md](./docs/escrow-lifecycle.md).

---

## 🗺 Roadmap

### Phase 1: The Vault (MVP)

- [x] Develop core Soroban contract logic (`deposit`, `release`, `refund`).
- [x] Implement basic Next.js UI for trade creation.

### Phase 2: The Agreement Engine

- [x] Integrate `Loss_Ratio` variables into the smart contract.
- [x] Build the "Mediator" dashboard for dispute resolution.

### Phase 3: Evidence & Logistics

- [x] IPFS integration for video evidence uploads.
- [x] Driver manifest logging and tracking interface.

### Phase 4: Mainnet & Scale

- [ ] Public pilot program with regional agricultural cooperatives.
- [x] Implementation of a "Trust Score" reputation system.

---

## 🔍 Distributed Tracing

Amana includes comprehensive distributed tracing with OpenTelemetry for end-to-end request visibility and faster incident triage.

### Features

- **Correlation IDs**: Unique identifiers spanning frontend-backend requests
- **Request Tracing**: Complete request lifecycle tracking
- **Service Integration**: Automatic tracing for external services (IPFS, Stellar)
- **Observability**: Jaeger, Zipkin, and Prometheus integration

### Quick Start

1. Configure tracing environment variables (see `backend/.env.tracing.example`)
2. Start Jaeger for trace visualization: `docker run -p 16686:16686 jaegertracing/all-in-one`
3. View traces at `http://localhost:16686`
4. Check metrics at `http://localhost:9464/metrics`

### Documentation

See [docs/distributed-tracing.md](./docs/distributed-tracing.md) for detailed setup and usage instructions.

---

## 📐 Architecture Decision Records

Key architectural decisions are documented as ADRs in [`docs/adr/`](./docs/adr):

- [ADR-001: Stellar Path Payment Architecture](./docs/adr/ADR-001-stellar-path-payment-architecture.md)
- [ADR-002: Escrow Loss-Sharing Model](./docs/adr/ADR-002-escrow-loss-sharing-model.md)
- [ADR-003: Off-chain vs. On-chain Data Partitioning](./docs/adr/ADR-003-offchain-vs-onchain-data-partitioning.md)
- [ADR-004: Idempotency and Retry Strategy](./docs/adr/ADR-004-idempotency-and-retry-strategy.md)
- [ADR-005: Frontend State Management](./docs/adr/ADR-005-frontend-state-management.md)

## 🔐 Security & Operations

- [Threat Model](./docs/threat-model.md) — reviewed quarterly and on trigger events; see §8 for cadence/ownership and `docs/threat-model-review-checklist.md` for the reviewer checklist.
- [Secrets Policy & Rotation](./docs/secrets-policy.md) — secrets inventory (owner, location, max-age), rotation automation, and verification. Rotation reminders are opened automatically by [`.github/workflows/secrets-rotation-reminder.yml`](./.github/workflows/secrets-rotation-reminder.yml).
- [Pilot Administrator Least Privilege](./docs/pilot-admin-least-privilege.md) — which role each pilot administrator action needs, how to grant, review and revoke access, and how to diagnose a refused request.
- [PII Encryption at Rest](./docs/pii-encryption.md) — classified PII column inventory, app-layer envelope encryption design, blind-index search, key rotation procedure, and decrypt access logging.
- [Software Bill of Materials (SBOM)](./docs/sbom.md) — CycloneDX SBOM generated for every release artifact via [`.github/workflows/sbom.yml`](./.github/workflows/sbom.yml), attached to GitHub Releases, with a weekly vulnerability diff scan.
- [Golden Signals Dashboard](./docs/dashboards.md) — Grafana dashboard stored as code ([`infra/grafana/`](./infra/grafana)) covering API latency/traffic/errors and DB/queue saturation, with deploy annotations wired into staging deploys.
- [Alert Routing Policy](./docs/alert-routing-policy.md) — page-vs-ticket severity rubric, runbook linkage enforced in CI, per-alert dedup windows, and the [monthly alert review log](./docs/alert-review-log.md).
- [Synthetic Probes Policy](./docs/synthetic-probes-policy.md) — hourly staging probe of the core escrow journey (auth → create → deposit → release), with failure alerting and a results dashboard log.
- [Incident Response](./docs/runbooks/incident-response.md) — severity levels, incident roles, and channel/ticket conventions; see the [postmortem template](./docs/runbooks/postmortem-template.md), the [postmortem archive](./docs/postmortems/README.md), and a worked [tabletop exercise](./docs/runbooks/tabletop-exercise-escrow-drain.md).
- [Mediator Dispute Review](./docs/runbooks/mediator-dispute-review.md) — reviewing evidence, single-mediator and quorum decisions, and recovering a stuck dispute.
- [Stale Event Ingestion](./docs/runbooks/stale-event-ingestion.md) — diagnosing a stalled Stellar event listener and reconciling trades with the chain.
- [Failed PoD Pinning](./docs/runbooks/failed-pod-pinning.md) — recovering proof-of-delivery uploads that could not be pinned to IPFS.
- [API Versioning & Deprecation Guarantees](./docs/api-versioning.md) — `/api/v1` vs. legacy alias headers, web/mobile client contracts, and version transition rules.
- [Wallet Recovery Guide](./docs/wallet-recovery-guide.md) — recovering access after a lost device, session compromise, mobile biometric/PIN lockout, or lost Stellar key.
- [Cooperative Roles & API Permissions](./docs/cooperative-roles-and-permissions.md) — cooperative role tiers, onboarding/invitation lifecycle, and endpoint permission matrix.
- [Resuming Trade Creation](./docs/resuming-trade-creation.md) — recovering interrupted web and mobile trade creation drafts after a browser or app restart without duplicate trades.

## 🤝 Contributing

EziAgric is an open-source project aimed at improving food security and trade efficiency. We welcome developers, designers, and agricultural experts!

Please read and follow our [Code of Conduct](./CODE_OF_CONDUCT.md). By
participating in this project you agree to abide by its terms. New contributors
can follow the [onboarding guide](./docs/onboarding.md) for the complete
issue-to-merge workflow.

1. Fork the Project.
2. Create a feature branch using the naming convention in
   [CONTRIBUTING.md](./CONTRIBUTING.md) (for example,
   `git checkout -b feat/short-description`).
3. Commit your changes using a Conventional Commit message (see
   [CONTRIBUTING.md](./CONTRIBUTING.md)).
4. Push your branch to your fork (for example,
   `git push origin feat/short-description`).
5. Open a Pull Request (see [Code Ownership Policy](./docs/codeowners-policy.md) for automated review routing).

### Admin route development

If you are adding or modifying admin routes, see the
[Admin Route Contribution Guide](./docs/admin-route-contribution-guide.md)
for architecture details, middleware requirements, testing expectations, and a
step-by-step example.

### Contract interface changes

If you change a contract function, event or storage key that the backend uses,
follow the [Contract ABI Snapshot Guide](./docs/contract-abi-snapshot-guide.md).

## 📄 License

Distributed under the MIT License. See `LICENSE` for more information.

// setting up and starting out

## Handsoff notes

<!-- handsoff-issue-196 -->
- #196: backend: add unit tests for `src/services/auditTrail.service.ts`

<!-- handsoff-issue-197 -->
- #197: backend: add unit tests for `src/services/contract.service.ts`

<!-- handsoff-issue-198 -->
- #198: backend: add unit tests for `src/services/dailyReconciliation.service.ts`
