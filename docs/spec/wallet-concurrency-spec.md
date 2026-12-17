# SPEC: Wallet, ledger and concurrency (v0.2, draft)

Testable rules for **Accounts and Wallet**: how balances are kept (only through the ledger), and how they stay correct when several operations hit the same wallet or agent float at the same moment. Every wallet test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | Hard case 4 (brief section 2.7); US-03 (view balance), US-05 (card top-up), US-07 (agent cash top-up), US-08 (agent float too low), US-11 (ledger entry for every change), US-12 (balance only from the ledger), US-26 (simultaneous payments), US-40 (agent pays from the float); team decisions A3 (cash top-up debits the float) and D10 (support actions need a reason); NFR-1 and E5 (50 simultaneous payments, 0 negative balances) in `docs/requirements.md`; LIM-08 in `limits-spec.md` (check and hold under one lock); open questions 1 and 2 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** the available and held balances of a customer wallet and of an agent float, the ledger entries behind them, and what happens when two or more operations (holds, releases, charges, top-ups) reach the same wallet or float at the same moment.
- **Out:** *when* each payment step happens (`payment-states-spec.md`), the daily limit race (LIM-08, which must use the same lock as WAL-03), the same request sent twice (`idempotency-spec.md`), top-up limits (A2), card declines (US-06), fee and commission amounts (`fees-spec.md`).
- **Input domain:** amounts in EGP with 2 decimals; a wallet or float with 0 or more ledger entries; 1 to 50 operations arriving at the same moment (NFR-1).
- **Configuration:** none of the rules here has a configurable value. The velocity limit (more than 5 attempts in 60 s) would block the 50-payment test, so **that test runs with the velocity threshold raised above 50 in the test configuration**.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| WAL-01 | A wallet's (or float's) **available** balance is the sum of its available ledger entries, and its **held** balance is the sum of its held ledger entries. Balances are never stored or set directly; the API returns them as strings with 2 decimals. | a wallet with no entries -> `"0.00"` and `"0.00"` | entries summing to 500.00 available and 352.50 held -> `available: "500.00"`, `held: "352.50"` | new wallet, no entries -> `available: "0.00"`, `held: "0.00"` |
| WAL-02 | Every balance change (top-up, hold, release, charge) writes its ledger entries **in the same database transaction** as the change. Each entry has an amount, a direction, a type, a reference, a timestamp and the actor. If an entry cannot be saved, the whole operation is rolled back and no balance changes. Existing entries are never updated or deleted; a correction is a new, reversing entry with a reason, posted only by a support employee through the correction endpoint, which writes an audit record (who, when, why). | entry saved -> balance changed; entry fails -> nothing changed | card top-up 500.00 -> one entry +500.00, type `TOPUP`, its reference, time, actor = Sara | the database fails while saving the top-up entry -> rolled back, available unchanged, an error returned |
| WAL-03 | The available balance **never goes below 0.00**. Holds on the same wallet are done one at a time (a lock on the wallet), so when several payments arrive at the same moment, each one sees the balance left by the ones before it. A payment the balance no longer covers is `Rejected` with `INSUFFICIENT_FUNDS`. | the payments that fit are held, the first one that does not fit is rejected | available 400.00, two 352.50 payments at the same moment -> exactly one `FundsHeld`, the other `Rejected` (`INSUFFICIENT_FUNDS`); available 47.50 | available 800.00, the same two payments -> both held; available 95.00 |
| WAL-04 | An agent's float follows the same rules: it never goes below 0.00, and operations on it are done one at a time. A cash top-up debits the float and credits the customer in **one** transaction, with two ledger entries sharing one reference, and no commission. A float too low for the amount -> `INSUFFICIENT_AGENT_FLOAT`, and nothing changes. | float equal to the amount is enough: float 500.00, top-up 500.00 passes; 500.01 rejected | float 1,000.00, cash top-up 500.00 for Sara -> float 500.00, Sara +500.00, entries agent -500.00 and Sara +500.00 with one reference | float 300.00, cash top-up 500.00 -> `INSUFFICIENT_AGENT_FLOAT`; float 300.00, Sara unchanged, no entries |
| WAL-05 | When different operations reach the same wallet at the same moment, **every one** that succeeds is applied: no update is lost. The final balance equals the sum of all ledger entries. | 1 operation and 10 simultaneous operations give the same total | available 1,000.00, 10 card top-ups of 100.00 at the same moment -> available 2,000.00, 10 entries | available 1,000.00, held 122.50; the refused AquaCo payment is released while a new 352.50 payment is held, at the same moment -> available 770.00, held 352.50 |
| WAL-06 | Balances and entries use exact decimals (never floating point), with 2 decimal places. | sums of amounts that floats cannot store exactly stay exact | top-ups of 5.10 and 5.20 -> available 10.30 exactly | 3 payments of 33.33 from 100.00 -> available 0.01 |
| WAL-07 | A correction never takes available below 0.00. If the amount to reverse is more than the available balance, the correction reverses what is available and records the rest as an **amount owed** on the wallet. Each later top-up (card or agent cash) pays the amount owed first, with its own ledger entry, and only the remainder goes to available, until the amount owed is 0.00. | top-up equal to the amount owed -> owed 0.00, available unchanged; one piaster more -> 0.01 to available | Sara was credited 500.00 by mistake and has 100.00 left; support reverses 500.00 -> reversal -100.00, owed 400.00, available 0.00 | Sara then tops up 500.00 -> 400.00 pays the amount owed, 100.00 to available; owed 0.00 |

