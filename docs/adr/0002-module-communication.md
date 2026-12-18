# ADR 0002: How modules communicate - direct calls for money, events for side effects

| | |
|---|---|
| **Status** | Proposed (to be accepted by Yomna Abbas, architecture lead in Phase 2) |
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
- **-** One more container that can be down or restart on its own, so the API must reconnect (it caused a CI failure: the API connected before RabbitMQ was listening).
- **-** At-least-once means duplicates: every consumer must be idempotent.

### D. A database outbox in front of B or C (events written to a table in the payment's transaction, then sent)

- **+** No event is lost between the commit and the publish, or while the broker is down.
- **-** One more table and a relay; it still needs a transport, and an event can be sent twice.

## Decision

- **Direct calls (A) for anything that decides a payment:** Payments calls Fees (quote), Catalog (service and limits), Wallet (hold, charge, refund) and Billers (`BillerGateway`) through their exported services, inside or around one transaction (ADR 0001).
- **Events (D in front of C) for side effects.** `DomainEvents` is our Observer. Publishers (`PaymentProcessor`, `TopUpNetCallbacks`, `TopUpsService`, `AccountsService`) call `record()` **inside their transaction**, so the event is saved in `outbox_events` together with the change or not at all. A rolled-back payment never notifies anyone. After the commit they call `flush()`, which wakes the relay.
- **The relay** sends the oldest waiting events first and marks them published. It also runs every second and at start-up, so an event left by a crash or a broker outage is sent later. It locks the rows it sends (`FOR UPDATE SKIP LOCKED`), so several API instances do not send the same event.
- **The transport** is chosen by configuration. With `RABBITMQ_URL`: durable topic exchange `paylink.events`, one durable queue per consumer, persistent messages, publisher confirms, ack after the handler, nack and requeue on failure. Without it: in-process delivery (most tests). Both sit behind the same outbox.
- **Consumers are idempotent, enforced by unique indexes:** one notification per event, reference and channel (NOT-05); one conflicting-callback flag per payment (CB-05).
- Subscribers: Notifications (queue `notifications`) and Reconciliation (queue `reconciliation`, only for conflicting callbacks; the settlement comparison uses no events).

We first chose C without D and accepted that a crash could lose an event. Reviewing that decision against the SPECs changed it: US-43 is a Must and NOT-05 says an event notifies exactly once, so a lost event breaks a requirement. The review also found that the RabbitMQ connection was never reopened after a drop.

## Consequences

- **Easier:** adding a listener (for example a future analytics module) changes no publisher. A broker outage never fails a payment or stops the API; events wait in the outbox.
- **Harder:** debugging spans a table and a queue; tests must wait for delivery (`DomainEvents.idle()`).
- **At least once, not exactly once:** a crash between sending an event and marking it sends it again. The unique indexes make that harmless inside PayLink. One case remains: if the API dies after the SMS provider accepted a message and before we saved that, the SMS is sent twice. Avoiding it needs a provider that accepts an idempotency key.
- **Order is not guaranteed.** One relay sends in the order events were saved, but several API workers run one each, and `SKIP LOCKED` lets a second one send later events while the first is still busy. (An earlier version of this ADR said the order was kept; a test with two relays showed it is not.) A redelivered message can arrive late too. No consumer depends on order: a payment has only one final result (`Completed` or `Refunded`), so "completed" and "failed" can never both be sent for it.
- **In-process delivery** has no redelivery after a handler fails; it is for tests and simple local runs only. Compose always uses RabbitMQ.
- **Late messages stay correct:** an event carries the customer's balance right after it, read in the same transaction (NOT-02). The other details are looked up when the message is sent.
- **Cleanup:** events sent more than 7 days ago are deleted every hour; waiting ones never. A partial index keeps the relay fast.
- **How it is tested:** `outbox.int-spec.ts` (rollback, crash, outage, two instances), `rabbitmq.transport.spec.ts` (reconnect, with a fake broker), `rabbitmq.int-spec.ts` (a real broker, CI only).
