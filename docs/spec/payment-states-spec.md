# SPEC: Payment states and biller outcomes (v0.2, draft)

Testable rules for the **payment life cycle** in Payment Processing: which state changes are allowed, what happens to the money at each step, and what happens when a biller confirms, refuses or does not answer. Every payment-state test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | Hard cases 2 and 3 (brief section 2.7); payment states (brief section 2.5, `docs/design/payment-state.puml`); US-22 (pay a bill), US-25 (insufficient funds), US-28 (allowed transitions), US-29 (biller refuses), US-30 (timeout and retries), US-31 (resolving Unknown), US-40 (agent pays), US-43 (failure notification); team decisions B7 (TopUpNet callback wait), C1 (refund of a completed payment), C5 (notifications never block a payment), E3 (resilience) in `docs/requirements.md`; open questions 1 to 3 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** every state change of one payment, the wallet and ledger effect of each change, the biller's three possible outcomes (confirms, refuses, no answer), the timeout and the re-queries of an `Unknown` payment.
- **Out:** *why* a payment is `Rejected` (limits: `limits-spec.md`; velocity and blocked accounts: the velocity SPEC; only the effect of the rejection is here), repeated requests (`idempotency-spec.md`), two payments racing for one balance (hard case 4, wallet concurrency SPEC), duplicate TopUpNet callbacks (hard case 6), settlement files and differences (hard case 7, reconciliation SPEC), delivering notifications (notifications SPEC), refund requests for **completed** payments (C1, US-48), fee and commission amounts (`fees-spec.md`).
- **Input domain:** a payment in one of the 8 states `Initiated`, `FundsHeld`, `SentToBiller`, `Completed`, `Rejected`, `Failed`, `Unknown`, `Refunded`; a biller answer (confirmed, refused with a code, or none); the time since the payment was sent. Amounts in EGP with 2 decimals.
- **Configuration:** the biller timeout (10 seconds for live billers), the TopUpNet callback wait (30 minutes) and the re-query times (1, 5 and 15 minutes after the payment became `Unknown`) are **current configuration values**; tests read them from configuration.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| PAY-01 | A payment changes state **only** along these 9 transitions: `Initiated`->`FundsHeld`, `Initiated`->`Rejected`, `FundsHeld`->`SentToBiller`, `SentToBiller`->`Completed`, `SentToBiller`->`Failed`, `SentToBiller`->`Unknown`, `Unknown`->`Completed`, `Unknown`->`Failed`, `Failed`->`Refunded`. Any other change is refused with `INVALID_STATE_TRANSITION` and the state does not change. `Completed`, `Rejected` and `Refunded` are final. | `SentToBiller`->`Failed` is allowed, `SentToBiller`->`Refunded` is refused (it must become `Failed` first) | `Completed`->`Refunded` -> `INVALID_STATE_TRANSITION`, stays `Completed` | an approved refund request for a completed payment (C1) does not change the payment: it stays `Completed` |
| PAY-02 | When the checks pass and the available balance covers the total, the payment moves `Initiated`->`FundsHeld`: the total moves from available to held, with ledger entries. When a check fails or the funds are short, it moves `Initiated`->`Rejected` with the reason code: nothing is held and **no ledger entry** is created. When the payment moves to `SentToBiller`, it carries a reference no other payment has. | available equal to the total is enough: available 352.50, total 352.50 -> `FundsHeld`; available 352.49 -> `Rejected` | available 1,000.00, total 352.50 -> `FundsHeld`, available 647.50, held 352.50 | available 100.00, total 352.50 -> `Rejected`, `INSUFFICIENT_FUNDS`, available 100.00, held 0.00, no ledger entry |
| PAY-03 | When the biller confirms (`SentToBiller` or `Unknown` -> `Completed`): the hold becomes a final charge (held goes down by the total, available does not change), the fee is credited to PayLink's fee income, and the bill amount is recorded as owed to the biller. For an agent payment, the agent is credited the commission (40% of the fee) **only now**. The customer sees "Payment successful" with the reference. | the commission is credited on `Completed` and never before | 352.50 ElectroCo payment confirmed -> held 0.00, available 647.50, fee income +2.50, owed to ElectroCo 350.00 | agent pays Sara's 350.00 electricity bill from a float of 1,000.00 -> on `Completed`, float 647.50, agent commission +1.00 |
| PAY-04 | When the biller refuses, the payment becomes `Failed` with a reason mapped from the biller's error code, then **at once** `Refunded`: the hold goes back to available (ledger: +total available, -total held), no fee income and no commission are recorded, and a "payment failed" notification with the reason is requested. An error code PayLink does not know gives the reason "Biller refused the payment (code X)" and is logged. A notification that fails never changes the payment (C5). | known code -> mapped reason; unknown code -> generic reason with the code; both end `Refunded` | 122.50 AquaCo payment (available 877.50, held 122.50), AquaCo refuses with a known code -> `Failed` with the mapped reason, then `Refunded`, available 1,000.00, held 0.00 | AquaCo refuses with code `E999`, which PayLink does not know -> reason "Biller refused the payment (code E999)", code logged, `Refunded` |
| PAY-05 | When the biller gives no answer within the timeout (10 seconds for live billers, 30 minutes for the TopUpNet callback), the payment becomes `Unknown`: the money **stays held** and the customer sees "Your payment is being processed." PayLink then re-queries the biller 1, 5 and 15 minutes after the payment became `Unknown`. "Paid" -> PAY-03; "refused" or "no such payment" -> PAY-04; no answer after the third re-query -> it stays `Unknown` and waits for the settlement file. A **late answer** to the original call (after the timeout) is handled like a re-query answer, and the remaining re-queries are cancelled. | an answer before the timeout ends normally; no answer at the timeout -> `Unknown`; exactly 3 re-queries, never a 4th | ElectroCo answers after 12 seconds -> `Unknown` at 10 seconds, held 352.50, "Your payment is being processed." | `Unknown` at 10:00; the re-query at 10:01 returns "paid" -> `Completed` |
| PAY-06 | An `Unknown` payment is **never refunded automatically**, however much time passes. It leaves `Unknown` only on a biller answer (a late answer, a re-query, a callback or the settlement file): confirmed -> `Completed`; refused or "no such payment" -> `Failed` -> `Refunded`. No support or admin action can resolve it by hand. | 3 unanswered re-queries, or 30 days with no answer -> still `Unknown`, money still held | `Unknown` with 3 unanswered re-queries -> stays `Unknown`, held 352.50 | code or a support action tries `Unknown`->`Refunded` -> `INVALID_STATE_TRANSITION` |
| PAY-07 | A payment keeps the timeout and re-query schedule that were in configuration when it was **sent to the biller**. A change in configuration applies only to payments sent after the change, with no restart. | sent before the change -> old values; sent after -> new values | payment sent 10:00:00 with a 10-second timeout; the timeout is changed to 15 seconds at 10:00:05; no answer -> `Unknown` at 10:00:10 | the next payment, sent at 10:01:00 -> uses 15 seconds |