**Why WAL-03 matters:** the natural code is "read the balance; if it covers the payment, write the hold". Two payments that arrive together both read 400.00, both see enough, and both hold 352.50: available ends at -305.00. Each request on its own is correct, which is why tests that send payments one after the other always pass. Only a test that sends them **at the same moment** (#9, #11) shows the bug. This is hard case 4.

## Open questions

1. **Who can post a correction entry (WAL-02):** US-12 says a mistake is fixed with a new, reversing entry with a reason, but not who may do it. **Decided by Mohammed Ahmed, 2026-12-12: only a support employee, through one endpoint that requires a reason and writes an audit record (D10).** Now part of WAL-02.
2. **A correction that would make the balance negative:** Sara was credited 500.00 by mistake and has already spent 400.00. Reversing the full 500.00 would leave available at -400.00. The first proposal (reverse only what is left and handle the rest outside the system) kept the balance at 0.00 but lost track of the 400.00. **Decided by Mohammed Ahmed, 2026-12-12: reverse what is available and record the rest as an amount owed, paid first from later top-ups.** Now WAL-07.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Wallet with no entries / with entries | new wallet; wallet after top-ups and holds | WAL-01 |
| Entry saved / entry fails | normal operation; database error while saving the entry | WAL-02 |
| Change or delete an existing entry | update, delete | WAL-02 |
| Who posts a correction | support employee; customer or agent | WAL-02 |
| Simultaneous payments that all fit | sum of totals <= available | WAL-03 |
| Simultaneous payments that do not all fit | sum of totals > available | WAL-03 |
| Agent float enough / too low | float >= amount; float < amount | WAL-04 |
| Simultaneous operations on one float | two cash top-ups at the same moment | WAL-04 |
| Simultaneous different operations on one wallet | top-ups, holds and releases together | WAL-05 |
| Amounts floats cannot store exactly | 5.10, 5.20, 33.33 | WAL-06 |
| Correction larger / not larger than available | reverse 500.00 with 100.00 left; reverse 50.00 with 1,000.00 | WAL-07, WAL-02 |
| Top-up while an amount is owed | top-up smaller than, equal to, larger than the amount owed | WAL-07 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Wallet balance vs total | available 352.50 and 352.49 for a total of 352.50 (see also PAY-02) | WAL-03 |
| Agent float vs amount | float 500.00 with top-ups of 500.00 and 500.01 | WAL-04 |
| Number of simultaneous payments | 2 and 50 | WAL-03 |
| Balance after the last hold | exactly 0.00 | WAL-03 |
| Top-up vs amount owed | owed 400.00 with top-ups of 300.00, 400.00 and 400.01 | WAL-07 |

### Chosen values

Sara starts with 1,000.00 available and 0.00 held; the agent starts with a float of 1,000.00. Each row starts from this state unless it says otherwise.

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | read the balance of a new wallet | no entries | `available: "0.00"`, `held: "0.00"` | WAL-01 |
| 2 | entries: +1,000.00 top-up, hold 352.50, hold 147.50 | balance from entries | `available: "500.00"`, `held: "500.00"`; equals the sum of the entries | WAL-01 |
| 3 | Sara tops up 500.00 by card | one entry per change | available 1,500.00; one entry +500.00, type `TOPUP`, reference, timestamp, actor Sara | WAL-02 |
| 4 | Sara tops up 500.00; the database fails while saving the entry | all or nothing | error; available 1,000.00; no entry | WAL-02 |
| 5 | try to update the amount of the entry from #3 | entries are never changed | refused; the entry is unchanged | WAL-02 |
| 6 | try to delete the entry from #3 | entries are never deleted | refused; the entry still exists | WAL-02 |
| 7 | list every API endpoint | no direct balance setting | no endpoint sets a balance value | WAL-01 |
| 8 | Sara has 352.50 available; one 352.50 payment | balance ends exactly at 0.00 | `FundsHeld`; available 0.00, held 352.50 | WAL-03 |
| 9 | Sara has 400.00 available; two 352.50 payments at the same moment | hard case 4 | exactly one `FundsHeld`, the other `Rejected` (`INSUFFICIENT_FUNDS`); available 47.50, held 352.50; available never below 0.00 | WAL-03 |
| 10 | Sara has 800.00 available; two 352.50 payments at the same moment | both fit | both `FundsHeld`; available 95.00, held 705.00 | WAL-03 |
| 11 | 50 payments of 100.00 (bill 97.50, fee 2.50) at the same moment; velocity threshold raised for the test | NFR-1 load | exactly 10 `FundsHeld`, 40 `Rejected` (`INSUFFICIENT_FUNDS`); available 0.00, held 1,000.00; available never below 0.00 in any run | WAL-03 |
| 12 | agent cash top-up of 500.00 for Sara | normal cash top-up | float 500.00; Sara 1,500.00; 2 entries (agent -500.00, Sara +500.00) with one reference; no commission | WAL-04 |
| 13 | float 500.00; cash top-up of 500.00 | float exactly enough | passes; float 0.00 | WAL-04 |
| 14 | float 500.00; cash top-up of 500.01 | one piaster short | `INSUFFICIENT_AGENT_FLOAT`; float 500.00; Sara unchanged; no entries | WAL-04 |
| 15 | float 1,000.00; two cash top-ups of 600.00 (for Sara and Omar) at the same moment | race on the float | exactly one passes, the other `INSUFFICIENT_AGENT_FLOAT`; float 400.00, never below 0.00 | WAL-04 |
| 16 | the agent's cash top-up entry for Sara cannot be saved | both sides or neither | rolled back: float 1,000.00, Sara 1,000.00, no entries | WAL-04, WAL-02 |
| 17 | 10 card top-ups of 100.00 at the same moment | no lost updates | available 2,000.00; 10 entries | WAL-05 |
| 18 | held 122.50 from a refused AquaCo payment (available 877.50); its release and a new 352.50 hold at the same moment | different operations together | available 647.50, held 352.50 | WAL-05 |
| 19 | top-ups of 5.10 and 5.20 | exact decimals | available 1,010.30 exactly | WAL-06 |
| 20 | Sara has 100.00 available; 3 payments with totals of 33.33 each, one after the other | exact decimals | available 0.01 | WAL-06 |
| 21 | float 400.00; at the same moment the agent pays Sara's 352.50 bill from the float (US-40) and makes a 300.00 cash top-up for Omar | payment hold and top-up race on one float | exactly one succeeds (the payment `FundsHeld`, or the top-up); the other is rejected (`INSUFFICIENT_FUNDS` or `INSUFFICIENT_AGENT_FLOAT`); float ends at 47.50 or 100.00, never below 0.00 | WAL-04 |
| 22 | a support employee posts a correction of -50.00 on Sara's wallet with the reason "duplicate top-up" | allowed actor | a new entry -50.00 with the reason; available 950.00; an audit record with who, when and why; the original entry unchanged | WAL-02 |
| 23 | Sara (or an agent) calls the correction endpoint | not allowed | refused with `FORBIDDEN`; no entry; available 1,000.00 | WAL-02 |
| 24 | a support employee posts a correction with no reason | reason required (D10) | refused with `REASON_REQUIRED`; no entry | WAL-02 |
| 25 | Sara has 100.00 available after spending a mistaken 500.00 credit; support reverses 500.00 | correction larger than available | reversal entry -100.00; amount owed 400.00; available 0.00, never below 0.00 | WAL-07 |
| 26 | after #25, Sara tops up 300.00 by card | top-up smaller than the amount owed | 300.00 pays the amount owed; owed 100.00; available 0.00 | WAL-07 |
| 27 | after #25, Sara tops up 400.00 | top-up equal to the amount owed | owed 0.00; available 0.00 | WAL-07 |
| 28 | after #25, an agent cash top-up of 400.01 for Sara | one piaster more than owed; agent top-ups count too | owed 0.00; available 0.01; float down 400.01 | WAL-07 |

**Mutants these values should catch** (mutation testing):

| Mutant | Caught by |
|---|---|
| the balance is read from a stored column instead of the entries | #2 |
| the balance is returned as a number, or without 2 decimals | #1 and #2 |
| the entry is saved in a separate transaction from the balance change | #4 and #16 |
| entries can be updated or deleted | #5 and #6 |
| an endpoint sets a balance directly | #7 |
| customers or agents can post corrections | #23 |
| a correction is accepted without a reason or audit record | #22 and #24 |
| `available > total` instead of `>=` | #8 |
| no lock: read the balance, then write the hold | #9 and #11 |
| the lock is taken after the balance is read | #9 and #11 |
| the agent float has no lock or no `>=` check | #13, #14, #15 and #21 |
| payments and cash top-ups use different locks on the same float | #21 |
| the cash top-up debits the float but the credit fails silently | #16 |
| read-modify-write of a balance loses an update | #17 and #18 |
| floating point used for money | #19 and #20 |
| a correction takes available below 0.00 | #25 |
| the amount owed is forgotten (not recorded) | #25 and #26 |
| a top-up goes to available before paying the amount owed | #26 |
| the amount owed is overpaid or paid twice | #27 and #28 |
| agent cash top-ups do not pay the amount owed | #28 |

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-12 | (pending: Mohammed) | Draft from hard case 4, US-03, US-05, US-07, US-08, US-11, US-12, US-26, US-40, A3, NFR-1, E5, LIM-08 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 and 2 decided by Mohammed Ahmed: only support posts corrections (WAL-02), WAL-07 added (amount owed); test values #22 to #28. No open questions left |
