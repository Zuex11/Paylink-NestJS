# Design pattern notes

Eight patterns, each used for a real problem in PayLink. For each: the problem, the code before, the prompt we gave the AI and what it answered, our critique of that answer (what was wrong, unnecessary or risky), and the final code. The critique uses the six verification checks: Correctness, Completeness, Consistency, Simplicity, Traceability, Testability.

**Where "before" comes from.** We asked for each pattern in the build prompt itself (the prompt-log rows named below), so for most patterns there is no older committed version. For those, "before" is the design without the pattern, the obvious first version that the pattern replaced. Two patterns do have real history in git: the Adapter (ElectroCo v1 to v2) and the Observer (in-process events to RabbitMQ).

## Pattern map

| Pattern | Problem it solves | Folder / files | Prompt-log row |
|---|---|---|---|
| State | Only 9 payment transitions are allowed | `api/src/payments/domain/payment-state.ts` | 36 |
| Strategy | 3 fee formulas, chosen from configuration | `api/src/fees/domain/fee-strategy.ts` | 35 |
| Adapter | 3 billers with different formats look the same to Payments | `api/src/billers/biller-gateway.ts`, `electroco.gateway.ts`, `aquaco.gateway.ts`, `topupnet.gateway.ts` | 41, 48 |
| Factory | Pick the adapter from `billers.integration_type` | `api/src/billers/biller-gateway.factory.ts` | 41 |
| Decorator | The same timeout for every biller | `api/src/billers/timeout.gateway.ts` | 41 |
| Command | Re-queries and callback deadlines due later | `api/src/payments/requery.scheduler.ts` | 42 |
| Observer | Notifications and Reconciliation react to payments without Payments knowing them | `api/src/shared/events/`, `api/src/notifications/`, `api/src/reconciliation/reconciliation.events.ts` | 43, 45 |
| Chain of Responsibility | Fraud checks in a fixed order, the first failure decides | `api/src/fraud/fraud-checks.ts` | 46 |

---

## 1. State: payment life cycle

**Problem.** A payment may move only along the 9 transitions of PAY-01 (for example `Unknown -> Refunded` is forbidden: an Unknown payment is never refunded automatically). The rule is checked in many places: creation, the biller's answer, re-queries, callbacks and reconciliation.

**Before (design without the pattern).** A status string and checks spread over the services:

```ts
if (payment.state === 'SentToBiller' || payment.state === 'Unknown') {
  payment.state = 'Completed';
} // ...and a similar if in each of the 5 places that move a payment
```

Every new place that moves a payment needs its own correct `if`; one forgotten case lets a forbidden move through.

**Prompt and answer (row 36).** The prompt asked for the State pattern "for its when-to-use reason: what a payment may do next depends on its state", one class per state, anything not allowed throws `INVALID_STATE_TRANSITION`, no `switch` on the state in the service. The AI wrote an abstract `PaymentState` whose methods all refuse by default, and one small class per state that overrides only its allowed moves.

**Critique.**
- **Simplicity (unnecessary weight):** the state classes hold no behaviour except "which move is allowed". The money effects (hold, charge, refund) live in `PaymentProcessor`, not in the states. A transition table (`Record<state, allowed moves>`) would enforce the same 9 rules in about 15 lines instead of 160. We kept the classes because the brief asks for the pattern and because a forbidden move cannot be expressed at all (there is no `refund()` on `Unknown`), but it is a fair point against it.
- **Testability:** good. A unit test runs every state against every move (8 x 7) and checks that exactly the 9 allowed ones succeed.
- **Consistency:** the AI's first answer also invented the error code `BILLER_NOT_AVAILABLE`; the SPEC says `BILLER_UNAVAILABLE` and `BILLER_NOT_FOUND`. Corrected.

**Final code** (`payment-state.ts`, shortened):

```ts
export abstract class PaymentState {
  complete(): PaymentState { return this.refuse('complete'); }
  refund(): PaymentState { return this.refuse('refund'); }
  // ...hold, reject, send, fail, timeOut: all refuse by default
}
/** PAY-06: leaves only on a biller answer; never refunded directly. */
class Unknown extends PaymentState {
  readonly name = 'Unknown';
  complete(): PaymentState { return new Completed(); }
  fail(): PaymentState { return new Failed(); }
}
```

---

## 2. Strategy: fees

**Problem.** Three fee formulas (fixed 2.50; 1.5% with a minimum of 1.00; 2.00 up to 200, 4.00 above), and which one applies comes from configuration (`fee_rules.rule_type`), not from code.

**Before (design without the pattern).**

