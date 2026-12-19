# Accessibility QA checklist: buyer, seller and mediator flows

A manual checklist for testing the main money and dispute flows with a
keyboard, a screen reader, zoom and large text, on web and mobile. Run it
before a release that touches these flows, and on any PR that changes one of
the components listed under each flow.

The target is **WCAG 2.2 level AA**. Automated checks catch part of that.
This checklist covers what they can't: whether a real person can get through
a flow from start to finish.

## Prerequisites

- A testnet environment with the fixture wallets from
  [testnet-setup.md](./testnet-setup.md). You need the buyer, seller and
  mediator fixtures, and one trade in each state you want to test.
- **Web:** latest Chrome with Freighter on Testnet, plus at least one screen
  reader: NVDA on Windows or VoiceOver on macOS.
- **Mobile:** a real device with TalkBack (Android) or VoiceOver (iOS). Font
  size set to the largest setting for the large-text pass.
- The automated checks below already passing, so you don't spend manual time
  on things a tool would catch.

### Run the automated checks first

```bash
cd frontend
pnpm test src/__tests__/accessibility
```

These are the `jest-axe` suites in `frontend/src/__tests__/accessibility/`
(trade wizard, money flows, mediator disputes, settings, assets, vault
manage, streams, components and others). Lighthouse CI also enforces an
accessibility score of at least 0.95 on `/trades/create`, `/dashboard`,
`/vault` and `/reputation`; see
[lighthouse-critical-pages.md](./lighthouse-critical-pages.md).

### Known gaps (don't file these again)

