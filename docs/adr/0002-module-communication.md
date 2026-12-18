# ADR 0002: How modules communicate - direct calls for money, events for side effects

| | |
|---|---|
| **Status** | Proposed (to be accepted by Mohammed Ahmed, architecture lead) |
| **Date** | 2026-12-18 |
| **Related** | ADR 0001, ADR 0003, NOT-03, NOT-05, CB-05, brief section 3 item 4 (event-driven evolution) |

## Context

Some work must happen **inside** a payment and decide its outcome: the fee quote, the limits, the hold, the state change. Other work happens **because of** a payment and must never block or reverse it: notifications (C5: "a failed notification never blocks or reverses a payment") and flagging conflicting callbacks for reconciliation (CB-05). The brief asks us to evolve Notifications and Reconciliation to be event-driven through a broker or event bus, running in docker compose.

## Options

### A. Direct calls everywhere

Payments calls `NotificationsService.send()` and `ReconciliationService.flag()` itself.

- **+** Simple; one stack trace.
- **-** A slow SMS provider makes the payment slow; an exception in Notifications can roll back a payment that the biller already accepted.
- **-** Payments must know every module that cares about a payment; adding one more listener changes Payments.

### B. In-process events only (Observer)

Payments publishes `PAYMENT_COMPLETED`; listeners in the same process react.

- **+** Payments no longer knows its listeners; a failing listener does not touch the payment.
- **-** Events live in memory: if the process restarts, undelivered events are gone, and a listener cannot be moved to another process later.

### C. A message broker (RabbitMQ) behind the same event interface

- **+** Durable queues and persistent messages survive a restart of the API; each consumer has its own queue, so a slow consumer does not slow others.
- **+** At-least-once delivery with acknowledgements after the handler finishes.
- **-** One more container to run and to health-check (it caused our first CI failure: the API connected before RabbitMQ was listening).
- **-** At-least-once means duplicates: every consumer must be idempotent.

### D. A database outbox (events written to a table in the payment's transaction, sent by a poller)

- **+** No event can be lost between the commit and the publish.
- **-** More code (outbox table, poller, cleanup) and polling delay; still needs a transport.

## Decision

- **Direct calls (A) for anything that decides a payment:** Payments calls Fees (quote), Catalog (service and limits), Wallet (hold, charge, refund) and Billers (`BillerGateway`) through their exported services, inside or around one transaction (ADR 0001).
- **Events (B, then C) for side effects:** `DomainEvents` is our Observer. Publishers (`PaymentProcessor`, `TopUpNetCallbacks`, `TopUpsService`, `AccountsService`) call `publish()` **after the transaction commits**, so a rolled-back payment never notifies anyone. Subscribers are Notifications (queue `notifications`) and Reconciliation (queue `reconciliation`).
- The transport is chosen by configuration: with `RABBITMQ_URL` set, events go through RabbitMQ (durable topic exchange `paylink.events`, one durable queue per consumer, persistent messages, ack after the handler, nack and requeue on failure); without it, in-process delivery is used (unit and most integration tests).
- Consumers are idempotent: Notifications deduplicates by event type and payment reference (NOT-05); the reconciliation flag for a conflicting callback is written once per payment.
- **Not chosen now: the outbox (D).** See consequences.

## Consequences

- **Easier:** adding a listener (for example a future analytics module) changes no publisher; Notifications and Reconciliation are ready to move to their own process because they already read from their own queues.
- **Harder:** debugging spans a queue; tests must wait for delivery (`DomainEvents.idle()` in tests).
- **Known gap, accepted for Phase 2:** an event is published after commit, so if the API process dies **between** the commit and the publish, that event is lost (for example, a completed payment with no SMS). The payment itself is safe and correct. The fix is the outbox (option D); it is the first item to do if notifications become a requirement we must guarantee.
- **Operational:** RabbitMQ must be healthy before the API connects; compose uses `rabbitmq-diagnostics check_port_connectivity`, and the transport retries the connection (`RABBITMQ_CONNECT_ATTEMPTS`).