**Why PAY-06 matters:** a timeout only means PayLink did not hear back; the biller may still have received and applied the payment. The tempting shortcut is "no answer for a while, so refund". If the biller did apply it, the customer gets the bill paid **and** the money back, and PayLink loses the bill amount. That is why the brief makes `Unknown` wait for a real answer, and why test #13 waits a simulated 30 days and expects nothing to change.

## Open questions

1. **A late answer to the original call:** in hard case 2, ElectroCo answers after 12 seconds, but the payment became `Unknown` at 10 seconds. What happens to that answer? **Decided by Mohammed Ahmed, 2026-12-12: treat it like a re-query answer and cancel the remaining re-queries.** Now part of PAY-05.
2. **Changing the timeout or re-query times:** does a change affect payments already `SentToBiller` or `Unknown`? **Decided by Mohammed Ahmed, 2026-12-12: no; a payment keeps the values it was sent with, the same idea as FEE-06 and LIM-09.** Now PAY-07.
3. **Manual resolution by support:** can a support employee move an `Unknown` payment to `Failed` after a phone call with the biller? **Decided by Mohammed Ahmed, 2026-12-12: no in Phase 2; only a biller answer or the settlement file resolves it.** Now part of PAY-06.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Allowed transitions | the 9 transitions in PAY-01 | PAY-01 |
| Refused transitions | any change from a final state; `SentToBiller`->`Refunded`; `Unknown`->`Refunded`; skipping a state | PAY-01, PAY-06 |
| Checks pass, funds enough | available >= total | PAY-02 |
| Check fails or funds short | available < total, or a limit / velocity / blocked check fails | PAY-02 |
| Biller confirms | at once, after `Unknown`, by re-query | PAY-03 |
| Biller refuses | known code, unknown code | PAY-04 |
| Biller does not answer | live biller past 10 seconds, TopUpNet past 30 minutes | PAY-05 |
| `Unknown` with no answer ever | 3 unanswered re-queries, any time after | PAY-06 |
| Payer | customer, agent | PAY-03, PAY-04 |
| Late answer to the original call | after the timeout, before the first re-query | PAY-05 |
| Configuration changed mid-payment | change while a payment waits | PAY-07 |
| Who tries to resolve `Unknown` | biller answer vs support action | PAY-06 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Funds | available 352.50 and 352.49 for a total of 352.50 | PAY-02 |
| Live biller timeout | answer at 9 seconds, and no answer by 10 seconds (answer at 12) | PAY-05 |
| TopUpNet callback wait | callback at 29 minutes, and none by 30 minutes | PAY-05 |
| Number of re-queries | 3rd re-query at T+15 min happens; no 4th | PAY-05, PAY-06 |
| Final states | one refused change from each of `Completed`, `Rejected`, `Refunded` | PAY-01 |
| Configuration change | payment sent before and after the change | PAY-07 |

