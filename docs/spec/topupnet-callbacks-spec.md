# SPEC: TopUpNet callbacks (v0.2, draft)

Testable rules for **asynchronous biller callbacks** in Biller Integration: TopUpNet replies "accepted" first and calls PayLink's callback URL minutes later with "success" or "failed", and may call it more than once. Every callback test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | Hard case 6 (brief section 2.7); FR-14; US-32 (TopUpNet callbacks and duplicates), US-20 (TopUpNet amount entered by the customer), US-31 (a callback resolves an `Unknown` payment); team decision B7 (30-minute callback wait) in `docs/requirements.md`; PAY-01, PAY-03 to PAY-07 in `payment-states-spec.md`; NOT-05 in `notifications-spec.md`; open questions 1 to 3 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** what PayLink does and answers when a TopUpNet callback arrives, and how it checks the callback came from TopUpNet: first callback, duplicate, simultaneous duplicates, a callback with an unknown reference, a callback that contradicts the final result, and no callback at all.
- **Out:** the state rules and money effects themselves (`payment-states-spec.md`; this SPEC only says which of them a callback triggers), notifications (`notifications-spec.md`), repeated requests from the app (`idempotency-spec.md`), ElectroCo and AquaCo, which answer synchronously.
- **Input domain:** a callback with a payment reference and a result ("success" or "failed"); the payment's state when it arrives (`SentToBiller`, `Unknown`, `Completed`, `Refunded`, or no such payment); 1 or more callbacks for the same reference, one after another or at the same moment.
- **Configuration:** the callback wait (30 minutes, B7) is a **current configuration value**; tests read it from configuration. A payment keeps the value it was sent with (PAY-07). The shared secret for signatures (CB-08) is configuration too, kept in the environment (`.env`), never in the repository.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| CB-01 | The **first** callback for a payment in `SentToBiller` or `Unknown` decides its result: "success" -> `Completed` (PAY-03: the hold becomes a charge, the fee is credited); "failed" -> `Failed` then `Refunded` (PAY-04: the hold goes back to available). | `SentToBiller` and `Unknown` are both resolved by a callback | Sara's 100.00 TopUpNet top-up (fee 1.50, total 101.50) is `SentToBiller`; callback "success" -> `Completed`, held 0.00, available 898.50, fee income +1.50 | callback "failed" -> `Failed` -> `Refunded`, available 1,000.00, held 0.00 |
| CB-02 | A callback for a payment that already has its final result, **with the same result**, is a duplicate: nothing changes (one charge, one fee, one set of notifications) and PayLink logs "duplicate callback". | 1st "success" -> applied; 2nd and later "success" -> ignored and logged | `Completed` payment, a 2nd "success" arrives -> still `Completed`, one charge, one fee, "duplicate callback" logged | a 5th "success" arrives an hour later -> same: ignored and logged |
| CB-03 | When several callbacks for the same payment arrive **at the same moment**, exactly one is applied; the others are handled as duplicates (CB-02). | 2 simultaneous callbacks -> 1 applied, 1 logged duplicate | 2 "success" callbacks arrive together -> `Completed` once; held 0.00; fee income +1.50 once; 1 "duplicate callback" log line | 10 "success" callbacks arrive together -> still one charge and one fee; 9 duplicates logged |
| CB-04 | A callback with a reference PayLink does not know is **rejected and logged**; nothing changes. | known reference -> processed; unknown -> rejected | callback for `PL-2026-999999` (no such payment) -> rejected, logged, no payment or balance changes | a callback with an empty reference -> rejected, logged |
| CB-05 | A callback whose result **contradicts** the payment's final result never changes it (final states are final, PAY-01), and is logged as "conflicting callback", and is **flagged in the reconciliation report** for support to review, like a settlement-file difference (hard case 7). | same result -> duplicate (CB-02); opposite result -> conflict | `Completed` payment, then a "failed" callback -> stays `Completed`, no refund, "conflicting callback" logged | `Refunded` payment, then a "success" callback -> stays `Refunded`, no charge, "conflicting callback" logged |
| CB-06 | When no callback arrives within the callback wait (30 minutes) after the payment was sent, the payment becomes `Unknown`, the money stays held, and the re-queries of PAY-05 start. A later callback resolves it (CB-01). | callback at 29 minutes -> CB-01 from `SentToBiller`; none by 30 minutes -> `Unknown` | sent 10:00, callback "success" at 10:29 -> `Completed`, never `Unknown` | sent 10:00, no callback -> `Unknown` at 10:30; callback "success" at 10:40 -> `Completed` |
| CB-07 | PayLink answers every callback over HTTP. A first, duplicate or conflicting callback gets **200 OK** (received; TopUpNet sends nothing more). A callback with an unknown reference gets **404** with `PAYMENT_NOT_FOUND`. A callback with a missing or wrong signature gets **401** (CB-08). | known reference -> 200 whatever the outcome; unknown -> 404 | a duplicate "success" -> 200 OK, nothing changes | a callback for `PL-2026-999999` -> 404 `PAYMENT_NOT_FOUND` |
| CB-08 | Every callback must carry a signature made by TopUpNet with the shared secret from configuration (an HMAC of the callback body, in a header). A callback with a missing or wrong signature is refused with 401, logged, and nothing changes. It is checked **before** anything else, so an unsigned callback cannot even learn whether a reference exists. | correct signature -> processed; missing, wrong, or for a changed body -> 401 | signed "success" for PL-2026-000200 -> processed (CB-01) | the same body with the result changed to "failed" after signing -> 401, logged, payment unchanged |

