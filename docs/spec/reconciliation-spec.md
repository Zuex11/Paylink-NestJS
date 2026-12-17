# SPEC: Reconciliation (v0.2, draft)

Testable rules for the **Reconciliation** module: comparing each biller's daily settlement file with PayLink's own payments, resolving `Unknown` payments, and listing every difference in a report for support. Every reconciliation test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | Hard case 7 (brief section 2.7); FR-26; brief section 2.2 step 9 (night reconciliation); US-47 (daily reconciliation report), US-31 (resolving an `Unknown` payment), US-41 (support only, `FORBIDDEN` for customers); team decision D8 (one file per biller per day, same-day payments only) in `docs/requirements.md`; PAY-01, PAY-03, PAY-04, PAY-06 in `payment-states-spec.md`; CB-05 in `topupnet-callbacks-spec.md` (conflicting callbacks are reported); B7 (30-minute callback wait); open questions 1 to 4 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** reading one settlement file (reference, amount, date per line), choosing the PayLink payments to compare it with, the result for every payment and every line (matched, resolved, or a difference), the changes reconciliation may make to `Unknown` payments, and the report support reads.
- **Out:** the money effects of `Completed` and `Refunded` (`payment-states-spec.md`), paying the biller what PayLink owes and the refund deductions of D9 (US-48), the NetCo batch biller (optional in the brief), moving Reconciliation to a message broker (an ADR).
- **Input domain:** a settlement file for one biller and one Cairo day, with 0 or more lines; PayLink's payments to that biller sent on that day, in any state; amounts in EGP with 2 decimals.
- **Configuration:** none of these rules has a configurable value.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| REC-01 | Each biller sends one settlement file per day (D8). Reconciliation compares it **only** with PayLink's payments to **that biller** that were **sent to the biller on that Cairo day**, even if the biller received them after midnight. Every one of those payments and every line of the file ends in exactly one result: matched, resolved (REC-03) or a difference (REC-04). | sent 00:00:00 Cairo -> in that day's comparison; sent 23:59:59 the day before -> not | ElectroCo's file for 2026-12-12 is compared with ElectroCo payments sent on 2026-12-12 | the same file never touches AquaCo payments |
| REC-02 | A payment that PayLink has as `Completed` and that the file lists **with the same amount** is **matched**. The amount compared is the **bill amount** the biller received, never the total with PayLink's fee. Amounts must be exactly equal. | 350.00 vs 350.00 -> matched; 350.00 vs 350.01 -> a difference | `Completed` bill 350.00 (total 352.50), file line 350.00 -> matched | `Completed` bill 350.00, file line 350.01 -> not matched (REC-04) |
| REC-03 | Reconciliation resolves `Unknown` payments (PAY-06): one that **is** in the file becomes `Completed` (PAY-03: the hold becomes a charge); one that is **not** in the file becomes `Failed` then `Refunded` (PAY-04: the money returns). Both are listed in the report as resolved. | in the file -> `Completed`; not in the file -> `Refunded` | `Unknown` payment of 352.50 in the file -> `Completed`, held 0.00 | `Unknown` payment of 352.50 not in the file -> `Failed` -> `Refunded`, available back up by 352.50 |
| REC-04 | Every other mismatch is a **difference** (a `Failed` payment is already `Refunded` by then, PAY-04, so both count as "Failed in PayLink"): it is listed in the report for support with its type and both records (PayLink's and the file's), and **nothing changes automatically**. The types are: "Failed in PayLink, received by biller" (hard case 7); "Completed in PayLink, missing from file"; "Amount differs"; "Unknown reference in file"; "Conflicting callback" (CB-05); "Duplicate line in file" (every line after the first with the same reference; the first is compared normally). | a `Failed` or `Refunded` payment in the file -> flagged, never changed | the file lists PL-2026-000300, which PayLink has as `Refunded` -> flagged "Failed in PayLink, received by biller"; still `Refunded`, no money moves | the file lists PL-2026-999999, which PayLink does not know -> flagged "Unknown reference in file" |
| REC-05 | The report shows, per biller and day, the number of matched payments, the resolved payments, and the list of differences. Only support employees can open it; anyone else gets `FORBIDDEN`. | support -> report; customer or agent -> `FORBIDDEN` | support opens ElectroCo 2026-12-12 -> matched 1, resolved 2, differences 4 (see the chosen values) | Sara calls the report endpoint -> `FORBIDDEN` |
| REC-06 | A payment still `SentToBiller` when the file is processed (its callback wait has not run out, CB-06): if the file lists it, it becomes `Completed` (the biller confirms it, PAY-03); if not, it is left as it is and **not** flagged. | in the file -> `Completed`; not in the file -> unchanged, no difference | TopUpNet top-up sent 23:50, still `SentToBiller`, listed in the file -> `Completed` | the same top-up not listed -> still `SentToBiller`, not in the report |
| REC-07 | Processing the same biller's file for the same day again changes **no** payment and **replaces** that day's report; it never adds duplicate rows. | 1st run -> changes and report; 2nd run -> same report, no changes | the ElectroCo 2026-12-12 file is processed twice -> PL-2026-000302 completed once; the report still shows 4 differences | PL-2026-000303 is refunded once, not twice |

