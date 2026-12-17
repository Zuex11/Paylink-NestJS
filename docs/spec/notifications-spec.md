# SPEC: Notifications (v0.2, draft)

Testable rules for the **Notifications** module: which events send a message, on which channels, what the message says, how failed messages are retried, and why a notification can never affect a payment. Every notification test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | Hard case 5 (brief section 2.7); US-43 (notifications), US-44 (notification retries); team decisions C5 (events, channels, retry times, never blocks a payment) and D3 (mock SMS provider) in `docs/requirements.md`; PAY-04 in `payment-states-spec.md` (a failed payment requests a notification); US-39 (verification approved), US-40 and US-07 (agent payments and top-ups); open questions 1 to 3 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** the notifications created for an event, one per channel (SMS, push, email); their content; sending, retrying and the final `Delivered` or `Undelivered` result; the rule that notifications never change, delay or reverse a payment.
- **Out:** the OTP SMS at registration (US-02: it is resent when the customer asks, not retried); the payment and wallet changes themselves (`payment-states-spec.md`, `wallet-concurrency-spec.md`); moving Notifications to a message broker (an architecture decision, ADR). Providers are mocks (D3): they log the message and can be set to fail.
- **Input domain:** an event (payment `Completed`, payment `Failed`, top-up completed, refund approved, verification approved), a customer with a phone number and, optionally, an email; a provider that answers OK, fails or is down; the time since the first failed attempt.
- **Configuration:** the retry times (30 seconds, 5 minutes and 15 minutes after the first failed attempt) and the number of retries (3) are **current configuration values**; tests read them from configuration.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| NOT-01 | These 5 events create notifications: a payment becomes `Completed`; a payment becomes `Failed`; a top-up completes; a refund request is approved; a verification request is approved. Notifications go to the **customer** only, also when an agent paid or topped up for them; the agent gets none. Each event creates one SMS and one push notification, plus one email **only if** the customer gave an email. A payment that goes `Failed` -> `Refunded` creates notifications **once**, for the `Failed` event. | customer with an email -> 3 notifications; without -> 2, and no email is attempted | Sara (with an email) pays 352.50 and it completes -> SMS, push and email | Omar (no email) tops up 500.00 -> SMS and push only |
| NOT-02 | The message content depends on the event. `Completed`: biller, amount, fee, reference and new balance. `Failed`: the reason and that the money was returned. Top-up completed and refund approved: the amount and the new balance. Verification approved: "Your account is now verified. Your daily limit is 30,000.00 EGP." Amounts use 2 decimals. | every field listed for the event is present | Sara's 350.00 ElectroCo payment completes -> "You paid ElectroCo 350.00 EGP (fee 2.50). Ref PL-2026-000123. Balance: 647.50 EGP." | AquaCo refuses Sara's payment -> the SMS and push state the mapped reason and that 122.50 was returned |
| NOT-03 | Notifications are created only **after** the payment or wallet change is saved, and are sent separately from it. A notification that fails, is slow or is `Undelivered` never changes, delays or reverses the payment or the balance. | provider OK or provider down -> the same payment result and the same response | the SMS provider is down when Sara's payment completes -> the payment is `Completed` and Sara gets "Payment successful" | the SMS provider takes 30 seconds to answer -> the payment response is not delayed |
| NOT-04 | Each channel of each notification is sent and retried **on its own**. A failed attempt is retried 30 seconds, 5 minutes and 15 minutes after the first failed attempt. A success marks it `Delivered` and stops its retries. If all 3 retries fail, it is marked `Undelivered`; there is no 4th retry. A notification keeps the retry times that were in configuration when it was **created**; a change applies only to notifications created after it, with no restart. | success on the 3rd retry -> `Delivered`; failure on the 3rd retry -> `Undelivered` | SMS fails at 10:00:00, the provider recovers, the retry at 10:00:30 succeeds -> `Delivered`, no more retries | SMS fails at 10:00:00 and the provider stays down for 30 minutes -> retries at 10:00:30, 10:05:00 and 10:15:00 fail -> `Undelivered` |
| NOT-05 | An event creates notifications **exactly once**. Anything that does not create a new event (a repeated request, `IDEM-02`; a duplicate biller callback, hard case 6; a retry of the same notification) creates no new notification. | first event -> notifications created; the same event again -> none | the app repeats Sara's completed payment with key `P1` -> no second SMS | TopUpNet sends the "success" callback twice -> one set of notifications |

