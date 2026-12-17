# SPEC: ElectroCo API v2 (v0.1, draft)

Testable rules for the **ElectroCo v2 change request**: ElectroCo announces a new API version in which field names change, amounts move from pounds to piasters, and every request must be signed (brief section 2.4). PayLink must absorb it by changing only the ElectroCo integration and configuration (brief section 3, item 5; NFR-4). Every test for it must name the rule ID it checks; the expected value comes from this file, never from the code.

| | |
|---|---|
| **Source requirements** | Brief section 2.4 (change request), section 3 item 5; NFR-4 (biller isolation); PAY-04, PAY-05 in `payment-states-spec.md`; REC-01 in `reconciliation-spec.md`; CB-08 in `topupnet-callbacks-spec.md` (same signing idea) |
| **Owner (approves)** | Mohammed Ahmed, requirements & product lead (Phase 2) |
| **Status** | Draft. Not approved yet |

## Scope

- **In:** what ElectroCo v2 expects on the wire (paths, field names, piaster amounts, signature headers) and how PayLink's ElectroCo adapter maps it to and from PayLink's own `Money` and answers.
- **Out:** everything outside Biller Integration. Payments, Wallet, Fees, Notifications, Reconciliation and Fraud do not change; their existing tests are the regression check (ECV2-07).
- **Configuration:** the shared secret is `ELECTROCO_SECRET`, kept in the environment (`.env`), never in the repository.

## Rules

| ID | Rule | Boundary | Example 1 | Example 2 |
|---|---|---|---|---|
| ECV2-01 | v2 lives under `/electroco/v2/`. Inquiry `GET /electroco/v2/bills/{meter}` answers `{ meter_id, due_piasters }`. Payment `POST /electroco/v2/payments` takes `{ client_ref, meter_id, amount_piasters }`. Re-query `GET /electroco/v2/payments/{client_ref}` answers `{ client_ref, state }`. Settlement `GET /electroco/v2/settlement?date=` is CSV `client_ref,amount_piasters,date`. v1 is retired. | v1 path -> 404 | inquiry for meter 12345678901 -> `{ "meter_id": "12345678901", "due_piasters": "35000" }` | payment body `{ "client_ref": "PL-2026-000001", "meter_id": "12345678901", "amount_piasters": "35000" }` |
| ECV2-02 | Amounts in v2 are **whole piasters as a string of digits** (1 EGP = 100 piasters). PayLink converts exactly, by moving the decimal point in the string, never through a floating-point number. A piaster value that is not only digits is refused as a bad answer. | "5" -> 0.05; "100" -> 1.00; "1000000" -> 10,000.00 | `Money` 350.00 -> `"35000"`; `"35000"` -> 350.00 | `Money` 0.05 -> `"5"`; `"35000.5"` or `"-100"` from ElectroCo -> error, not a bill |
| ECV2-03 | Every v2 request carries `x-electroco-timestamp` (Unix time in milliseconds) and `x-electroco-signature`: the hex HMAC-SHA256, with the shared secret, of `METHOD + "\n" + PATH_AND_QUERY + "\n" + TIMESTAMP + "\n" + BODY` (BODY is empty for GET). | the signature covers method, path, time and body | `POST`, `/electroco/v2/payments`, `1797600000000`, the JSON body -> one signature | the same request with the amount changed after signing -> a different signature, refused (ECV2-04) |
| ECV2-04 | ElectroCo refuses a request with a missing or wrong signature, or a timestamp more than 5 minutes from its own clock, with **401** and `{ "result": "DECLINED", "error": { "code": "E401" } }`. For a payment, PayLink treats it as a **refusal** (no money was taken: the payment is `Failed` then `Refunded`, PAY-04) with the reason "ElectroCo could not verify PayLink's request." | timestamp 5 min old -> accepted; 5 min + 1 s -> 401 | correct signature -> processed | wrong secret -> 401 E401; the payment is refunded |
| ECV2-05 | A payment answer is `{ "result": "ACCEPTED", "receipt_no" }` (PayLink: confirmed) or `{ "result": "DECLINED", "error": { "code", "message" } }` (PayLink: refused with that code). The codes are the same as v1: `E101` is known ("The electricity account is closed."), anything else is unknown and gets the generic reason with the code (PAY-04). A re-query `state` of `ACCEPTED`, `DECLINED`, `UNKNOWN_REF` means PayLink's `PAID`, `REFUSED`, `NOT_FOUND`. | | meter ending 0000 -> DECLINED E101 -> known reason | meter ending 8888 -> DECLINED E999 -> generic reason, logged |
| ECV2-06 | The magic meters keep their v1 behaviour: 0000 refused (E101) and no bill on inquiry; 8888 refused with unknown E999; 9999 answers after the timeout (applied); 7777 refused after the timeout; 6666 paid, but its re-query answers after the timeout. | | | |
| ECV2-07 | Only the Biller Integration module, the mock ElectroCo and configuration change. Every existing ElectroCo test (payments, re-query, reconciliation, notifications) passes with no change to the module under test. | | | |

## Test design

| # | Rule | Case | Expected |
|---|---|---|---|
| 1 | ECV2-02 | 350.00, 0.05, 1.00, 10,000.00 to piasters | "35000", "5", "100", "1000000" |
| 2 | ECV2-02 | "35000", "5", "0" from piasters | 350.00, 0.05, 0.00 |
| 3 | ECV2-02 | "35000.5", "-100", "", "3.5e4" from ElectroCo | error |
| 4 | ECV2-01, 03 | the adapter's payment request | v2 path and field names, both headers, signature checks out with the secret |
| 5 | ECV2-01, 03 | the adapter's inquiry, re-query and settlement requests | signed GETs with an empty body; settlement path includes `?date=` |
| 6 | ECV2-05 | ACCEPTED / DECLINED E101 / DECLINED E999 | confirmed / known refusal / generic refusal |
| 7 | ECV2-04 | DECLINED E401 on a payment | refusal with "ElectroCo could not verify PayLink's request." |
| 8 | ECV2-05 | re-query states | PAID, REFUSED, NOT_FOUND |
| 9 | ECV2-03, 04 | mock: correct, missing, wrong, tampered, 5 min old, 5 min + 1 s old | 200, 401, 401, 401, 200, 401 |
| 10 | ECV2-01 | mock: a v1 path | 404 |
| 11 | ECV2-07 | all existing integration and e2e tests | pass |
