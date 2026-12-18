# Quality analysis: performance, availability, modifiability

For the architecture chosen in ADR 0001 to 0003 (modular monolith, direct calls for money and events for side effects, one PostgreSQL database). Targets come from NFR-2, NFR-3 and NFR-4 in `docs/requirements.md`.

**What is measured:** NFR-2 (load), NFR-3 (one biller down) and NFR-4 (the ElectroCo v2 diff) pass. NFR-2 and NFR-3 were measured on the deployment laptop. An earlier load test on a busy development laptop completed every payment, but the answers were slow (see below). `scripts/test-nfr.sh` runs both tests on a stack of its own; CI runs NFR-3 in full and a small load on every push. No numbers are claimed that we did not get.

## Performance (NFR-2: 100 payments per second for 1 minute, 0 server errors)

**What helps**
- A payment holds a database transaction only for short steps (create and hold; mark sent; apply the answer). The call to the biller happens **between** transactions, so no row lock or pooled connection is held while waiting up to 10 s for a biller.
- Node handles waiting on billers as non-blocking I/O, so slow billers occupy memory, not threads.
- Notifications and reconciliation flags are not on the payment's path (ADR 0002): they are queued in RabbitMQ.
- Balances are sums over indexed `ledger_entries` per wallet.
- Crediting PayLink's own wallets (fee income, biller payable) takes no wallet lock: a credit only adds an entry, so it needs no balance. With the lock, every payment with a fee would wait for the one fee income wallet. An earlier version of the code did this, and this analysis wrongly said that payments of different customers do not affect each other. An integration test now checks that two such credits do not wait.

**What limits it**
- Payments from the **same wallet** are serialized by its row lock (`SELECT ... FOR UPDATE`), and each one sums that wallet's ledger. That is the price of NFR-1. It matters for an agent with many payments, less for customers.
- CPU. One payment takes about 60 database queries, and building and reading them in Node costs more than PostgreSQL needs to run them.
- The request rate limit is counted by each worker, so with 4 workers one client gets up to 4 times `RATE_LIMIT`.
- The AquaCo mock answers in 2 to 4 s, so at 100 per second about 300 AquaCo requests are in flight at once.

**What the load test found.** We expected the database connections to be the first bottleneck. Measuring showed something else: PostgreSQL was mostly idle, and the single Node process used one CPU core completely. At 100 payments per second a queue grew, and answers took 13 s and more. Two changes followed:
- `API_WORKERS` runs several copies of the API behind one port (4 in Docker). This was possible without other changes, because money is guarded by row locks, and the schedulers and the outbox skip rows another copy has taken.
- The payment path went from 81 queries to 62, by not loading the same biller again and not reading a row before each update.

| 100 payments per second for 15 s, development laptop, other programs running | One process, 81 queries | 4 workers, 62 queries |
|---|---|---|
| Accepted / server errors | 1,500 / 0 | 1,500 / 0 |
| ElectroCo answers, median | 13.0 s | 0.9 s |
| ElectroCo answers, 95% within | 18.5 s | 2.0 s |
| All answered after | 36.9 s | 22.6 s |

In both runs every payment ended `Completed` and the money added up to the last piaster.

**The full minute, development laptop** (4 workers, while another program used more than a third of its CPU): 6,000 payments sent at 100 per second, 6,000 accepted, 0 server errors, all `Completed`, no negative balance, nothing left on hold. That is what NFR-2 asks for (E2). But the API did not keep up comfortably: the median ElectroCo answer took 4.9 s, and the last answer came 10 s after the last request. Our test is stricter than NFR-2: it also wants 95% of the ElectroCo answers within 2 s, so that a growing queue cannot pass, and by that rule this run **fails**. The load generator, the mock billers and the database shared the same CPU.

**The full minute, deployment laptop** (2026-12-18, commit `2b77dee`, Linux, 12 CPU threads, 4 workers, almost nothing else running): this run **passes**, also by our stricter rule.

| 100 payments per second for 60 s | Deployment laptop |
|---|---|
| Sent / accepted / server errors | 6,000 / 6,000 / 0 |
| ElectroCo answers | median 25 ms, 95% within 46 ms, slowest 205 ms |
| TopUpNet answers | median 18 ms, 95% within 34 ms, slowest 203 ms |
| AquaCo answers | median 6.0 s, 95% within 7.4 s, slowest 7.9 s |
| All answered after | 67.7 s |
| States afterwards | 6,000 `Completed` |

The money added up, with nothing left on hold. The AquaCo mock is slow on purpose, and the other billers' payments did not wait for it. The load generator, the mock billers and the database shared this CPU too. The two runs differ in the operating system and in what else was running, so they do not show which of the two made the first one slow.

**How it is measured:** `scripts/test-nfr.sh` sends requests at fixed times, whether the API keeps up or not, split equally over ElectroCo, AquaCo and TopUpNet. Then it checks the database: payments equal accepted requests, all states final, no negative balance, nothing on hold, and customers + bills + fees equal the money put in (E2). It is a small Node script instead of k6, so it needs nothing but Docker.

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
- The API container is a single point of failure: every module is down with it (ADR 0001). A worker that crashes is replaced while the others keep answering; only the requests it was handling fail, and trying again works. Docker restarts the container if it stops. Docker does not restart a container that runs but is unhealthy.
- A payment that is interrupted when the API stops is picked up again: one that was never sent is sent a minute later, one that was sent becomes `Unknown` and is re-queried, never sent twice. Until then its money is on hold.
- Settlement files are not fetched automatically: support starts the comparison for a biller and a day (US-47).
- PostgreSQL is a single instance; it is the system's real single point of failure.

**Measured** (`nfr-resilience.mjs`, development laptop, 2 workers; ElectroCo gets 10 payments per second, all while AquaCo's are still waiting):

| AquaCo | ElectroCo, 50 payments | AquaCo |
|---|---|---|
| takes no payments | 50 of 50 `Completed`, slowest 83 ms | 10 of 10 `Unknown`, 1,225.00 EGP on hold |
| down completely | 50 of 50 `Completed`, slowest 58 ms | the inquiry answers `BILLER_TIMEOUT`, no payment is created |
| back | | the re-query returned the money of all 10; none was lost |

On the deployment laptop (2026-12-18, commit `2b77dee`) the result was the same: 50 of 50 `Completed` in both cases, slowest 91 ms and 62 ms, and the money of all 10 AquaCo payments was returned.

The first version sent all 50 ElectroCo payments in the same instant. On CI's 2-core machine the slowest then took 2.5 s, which showed the size of the machine and not a dependency between billers, so they are now spread over 5 s. The 2-second limit did not change.

Preparing this test found two bugs, now fixed: an unreachable biller gave a server error instead of the message of US-21, and a payment interrupted by a stop of the API was never picked up again.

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