**Why NOT-03 matters:** the simple way to write it is "complete the payment, then send the SMS, then answer the customer", all in one request. If the SMS provider is down or slow, that request waits or throws, and the error can roll back the payment or leave the customer without an answer, though the bill was paid. Hard case 5 is exactly this situation. Sending notifications separately, after the payment is saved, is what makes test #9 pass.

## Open questions

1. **Verification approved:** US-39 says the customer is notified when support approves their verification, but C5 lists only 4 events. **Decided by Mohammed Ahmed, 2026-12-12: yes, a 5th event with the same channels and retries, and the message "Your account is now verified. Your daily limit is 30,000.00 EGP."** Now part of NOT-01 and NOT-02.
2. **Agent payments and top-ups:** who is notified? **Decided by Mohammed Ahmed, 2026-12-12: the customer only; the agent sees the result on screen.** Now part of NOT-01.
3. **Changing the retry times:** does a change affect notifications already waiting? **Decided by Mohammed Ahmed, 2026-12-12: no; a notification keeps the schedule it started with (the same idea as FEE-06, LIM-09 and PAY-07).** Now part of NOT-04.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Events that notify | payment `Completed`, payment `Failed`, top-up completed, refund approved, verification approved | NOT-01, NOT-02 |
| Who acted | the customer; an agent for the customer | NOT-01 |
| Events that do not notify | payment `Initiated`, `FundsHeld`, `SentToBiller`, `Unknown`, `Rejected`; the `Refunded` step after `Failed` | NOT-01 |
| Customer with / without an email | email given; no email | NOT-01 |
| Provider OK / failing / slow | answers OK; fails; down; answers after 30 seconds | NOT-03, NOT-04 |
| Recovery time | recovers before the 1st, 2nd or 3rd retry; never recovers | NOT-04 |
| One channel fails, the others succeed | SMS down, push and email OK | NOT-04 |
| Event repeated | idempotent repeat; duplicate callback | NOT-05 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Last retry | success on the 3rd retry; failure on the 3rd retry | NOT-04 |
| Retry times | attempts at +30 s, +5 min and +15 min after the first failure; nothing after +15 min | NOT-04 |
| Email given | email present; email missing | NOT-01 |
| Retry times changed | notification created before and after the change | NOT-04 |

### Chosen values

