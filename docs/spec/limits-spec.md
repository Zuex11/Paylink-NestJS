# SPEC: Payment limits (v0.3, draft)

Testable rules for the **single-payment and daily limits**, checked by Payment Processing before any money is held. Every limits test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | US-36 (single-payment limits), US-37 (daily limit); team decisions C2 (agent payments) and C3 (how limits are counted), US-40 (agent pays for a customer) and US-45 (limit values changed by an admin) in `docs/requirements.md`; open questions 1 to 4 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** whether one payment passes the limits, given its bill amount, the paying customer's tier (basic or verified), the customer's other payments today, and the time.
- **Out:** the velocity block (US-38, its own SPEC under Fraud Checks), top-up limits (A2, Accounts and Wallet), fees (`fees-spec.md`), whether the wallet balance covers the payment.
- **Input domain:** amounts in EGP with at most 2 decimals. The limit values below are the **current configuration values**; tests read them from configuration, not hard-coded constants.
- **Result of a failed check:** the payment ends `Rejected` with the error code below, and **nothing is held** in the wallet.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| LIM-01 | A single payment must be at least 5.00 EGP and at most 10,000.00 EGP. Below the minimum -> `BELOW_MIN_PAYMENT`, message "The minimum payment is 5.00 EGP"; above the maximum -> `ABOVE_MAX_PAYMENT`, message "The maximum payment is 10,000.00 EGP". | both ends are allowed: 4.99 rejected, 5.00 passes; 10,000.00 passes, 10,000.01 rejected | 350.00 -> passes | 12,000.00 -> `Rejected`, `ABOVE_MAX_PAYMENT`, nothing held |
| LIM-02 | A payment passes the daily check only if *today's counted total + this bill amount* is at most the customer's daily limit: 5,000.00 EGP for basic accounts, 30,000.00 EGP for verified accounts. Otherwise -> `DAILY_LIMIT_EXCEEDED`, with the message "You can pay *X* EGP more today" where *X* = limit - today's counted total. When *X* is 0.00, the message is instead "You have reached today's limit. Try again tomorrow." | reaching the limit exactly is allowed: basic with 4,800.00 today, 200.00 passes, 200.01 rejected | basic, 1,000.00 today, pays 350.00 -> 1,350.00 <= 5,000.00, passes | basic, 4,800.00 today, pays 300.00 -> `DAILY_LIMIT_EXCEEDED`, "You can pay 200.00 EGP more today" |
| LIM-03 | The daily total counts the **bill amount only** (never the fee) of the customer's payments that are Completed or still in progress (`FundsHeld`, `SentToBiller`, `Unknown`). `Rejected`, `Failed` and `Refunded` payments are not counted. | a payment stops counting the moment it becomes `Failed` | basic, 4,800.00 today, pays a 200.00 bill with a 2.50 fee -> passes (5,000.00, the fee is ignored) | 1,000.00 earlier today that `Failed` -> not in the total |
| LIM-04 | "Today" is the calendar day in **Cairo time**, from 00:00 to 23:59:59. The total starts again from 0.00 at 00:00 Cairo time. | 23:59 belongs to the old day, 00:00 to the new one | basic customer reached 5,000.00 at 23:50 -> a 100.00 payment at 23:59 is rejected | the same customer pays 100.00 at 00:05 the next day -> passes |
| LIM-05 | When an agent pays a bill for a customer, the payment counts toward the **customer's** daily limit and uses the customer's tier. The agent's own account has no daily limit. | n/a | agent pays 4,000.00 for basic customer Sara who already has 1,500.00 today -> 5,500.00 > 5,000.00, `DAILY_LIMIT_EXCEEDED` | agent has paid 50,000.00 today for many customers -> the agent is never limited |
| LIM-06 | The single-payment check (LIM-01) runs **before** the daily check (LIM-02). A payment that breaks both gets the LIM-01 error. | breaks only LIM-02 -> `DAILY_LIMIT_EXCEEDED`; breaks both -> `ABOVE_MAX_PAYMENT` | basic, 4,000.00 today, pays 12,000.00 -> `ABOVE_MAX_PAYMENT` | basic, 4,000.00 today, pays 1,500.00 -> `DAILY_LIMIT_EXCEEDED` |
| LIM-07 | The customer's tier **at the moment of the payment** decides the daily limit. The day's counted total is kept when the tier changes. | the payment just after the upgrade already uses 30,000.00 | Sara (basic) pays 4,500.00 in the morning, is verified at 14:00, pays 3,000.00 at 15:00 -> 7,500.00 <= 30,000.00, passes | Sara (still basic) pays 600.00 at 13:00 after 4,500.00 -> `DAILY_LIMIT_EXCEEDED` |
| LIM-08 | The daily check and the hold happen together, so payments sent at the same moment can never pass the limit between them: one passes and the other gets `DAILY_LIMIT_EXCEEDED`. | two payments that each fit alone but not together -> exactly one passes | basic, 4,800.00 today, two 200.00 payments at the same moment -> one passes (5,000.00), the other `DAILY_LIMIT_EXCEEDED`, "You have reached today's limit. Try again tomorrow." | basic, 4,600.00 today, two 200.00 at the same moment -> both pass (5,000.00) |
| LIM-09 | The limit values in configuration **at the moment of the payment** apply. When an admin changes a limit (US-45), the next payment uses the new value, with no restart, and today's counted total is kept. | a payment one minute before the change uses the old value; one minute after uses the new one | admin raises the basic daily limit from 5,000.00 to 6,000.00 at 12:00; basic customer with 5,000.00 today pays 500.00 at 12:05 -> 5,500.00 <= 6,000.00, passes | the same payment at 11:59 -> `DAILY_LIMIT_EXCEEDED` |

