# Country payment and settlement onboarding requirements

What has to be decided, checked and written down before buyers and sellers
in a new country can fund and settle trades. Use it for every new country,
and to re-check an existing one when its payment route changes.

This is a requirements list and a record template, not legal advice. The
compliance items in [section E](#e-compliance-owner-compliance--legal) say
what must be decided and recorded for each country. The answers come from
whoever owns compliance, with local counsel where needed, and they are written
into the country record before launch.

## How money moves today

Requirements only make sense against what the code actually does. As of
this writing:

- **One settlement token per escrow deployment.** `create_trade` in
  `contracts/amana_escrow/src/lib.rs` takes no asset argument. Every trade on
  a deployment settles in the token passed to `initialize` as
  `cngn_contract`. The contract also stores an asset allowlist
  (`allow_asset`, `disallow_asset`, `is_asset_allowed`, admin only), but
  `create_trade` does not read it today.
- **Backend asset allowlist.** `backend/src/config/assets.ts` defines the
  assets the backend is meant to accept: cNGN (`CNGN_CONTRACT_ID`, falling
  back to `USDC_CONTRACT_ID`), USDC (`USDC_CONTRACT_ID`) and EURC
  (`EURC_CONTRACT_ID`), all with 7 decimals. No route reads this list yet,
  so it documents intent rather than enforcing it.
- **Local currency in, through path payments.** Buyers can pay in a local
  asset that is converted on the Stellar DEX.
  `GET /wallet/path-payment-quote` (see
  [api/stellar.md](./api/stellar.md#path-payment-quotes)) asks Horizon for
  routes from the local asset into USDC, using the issuer in
  `backend/src/config/stellar.ts`. Quotes are cached for
  `QUOTE_CACHE_TTL_SECONDS` (default 30) and refused when the market has
  moved more than `QUOTE_MAX_SLIPPAGE_BPS` (default 500, that is 5%) from
  the cached rate.
- **Platform fee.** Taken at settlement and sent to the treasury address set
  at `initialize` (`fee_bps`; 100 = 1%).
- **Participants hold their own wallets** (Freighter or Albedo on web, the
  mobile wallet flow on mobile). They need XLM for the account reserve and
  fees, and a trustline for each asset they hold. `POST /stellar/trustline`
  builds the `changeTrust` transaction for the wallet to sign.
- **Not in this repository:** fiat cash-in and cash-out, KYC, and any
  per-country configuration. Today, turning local money into the local asset,
  and the settlement asset back into local money, happens outside the
  platform, through an anchor or exchange the participant uses.

A country is ready when every requirement below has an answer that fits
these facts, or a tracked change that makes it fit.

## Requirements

Each row says what to decide, what to record as evidence, and who owns it.
**Blocking** rows must be done before the first live trade in that country.

### A. Settlement asset

| # | Requirement | Evidence to record | Owner | Blocking |
|---|---|---|---|---|
| A1 | Pick the settlement asset (cNGN, USDC, EURC or a new one) | Asset code, issuer, SAC contract ID on testnet and mainnet | Product + Eng | Yes |
| A2 | It matches the deployment's settlement token, or a separate escrow deployment is planned | Escrow contract ID and its `initialize` arguments | Eng | Yes |
| A3 | It is in the backend allowlist | Env var set (`USDC_CONTRACT_ID`, `CNGN_CONTRACT_ID` or `EURC_CONTRACT_ID`); a code change for a new asset | Eng | No (not read by any route today), but keep it in sync |
| A4 | It is in the contract allowlist | `allow_asset` transaction hash and the decimals used | Eng (admin key holder) | No (not read by `create_trade` today), but keep it in sync |
| A5 | The issuer's control flags are known | `authRequired`, `authRevocable`, `authClawbackEnabled` from `GET /stellar/assets/:code?issuer=` | Eng + Compliance | Yes |
| A6 | Who can freeze or claw back, and under what policy | Issuer's published policy, linked | Compliance | Yes if A5 shows revocable or clawback |

### B. Paying in local currency (cash-in)

| # | Requirement | Evidence to record | Owner | Blocking |
|---|---|---|---|---|
| B1 | A Stellar asset represents the local currency | Code and issuer (for example, an anchor's NGN token) | Product | Yes, unless buyers pay in the settlement asset directly |
| B2 | Buyers have a way to get that asset | Anchor or exchange name, how a buyer deposits, fees, limits | Product + Compliance | Yes |
| B3 | There is enough DEX liquidity into the settlement asset | Quotes for a small, a typical and a large trade amount, with route count and effective rate, from `GET /wallet/path-payment-quote` on staging and mainnet | Eng | Yes |
| B4 | Slippage and quote TTL suit this market | Chosen `QUOTE_MAX_SLIPPAGE_BPS` and `QUOTE_CACHE_TTL_SECONDS`, and why | Eng + Product | No (defaults apply) |
| B5 | The quote service can price into this deployment's settlement token | Today it quotes into USDC only, so a cNGN or EURC deployment needs a code change first | Eng | Yes for non-USDC |

### C. Getting paid out (cash-out)

| # | Requirement | Evidence to record | Owner | Blocking |
|---|---|---|---|---|
| C1 | Sellers can turn the settlement asset into local money | Anchor or exchange, withdrawal method (bank, mobile money), fees, limits, typical time to cash | Product + Compliance | Yes |
| C2 | The treasury can do the same for fees | Treasury cash-out route | Finance | No |
| C3 | Sellers know payout lands in their own wallet | Copy or help-centre text that says so | Product | Yes |

### D. Participant onboarding

| # | Requirement | Evidence to record | Owner | Blocking |
|---|---|---|---|---|
| D1 | Supported wallets work for users in this country | Wallets tested, and how users get XLM for reserves and fees | Product | Yes |
| D2 | Trustline steps are documented for the settlement asset and the local asset | Help text or screenshots | Product | Yes |
| D3 | Language and locale | UI languages, number and date formats, timezone for deadlines | Product + Design | No |
| D4 | Mediators can cover disputes here | Named mediators who speak the language and know local trade practice, registered with `add_mediator` | Ops | Yes |

### E. Compliance (owner: compliance / legal)

Answers come from the compliance owner and local counsel. Record the
decision and where it came from, not a summary of the law.

| # | Requirement | Evidence to record | Blocking |
|---|---|---|---|
| E1 | Can we offer escrow for agricultural trade here, and under what licence or exemption | Decision, date, who signed it off | Yes |
| E2 | What identity checks participants need, and who performs them (us or the anchor) | KYC/KYB level per role (buyer, seller, mediator) | Yes |
| E3 | Sanctions and restricted-party screening | How and when it is done | Yes |
| E4 | Tax and receipts | What a buyer or seller must receive for a settled trade, and whether the 1% fee needs an invoice | Yes |
| E5 | Data protection and residency | Whether participant PII may be stored where we store it today (see [pii-encryption.md](./pii-encryption.md)) | Yes |
| E6 | Consumer and dispute rules | Whether local rules override the on-chain loss-sharing ratio or dispute outcome | Yes |
| E7 | Disclosures shown to users | Text to add to the legal disclaimer and help pages | Yes |

### F. Operations

| # | Requirement | Evidence to record | Owner | Blocking |
|---|---|---|---|---|
| F1 | Support hours and language for this country | Rota and contact route | Ops | Yes |
| F2 | Public holidays and rail cut-off times that delay cash-in or cash-out | Calendar link | Ops | No |
| F3 | On-call knows the payment runbooks | [stellar-path-payment-failure.md](./runbooks/stellar-path-payment-failure.md), [orphan-deposit-reconciliation.md](./runbooks/orphan-deposit-reconciliation.md) | Ops | Yes |
| F4 | A pilot plan | Number of trades, value cap, who watches, and the go/no-go criteria | Product + Ops | Yes |

## Standard path

1. **Open a tracking issue** for the country and copy the
   [country record template](#country-record-template) into it.
2. **Settlement asset (A).** Pick it, read its flags (A5), and decide whether
   the existing deployment fits (A2). If it doesn't, plan a new escrow
   deployment before anything else, since that decides the contract ID every
   other step uses.
3. **Testnet dry run.** Follow [testnet-setup.md](./testnet-setup.md) with a
   test asset standing in for the local currency. Run one trade end to end:
   quote, deposit, delivery, settlement.
4. **Liquidity check on mainnet (B3).** Call the quote endpoint for the
   three amounts. Record the routes and rates. If any amount returns no
   route, or a rate worse than your slippage setting allows, stop here.
5. **Cash-out check (C1).** Do one real withdrawal with a small amount
   through the named route and record the time it took and the fees.
6. **Compliance sign-off (E).** Every blocking row in section E has an
   answer and a named approver.
7. **Pilot (F4).** Run the agreed number of trades with Ops watching. Check
   each settlement against the expected amount minus the fee.
8. **Go live.** Announce it, and review the record after the first month or
   after any payment incident.

## Failure and recovery cases

| Case | What happens | What to do |
|---|---|---|
| Quote returns no routes | The DEX has no path, or too little liquidity, from the local asset | Buyers pay in the settlement asset directly, or pause onboarding in that country. Funded trades are unaffected: they already hold the settlement asset |
| Slippage rejection (`dest_amount below dest_min`) | The market moved more than `QUOTE_MAX_SLIPPAGE_BPS` | Re-quote. If it keeps happening, see scenario B in [stellar-path-payment-failure.md](./runbooks/stellar-path-payment-failure.md) |
| Quote older than the TTL | The cached quote expired | Request a fresh quote. Never submit against an old one |
| Payment fails with `op_no_trust` | The receiver has no trustline for the asset | The receiver adds the trustline (`POST /stellar/trustline` builds the transaction) |
| Horizon outage | The quote circuit breaker trips | Scenario A in [stellar-path-payment-failure.md](./runbooks/stellar-path-payment-failure.md) |
| Deposit seen on chain but not in our records | Orphan deposit | [orphan-deposit-reconciliation.md](./runbooks/orphan-deposit-reconciliation.md) |
| Issuer freezes or claws back the settlement asset | Balances or escrowed funds can be affected, depending on the asset's flags | Treat as P0 under [incident-response.md](./runbooks/incident-response.md). This is why A5 and A6 are blocking |
| Cash-out partner stops serving the country | Sellers keep the settlement asset in their own wallets, and nothing is stuck in escrow | Tell sellers, find a replacement route, update C1 |
| Asset removed from the allowlists | Neither allowlist is enforced today, so nothing changes for new or open trades | Trades keep settling in the deployment's token. To stop new trades in an asset, stop offering that deployment, not just the allowlist entry |
| Offboarding a country | | Stop new trades there, let open trades settle or go through dispute, then update the record and the disclosures |

## Country record template

Copy this into the country's tracking issue and fill every row. Write
"n/a" with a reason rather than leaving a row empty.

```markdown
## Country record: <country> (<ISO 3166-1 alpha-2>)

| Field | Value | Source / approver | Date |
|---|---|---|---|
| Local currency (ISO 4217) | | | |
| Settlement asset (code, issuer, SAC ID) | | | |
| Escrow deployment (contract ID) | | | |
| Settlement asset flags (A5) | | | |
| Local-currency Stellar asset (code, issuer) | | | |
| Cash-in route (B2) | | | |
| Liquidity check results (B3) | | | |
| Slippage / TTL settings (B4) | | | |
| Cash-out route, fees, time to cash (C1) | | | |
| Wallets tested (D1) | | | |
| Mediators covering this country (D4) | | | |
| Licence / exemption decision (E1) | | | |
| KYC/KYB per role (E2) | | | |
| Sanctions screening (E3) | | | |
| Tax and receipts (E4) | | | |
| Data residency decision (E5) | | | |
| Local dispute rules (E6) | | | |
| Disclosures added (E7) | | | |
| Support rota (F1) | | | |
| Pilot plan and result (F4) | | | |
| Go-live date | | | |
```

## Current baseline: Nigeria

The README describes buyers paying in NGN through path payments while value
is locked in cNGN. Against the requirements above, the repository settles the
following and leaves the rest open:

- **A1:** cNGN is the default settlement asset in
  `backend/src/config/assets.ts` and `backend/src/config/token.ts`. A2 depends
  on which token the mainnet deployment was initialised with.
- **B5:** the quote service prices into USDC, not cNGN. A Nigerian deployment
  that settles in cNGN needs that changed, or must settle in USDC.
- **Everything in C, D4, E and F** has no record in this repository yet. Open
  a country record for Nigeria and fill it before mainnet pilots.
