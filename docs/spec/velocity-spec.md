# SPEC: Velocity and blocked accounts (v0.2, draft)

Testable rules for the **Fraud Checks** module: the velocity limit (too many payment attempts in a short time) and the checks for blocked accounts, run before the limits and the hold. Every fraud test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | US-38 (velocity), US-42 (support blocks an account); team decisions C2 (agent payments count toward the customer), C3 (velocity counts attempts, including rejected ones; the block stops payments and top-ups), C4 (what a blocked account may do); IDEM-09 in `idempotency-spec.md` (a repeated request is not an attempt); LIM-06 and LIM-09 in `limits-spec.md` (check order; configuration read at the moment of the payment); open questions 1 to 5 below, decided by Mohammed Ahmed on 2026-12-17 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** whether a payment request may go on to the limit checks: support blocks (US-42), the 10-minute velocity block, and the velocity count itself.
- **Out:** the daily and single-payment limits (`limits-spec.md`), repeated requests (`idempotency-spec.md`), what happens to payments already sent when an account is blocked (C4: they finish normally, `payment-states-spec.md`).
- **Configuration:** more than **5** attempts in **60** seconds blocks for **10** minutes (`business_settings.velocity_max_attempts`, `velocity_window_seconds`, `velocity_block_minutes`); tests read these from configuration.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| VEL-01 | The checks run in this order, before the limits (LIM-01): account blocked by support -> account temporarily blocked -> velocity. The first one that fails decides the answer. | blocked by support and over velocity -> `ACCOUNT_BLOCKED` | Sara is blocked by support and sends a payment -> `ACCOUNT_BLOCKED`, "Your account is blocked. Please contact support." | Sara is temporarily blocked and also over her daily limit -> `ACCOUNT_TEMPORARILY_BLOCKED` |
| VEL-02 | An account blocked by support (US-42) cannot pay or top up, and cannot receive an agent cash top-up: `ACCOUNT_BLOCKED`. It can still sign in and view its balance and history (C4). | blocked -> refused; unblocked -> allowed again | Sara (blocked) pays 350.00 -> `ACCOUNT_BLOCKED`, available unchanged | support unblocks Sara; she pays 350.00 -> processed normally |
| VEL-03 | An **attempt** is a request that creates a new **payment**, whatever its result (`FundsHeld`, `Rejected` for any reason). Top-ups are not attempts (open question 1). A repeated request (IDEM-02) is not an attempt (IDEM-09). | a `Rejected` payment counts; a repeat of `P1` does not; a top-up does not | 3 payments held + 2 rejected for funds in 40 s -> 5 attempts | `P1` then 5 repeats of `P1` in 20 s -> 1 attempt |
| VEL-04 | When a new attempt would be the **6th** in the last 60 seconds (counting itself), it is `Rejected` with `VELOCITY_LIMIT`, message "Too many payments. Try again in 10 minutes.", nothing is held, and the account is temporarily blocked for 10 minutes from that moment. The window is the 60 seconds **before** the attempt: an attempt exactly 60 seconds older is outside it (open question 2). | 5th attempt -> processed; 6th -> `VELOCITY_LIMIT`; an attempt exactly 60 s old does not count | attempts at 10:00:00, :10, :20, :30, :40 -> all processed; a 6th at 10:00:50 -> `VELOCITY_LIMIT`, blocked until 10:10:50 | the 6th at 10:01:05 (the first is more than 60 s old) -> processed |
| VEL-05 | While temporarily blocked, payments and top-ups (including agent cash top-ups for the customer) are refused with `ACCOUNT_TEMPORARILY_BLOCKED` and the message "Try again in N minutes.", N = the minutes left, rounded **up**; with 1 minute left, "Try again in 1 minute." (open question 4). A refused request creates no payment, is not an attempt and does not extend the block (open question 3). | 1 second left -> "Try again in 1 minute."; the block's end -> processed | blocked until 10:10:50; a top-up at 10:05:50 -> "Try again in 5 minutes." | at 10:10:50 the block is over -> processed normally |
| VEL-06 | When an agent pays for a customer, the attempt counts toward the **customer's** velocity, and the customer's blocks apply, including the temporary block (C2, open question 5). The agent's own account has no velocity check. | n/a | an agent makes 20 payments in 60 s for 20 different customers -> all processed; the agent is not blocked | an agent makes the 6th attempt in 60 s for Sara -> `VELOCITY_LIMIT`; Sara is blocked for 10 minutes |
| VEL-07 | The values in configuration **at the moment of the attempt** apply (as LIM-09). A block already started keeps its end time. | change at 12:00 -> attempts from 12:00 use the new values | the limit is raised to 10 attempts; the next attempts use 10 | a block that started before the change keeps its end time |