**Why REC-04 matters:** when the biller says it received a payment that PayLink already refunded, the tempting fix is to make the data agree, by moving the payment to `Completed` or charging the customer again. That breaks PAY-01 (`Refunded` is final) and takes money from a customer without a human checking who is right: the biller's file can be wrong too. Hard case 7 asks only for the difference to be **flagged** for support, which is what test #4 checks.

## Open questions

1. **Payments near midnight:** **Decided by Mohammed Ahmed, 2026-12-12: a payment belongs to the Cairo day it was sent to the biller; a payment the biller files under the next day shows as a difference in both reports, and support clears it.** Now part of REC-01.
2. **A payment still waiting:** **Decided by Mohammed Ahmed, 2026-12-12: if the file lists it, it becomes `Completed`; if not, it is left alone and not flagged.** Now REC-06.
3. **The same file processed twice:** **Decided by Mohammed Ahmed, 2026-12-12: the second run changes no payment and replaces that day's report.** Now REC-07.
4. **The same reference twice in one file:** **Decided by Mohammed Ahmed, 2026-12-12: the first line is compared normally; every extra line is flagged "Duplicate line in file".** Now part of REC-04.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Payments in scope / out of scope | this biller and this day; other biller; other day | REC-01 |
| `Completed`, in the file, same amount | matched | REC-02 |
| `Completed`, in the file, different amount | difference | REC-02, REC-04 |
| `Completed`, not in the file | difference | REC-04 |
| `Unknown`, in / not in the file | resolved | REC-03 |
| `Failed` or `Refunded`, in the file | difference (hard case 7) | REC-04 |
| File line with no PayLink payment | difference | REC-04 |
| Conflicting callback logged that day | difference | REC-04 |
| Who opens the report | support; customer; agent | REC-05 |
| Payment still `SentToBiller` | in the file; not in the file | REC-06 |
| File processed again | 1st and 2nd run of the same file | REC-07 |
| Same reference twice in the file | 2 lines for one payment | REC-04 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Day of a payment | sent 2026-12-11 23:59:59 and 2026-12-12 00:00:00 Cairo | REC-01 |
| Amount | file 350.00 and 350.01 for a 350.00 bill | REC-02 |
| Amount compared | bill 350.00 vs total 352.50 | REC-02 |
| Sent vs received near midnight | sent 23:59:55 on 12-12, received 00:00:03 on 12-13 | REC-01 |

### Chosen values

The ElectroCo settlement file for 2026-12-12 is processed. Every ElectroCo bill is 350.00 with a 2.50 fee (total 352.50). The payments and file lines are:

| Reference | PayLink (sent 2026-12-12) | In the file |
|---|---|---|
| PL-2026-000301 | `Completed` | 350.00 |
| PL-2026-000302 | `Unknown`, 352.50 held | 350.00 |
| PL-2026-000303 | `Unknown`, 352.50 held | no |
| PL-2026-000300 | `Refunded` (ElectroCo refused it earlier that day, so it went `Failed` -> `Refunded` at once, PAY-04) | 350.00 |
| PL-2026-000304 | `Completed` | no |
| PL-2026-000305 | `Completed` | 350.01 |
| PL-2026-999999 | no such payment | 350.00 |

Rows #9 to #19 are separate runs and are not part of the totals in #8.

