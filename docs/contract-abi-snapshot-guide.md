# Updating the Frozen Contract ABI Snapshot

The backend keeps a hand-written copy of the parts of the escrow contract it
depends on. CI compares the backend against that copy, so an interface change
has to be made on purpose and reviewed. This guide explains when and how to
update it.

## What the snapshot is

| File | Holds | Checks |
| :--- | :--- | :--- |
| [`abi.version.gate.test.ts`](../backend/src/__tests__/abi.version.gate.test.ts) | `FROZEN_CONTRACT_ABI` (functions, storage keys, events, version), `BACKEND_ASSUMPTIONS` and `PINNED_VERSION` | The constants agree with each other |
| [`abi.compatibility.test.ts`](../backend/src/__tests__/abi.compatibility.test.ts) | `CONTRACT_ABI` | `ContractService` passes the expected arguments |

Both run as part of the **Backend Required Gate**.

**Neither file reads the Rust source.** They can pass while the contract has
moved on, so compare them with
[`lib.rs`](../contracts/amana_escrow/src/lib.rs) yourself. Two other gates do
read the contract, and cover different things:

- **Events:** `scripts/check-contract-abi-drift.mjs` checks the event schema. See
  [event-schema.md](./event-schema.md).
- **Storage:** `scripts/check-storage-layout-gate.sh` checks the storage layout.
  See [storage-layout-gate.md](./storage-layout-gate.md).

`contracts/amana_escrow/test_snapshots/` is unrelated. Those are generated test
outputs, covered in
[test-determinism.md](../contracts/amana_escrow/docs/test-determinism.md).

## When to update it

| Contract change | Update the snapshot? |
| :--- | :--- |
| A function the backend calls gains, loses, reorders or retypes an argument, or changes its return type | Yes |
| The backend starts or stops calling a function | Yes |
| A storage key or event listed in the snapshot changes | Yes, along with that area's own gate |
| A function the backend does not call is added | No |
| Only the function body changes | No |

If an ABI test fails and you did **not** mean to change the interface, fix the
code. Do not edit the snapshot to make CI pass.

## Prerequisites

- The contract change is agreed, and it is in the same PR or already merged.
- You have read sections 2 and 5 of the
  [safe upgrade guide](../contracts/amana_escrow/docs/safe-upgrade-guide.md).
- Node.js 22 and pnpm, with backend dependencies installed
  (`cd backend && pnpm install --frozen-lockfile`).
- A Rust toolchain, if you are also changing the contract.

## Workflow

### 1. Read the real signature

```bash
grep -nA 9 "pub fn create_trade" contracts/amana_escrow/src/lib.rs
```

Ignore the leading `env: Env`, which callers never pass. Check that
[`INTERFACE.md`](../contracts/amana_escrow/INTERFACE.md) agrees. If it does not,
trust `lib.rs` and fix `INTERFACE.md` in the same PR, along with its copy in
`contracts/amana_escrow/docs/`.

### 2. Update the backend call

Change the matching `contract.call(...)` in
[`contract.service.ts`](../backend/src/services/contract.service.ts). The same
function can be called from more than one place:

```bash
grep -rn '"create_trade"' backend/src --include='*.ts'
```

The frontend builds some calls itself, including `resolve_dispute`, so check it
too:

```bash
grep -rnE 'resolve_dispute|new Contract\(' frontend/src --include='*.ts' --include='*.tsx'
```

### 3. Update `abi.compatibility.test.ts`

1. Edit the entry in `CONTRACT_ABI`: names, types and order as in `lib.rs`.
2. Update assertions with a hard-coded argument count, such as
   `toHaveLength(5)`, including those under "Argument drift detection".
3. For a new function, add tests for its count and types, and add its name to
   `requiredFunctions`.

The type check only confirms that each argument is an encoded Soroban value. It
does not tell a `u32` from a `u64`, so review types by eye.

### 4. Update `abi.version.gate.test.ts`

The same fact appears in several places. Change all of them together:

