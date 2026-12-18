# ADR 0001: Architecture style - a modular monolith

| | |
|---|---|
| **Status** | Proposed (to be accepted by Yomna Abbas, architecture lead in Phase 2) |
| **Date** | 2026-12-18 |
| **Related** | ADR 0002 (communication), ADR 0003 (data ownership), NFR-1, NFR-4, `quality-analysis.md` |

## Context

PayLink moves money. A bill payment must hold the customer's money, write ledger entries, change the payment's state and record an audit line, and all of these must succeed or fail together (NFR-1: no double charge, no negative balance). At the same time the brief asks for clear modules (Accounts and Wallet, Biller Catalog, Payment Processing, Biller Integration, Fees and Commissions, Notifications, plus Fraud Checks and Reconciliation), each with its own package, tests and public interface, and it says a biller change must touch only Biller Integration (NFR-4).

Constraints: a team of 3 students, about 4 weeks for Phase 2, one laptop with no Docker for daily work, and a demo that must start with `docker compose up`.

## Options

### A. Layered monolith (controllers -> services -> repositories, no module boundaries)

- **+** The simplest to start; every NestJS tutorial looks like this.
- **-** Nothing stops Payments from reaching into ElectroCo's code or Fees' tables, so NFR-4 depends on discipline only.
- **-** The brief asks for modules with their own interface; a plain layered app does not show them.

### B. Modular monolith (one deployable, one database, modules with explicit boundaries)

- **+** A payment's hold, ledger entries and state change run in **one database transaction**, so NFR-1 is a property of PostgreSQL, not of our retry code.
- **+** Each module is a NestJS module that exports only its services; Biller Integration hides each biller behind the `BillerGateway` port (hexagonal style at the edge), which is why ElectroCo v2 changed one adapter.
- **+** One image, one process to debug, one place for logs.
- **-** The modules scale and fail together: a crash takes down everything.
- **-** Boundaries inside one process are easy to break, so they need a check (see ADR 0003).

### C. Microservices (a service and a database per module)

- **+** Independent deployment and scaling; a Notifications bug cannot crash Payments.
- **-** A payment would span Payments, Wallet and Fees services, so "hold, charge, credit the fee" needs a saga with compensating steps instead of one transaction. Getting that right for money is the hardest part of the whole system, and we would be doing it first.
- **-** Many more containers, network failures between our own services, and distributed tracing to debug; too much for 3 people in 4 weeks.

## Decision

**Option B, a modular monolith**, with hexagonal ports at the boundary that changes most (billers). Notifications and Reconciliation are evolved to receive events through a message broker (ADR 0002), which is the first step out of the monolith if it is ever needed.

## Consequences

- **Easier:** money correctness (one transaction), testing (integration tests run the real modules against a real PostgreSQL), the ElectroCo v2 change (one adapter, one line in the factory, configuration).
- **Harder:** scaling one hot module alone; isolating failures (mitigated for billers by the timeout decorator, see `quality-analysis.md`).
- **Accepted cost:** module boundaries are not enforced by the network. NestJS exports limit which services a module can use, but not which tables it can query, so `api/src/architecture.spec.ts` checks table access in CI (ADR 0003).
- **Way out:** because modules already talk through services and events, a module such as Notifications can later be moved to its own process; it already consumes from its own RabbitMQ queue. The tables it reads today (ADR 0003) would first have to become calls or copies.