**Why LIM-04 matters:** Cairo is UTC+2 in December. A payment at 00:05 Cairo time on 2026-12-03 is 22:05 UTC on 2026-12-02. Code that groups payments by the UTC date still counts it in the old day, and rejects a payment that should pass.

**Why money must be exact here too:** the comparison `total + amount <= limit` uses `Money` (decimal), never `number`. For example, `4999.9 + 0.1` is exactly 5,000.00 in decimals, which is allowed.

## Open questions

1. **Order of errors:** when a payment breaks both LIM-01 and LIM-02, which error does the customer see? **Decided by Mohammed Ahmed, 2026-12-12: `ABOVE_MAX_PAYMENT`; LIM-01 is checked first.** Now LIM-06.
2. **Tier change during the day:** **Decided by Mohammed Ahmed, 2026-12-12: the tier at the time of the payment decides, and the day's total is kept.** Now LIM-07.
3. **Two payments at the same time:** **Decided by Mohammed Ahmed, 2026-12-12: the check and the hold happen in one database transaction with a lock on the customer; one passes, the other gets `DAILY_LIMIT_EXCEEDED`.** Now LIM-08. The wallet concurrency SPEC should use the same lock.
4. **Remaining amount of 0.00:** **Decided by Mohammed Ahmed, 2026-12-12: use "You have reached today's limit. Try again tomorrow." when nothing is left.** Now part of LIM-02.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Below the minimum | 0.01 to 4.99 | LIM-01 |
| Inside the single limits | 5.00 to 10,000.00 | LIM-01 |
| Above the maximum | 10,000.01 and up | LIM-01 |
| Basic, inside the daily limit | today's total + amount <= 5,000.00 | LIM-02 |
| Basic, over the daily limit | today's total + amount > 5,000.00 | LIM-02 |
| Verified, inside / over | same, with 30,000.00 | LIM-02 |
| Counted statuses | Completed, `FundsHeld`, `SentToBiller`, `Unknown` | LIM-03 |
| Not counted statuses | `Rejected`, `Failed`, `Refunded` | LIM-03 |
| Same Cairo day / next Cairo day | before and after 00:00 Cairo | LIM-04 |
| Paid by the customer / by an agent | who pays | LIM-05 |
| Breaks both single and daily limits | amount > 10,000.00 and over the daily limit | LIM-06 |
| Tier changed earlier today | basic in the morning, verified later | LIM-07 |
| Simultaneous payments | two payments at the same moment | LIM-08 |
| Agent paying for a verified customer | customer tier verified, payer an agent | LIM-05 |
| Limit value changed by an admin | before and after the change | LIM-09 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Minimum | 4.99 and 5.00 | LIM-01 |
| Maximum | 10,000.00 and 10,000.01 | LIM-01 |
| Basic daily limit | 4,800.00 today + 200.00 and + 200.01 | LIM-02 |
| Verified daily limit | 29,000.00 today + 1,000.00 and + 1,000.01 | LIM-02 |
| Day change | 23:59 and 00:00 Cairo (= 21:59 and 22:00 UTC in December) | LIM-04 |
| Message wording | remaining 0.01 and 0.00 | LIM-02 |
| Admin limit change | 11:59 and 12:05 around a change at 12:00 | LIM-09 |