Sara has an email and 1,000.00 available; Omar has no email. The default payment is ElectroCo, bill 350.00, fee 2.50, reference PL-2026-000123. The providers answer OK unless the row says otherwise. Each row starts from this state.

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | Sara's payment completes | event with an email | 1 SMS, 1 push, 1 email, all `Delivered` | NOT-01 |
| 2 | #1, content of the SMS | completed content (US-43) | "You paid ElectroCo 350.00 EGP (fee 2.50). Ref PL-2026-000123. Balance: 647.50 EGP." | NOT-02 |
| 3 | Omar tops up 500.00 by card | no email | 1 SMS and 1 push with 500.00 and the new balance; no email attempted | NOT-01, NOT-02 |
| 4 | Sara's AquaCo payment (122.50) is refused, then refunded | failed content; one set for `Failed` -> `Refunded` | 1 SMS, 1 push, 1 email stating the reason and that 122.50 was returned; no second set for `Refunded` | NOT-01, NOT-02 |
| 5 | Sara's refund request is approved (C1) | refund event | SMS, push and email with the amount and the new balance | NOT-01, NOT-02 |
| 6 | Sara's payment is `Rejected` (`INSUFFICIENT_FUNDS`) | not a notifying event | no notification | NOT-01 |
| 7 | Sara's payment becomes `Unknown` | not a notifying event | no notification (the app shows "Your payment is being processed.") | NOT-01 |
| 8 | Sara's payment becomes `Unknown`, then `Completed` after a re-query | notify on the final result only | one set of notifications, at `Completed` | NOT-01 |
| 9 | the SMS provider is down when Sara's payment completes | hard case 5 | payment `Completed`; available 647.50; Sara gets "Payment successful"; the SMS waits for a retry | NOT-03 |
| 10 | the SMS provider answers after 30 seconds | slow provider | the payment response does not wait for it | NOT-03 |
| 11 | #9, the provider recovers at 10:00:10; retry at 10:00:30 | success on the 1st retry | SMS `Delivered`; no retry at 10:05:00 | NOT-04 |
| 12 | #9, the provider recovers at 10:03:00 | success on the 2nd retry (US-44) | retry at 10:00:30 fails, 10:05:00 succeeds; `Delivered`; no retry at 10:15:00 | NOT-04 |
| 13 | #9, the provider recovers at 10:10:00 | success on the last retry | retries at 10:00:30 and 10:05:00 fail, 10:15:00 succeeds; `Delivered` | NOT-04 |
| 14 | #9, the provider stays down for 30 minutes | all retries fail (US-44) | retries at 10:00:30, 10:05:00 and 10:15:00 fail; `Undelivered`; no 4th retry; payment still `Completed` | NOT-04, NOT-03 |
| 15 | the SMS provider is down, push and email are OK | channels are independent (US-44) | push and email `Delivered` at once and never retried; only the SMS is retried | NOT-04 |
| 16 | the app repeats Sara's completed payment with key `P1` | repeat is not an event | no new notification | NOT-05 |
| 17 | TopUpNet sends the "success" callback twice | duplicate callback | one set of notifications | NOT-05 |
| 18 | the SMS retry at 10:00:30 succeeds | a retry is not a new notification | still 1 SMS for the event (now `Delivered`), not 2 | NOT-05 |
| 19 | the retry times are changed in configuration to 1, 10 and 30 minutes; afterwards a payment completes while the SMS provider is down (first failure 11:00:00) | new values apply without a restart | retries at 11:01:00, 11:10:00 and 11:30:00 | NOT-04 |
| 20 | support approves Sara's verification | 5th event | SMS, push and email: "Your account is now verified. Your daily limit is 30,000.00 EGP." | NOT-01, NOT-02 |
| 21 | an agent pays Sara's 350.00 ElectroCo bill and it completes | customer notified, not the agent | Sara gets SMS, push and email; the agent gets none | NOT-01 |
| 22 | an agent tops up Omar's wallet with 500.00 cash | agent top-up | Omar gets SMS and push; the agent gets none | NOT-01 |
| 23 | SMS first failure at 10:00:00 (retries +30 s, +5 min, +15 min); at 10:02:00 the retry times change to 1, 10 and 30 minutes | schedule kept | retries at 10:05:00 and 10:15:00 as first planned, not 10:10:00 and 10:30:00 | NOT-04 |

**Mutants these values should catch** (mutation testing):

| Mutant | Caught by |
|---|---|
| an email is attempted for a customer with no email | #3 |
| the email is never sent, even when the customer has one | #1 |
| a field missing from the message (fee, reference, balance) | #2 |
| the failed message does not say the money was returned | #4 |
| a second set of notifications for the `Refunded` step | #4 |
| refund approvals do not notify | #5 |
| notifications for `Rejected` or `Unknown` | #6 and #7 |
| the SMS is sent inside the payment request, so a provider error fails the payment | #9 |
| the payment response waits for the provider | #10 |
| retries continue after a success | #11 and #12 |
| retries at the wrong times | #12 and #14 |
| `Undelivered` after 2 retries, or a 4th retry | #13 and #14 |
| all channels retried when only one failed | #15 |
| a repeated request or duplicate callback sends a second notification | #16 and #17 |
| each retry creates a new notification record | #18 |
| retry times read once at start-up | #19 |
| verification approval does not notify, or uses another message | #20 |
| the agent is notified instead of, or as well as, the customer | #21 and #22 |
| a new retry schedule is applied to notifications already waiting | #23 |

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-12 | (pending: Mohammed) | Draft from hard case 5, US-43, US-44, C5, D3, PAY-04 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 to 3 decided by Mohammed Ahmed: verification approved is a 5th event (NOT-01, NOT-02), customer only for agent actions (NOT-01), retry schedule kept (NOT-04); test values #20 to #23. No open questions left |
