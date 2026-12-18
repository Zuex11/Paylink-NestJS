# Quality analysis: performance, availability, modifiability

For the architecture chosen in ADR 0001 to 0003 (modular monolith, direct calls for money and events for side effects, one PostgreSQL database). Targets come from NFR-2, NFR-3 and NFR-4 in `docs/requirements.md`.

**Honesty note:** NFR-4 is measured (the ElectroCo v2 diff). NFR-2 (load) and NFR-3 (one biller down) have **not been measured yet**; below is the reasoning from the design and what would be measured. No numbers are claimed that we did not get.

## Performance (NFR-2: 100 payments per second for 1 minute, 0 server errors)

**What helps**
- A payment holds a database transaction only for short steps (create and hold; mark sent; apply the answer). The call to the biller happens **between** transactions, so no row lock or pooled connection is held while waiting up to 10 s for a biller.
- Node handles waiting on billers as non-blocking I/O, so slow billers occupy memory, not threads.
- Notifications and reconciliation flags are not on the payment's path (ADR 0002): they are queued in RabbitMQ.
- Balances are sums over indexed `ledger_entries` per wallet, and limit and velocity checks are indexed queries per sender.

**What limits it**
- Payments on the **same wallet** are serialized by its row lock (`SELECT ... FOR UPDATE`). That is the price of NFR-1 and is correct; 100 per second spread over many customers is not affected.
- One API process and one database connection pool. The first bottleneck under load is expected to be the pool during the hold transaction.
- The AquaCo mock answers in 2 to 4 s, so at 100 per second about 300 AquaCo requests are in flight at once.

**How to measure:** a k6 script against `docker compose up`: 100 requests per second for 60 s, split equally over ElectroCo, AquaCo and TopUpNet, then a query that every payment is in a valid state (E2).

## Availability (NFR-3: one biller down, the others unaffected)

**What helps**
- Each biller call goes through the `TimeoutGateway` decorator (10 s, from configuration). A down biller makes only **its own** payments wait and end `Unknown` with money held; nothing is refunded automatically (hard case rules).
- Other billers' payments do not wait for it: there is no shared queue or lock between billers.
- `Unknown` payments are re-queried after 1, 5 and 15 minutes, then left for reconciliation, so a biller outage does not lose money.
- RabbitMQ queues are durable and messages persistent: if the API restarts, unacknowledged notifications are delivered again (consumers are idempotent).

**What limits it**
- The monolith is a single point of failure: if the API process crashes, every module is down together (ADR 0001). The health check at `/health` shows it, but compose has **no restart policy yet** (`restart: unless-stopped` would bring the API back by itself).
- An event can be lost if the process dies between a commit and its publish (ADR 0002 known gap). Money is never affected; a notification can be.
- PostgreSQL is a single instance; it is the system's real single point of failure.

**How to measure:** stop the AquaCo container, send 50 ElectroCo and 50 TopUpNet payments, check 100% complete within 2 s each, and that AquaCo payments are `Unknown` with money held (E3).

## Modifiability (NFR-4: a biller change touches only Biller Integration and configuration)

**Measured.** The ElectroCo v2 change request (renamed fields, piasters, signed requests; branch `feat/electroco-v2`, rules ECV2-01 to ECV2-07) changed, outside tests and docs:

| File | Module |
|---|---|
| `api/src/billers/electroco.gateway.ts` | Biller Integration |
| `api/src/billers/biller-gateway.factory.ts` (one line: pass the secret) | Biller Integration |
| `mock-billers/src/app.js`, `mock-billers/src/server.js` | the mock biller (ElectroCo itself) |
| `docker-compose.yml`, `.env.example` | configuration |

**0 files** changed in Payments, Wallet, Fees, Notifications, Reconciliation or Fraud, and all their existing tests passed unchanged. One test outside the module was changed (the re-query test used ElectroCo's old URL; it now pays through `BillerGatewayFactory`, so it no longer depends on any biller's wire format).

**Why it worked:** the Adapter + Factory pair in Biller Integration means the rest of PayLink sees only `BillerGateway` and `Money`; amounts in piasters, field names and signatures never leave the adapter.

**Where modifiability is weaker:** the shared tables listed in ADR 0003 (`payments`, `user_accounts`, `wallets`) are touched by more than one module, so a column change there is not local.