| # | Situation | Why | Expected | Rule |
|---|---|---|---|---|
| 1 | PL-2026-000301 | matched, bill amount compared | matched; nothing changes | REC-02 |
| 2 | PL-2026-000302 | `Unknown`, in the file | `Completed`; held 0.00; fee income +2.50; listed as resolved | REC-03 |
| 3 | PL-2026-000303 | `Unknown`, not in the file | `Failed` -> `Refunded`; customer's available +352.50, held 0.00; listed as resolved | REC-03 |
| 4 | PL-2026-000300 | hard case 7 | flagged "Failed in PayLink, received by biller" with both records; still `Refunded`; no ledger entry | REC-04 |
| 5 | PL-2026-000304 | `Completed`, missing from the file | flagged "Completed in PayLink, missing from file"; still `Completed` | REC-04 |
| 6 | PL-2026-000305 | one piaster different | flagged "Amount differs" (350.00 vs 350.01); still `Completed` | REC-02, REC-04 |
| 7 | PL-2026-999999 | line with no payment | flagged "Unknown reference in file" | REC-04 |
| 8 | the whole run | report totals | matched 1; resolved 2; differences 4 (#4 to #7), each with its type and both records | REC-05 |
| 9 | an ElectroCo payment sent 2026-12-11 23:59:59, `Completed`, not in this file | other day | not in this report | REC-01 |
| 10 | an ElectroCo payment sent 2026-12-12 00:00:00, `Completed`, in the file | first second of the day | matched | REC-01 |
| 11 | an AquaCo `Unknown` payment sent 2026-12-12 | other biller | unchanged by the ElectroCo file; still `Unknown` | REC-01 |
| 12 | TopUpNet logged a "conflicting callback" (CB-05) for PL-2026-000200 on 2026-12-12; the TopUpNet file is processed | conflicting callback | flagged "Conflicting callback"; payment unchanged | REC-04 |
| 13 | a support employee opens the ElectroCo 2026-12-12 report | allowed | the report from #8 | REC-05 |
| 14 | Sara, or an agent, opens it | not allowed | `FORBIDDEN` | REC-05 |
| 15 | ElectroCo payment sent 2026-12-12 23:59:55, `Completed`; ElectroCo lists it in its 2026-12-13 file | near midnight | 12-12 report: "Completed in PayLink, missing from file"; 12-13 report: "Unknown reference in file"; payment unchanged | REC-01, REC-04 |
| 16 | TopUpNet top-up sent 23:50, still `SentToBiller`, listed in the TopUpNet file | still waiting, confirmed by the file | `Completed`; listed as resolved | REC-06 |
| 17 | the same top-up, not listed | still waiting, not in the file | still `SentToBiller`; not in the report | REC-06 |
| 18 | the ElectroCo 2026-12-12 file from the main table is processed a second time | re-run | no payment changes (PL-2026-000302 completed once, PL-2026-000303 refunded once, no new ledger entries); one report, still matched 1, resolved 2, differences 4 | REC-07 |
| 19 | the file lists PL-2026-000301 twice, both 350.00 | duplicate line | PL-2026-000301 matched; the second line flagged "Duplicate line in file" | REC-04 |

**Mutants these values should catch** (mutation testing):

| Mutant | Caught by |
|---|---|
| the total (with the fee) is compared instead of the bill amount | #1 |
| an `Unknown` payment found in the file is left `Unknown` | #2 |
| an `Unknown` payment not in the file is left `Unknown`, or completed | #3 |
| a `Refunded` payment found in the file is changed (completed, or charged again) | #4 |
| a missing `Completed` payment is not flagged | #5 |
| amounts compared with rounding or `<=` instead of exact equality | #6 |
| file lines without a payment are skipped silently | #7 |
| a result counted twice, or a payment or line with no result | #8 |
| payments compared by UTC day, or from every day | #9 and #10 |
| payments of every biller compared with one biller's file | #11 |
| conflicting callbacks not in the report | #12 |
| the report open to customers or agents | #14 |
| payments grouped by the time the biller answered instead of the sent time | #15 |
| a waiting `SentToBiller` payment is flagged or failed | #17 |
| a `SentToBiller` payment in the file is not completed | #16 |
| a re-run refunds or completes again, or adds report rows | #18 |
| a duplicate line counted as a second match | #19 |

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-12 | (pending: Mohammed) | Draft from hard case 7, FR-26, brief section 2.2 step 9, US-47, US-31, US-41, D8, PAY-01, PAY-03, PAY-04, PAY-06, CB-05 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 to 4 decided by Mohammed Ahmed: sent day (REC-01), REC-06 (still waiting), REC-07 (re-run), duplicate lines (REC-04); test values #15 to #19. No open questions left |