```ts
if (category === 'ELECTRICITY' || category === 'WATER') fee = Money.of('2.50');
else if (category === 'MOBILE') fee = max(amount.multiply('0.015'), Money.of('1.00'));
else if (category === 'INTERNET') fee = amount.lessThanOrEqual(Money.of('200.00')) ? ... : ...;
```

The values are hard-coded (against the brief), and a new fee type means editing this function.

**Prompt and answer (row 35).** Strategy "for its when-to-use reason: three interchangeable ways to compute a fee, chosen at run time from `fee_rules.rule_type`, and adding a fee type must not change the calling code". The AI wrote `FeeStrategy` with `FixedFee`, `PercentageFee`, `TieredFee` and a `strategyFor(rule)` function.

**Critique.**
- **Correctness of the AI's claim:** the code comment says adding a fee type "means adding one class here and one case in strategyFor". That is not all: `fee_rules` has a `CHECK (rule_type IN ('FIXED', 'PERCENTAGE', 'TIERED'))` constraint and one nullable column per strategy's values, so a new type also needs a migration. The calling code (Payments) does stay unchanged, which is the part that matters.
- **Simplicity:** `strategyFor` is still a `switch`; the pattern moved the switch to one place at the edge rather than removing it. That is the normal, acceptable cost.
- **Simplicity (good):** the AI did not add a separate Factory class for one switch.

**Final code** (`fee-strategy.ts`, shortened):

```ts
export interface FeeStrategy { feeFor(amount: Money): Money; }

export class PercentageFee implements FeeStrategy {
  constructor(private readonly rate: string, private readonly minimum: Money) {}
  feeFor(amount: Money): Money {
    const fee = amount.multiply(this.rate);
    return fee.lessThan(this.minimum) ? this.minimum : fee;
  }
}
```

---

## 3. Adapter: billers

**Problem.** ElectroCo speaks JSON, AquaCo XML (and is slow), TopUpNet answers later by callback. Payments must treat them the same, and a biller change must touch only Biller Integration (NFR-4).

**Before (real history: ElectroCo v1 to v2).** The pattern proved itself on the change request. The v1 adapter (before):

```ts
body: JSON.stringify({ reference: req.reference, meterNumber: req.account,
                       amount: req.amount.toString() }),       // pounds
```

**Prompt and answer (rows 41 and 48).** Row 41 asked for "one `BillerGateway` interface (inquire, pay, status) and one adapter per biller". Row 48 asked to apply ElectroCo v2 (renamed fields, piasters, signed requests) changing only the ElectroCo integration. The AI rewrote only `electroco.gateway.ts` and one line of the factory.

**Critique.**
- **Correctness:** while building the adapters, an AI edit of multi-line imports broke the adapter files and left duplicate imports, which had to be fixed by hand. In the v2 work, the AI's first version of one unit test read the recorded requests before they were made, so it failed against correct code; the test was fixed, not the adapter.
- **Completeness (assumption to watch):** the AI decided that a gateway uses the **first** input field as the account. True for all three billers today, but a biller with two fields (for example account plus region) would break it silently.
- **Traceability:** good. The v2 diff touched no file outside Biller Integration, the mock and configuration (see `docs/adr/quality-analysis.md`).

**Final code** (`electroco.gateway.ts`, v2, shortened):

```ts
body: JSON.stringify({ client_ref: req.reference, meter_id: req.account,
                       amount_piasters: toPiasters(req.amount) }),   // "35000"
// every request also carries x-electroco-timestamp and x-electroco-signature
```

---

## 4. Factory: choosing the adapter

**Problem.** Which adapter to use is stored per biller (`billers.integration_type`); Payments must not `new` a concrete adapter, or every new biller would change Payments.

**Before (design without the pattern).**

```ts
const gateway = biller.name === 'ElectroCo' ? new ElectroCoGateway(url)
              : biller.name === 'AquaCo' ? new AquaCoGateway(url) : ...;  // inside Payments
```

**Prompt and answer (row 41).** "Factory: the adapter chosen from `billers.integration_type`, so a new biller touches only Biller Integration". The AI wrote `BillerGatewayFactory.create(type, timeoutMs)`: a map from integration type to a constructor, and every adapter wrapped in the timeout decorator.

**Critique.**
- **Simplicity (good):** a map, not a class hierarchy of factories.
- **Consistency:** the factory reads `MOCK_BILLERS_URL`, `PUBLIC_URL` and `ELECTROCO_SECRET` from the environment on every call. Simple, but configuration is read in several places instead of once; a missing secret only shows up at the first ElectroCo inquiry or payment, not at start-up.
- **Traceability:** the factory is the only place that knows the concrete adapter classes, which is exactly what made the ElectroCo v2 change local.