- `text-muted` (`#5a7a6a`) fails colour contrast (3.2 to 3.8:1) on every
  page. It's a design-token change tracked in
  [lighthouse-critical-pages.md](./lighthouse-critical-pages.md#known-remaining-issues).
- Enlarged text across the mobile evidence and dispute screens is an open
  issue ("mobile: support enlarged text across evidence and dispute
  workflows"). Record what you see, but link that issue instead of opening a
  new one.

## How to use this checklist

Do each flow three times:

1. **Keyboard only** (web): no mouse or trackpad.
2. **Screen reader**: NVDA or VoiceOver on web, TalkBack or VoiceOver on
   mobile.
3. **Zoom and text size**: browser zoom at 200% and at 400% (reflow), and
   on mobile the largest system font size.

Tick an item only if it passes in all three passes that apply to it. For
anything that fails, file a finding as described at the end.

## Checks that apply to every screen

- [ ] A **skip link** is the first thing Tab reaches and moves focus to the
      main content (`AppShell`).
- [ ] **Focus is always visible**, and the order follows the visual order.
- [ ] Every control has an **accessible name** that says what it does.
      Icon-only buttons (copy, close, theme toggle) included.
- [ ] **Page title and main heading** change on navigation, and the screen
      reader announces the new page.
- [ ] **Amounts** are read with their asset (for example "1,000 USDC"), not
      as a bare number, and no amount is shown by colour alone.
- [ ] **Status** (Funded, Delivered, Disputed and so on) is in text, not
      only in a badge colour.
- [ ] **Toasts and inline errors** are announced (live region) and stay long
      enough to read, or can be reopened.
- [ ] **Modals** (`Modal`, `ConfirmActionModal`, `LegalDisclaimerModal`)
      move focus inside on open, keep it there, close on Escape, and return
      focus to the control that opened them.
- [ ] **Loading and stale data**: `Spinner`, `Skeleton` and
      `StalenessIndicator` say what is loading or out of date, and
      `ConnectivityBanner` is announced when the connection drops.
- [ ] At **200% zoom** nothing is cut off or overlapped. At **400%** the
      page reflows to one column with no horizontal scroll, apart from data
      tables.
- [ ] Theme toggle: both themes keep text and focus indicators readable.

## Wallet connection and sign-in (all roles)

The wallet's own pop-up (Freighter or Albedo) is not our UI. We are
responsible for what happens around it.

- [ ] The connect button says which wallet it opens.
- [ ] While waiting for the wallet, the page says so in text, and the wait
      is announced.
- [ ] After the wallet closes (signed **or rejected**), focus comes back to
      a sensible place in our page, not to the top of the document.
- [ ] A rejected or failed signature shows an error that says what happened
      and what to do next, and doesn't leave a half-submitted action.
- [ ] Sign-in challenges expire after 5 minutes. If the user is slow (for
      example a screen reader user reading the wallet prompt), the expiry
      message is clear and starting again is one action.
- [ ] Mobile `WalletConnectScreen`: the biometric unlock shortcut has a text
      alternative and can be skipped.

## Buyer flow

### Create a trade (`/trades/create`, mobile `CreateTradeScreen`)

- [ ] The **step indicator** says the current step and the total
      ("Step 2 of 3") to screen readers, not only visually.
- [ ] Each field in **Step 1 (details)**, **Step 2 (negotiation)** and
      **Step 3 (review)** has a visible label tied to the input.
- [ ] Validation errors are linked to their field, announced, and focus
      moves to the first field with an error on submit.
- [ ] `CurrencyInput` reads the asset and accepts typed amounts without the
      caret jumping. The formatted value is announced correctly.
- [ ] The **loss-sharing ratio** (for example 70/30) is readable as text and
      can be set with the keyboard. The two values always add up to 100%,
      and the screen reader hears both.
- [ ] The **review step** reads every term before the confirm button,
      including the 1% platform fee.
- [ ] Going **back** a step keeps what was entered.

### Fund the trade

- [ ] If paying in local currency, the **path-payment quote** shows the
      rate, the amount received and when the quote expires. The expiry is
      in text, and an expired quote is announced before submit.
- [ ] The **deposit** confirmation states the amount and asset before the
      wallet opens.
- [ ] After funding, the new status is announced and shown in text, with a
      ledger confirmation or explorer link that has a descriptive name.

### Track and confirm delivery (`/trades/[id]`, mobile `TradeDetailScreen`)

- [ ] **Timeline** events (`TradeTimeline`, `TransactionTimeline`) are a
      list in time order with readable dates, not a purely visual track.
- [ ] **Parties panel**: addresses can be copied with the keyboard, and the
      copy result is announced.
- [ ] **Action bar** (`ActionBar`): "PoD Verification", "Confirm Delivery"
      and "Raise Dispute" are reachable by keyboard and named clearly. A
      button that can't be used yet says why (`DisabledHint`), instead of
      only looking greyed out.
- [ ] **Confirm Delivery** makes clear that it releases funds, and the busy
      state ("Confirming…") is announced, not only shown on the button.

### Raise a dispute

- [ ] "Raise Dispute" opens a dialog that explains what happens next
      (funds stay locked, a mediator decides).
- [ ] Dispute category and reason fields are labelled. Required fields are
      marked in text, not only with an asterisk colour.
- [ ] Submitting announces success, and focus lands on the dispute status.

## Seller flow

### Listing and manifest

- [ ] Trade list (`/trades`, mobile `TradeListScreen`): each row reads as one
      item with counterparty, amount, asset and status, and opens with Enter.
- [ ] **Driver manifest** (`DriverManifestForm`): Driver Name, Driver Phone
      and License Plate each have a visible label tied to the input, the
      phone format example is available to screen readers (not only as a
      placeholder that disappears), and errors are tied to their field.

### Proof of delivery and evidence

- [ ] **Video upload** (`VideoUploadCard`, web): the file picker opens with
      Enter or Space, accepted formats and size limits are stated in text
      before choosing, and upload progress is announced in steps (not
      every 1%).
- [ ] A failed or cancelled upload says what failed and offers a retry that
      keeps the form state.
- [ ] **Mobile `EvidenceCaptureScreen`**: camera controls have labels, and
      there is a way to finish without the camera (for example, picking an
      existing file) if camera permission is denied.
- [ ] Evidence that will be **visible to the other party or the mediator**
      says so before upload.

### Getting paid

- [ ] On settlement, the status change and the amount received (after the
      fee) are announced and shown in text.
- [ ] `FinancialSummary` and `TradeAmountRow` read as label and value pairs.

## Mediator flow

### Dispute queue (`/mediator/disputes`)

- [ ] The queue is a table or list with headers. Sorting and filtering work
      by keyboard, and a change in the number of results is announced.
- [ ] Each dispute shows its age and deadline in text, in the mediator's
      timezone.

### Review and resolve (`/mediator/disputes/[id]`, mobile `DisputeDetailScreen`)

- [ ] **Evidence**: each video has a text label (who submitted it, when).
      Player controls work by keyboard. If there are captions or a
      transcript, they're reachable.
- [ ] **Both parties' statements** are reachable in reading order before
      the resolution controls.
- [ ] The **resolution split** (how much to buyer, how much to seller) can
      be set by keyboard. Both values are announced, and the total is
      checked in text before submit.
- [ ] **Resolve** asks for confirmation (`ConfirmActionModal` or
      `DisputeVerificationModal`), repeating the split and the trade amount.
- [ ] After resolving, the outcome and the record reference (for example
      the pinned CID) are announced, and focus doesn't jump to the top of
      the page.

## Failure and recovery cases to test

Run these on purpose at least once per release:

- [ ] **Wallet rejection** mid-flow (deposit, confirm delivery, resolve):
      the error is announced, nothing is half-done, and retrying works.
- [ ] **Session expiry** (sign-in older than the JWT lifetime, or after
      logout in another tab): the user is told and can sign in again
      without losing the form.
- [ ] **Network drop** during an upload or submit: `ConnectivityBanner` is
      announced and the action can be retried.
- [ ] **Validation error after submit** on each form: focus goes to the
      first error.
- [ ] **Expired path-payment quote** before deposit: announced, and
      re-quoting is one action.

## Filing a finding

Open one issue per problem, titled
`a11y: <flow> - <short symptom>`, with:

- the flow and step, the page or screen, and the component if you know it;
- which pass found it (keyboard, screen reader + version, zoom level, large
  text) and the browser or device;
- the WCAG 2.2 success criterion it fails (for example 2.4.7 Focus Visible);
- steps to reproduce, expected and actual behaviour, and a screenshot or
  recording (for screen reader issues, a transcript of what was announced);
- severity: **blocker** if the flow can't be completed (for example you
  can't confirm delivery without a mouse), **major** if it can be completed
  only with a workaround, **minor** otherwise.

A blocker in a money flow (fund, confirm delivery, resolve) blocks the
release. Re-run the failed items on the fix PR and tick them there.