## Open questions

1. **Do top-ups count as attempts?** US-38 talks about "payment attempts", but IDEM-09 says "only requests that create a new payment or top-up count". **Decided by Mohammed Ahmed, 2026-12-17: payments only; a top-up adds money and is not the burst US-38 is about.** Now part of VEL-03.
2. **The window edge.** **Decided by Mohammed Ahmed, 2026-12-17: an attempt exactly 60 seconds older is outside the window** (the same "end excluded" choice as IDEM-07). Now part of VEL-04.
3. **Does a refused request during the block count, or extend the block?** **Decided by Mohammed Ahmed, 2026-12-17: no to both; otherwise a customer who keeps retrying would never get unblocked.** Now part of VEL-05.
4. **The message with 1 minute left.** **Decided by Mohammed Ahmed, 2026-12-17: "Try again in 1 minute." for one, "Try again in N minutes." otherwise.** Now part of VEL-05.
5. **Agent paying for a temporarily blocked customer.** **Decided by Mohammed Ahmed, 2026-12-17: the customer's block stops the agent too; otherwise a blocked customer could keep paying through an agent, the loophole C2 closes for the daily limit.** Now part of VEL-06.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Account state | active, blocked by support, temporarily blocked, block ended | VEL-01, VEL-02, VEL-05 |
| Attempts in the window | up to 5, the 6th, older than 60 s | VEL-04 |
| What counts | held payment, rejected payment, repeated request, top-up, refused request | VEL-03, VEL-05 |
| Who sends | the customer, an agent for the customer | VEL-06 |
| Configuration | values before and after a change | VEL-07 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Number of attempts | the 5th and the 6th in 60 s | VEL-04 |
| Window edge | an attempt 59.999 s and exactly 60 s older | VEL-04 |
| Block end | 1 s before the end and the end itself | VEL-05 |
| Minutes left | 5 minutes, 1 second ("1 minute") | VEL-05 |

### Chosen values

