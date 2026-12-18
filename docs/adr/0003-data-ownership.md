# ADR 0003: Who owns which data - one database, tables owned by modules

| | |
|---|---|
| **Status** | Proposed (to be accepted by Yomna Abbas, architecture lead in Phase 2) |
| **Date** | 2026-12-18 |
| **Related** | ADR 0001, ADR 0002, `docs/design/er-diagram.puml`, NFR-1, NFR-5 |

## Context

PayLink has 21 tables. Money correctness (NFR-1) needs the wallet, its ledger entries and the payment's state to change in one transaction. Auditability (NFR-5) needs every money movement and admin action recorded. The brief asks for one relational database with 10 or more tables and migrations in the repository, and asks which module owns which data.

## Options

### A. One database, one schema, any module may read and write any table

- **+** No friction at all.
- **-** Every table becomes a shared contract; changing a column means finding every module that touches it. Ownership exists only in people's heads.

### B. One database, each table owned by one module (by convention and review)

- **+** Cross-module transactions still work (needed for NFR-1).
- **+** One migration history, one backup, one connection pool.
- **-** The database does not enforce ownership; a module can still query another module's table, so something else must check it.

### C. A schema (or a database) per module

- **+** Ownership enforced by permissions; a module physically cannot read another's tables.
- **-** A payment's hold (Wallet) and state change (Payments) could no longer share one transaction without two-phase commit or a saga, which brings back the hardest problem of ADR 0001 option C.
- **-** Reports that join payments, billers and settlement lines need an API or a copy of the data.

## Decision

**Option B.** One PostgreSQL database with TypeORM migrations in `api/src/database/migrations`; each table has one owning module, and only that module writes it. `api/src/architecture.spec.ts` checks this in CI:

| Owner | Tables |
|---|---|
| Accounts and Wallet (one module in the brief, two folders) | `user_accounts` (including the OTP hash and sign-in lockout), `verification_requests`, `wallets`, `ledger_entries` (append-only: a trigger blocks UPDATE and DELETE), `top_ups` |
| Catalog | `billers`, `biller_services`, `input_fields` |
| Fees | `fee_rules`, `promotions` |
| Payments | `payments` (including the idempotency key), `payment_state_changes`, `refund_requests` (table only; refund requests, US-48, are not built) |
| Notifications | `notifications`, `message_templates` |
| Reconciliation | `settlement_files`, `settlement_lines`, `reconciliation_differences` |
| Settings | `business_settings`: limits, timeouts and retry delays; written by migrations, read by the modules that apply them |
| Audit (shared) | `audit_records`: every module **appends**, nobody updates (a trigger refuses it) |
| Events (shared) | `outbox_events`: written only through `DomainEvents` (ADR 0002) |

Balances are never stored: a balance is the sum of the wallet's ledger entries per bucket (available, held, owed).

## Writes go through the owner

When a module needs another module's data changed in its own transaction, it calls a method of the owner and passes the transaction:

| Caller | Method | What it does |
|---|---|---|
| Payments | `AccountAccess.lock()` (Accounts) | Locks the accounts in id order, before the wallets, so two payments cannot deadlock |
| Payments | `AccountAccess.blockPayments()` (Accounts) | Sets the 10-minute velocity block together with the rejected payment |
| Payments | `WalletService.hold()`, `charge()`, `release()`, `credit()` | Every balance change |
| Payments | `WalletService.billerWallet()` | Opens the biller's payable wallet the first time it is paid |
| Reconciliation | `PaymentProcessor.complete()`, `failAndRefund()` (Payments) | Resolves an `Unknown` payment, with the same state rules and ledger effects |

An earlier version of this ADR accepted direct writes to `wallets` and `user_accounts` as exceptions. They were replaced by these methods.

## Reads across ownership

These reads are accepted. The list is complete: the test fails if a module reads a table that is not on it. (`business_settings` is configuration and may be read by all.)

| Module | Reads | Why we accept it | Cleaner alternative |
|---|---|---|---|
| Payments | `user_accounts`, `wallets`, `ledger_entries`, `biller_services`, `billers`, `notifications` | Finds the payer's wallet and the biller's type; the history shows one line per payment with its biller (US-04); support sees a payment's ledger entries and notifications (US-41) | Query methods exported by Accounts, Wallet, Catalog and Notifications |
| Fraud | `payments` | Counts recent attempts for velocity, one indexed query inside the payment's transaction | A count method exported by Payments |
| Fees | `billers` | Needs the biller's category to pick the fee rule | The caller passes the category |
| Notifications | `user_accounts`, `wallets`, `top_ups`, `payments`, `biller_services` (with `billers`) | Events carry ids and the balance after the event; the rest of the text is built from the current rows | Events that carry all the data, at the cost of larger events and a versioned format |
| Reconciliation | `payments`, `payment_state_changes`, `billers`, `biller_services` | A day's comparison joins all of that day's payments | A read-only view owned by Payments |

## Consequences

- **Easier:** NFR-1 holds through database transactions and row locks, not application code; one migration history.
- **Harder:** a column change in `payments`, `user_accounts`, `wallets` or `biller_services` is not local: the modules in the table above must be checked too. The integration tests run against a real PostgreSQL and catch a broken query.
- **Rule for new code:** a new cross-module read is added to the test and to this table in the same pull request. A cross-module write is never allowed.
- **Limit of the check:** it reads the source for entity calls and SQL. It does not see a write made by saving an already loaded entity (`em.save(payment)`) or a table reached only through a relation.