**Final code** (`biller-gateway.factory.ts`, shortened):

```ts
const adapters: Record<string, () => BillerGateway> = {
  REST_JSON: () => new ElectroCoGateway(base, process.env.ELECTROCO_SECRET ?? ''),
  SOAP_XML: () => new AquaCoGateway(base),
  ASYNC_CALLBACK: () => new TopUpNetGateway(base, callbackUrl),
};
return new TimeoutGateway(make(), timeoutMs);
```

---

## 5. Decorator: the biller timeout

**Problem.** Every biller call must give up after 10 s (PAY-05): an inquiry fails with `BILLER_TIMEOUT`, a payment becomes `Unknown`, a re-query counts as "no answer". Writing that in each adapter would repeat it three times and a new biller could forget it.

**Before (design without the pattern).** A timer inside each adapter's `pay`, `inquire` and `status`, nine copies of the same code.

**Prompt and answer (row 41).** "Decorator: a timeout wrapper around any gateway, the timeout read when the payment is sent (PAY-07), and a late answer still resolves the payment." The AI wrote `TimeoutGateway`, which implements `BillerGateway`, wraps another one, and races each call against a timer; for a payment it hands back the still-running call as `late`, so a late answer can still complete or refund it.

**Critique.**
- **Correctness (risk):** the timer stopped the **waiting**, not the **request**. In the first version, after 10 s the HTTP call to the biller kept running, because the adapters passed no `AbortSignal` to `fetch`. For a payment that is wanted (the late answer resolves it), but for an inquiry the late result was thrown away and the connection stayed open. **Fixed:** inquiries and re-queries now get an `AbortSignal` and are cancelled at the timeout; `timeout.gateway.spec.ts` checks it against a server that never answers.
- **Correctness (good):** the late-answer handling in `PaymentProcessor.apply` has a `.catch`, so a late failure is logged, not an unhandled rejection that would crash Node.
- **Simplicity (good):** adapters contain no timeout code at all.

**Final code** (`timeout.gateway.ts`, shortened):

```ts
export class TimeoutGateway implements BillerGateway {
  constructor(private readonly inner: BillerGateway, private readonly timeoutMs: number) {}
  async pay(req) {  // reference, account, amount
    const call = this.inner.pay(req);
    const result = await race(call, this.timeoutMs);
    return result.timedOut ? { kind: 'timeout', late: call } : result.value;
  }
}
```

---

## 6. Command: re-queries and callback deadlines

**Problem.** Work is due later: re-query an `Unknown` payment after 1, 5 and 15 minutes; mark a TopUpNet payment `Unknown` if no callback arrives in 30 minutes. A scheduler must run whatever is due without knowing the details of each job.

**Before (design without the pattern).** The scheduler loop itself decides what to do:

```ts
for (const p of due) {
  if (p.state === 'SentToBiller') await processor.toUnknown(p.id, now);
  else { /* 30 lines of re-query logic inline */ }
}
```

**Prompt and answer (row 42).** "Command: re-queries are requests to queue and run later, so each due check becomes a command object (`RequeryCommand`, `CallbackDeadlineCommand`) run by a scheduler." The AI wrote a `ScheduledCommand` interface with `execute()`, the two command classes, and `RequeryScheduler.runDue(now)`, which claims due payments with `FOR UPDATE SKIP LOCKED`, builds a command for each and runs it.

**Critique.**
- **Simplicity (unnecessary?):** the classic reasons for Command are queuing, logging or undoing commands. Here the commands are created and executed in the same loop and then dropped; the real "queue" is the due times stored on the payments table. So the pattern gives us mainly a tidy separation (the scheduler knows "when", the command knows "what") and two classes that are easy to test. Two plain functions would do the same; the pattern is the weakest-justified of the eight.
- **Completeness (good):** the AI read PAY-07 #30 and saw that the table could not keep a per-payment schedule, so it added `requery_delays_minutes` and `unknown_at` before writing code.
- **Correctness (good):** a command that fails because a callback already resolved the payment (`INVALID_STATE_TRANSITION`) is logged and the loop continues.

**Final code** (`requery.scheduler.ts`, shortened):

```ts
interface ScheduledCommand { execute(): Promise<void>; }

const commands = (await this.claimDue(now)).map((p) =>
  p.state === 'SentToBiller'
    ? new CallbackDeadlineCommand(this.processor, p.id, now)
    : new RequeryCommand(this.dataSource, this.processor, this.gateways, p.id));
for (const command of commands) await command.execute();
```