| Change | Edit |
| :--- | :--- |
| Function signature | `FROZEN_CONTRACT_ABI.functions` **and** `BACKEND_ASSUMPTIONS`, including `argCount` |
| New function | Both of the above, plus a test for its argument order and return type |
| Storage key | `FROZEN_CONTRACT_ABI.storageKeys` **and** `EXPECTED_STORAGE_KEYS` |
| Event | `FROZEN_CONTRACT_ABI.events` **and** `EXPECTED_EVENTS` |
| Any of the above | `FROZEN_CONTRACT_ABI.version` **and** `PINNED_VERSION` |

The version is a `MAJOR.MINOR.PATCH` label for this snapshot. It is not read
from the contract, and is separate from `CURRENT_SCHEMA_VERSION` (storage) and
`EVENT_SCHEMA_VERSION` (events). Bump the major number for a breaking change and
the minor number for an addition.

### 5. Run the checks

```bash
# Snapshot and backend call shapes
cd backend
pnpm test -- abi.version.gate abi.compatibility
cd ..

# Event schema
node scripts/check-contract-abi-drift.mjs

# Only if you changed the contract
cd contracts/amana_escrow && cargo test --locked
```

### 6. Open the PR

Include in the description:

- The old and new signature, and why it changed.
- Whether it is breaking, and the deployment order. The safe upgrade guide
  deploys the backend first, so it must work with both contract versions during
  the upgrade window.
- The contract section of the
  [PR template](../.github/PULL_REQUEST_TEMPLATE.md), if `contracts/` changed.

Reviewers should compare the diff with `lib.rs` rather than rely on a green run.

## Known differences

At the time of writing, the snapshot does not match `lib.rs` in these places.
Do not copy from them, and check the source if you touch one:

| Snapshot entry | Contract source |
| :--- | :--- |
| `create_trade` has 5 arguments, and so does the backend call | Takes a sixth: `expires_at: Option<u64>` |
| `confirm_delivery` has `trade_id` and `buyer` (version gate only) | Takes `trade_id` only |
| Storage key `Counter` | The trade counter is stored under the symbol `NXTTRD` |
| Event names such as `trade_created` and `deposit_made` | The published topics are `TRDCRT`, `TRDFND`, `DELCNF`, `RELSD` and `DISINI` |
| `trade_id` and addresses listed as event topics | They are event data; the topic holds only the symbol |

Fix these in their own PR, because correcting `create_trade` also changes what
the backend sends. Remove the row here when you do.

## Failure and recovery

| Failure | Meaning | What to do |
| :--- | :--- | :--- |
| `backend assumes N args — contract exposes M` | Only one of the two constants was edited | Update both `FROZEN_CONTRACT_ABI` and `BACKEND_ASSUMPTIONS` |
| `no unexpected storage keys` / `no unexpected events` | An entry was added to one list only | Update the matching `EXPECTED_*` list |
| `frozen ABI version matches pinned version` | Only one version was bumped | Set both to the same value |
| Argument count differs in `abi.compatibility` | `ContractService` and `CONTRACT_ABI` disagree | Check `lib.rs` to see which one is wrong |
| `check-contract-abi-drift.mjs` fails | The event schema or its generated code is stale | Run `npm run codegen:events` and commit the result |
| Storage layout gate fails | The storage encoding changed | Follow [storage-layout-gate.md](./storage-layout-gate.md#refreshing-snapshots-safely) |
| Tests pass, but simulation fails on testnet with an argument error | The snapshot and backend agree with each other but not with the deployed contract | Compare with the deployed interface (below) |

To see what is deployed, as opposed to what is on your branch:

```bash
stellar contract info interface --network testnet --id "$AMANA_ESCROW_CONTRACT_ID"
```

**If a wrong snapshot has been merged** but not deployed, revert the PR. If the
backend is already deployed and its calls are failing, roll it back with
[rollback.md](./runbooks/rollback.md), then correct the snapshot. Never upgrade
the contract just to match the snapshot.

## Related documentation

- [Contract interface](../contracts/amana_escrow/INTERFACE.md) and [crate README](../contracts/amana_escrow/README.md) (owning stack: contracts)
- [Safe upgrade guide](../contracts/amana_escrow/docs/safe-upgrade-guide.md)
- [Backend contributing guide](../backend/CONTRIBUTING.md) (owning stack: backend)
- [Branch protection policy](./branch-protection-policy.md)