**Why CB-03 matters:** the natural code is "load the payment; if it is still `SentToBiller`, complete it". Two "success" callbacks that arrive together both load the payment while it is still `SentToBiller`, and both complete it: the hold is charged twice and the fee is credited twice. Sending the duplicate a minute later (CB-02) never shows this; only callbacks sent **at the same moment** (#6) do. This is the hidden half of hard case 6.

## Open questions

1. **What PayLink answers TopUpNet:** **Decided by Mohammed Ahmed, 2026-12-12: 200 OK for first, duplicate and conflicting callbacks; 404 `PAYMENT_NOT_FOUND` for an unknown reference.** Now CB-07.
2. **What happens to a conflicting callback:** **Decided by Mohammed Ahmed, 2026-12-12: also flag it in the reconciliation report for support.** Now part of CB-05; the reconciliation SPEC must include it.
3. **Proving the callback came from TopUpNet:** **Decided by Mohammed Ahmed, 2026-12-12: callbacks are signed with a shared secret (HMAC header); missing or wrong signature -> 401, logged, nothing changes.** Now CB-08; the TopUpNet mock signs its callbacks, and the signing helper can be reused for ElectroCo v2.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| First callback | "success" or "failed" for `SentToBiller` | CB-01 |
| Callback for `Unknown` | "success" or "failed" after the wait ran out | CB-01, CB-06 |
| Duplicate, one after another | same result for a final payment | CB-02 |
| Duplicates at the same moment | 2 or more identical callbacks together | CB-03 |
| Unknown reference | no such payment; empty reference | CB-04 |
| Contradicting result | "failed" for `Completed`; "success" for `Refunded` | CB-05 |
| No callback | nothing within the wait | CB-06 |
| HTTP answer | first, duplicate, conflicting, unknown, unsigned | CB-07 |
| Signature | correct, missing, wrong secret, body changed after signing | CB-08 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Callback wait | callback at 29 minutes; none by 30 minutes | CB-06 |
| Number of simultaneous callbacks | 2 and 10 | CB-03 |
| First vs later callback | 1st and 2nd "success" | CB-01, CB-02 |
| Signature | correct signature, and the same body with one character changed | CB-08 |

### Chosen values

Every callback is correctly signed unless the row says otherwise. Sara has 1,000.00 available. The default payment is a TopUpNet prepaid top-up for phone 01000000000: amount 100.00, fee 1.50, total 101.50, reference PL-2026-000200, sent at 10:00, so it is `SentToBiller` with available 898.50 and held 101.50. Each row starts from this state.

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | callback "success" at 10:05 | first callback, success | `Completed`; held 0.00; available 898.50; fee income +1.50; 1 set of notifications | CB-01 |
| 2 | callback "failed" at 10:05 | first callback, failed | `Failed` -> `Refunded`; available 1,000.00; held 0.00; no fee income | CB-01 |
| 3 | after #1, a 2nd "success" at 10:06 | hard case 6 | still `Completed`; 1 charge; fee income +1.50 in total; no second notification; "duplicate callback" logged | CB-02 |
| 4 | after #1, a 5th "success" at 11:00 | late duplicate | same as #3 | CB-02 |
| 5 | after #2, a 2nd "failed" | duplicate failure | still `Refunded`; available 1,000.00; refunded once; "duplicate callback" logged | CB-02 |
| 6 | 2 "success" callbacks at the same moment | race | `Completed` once; held 0.00; available 898.50; fee income +1.50 once; 1 "duplicate callback" logged | CB-03 |
| 7 | 10 "success" callbacks at the same moment | race under load | one charge, one fee, one set of notifications; 9 duplicates logged | CB-03 |
| 8 | callback for `PL-2026-999999` | unknown reference | 404 `PAYMENT_NOT_FOUND`; logged; no payment, balance or ledger change | CB-04, CB-07 |
| 9 | callback with an empty reference | unknown reference | rejected; logged; nothing changes | CB-04 |
| 10 | after #1, a "failed" callback | contradicts `Completed` | still `Completed`; no refund; "conflicting callback" logged; a row in the reconciliation report for PL-2026-000200; 200 OK | CB-05, CB-07 |
| 11 | after #2, a "success" callback | contradicts `Refunded` | still `Refunded`; no charge; "conflicting callback" logged | CB-05 |
| 12 | callback "success" at 10:29 | inside the wait | `Completed`; never `Unknown` | CB-06, CB-01 |
| 13 | no callback by 10:30 | wait over | `Unknown` at 10:30; held 101.50; re-queries at 10:31, 10:35 and 10:45 | CB-06 |
| 14 | after #13, callback "success" at 10:40 | callback resolves `Unknown` (US-31) | `Completed`; held 0.00; no re-query at 10:45 | CB-06, CB-01 |
| 15 | after #13, callback "failed" at 10:40 | callback refuses an `Unknown` payment | `Failed` -> `Refunded`; available 1,000.00 | CB-06, CB-01 |
| 16 | the callback wait is changed to 45 minutes at 10:10; no callback | wait kept from when it was sent (PAY-07) | `Unknown` at 10:30, not 10:45 | CB-06 |
| 17 | a new top-up is sent at 11:00, after the change in #16; no callback | new value applies without a restart | `Unknown` at 11:45 | CB-06 |
| 18 | after #1, a 2nd "success" | duplicate reply | 200 OK; nothing changes | CB-07 |
| 19 | the first "success" callback | normal reply | 200 OK | CB-07 |
| 20 | callback "success" with no signature header | unsigned | 401; logged; still `SentToBiller`; held 101.50 | CB-08 |
| 21 | callback "success" signed with a wrong secret | forged | 401; logged; still `SentToBiller` | CB-08 |
| 22 | a signed "success" whose body is changed to "failed" before it arrives | body changed after signing | 401; logged; still `SentToBiller` | CB-08 |
| 23 | unsigned callback for `PL-2026-999999` | signature checked first | 401, not 404 | CB-08, CB-07 |

**Mutants these values should catch** (mutation testing):

| Mutant | Caught by |
|---|---|
| "success" and "failed" handled the wrong way round | #1 and #2 |
| every "success" charges again (no duplicate check) | #3 and #4 |
| a duplicate sends a second set of notifications | #3 |
| a duplicate "failed" refunds twice | #5 |
| "load, then complete" without a lock or a conditional update | #6 and #7 |
| an unknown reference creates a payment or throws an unhandled error | #8 and #9 |
| a contradicting callback changes a final state | #10 and #11 |
| the 10-second live-biller timeout used instead of the callback wait | #12 |
| no `Unknown` after the wait, or the money released | #13 |
| callbacks ignored once the payment is `Unknown` | #14 and #15 |
| the wait changed for payments already sent | #16 |
| the wait read once at start-up | #17 |
| a conflicting callback is only logged, not reported | #10 |
| a duplicate gets an error, so TopUpNet keeps resending | #18 |
| an unknown reference gets 200 or 500 | #8 |
| no signature check, or a missing signature accepted | #20 |
| the signature is checked against a fixed or empty secret | #21 |
| the signature does not cover the result field | #22 |
| the reference is looked up before the signature is checked | #23 |

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-12 | (pending: Mohammed) | Draft from hard case 6, FR-14, US-32, US-20, US-31, B7, PAY-01, PAY-03 to PAY-07, NOT-05 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 to 3 decided by Mohammed Ahmed: CB-07 (HTTP replies), conflicts reported (CB-05), CB-08 (signatures); test values #18 to #23. No open questions left |