Velocity is the configured 5 attempts in 60 seconds, a 10-minute block. Sara is a basic customer with 10,000.00 available (so funds and limits never decide unless the row says so). Every payment is ElectroCo, bill 10.00, fee 2.50, unless the row says otherwise. Times are Cairo time on 2026-12-10. Each row starts from this state; "after #n" means row #n happened first.

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | Sara pays at 10:00:00, :10, :20, :30 and :40 | 5 attempts | all `FundsHeld`; not blocked | VEL-04 |
| 2 | after #1, a 6th payment at 10:00:50 | the 6th in 60 s | `Rejected`, `VELOCITY_LIMIT`, "Too many payments. Try again in 10 minutes."; nothing held; blocked until 10:10:50 | VEL-04 |
| 3 | after #1, a 6th payment at 10:01:00 | the first is exactly 60 s old | `FundsHeld`; not blocked | VEL-04 |
| 4 | 3 payments held and 2 `Rejected` (`INSUFFICIENT_FUNDS`, Sara has 40.00: 3 x 12.50 = 37.50) within 40 s, then a 6th | rejected attempts count | `Rejected`, `VELOCITY_LIMIT` | VEL-03 |
| 5 | `P1`, then 5 repeats of `P1` within 20 s, then 4 new payments | repeats are not attempts | 5 payments, all `FundsHeld`; not blocked | VEL-03, IDEM-09 |
| 6 | after #2, a payment at 10:05:50 | during the block | refused `ACCOUNT_TEMPORARILY_BLOCKED`, "Try again in 5 minutes."; no payment created | VEL-05 |
| 7 | after #2, a card top-up of 100.00 at 10:05:50 | the block stops top-ups | refused `ACCOUNT_TEMPORARILY_BLOCKED`; not credited | VEL-05 |
| 8 | after #2, a payment at 10:10:49 | 1 second left | refused, "Try again in 1 minute." | VEL-05 |
| 9 | after #2, a payment at 10:10:50 | the block has ended | `FundsHeld` | VEL-05 |
| 10 | after #2, 10 refused payments between 10:01 and 10:10, then a payment at 10:10:50 | refused requests do not extend the block | the last one `FundsHeld` | VEL-05 |
| 11 | Sara makes 5 card top-ups within 60 s, then a payment | top-ups are not attempts | the payment `FundsHeld` | VEL-03 |
| 12 | an agent pays 20 bills within 60 s, for 20 different customers | the agent has no velocity | all `FundsHeld`; the agent is not blocked | VEL-06 |
| 13 | Sara made 5 payments within 50 s; an agent pays a 6th for her | counts toward the customer | `Rejected`, `VELOCITY_LIMIT`; Sara is blocked | VEL-06 |
| 14 | Sara is temporarily blocked; an agent pays for her | the customer's block applies | refused `ACCOUNT_TEMPORARILY_BLOCKED`; nothing held from the float | VEL-06 |
| 15 | support blocks Sara with the reason "Reported stolen phone" | US-42 | status `BLOCKED`; an audit record with who, when and why | VEL-02 |
| 16 | after #15, Sara pays | blocked by support | refused `ACCOUNT_BLOCKED`, "Your account is blocked. Please contact support."; no payment | VEL-02 |
| 17 | after #15, an agent cash top-up of 100.00 for Sara | a blocked account receives nothing | refused `ACCOUNT_BLOCKED`; the float unchanged | VEL-02 |
| 18 | Sara is blocked by support and has 5 attempts in the last 60 s; she pays | the order of the checks | refused `ACCOUNT_BLOCKED` | VEL-01 |
| 19 | Sara is temporarily blocked and over her daily limit; she pays | the order of the checks | refused `ACCOUNT_TEMPORARILY_BLOCKED` | VEL-01 |
| 20 | support blocks Sara with no reason | reason required | refused `REASON_REQUIRED`; Sara still active | VEL-02 |
| 21 | after #15, support unblocks Sara; she pays | unblocked | `FundsHeld` | VEL-02 |
| 22 | a customer calls the block endpoint | not support | `FORBIDDEN` | VEL-02 |
| 23 | the attempt limit is raised to 10 in configuration; Sara makes a 6th attempt in 60 s | new value, no restart | `FundsHeld` | VEL-07 |

**Mutants these values should catch** (mutation testing): `>=` -> `>` on the 5 attempts (caught by #2), counting the window end as inside (#3), counting only held payments (#4), counting repeats (#5) or top-ups (#11), refused requests extending the block (#10), the block not stopping top-ups (#7), "1 minutes" (#8), the block ending one second late or early (#8, #9), checking the agent's velocity instead of the customer's (#12, #13), ignoring the customer's block for agents (#14), checks in the wrong order (#18, #19), a block without a reason (#20), velocity values read once at start-up (#23).

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-17 | (pending: Mohammed) | Draft from US-38, US-42, C2, C3, C4, IDEM-09, LIM-06, LIM-09 |
| 0.2 | 2026-12-17 | (pending: Mohammed) | Open questions 1 to 5 decided by Mohammed Ahmed; partitions, boundaries, chosen values #1 to #23 and mutants added. No open questions left |
