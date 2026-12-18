# Quality analysis: performance, availability, modifiability

For the architecture chosen in ADR 0001 to 0003 (modular monolith, direct calls for money and events for side effects, one PostgreSQL database). Targets come from NFR-2, NFR-3 and NFR-4 in `docs/requirements.md`.

**Honesty note:** NFR-4 is measured (the ElectroCo v2 diff). NFR-2 (load) and NFR-3 (one biller down) have **not been measured yet**; below is the reasoning from the design and what would be measured. No numbers are claimed that we did not get.

## Performance (NFR-2: 100 payments per second for 1 minute, 0 server errors)

**What helps**
- A payment holds a database transaction only for short steps (create and hold; mark sent; apply the answer). The call to the biller happens **between** transactions, so no row lock or pooled connection is held while waiting up to 10 s for a biller.
- Node handles waiting on billers as non-blocking I/O, so slow billers occupy memory, not threads.
- Notifications and reconciliation flags are not on the payment's path (ADR 0002): they are queued in RabbitMQ.
- Balances are sums over indexed `ledger_entries` per wallet.
- Crediting PayLink's own wallets (fee income, biller payable) takes no wallet lock: a credit only adds an entry, so it needs no balance. With the lock, every payment with a fee would wait for the one fee income wallet. An earlier version of the code did this, and this analysis wrongly said that payments of different customers do not affect each other. An integration test now checks that two such credits do not wait.

**What limits it**
- Payments from the **same wallet** are serialized by its row lock (`SELECT ... FOR UPDATE`), and each one sums that wallet's ledger. That is the price of NFR-1. It matters for an agent with many payments, less for customers.
- One API process and one database connection pool. The first bottleneck under load is expected to be the pool during the hold transaction. Saving the event (ADR 0002) adds one insert to the completion transaction.
- The AquaCo mock answers in 2 to 4 s, so at 100 per second about 300 AquaCo requests are in flight at once.

**How to measure:** a k6 script against `docker compose up`: 100 requests per second for 60 s, split equally over ElectroCo, AquaCo and TopUpNet, then a query that every payment is in a valid state (E2).

## Availability (NFR-3: one biller down, the others unaffected)

**What helps**
- Each biller call goes through the `TimeoutGateway` decorator (10 s, from configuration). A down biller makes only **its own** payments wait and end `Unknown` with money held; nothing is refunded automatically (hard case rules).
- Other billers' payments do not wait for it: there is no shared queue or lock between billers.
- `Unknown` payments are re-queried after 1, 5 and 15 minutes, then left for reconciliation, so a biller outage does not lose money.
- Events are saved with the payment (outbox, ADR 0002), RabbitMQ queues are durable and messages persistent. If the API or RabbitMQ stops, events wait and are sent afterwards.
- RabbitMQ being down does not fail a payment or stop the API: the transport reconnects every 2 seconds.
- An inquiry or re-query that times out also cancels its HTTP request, so a hanging biller does not leave connections open. A payment request is not cancelled, because its late answer still counts; a biller that never answers holds that connection until Node's own HTTP timeout.
- Compose restarts a container that stops (`restart: unless-stopped`).

**What limits it**
- The monolith is a single point of failure: if the API process crashes, every module is down together (ADR 0001). Docker restarts it, and requests fail until it is back. Docker does not restart a container that runs but is unhealthy.
- Settlement files are not fetched automatically: support starts the comparison for a biller and a day (US-47).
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

**Where modifiability is weaker:** some tables (`payments`, `user_accounts`, `wallets`, `biller_services`) are read by more than one module, so a column change there is not local. ADR 0003 lists every such read, and a test in CI keeps the list complete.
