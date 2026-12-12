# SPEC: Fees (v0.3, draft)

Testable rules for the **Fees & Commissions** module. Every fee test must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | US-34 (fee by bill type), US-35 (promotion), US-45 (fees in configuration); ambiguity decisions D5 (rounding) and D6 (promotion dates) in `docs/requirements.md`; US-45 (a payment in progress keeps its fee) for FEE-06; US-34 (inquiry shows fee and total) for FEE-07; open questions 1 and 2 below, decided by Mohammed Ahmed on 2026-12-12 |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** the service fee for one payment or inquiry, given the bill type, the biller, the bill amount and the time.
- **Out:** the agent commission (its own SPEC, see Open questions), payment limits (min 5.00 / max 10,000.00, daily limits, owned by Payment Processing), editing fee values (US-45).
- **Input domain:** amounts in EGP with at most 2 decimals, from 5.00 to 10,000.00 (the single-payment limits). The fee values below are the **current configuration values**; tests read them from configuration, not hard-coded constants.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| FEE-01 | Electricity and water bills have a fixed fee of 2.50 EGP, whatever the amount. | none: same fee from 5.00 to 10,000.00 | electricity 350.00 -> fee 2.50, total 352.50 | water 120.00 -> fee 2.50, total 122.50 |
| FEE-02 | Mobile top-up fee = 1.5% of the amount, rounded by FEE-04, with a minimum of 1.00 EGP. | the minimum stops applying when the rounded 1.5% is above 1.00: 66.99 -> 1.00, 67.00 -> 1.01 | 100.00 -> 1.50 | 50.00 -> 1.00 (1.5% = 0.75, so the minimum) |
| FEE-03 | Internet fee = 2.00 EGP when the amount is 200.00 EGP or less, 4.00 EGP when it is above 200.00. | exactly 200.00 is "or less": 200.00 -> 2.00, 200.01 -> 4.00 | 150.00 -> 2.00 | 350.00 -> 4.00 |
| FEE-04 | Fees are calculated with exact decimals (never floating point) and rounded **half up** to 0.01 EGP. The agent commission uses the same rounding (open question 1; tested in the commission SPEC). | a third decimal of exactly 5 rounds up: 1.005 -> 1.01 | 1.5% of 123.45 = 1.85175 -> 1.85 | 1.5% of 67.00 = 1.005 -> 1.01 |
| FEE-05 | During a promotion, payments to the promotion's one biller have a 0.00 fee. The start and end days are both included, in Cairo time. Other billers keep their normal fee. | first minute of the start day and last minute of the end day are inside; one minute before or after is outside | AquaCo promotion 2026-12-01 to 2026-12-07, water 120.00 paid 2026-12-03 -> fee 0.00, total 120.00 | same promotion, ElectroCo 350.00 paid 2026-12-03 -> fee 2.50 |
| FEE-06 | The fee (including any promotion) is decided once, at the moment the payment is **created**, in Cairo time, and is then frozen. Later steps (biller timeout, `Unknown`, retries, completion) never change it, and neither does an admin changing the fee value (US-45); the new value applies to payments created after the change. | created on the last minute of a promotion -> 0.00, even if it completes after the promotion ends | AquaCo promotion ends 2026-12-07 23:59; water 120.00 created 2026-12-07 23:58, times out, completes 2026-12-08 00:10 -> fee 0.00 | water 120.00 created 2026-12-08 00:00 -> fee 2.50, even though an earlier payment completed at 00:10 with 0.00 |
| FEE-07 | The total the customer pays (and the amount held) = bill amount + fee, calculated with exact decimals. The fee is never taken out of the bill amount. | a 0.00 fee gives a total equal to the bill amount | electricity 350.00 + 2.50 -> total 352.50 | AquaCo water 120.00 during the promotion + 0.00 -> total 120.00 |

**Why FEE-04 matters:** in plain JavaScript, `(67 * 0.015).toFixed(2)` gives `"1.00"`, because `0.015` can't be stored exactly as a float. The correct fee is **1.01**. This is the boundary value most likely to catch a `number`-based implementation.

## Open questions

1. **Commission rounding:** the agent commission is 40% of the fee, and a fee like 1.86 gives 0.744. Does FEE-04's half-up rounding apply to the commission too? **Decided by Mohammed Ahmed, 2026-12-12: yes, half up to 0.01 EGP, the same as fees.** Noted in FEE-04; the commission SPEC must use it.
2. **Which timestamp decides the promotion:** **Decided by Mohammed Ahmed, 2026-12-12: the payment creation time, in Cairo time; the fee is then frozen.** Now FEE-06.

## Test design (partitions, boundaries, chosen values)

### Partitions