---

## 7. Observer: events for Notifications and Reconciliation

**Problem.** When a payment completes or fails, customers are notified and reconciliation may need a flag. Payments must not know these modules, and a failing notification must never delay or reverse a payment (NOT-03).

**Before (real history: in-process Observer, commit `855f5f5`).**

```ts
publish(event: DomainEvent): void {
  for (const listener of this.listeners) {
    try { listener.on(event); } catch (error) { this.logger.error(...); }
  }
}
```

Listeners lived in memory; a restart lost undelivered events.

**Prompt and answer (rows 43 and 45).** Row 43 asked for the Observer: "payments, top-ups and verification publish events after commit and Notifications subscribes". Row 45 asked to "put RabbitMQ behind the existing event bus" without changing publishers. The AI kept the bus interface and added a transport chosen by configuration (in-process or RabbitMQ), with one durable queue per consumer and acknowledgement after the handler.

**Critique.**
- **Correctness:** the AI's first `idle()` (used by tests to wait for delivery) returned before delivery had even started, because publishing happened one tick later; a unit test caught it, fixed by tracking publishes in flight. The first commit message also claimed CI had tested RabbitMQ when nothing had been pushed; corrected before pushing.
- **Correctness (risk, fixed):** events were published after the commit, so a crash in between lost the event (a payment with no SMS), which breaks NOT-05. The AI also never reopened a dropped RabbitMQ connection, and without an `error` listener a drop would have ended the API. Events are now saved in an outbox table inside the payment's transaction, and the transport reconnects (ADR 0002).
- **Consistency:** a CI run with RabbitMQ failed: the API connected before RabbitMQ accepted connections. Fixed with a stricter health check and a connection retry.

**Final code** (`domain-events.ts`, shortened):

```ts
/** Saves the event in the caller's transaction. Call flush() after the commit. */
async record(em: EntityManager, event: DomainEvent): Promise<void> {
  const id = event.id ?? randomUUID();
  await em.insert(OutboxEventEntity, { id, type: event.type, payload: { ...event, id } });
}
// flush() wakes the relay: it sends the waiting rows through the transport, then marks them
```

---

## 8. Chain of Responsibility: fraud checks

**Problem.** Before a payment: is the account blocked by support? Is it in a 10-minute velocity block? Is this one payment too many in 60 seconds? The order is part of the rule (VEL-01), the first failure decides, and top-ups use only the first two checks.

**Before (design without the pattern).** One method with three `if`s, copied into payments and top-ups with the third removed.

**Prompt and answer (row 46).** "Chain of Responsibility: several checks look at one request in a fixed order and the first that fails decides, so support block -> temporary block -> velocity, each a small class passing the request on; payments use the whole chain, top-ups the first two links." The AI wrote an abstract `FraudCheck` with a `then(next)` method to link checks, three check classes, and `paymentChecks()` / `topUpChecks()`.

**Critique.**
- **Correctness (risk found while writing these notes, fixed):** the method that links two checks was named `then`. In JavaScript any object with a `then` method is treated as a promise ("thenable"). If a `FraudCheck` was ever returned from an `async` function or passed to `await`, JavaScript calls `check.then(resolve, reject)`, which just stores `resolve` as the next link, and the `await` never finishes. We checked it: an `async` function returning such an object hangs. The chain was only used synchronously (`paymentChecks().check(...)`), so nothing hung, but it was a trap for the next developer. Renamed to `setNext`, with a test that awaits a chain.
- **Consistency:** two links **throw** (blocked accounts: no payment is created) and one **returns** a rejection (velocity: a `Rejected` payment is created, VEL-04). The SPEC needs both outcomes, but a new link's author must know which style to use; the base class does not say.
- **Correctness (SPEC):** the AI's velocity SPEC row #4 first gave 25.00 for "3 payments held" although 3 x 12.50 = 37.50; corrected to 40.00 before any test was written.

**Final code** (`fraud-checks.ts`, shortened):

```ts
export abstract class FraudCheck {
  private next?: FraudCheck;
  setNext(next: FraudCheck): FraudCheck { this.next = next; return next; }   // not then(): see critique
  check(ctx: FraudContext): Promise<VelocityRejection | null> {
    return this.next ? this.next.check(ctx) : Promise.resolve(null);
  }
}
export function paymentChecks(): FraudCheck {
  const first = new SupportBlockCheck();
  first.setNext(new TemporaryBlockCheck()).setNext(new VelocityCheck());
  return first;
}
```
