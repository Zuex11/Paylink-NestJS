# ADR 0003: Who owns which data - one database, tables owned by modules

| | |
|---|---|
| **Status** | Proposed (to be accepted by Mohammed Ahmed, architecture lead) |
| **Date** | 2026-12-18 |
| **Related** | ADR 0001, ADR 0002, `docs/design/er-diagram.puml`, NFR-1, NFR-5 |

## Context

PayLink has 20 tables. Money correctness (NFR-1) needs the wallet, its ledger entries and the payment's state to change in one transaction. Auditability (NFR-5) needs every money movement and admin action recorded. The brief asks for one relational database with 10 or more tables and migrations in the repository, and asks which module owns which data.

## Options

### A. One database, one schema, any module may read and write any table

- **+** No friction at all.
- **-** Every table becomes a shared contract; changing a column means finding every module that touches it. Ownership exists only in people's heads.

### B. One database, each table owned by one module (by convention and review)

- **+** Cross-module transactions still work (needed for NFR-1).
- **+** One migration history, one backup, one connection pool.
- **-** The database does not enforce ownership; a module can still query another module's table, and we must catch it in review.

### C. A schema (or a database) per module

- **+** Ownership enforced by permissions; a module physically cannot read another's tables.
- **-** A payment's hold (Wallet) and state change (Payments) could no longer share one transaction without two-phase commit or a saga, which brings back the hardest problem of ADR 0001 option C.
- **-** Reports that join payments, billers and settlement lines need an API or a copy of the data.

## Decision

**Option B.** One PostgreSQL database with TypeORM migrations in `api/src/database/migrations`; each table has one owning module, which should be the only one that writes it:

| Owner | Tables |
|---|---|
| Accounts | `user_accounts` (including the OTP hash and sign-in lockout), `verification_requests` |
| Wallet | `wallets`, `ledger_entries` (append-only: a trigger blocks UPDATE and DELETE), `top_ups` |
| Catalog | `billers`, `biller_services`, `input_fields` |
| Fees | `fee_rules`, `promotions` |
| Payments | `payments` (including the idempotency key), `payment_state_changes`, `refund_requests` (table only; refund requests, US-48, are not built) |
| Notifications | `notifications`, `message_templates` |
| Reconciliation | `settlement_files`, `settlement_lines`, `reconciliation_differences` |
| Settings | `business_settings`: limits, timeouts and retry delays; written by migrations, read by the modules that apply them |
| Audit (shared) | `audit_records`: every module **appends**, nobody updates |

Balances are never stored: a balance is the sum of the wallet's ledger entries per bucket (available, held, owed).

## Known exceptions (access across ownership)

Most access respects ownership. These places do not; each is listed so it is a decision, not an accident:

| Module | Touches | Read or write | Why we accept it | Cleaner alternative |
|---|---|---|---|---|
| Accounts | `wallets` | write (creates the customer's wallet at registration) | The account and its wallet must exist together; one transaction | `WalletService.open()` called by Accounts |
| Payments | `user_accounts` | read with a row lock | Locking the users in id order before the wallets prevents deadlocks between simultaneous payments; it must be in the same transaction | A `lockUsers()` method exported by Accounts |
| Payments | `user_accounts.payments_blocked_until` | write (velocity block, VEL rules) | The block must be set in the same transaction as the rejected attempt | A `blockPayments()` method exported by Accounts |
| Payments | `wallets` | write (creates a biller's payable wallet the first time it is paid) | Done inside the completion transaction, `ON CONFLICT DO NOTHING` | Create it when the biller is added (Catalog) or through Wallet |
| Fraud | `payments` | read (counts recent attempts for velocity) | One indexed query, inside the payment's transaction | A count method exported by Payments |
| Reconciliation | `payments`, `payment_state_changes`, `biller_services` | read | Comparing a day's settlement file needs a join over a day of payments; calling Payments one payment at a time would be slow | A read-only view or query service owned by Payments |

Reconciliation never writes payments itself: resolving an `Unknown` payment goes through `PaymentProcessor`, so the state rules and ledger effects stay in one place.

## Consequences

- **Easier:** NFR-1 holds through database transactions and row locks, not application code; one migration history.
- **Harder:** changing `payments`, `user_accounts` or `wallets` columns requires checking the modules in the exceptions table too. The integration tests in `api/test` run against a real PostgreSQL and catch a broken query.
- **Rule for new code:** a module writes only its own tables; any new cross-module read or write must be added to the table above in the same pull request, so the list stays honest.