| Group | Inputs | Rule |
|---|---|---|
| Fixed-fee bill types | electricity, water, any amount from 5.00 to 10,000.00 | FEE-01 |
| Mobile, minimum applies | amounts where rounded 1.5% <= 1.00 (5.00 to 66.99) | FEE-02 |
| Mobile, percentage applies | amounts where rounded 1.5% > 1.00 (67.00 to 10,000.00) | FEE-02 |
| Internet, low | 5.00 to 200.00 | FEE-03 |
| Internet, high | 200.01 to 10,000.00 | FEE-03 |
| Promotion biller, inside the dates | promo biller, start day 00:00 to end day 23:59 Cairo | FEE-05 |
| Outside the promotion | other biller, or any time outside the dates | FEE-05 |
| Payment finishing after it was created | created at one time, completed later | FEE-06 |
| Fee value changed by an admin | change made while a payment is in progress | FEE-06 |
| Total | any bill amount with its fee | FEE-07 |

### Boundaries

| Boundary | Values to test | Rule |
|---|---|---|
| Mobile minimum / percentage | 66.99 and 67.00 | FEE-02, FEE-04 |
| Mobile top of the range | 10,000.00 | FEE-02 |
| Internet low / high | 200.00 and 200.01 | FEE-03 |
| Promotion start | 2026-11-30 23:59 and 2026-12-01 00:00 Cairo | FEE-05 |
| Promotion end | 2026-12-07 23:59 and 2026-12-08 00:00 Cairo | FEE-05 |
| Created vs completed | created 2026-12-07 23:58, completed 2026-12-08 00:10 | FEE-06 |

### Chosen values

| # | Input | Why | Expected fee | Rule |
|---|---|---|---|---|
| 1 | electricity 350.00 | fixed-fee group | 2.50 | FEE-01 |
| 2 | water 10,000.00 | fixed fee does not grow with the amount | 2.50 | FEE-01 |
| 3 | mobile 50.00 | minimum group | 1.00 | FEE-02 |
| 4 | mobile 66.99 | last value of the minimum group (1.00485 -> 1.00) | 1.00 | FEE-02, FEE-04 |
| 5 | mobile 67.00 | first value of the percentage group (1.005 -> 1.01) | 1.01 | FEE-02, FEE-04 |
| 6 | mobile 123.45 | rounding down (1.85175 -> 1.85) | 1.85 | FEE-04 |
| 7 | internet 200.00 | boundary, low side | 2.00 | FEE-03 |
| 8 | internet 200.01 | boundary, high side | 4.00 | FEE-03 |
| 9 | AquaCo water 120.00 at 2026-12-01 00:00 Cairo | first minute of the promotion | 0.00 | FEE-05 |
| 10 | AquaCo water 120.00 at 2026-11-30 23:59 Cairo | one minute before | 2.50 | FEE-05 |
| 11 | AquaCo water 120.00 at 2026-12-07 23:59 Cairo | last minute of the promotion | 0.00 | FEE-05 |
| 12 | AquaCo water 120.00 at 2026-12-08 00:00 Cairo | one minute after | 2.50 | FEE-05 |
| 13 | ElectroCo electricity 350.00 at 2026-12-03 12:00 Cairo | other biller during the promotion | 2.50 | FEE-05 |
| 14 | AquaCo water 120.00 created 2026-12-07 23:58 Cairo, `Unknown`, completed 2026-12-08 00:10 | created inside, completed outside the promotion | 0.00 | FEE-06 |
| 15 | AquaCo water 120.00 created 2026-12-08 00:00 Cairo | created after the promotion | 2.50 | FEE-06 |
| 16 | electricity 350.00 created 10:00 (fee 2.50, `SentToBiller`); admin changes the electricity fee to 3.00 at 10:01; the payment completes 10:02 | admin change during a payment | 2.50 | FEE-06 |
| 17 | electricity 350.00 created 10:05, after the change in #16 | new value applies to new payments without a restart | 3.00 | FEE-06 |
| 18 | mobile 123.45 | total = amount + fee (US-34) | 1.85, total 125.30 | FEE-07 |
| 19 | mobile 10,000.00 | top of the percentage group | 150.00 | FEE-02 |

**Mutants these values should kill** (mutation testing): `<=` -> `<` in FEE-03 (killed by #7), `>` -> `>=` or a float-based percentage in FEE-02 (killed by #5), half-up -> half-even or truncation (killed by #5), an exclusive end date in FEE-05 (killed by #11), using UTC instead of Cairo time (killed by #9 or #12), recalculating the fee at completion instead of creation (killed by #14), reading the fee value again after an admin change (killed by #16), caching fee values at start-up (killed by #17), leaving the fee out of the total or subtracting it (killed by #18), computing the fixed fee as a percentage (killed by #2), a maximum fee cap on mobile (killed by #19).

## Approval

| Version | Date | Approved by | Notes |
|---|---|---|---|
| 0.1 | 2026-12-02 | (pending: Mohammed) | Draft from US-34, US-35, D5, D6 |
| 0.2 | 2026-12-12 | (pending: Mohammed) | Open questions 1 and 2 decided by Mohammed Ahmed: FEE-04 covers commission rounding, FEE-06 added. No open questions left |
| 0.3 | 2026-12-12 | (pending: Mohammed) | Review fixes: FEE-06 covers admin fee changes (US-45), FEE-07 added (total), test values #16 to #19, 4 more mutants |