### Chosen values

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | pays 4.99 | just below the minimum | `Rejected`, `BELOW_MIN_PAYMENT`, "The minimum payment is 5.00 EGP", nothing held | LIM-01 |
| 2 | pays 5.00 | minimum itself | passes | LIM-01 |
| 3 | pays 10,000.00 (verified, nothing today) | maximum itself | passes | LIM-01 |
| 4 | pays 10,000.01 | just above the maximum | `Rejected`, `ABOVE_MAX_PAYMENT`, "The maximum payment is 10,000.00 EGP", nothing held | LIM-01 |
| 5 | basic, 4,800.00 today, pays 200.00 (fee 2.50) | exactly the limit, fee ignored | passes | LIM-02, LIM-03 |
| 6 | basic, 4,800.00 today, pays 200.01 | one piaster over | `Rejected`, `DAILY_LIMIT_EXCEEDED`, "You can pay 200.00 EGP more today" | LIM-02 |
| 7 | verified, 29,000.00 today, pays 1,000.00 | verified limit exactly | passes | LIM-02 |
| 8 | verified, 29,000.00 today, pays 1,000.01 | just over the verified limit | `Rejected`, `DAILY_LIMIT_EXCEEDED`, "You can pay 1,000.00 EGP more today" | LIM-02 |
| 9 | basic, today: 4,000.00 Completed + 1,000.00 `Failed`, pays 1,000.00 | failed payment not counted | passes (4,000.00 + 1,000.00 = 5,000.00) | LIM-03 |
| 10 | basic, today: 4,000.00 Completed + 1,000.00 `Unknown`, pays 5.00 | `Unknown` still counts, so nothing is left | `Rejected`, `DAILY_LIMIT_EXCEEDED`, "You have reached today's limit. Try again tomorrow." | LIM-03, LIM-02 |
| 11 | basic, 5,000.00 on 2026-12-02, pays 100.00 at 2026-12-02 23:59 Cairo | still the same day | `Rejected`, `DAILY_LIMIT_EXCEEDED` | LIM-04 |
| 12 | same customer, pays 100.00 at 2026-12-03 00:00 Cairo (22:00 UTC on 12-02) | new Cairo day, same UTC day | passes | LIM-04 |
| 13 | agent pays 4,000.00 for basic Sara, who has 1,500.00 today | counts toward the customer | `Rejected`, `DAILY_LIMIT_EXCEEDED`, "You can pay 3,500.00 EGP more today" | LIM-05 |
| 14 | agent with 50,000.00 paid today pays 300.00 for a customer with nothing today | agent has no own limit | passes | LIM-05 |
| 15 | basic, 4,999.99 today, pays 5.00 | 0.01 left, normal message | `Rejected`, `DAILY_LIMIT_EXCEEDED`, "You can pay 0.01 EGP more today" | LIM-02 |
| 16 | basic, 4,000.00 today, pays 12,000.00 | breaks both limits | `Rejected`, `ABOVE_MAX_PAYMENT` | LIM-06 |
| 17 | basic, 4,500.00 today, verified at 14:00, pays 3,000.00 at 15:00 | new tier, old total | passes | LIM-07 |
| 18 | basic, 4,800.00 today, two 200.00 payments at the same moment | race on the daily limit | exactly one passes; the other `Rejected`, `DAILY_LIMIT_EXCEEDED`; counted total 5,000.00 | LIM-08 |
| 19 | admin raises the basic limit to 6,000.00 at 12:00; basic customer with 5,000.00 today pays 500.00 at 12:05 | new value applies without a restart (US-45) | passes | LIM-09 |
| 20 | same customer pays 500.00 at 11:59, before the change | old value still applies | `Rejected`, `DAILY_LIMIT_EXCEEDED`, "You have reached today's limit. Try again tomorrow." | LIM-09 |
| 21 | agent pays 6,000.00 for verified customer Omar, who has nothing today | customer's tier is used, not a basic default | passes (6,000.00 <= 30,000.00) | LIM-05 |

**Mutants these values should catch** (mutation testing): `<=` -> `<` in the daily check (caught by #5 and #7), `>=` -> `>` in the minimum (caught by #2), adding the fee to the total (caught by #5), counting `Failed` payments (caught by #9), not counting `Unknown` (caught by #10), using the UTC date (caught by #12), counting toward the agent instead of the customer (caught by #13 and #14), swapping the basic and verified values (caught by #6 and #7), the 0.00 message never shown or shown too early (caught by #10 and #15), the daily check running first (caught by #16), the tier read once per day instead of per payment (caught by #17), the check and the hold done without a lock (caught by #18), limit values cached at start-up (caught by #19), the new value applied before the change time (caught by #20), the agent's tier or a basic default used instead of the customer's tier (caught by #21), the maximum check using `<` instead of `<=` (caught by #3), the LIM-01 messages missing or swapped (caught by #1 and #4).

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-02 | (pending: Mohammed) | Draft from US-36, US-37, C2, C3 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 to 4 decided by Mohammed Ahmed: LIM-02 message at 0.00, LIM-06 to LIM-08 added (LIM-06 replaces the "Order of checks" section). No open questions left |
| 0.3 | 2026-12-12 | (pending: Mohammed) | Review fixes: LIM-01 messages from US-36, LIM-09 added (admin limit changes, US-45), test values #19 to #21 (incl. agent paying for a verified customer), 6 more mutants |