### Chosen values

Sara has 1,000.00 available and 0.00 held. The default payment is ElectroCo meter 12345678, bill 350.00, fee 2.50 (total 352.50); "AquaCo" means water bill 120.00, fee 2.50 (total 122.50). The agent has a float of 1,000.00. Each row starts from this state.

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | Sara has 352.50 available, pays 352.50 | funds exactly enough | `FundsHeld`; available 0.00, held 352.50 | PAY-02 |
| 2 | Sara has 352.49 available, pays 352.50 | one piaster short | `Rejected`, `INSUFFICIENT_FUNDS`; available 352.49, held 0.00, no ledger entry | PAY-02 |
| 3 | pays; ElectroCo confirms at once | normal path | `Initiated`->`FundsHeld`->`SentToBiller`->`Completed`, each accepted; held 0.00, available 647.50, fee income +2.50, owed to ElectroCo 350.00, "Payment successful" with the reference | PAY-01, PAY-03 |
| 4 | Sara pays two bills, both reach `SentToBiller` | references are unique | the two references differ | PAY-02 |
| 5 | agent pays Sara's bill; ElectroCo confirms | commission on completion | float 647.50, agent commission +1.00, credited at `Completed` and not before | PAY-03 |
| 6 | pays AquaCo; AquaCo refuses with a known code | hard case 3 | `Failed` with the mapped reason, then `Refunded`; available 1,000.00, held 0.00; ledger +122.50 available / -122.50 held; fee income +0.00; a "payment failed" notification with the reason is requested | PAY-04 |
| 7 | pays AquaCo; AquaCo refuses with `E999` | unknown error code | reason "Biller refused the payment (code E999)"; `E999` logged; `Refunded`; available 1,000.00 | PAY-04 |
| 8 | agent pays Sara's AquaCo bill; AquaCo refuses | refund goes to the payer | float back to 1,000.00; no commission | PAY-04 |
| 9 | #6, and the SMS provider is down | a notification never changes the payment | payment still `Refunded`; available 1,000.00 | PAY-04 |
| 10 | ElectroCo answers "paid" after 9 seconds | just inside the timeout | `Completed`; never `Unknown` | PAY-05 |
| 11 | ElectroCo is set to answer after 12 seconds | hard case 2 | `Unknown` at 10 seconds; held 352.50; "Your payment is being processed." | PAY-05 |
| 12 | `Unknown` at 10:00; re-query at 10:01 returns "paid" | first re-query resolves it | `Completed`; held 0.00; fee income +2.50; no re-query at 10:05 | PAY-05, PAY-03 |
| 13 | `Unknown` at 10:00; re-query at 10:05 returns "no such payment" | biller never got it | `Failed` -> `Refunded`; available 1,000.00, held 0.00 | PAY-05, PAY-04 |
| 14 | `Unknown` at 10:00; re-queries at 10:01, 10:05 and 10:15 get no answer | retries run out | exactly 3 re-queries; still `Unknown`; held 352.50; no re-query after 10:15 | PAY-05, PAY-06 |
| 15 | #14, then 30 days pass with no answer | never refunded automatically | still `Unknown`; held 352.50 | PAY-06 |
| 16 | #14, then the settlement file confirms the payment | late answer by file | `Completed`; held 0.00 | PAY-06, PAY-03 |
| 17 | TopUpNet: callback "success" after 29 minutes | just inside the callback wait | `Completed` | PAY-05 |
| 18 | TopUpNet: no callback by 30 minutes | callback wait over | `Unknown`; money held; re-queries scheduled | PAY-05 |
| 19 | try `Unknown`->`Refunded` | skipping `Failed` | `INVALID_STATE_TRANSITION`; stays `Unknown` | PAY-01, PAY-06 |
| 20 | try `SentToBiller`->`Refunded` | skipping `Failed` | `INVALID_STATE_TRANSITION`; stays `SentToBiller` | PAY-01 |
| 21 | try `Completed`->`Refunded` | final state | `INVALID_STATE_TRANSITION`; stays `Completed` | PAY-01 |
| 22 | try `Rejected`->`FundsHeld` (Sara topped up after #2) | final state | `INVALID_STATE_TRANSITION`; stays `Rejected` | PAY-01 |
| 23 | try `Refunded`->`Completed` | final state | `INVALID_STATE_TRANSITION`; stays `Refunded` | PAY-01 |
| 24 | a refund request for the payment in #3 is approved (C1) | refund request is not a state change | the payment stays `Completed` | PAY-01 |
| 25 | the timeout is changed in configuration from 10 to 15 seconds; then Sara pays (sent after the change) and ElectroCo answers after 12 seconds | new value applies without a restart (US-30) | `Completed`; never `Unknown` | PAY-07 |
| 26 | TopUpNet: `Unknown` after 30 minutes with no callback; the callback "success" arrives at 40 minutes | a callback resolves an `Unknown` payment (US-31) | `Completed`; held 0.00 | PAY-06, PAY-03 |
| 27 | #11, and ElectroCo's answer at 12 seconds is "paid" | late confirmation | `Unknown` at 10 seconds, then `Completed` at 12 seconds; held 0.00; no re-query at +1 minute | PAY-05, PAY-03 |
| 28 | #11, and ElectroCo's answer at 12 seconds is a refusal | late refusal | `Unknown`, then `Failed` -> `Refunded`; available 1,000.00; no re-queries | PAY-05, PAY-04 |
| 29 | payment sent 10:00:00 (timeout 10 seconds); timeout changed to 15 seconds at 10:00:05; no answer | change during a payment | `Unknown` at 10:00:10 (old value kept) | PAY-07 |
| 30 | `Unknown` at 10:00 (re-queries +1, +5, +15 min); re-query times changed to +2, +10, +30 min at 10:02 | schedule kept | re-queries at 10:01, 10:05 and 10:15 | PAY-07 |
| 31 | a support employee tries to mark the `Unknown` payment in #14 as `Failed` | no manual resolution | refused with `FORBIDDEN`; stays `Unknown`; held 352.50 | PAY-06 |

**Mutants these values should catch** (mutation testing):

| Mutant | Caught by |
|---|---|
| `available > total` instead of `>=` | #1 |
| a ledger entry written for a `Rejected` payment | #2 |
| a reused or empty biller reference | #4 |
| commission credited when the funds are held instead of on `Completed` | #5 |
| fee income credited for a refused payment | #6 |
| a refused payment left in `Failed` (no automatic release) | #6 |
| the payment fails on an unknown error code instead of using the generic reason | #7 |
| the refund goes to the customer instead of the agent who paid | #8 |
| a failed notification reverses or blocks the payment | #9 |
| the timeout ignored, or applied too early | #10 and #11 |
| re-queries continue after a "paid" answer | #12 |
| a 4th re-query, or re-queries at the wrong times | #14 |
| an automatic refund after the re-queries or after some days | #14 and #15 |
| the settlement file cannot resolve an `Unknown` payment | #16 |
| a callback is ignored once the payment is `Unknown` | #26 |
| a late answer is ignored, so the money stays held until a re-query | #27 and #28 |
| re-queries still run after a late answer | #27 |
| a new timeout or schedule is applied to payments already waiting | #29 and #30 |
| support can resolve an `Unknown` payment by hand | #31 |
| TopUpNet uses the 10-second timeout instead of 30 minutes | #17 |
| the transition list allows skipping `Failed` | #19 and #20 |
| a final state can still change | #21, #22 and #23 |
| an approved refund request changes the payment's state | #24 |
| the timeout is read once at start-up | #25 |

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-12 | (pending: Mohammed) | Draft from hard cases 2 and 3, brief section 2.5, US-22, US-25, US-28 to US-31, US-40, US-43, B7, C1, C5, E3 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 to 3 decided by Mohammed Ahmed: late answers in PAY-05, no manual resolution in PAY-06, PAY-07 added; test values #27 to #31. No open questions left |
