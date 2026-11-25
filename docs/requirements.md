# PayLink: Requirements

> Draft, AI-assisted (Claude Opus 5.5). Reviewed and corrected by the team.
> Scope: all 28 functional requirements (FR-1 to FR-28), as 50 user stories.

## Problem summary

PayLink is an Egyptian bill-payment company. Its mobile app and agents' shops are used by customers to pay home bills, whether electricity, water, mobile or internet, from a digital wallet instead of queuing at the utility office. PayLink makes money from a service fee on each payment and pays part of it to agents as commission. The complex part is that any step of a payment can fail, so the system must handle failures safely. For example, no customer should be charged twice, or charged for a payment the biller never received. We are building the backend that handles these payments correctly and can easily add new billers.

## Stakeholders

- **Customer**: the person paying the bills.
- **Agent**: the shop owner with a PayLink terminal.
- **Biller**: the utility company that receives the payment (e.g. ElectroCo).
- **Support employee**: PayLink staff who help customers.
- **Admin**: PayLink staff who run the system.
- **PayLink management**: the owners of the business.

## Team and roles (Phase 1)

| Name | Role |
|---|---|
| Mahmoud Ehab | Project manager (requirements and product lead) |
| Yomna Abbas | Quality and DevOps lead |
| Mohammed Ahmed | Architecture lead |

## User stories summary

| ID | User Story | Priority | Source |
|---|---|---|---|
| US-01 | As a customer, I want to register with my phone number, a password and an optional email so that I get a PayLink account and wallet. | Must | FR-1 |
| US-02 | As a customer, I want to verify my phone number with an OTP so that my account is activated. | Must | FR-1 |
| US-03 | As a customer, I want to see my available and held balance so that I know how much I can spend. | Must | FR-3 |
| US-04 | As a customer, I want to see my transaction history so that I can track what I paid and topped up. | Must | FR-3 |
| US-05 | As a customer, I want to top up my wallet with a (simulated) card so that I can pay bills. | Must | FR-4 |
| US-06 | As a customer, I want a clear message when my card top-up is declined so that I know my wallet was not credited. | Must | FR-4 |
| US-07 | As an agent, I want to top up a customer's wallet from my float when they give me cash so that customers without cards can use PayLink. | Must | FR-4 |
| US-08 | As an agent, I want a cash top-up to be refused when my float is too low so that my float never goes below zero. | Must | FR-4 |
| US-09 | As a customer or agent, I want top-up amounts outside the allowed limits to be rejected so that only valid top-ups are processed. | Must | FR-4 |
| US-10 | As a customer, I want a repeated top-up request to be applied only once so that a slow network never credits or charges me twice. | Must | FR-4, FR-10 |
| US-11 | As a support employee, I want every balance change to create a ledger entry so that every money movement is traceable. | Must | FR-5 |
| US-12 | As a support employee, I want balances to be computed only from the ledger so that a balance can never be overwritten directly. | Must | FR-5 |
| US-13 | As an admin, I want to create other admin accounts so that more than one person can manage the catalog. | Should | FR-6 (B3) |
| US-14 | As an admin, I want to add a biller and its services, with their input fields and amount limits, so that customers can pay them. | Must | FR-6 |
| US-15 | As an admin, I want to edit a biller or service so that the catalog stays correct. | Must | FR-6 |
| US-16 | As an admin, I want to disable and re-enable a biller or service so that I can stop new payments to it without losing it. | Must | FR-6 |
| US-17 | As an admin, I want to delete a biller or service so that it no longer appears in the catalog. | Must | FR-6 (B2) |
| US-18 | As a customer, I want to see the list of billers and the input fields each service requires so that I know what to enter. | Must | FR-7 |
| US-19 | As a customer, I want to run a bill inquiry and see the amount, fee and total before paying so that I know exactly what I will be charged. | Must | FR-8 |
| US-20 | As a customer, I want to enter the amount myself for services without a bill (mobile top-up) and see the fee and total so that I can pay them too. | Must | FR-8 (B4) |
| US-21 | As a customer, I want a clear "try again later" message when the biller does not answer my inquiry so that I am not left waiting. | Must | FR-8 (B5) |
| US-22 | As a customer, I want to pay a bill from my wallet so that I don't have to go to the biller's office. | Must | FR-9, FR-12 |
| US-23 | As a customer, I want the bill amount to be checked again when I pay so that I never pay an outdated amount. | Must | FR-8, FR-9 (B5) |
| US-24 | As a customer, I want to pay part of a bill when the biller allows it so that I can pay what I can afford. | Should | FR-9 (B4) |
| US-25 | As a customer, I want a payment to be rejected when my wallet does not cover the total so that my balance never goes negative. | Must | FR-11, FR-12 |
| US-26 | As a customer, I want two payments sent at the same moment to never overdraw my wallet so that I am never charged more than I have. | Must | FR-9, FR-12 (hard case 4) |
| US-27 | As a customer, I want a repeated payment request to be applied only once so that I am never charged twice. | Must | FR-10 (hard case 1) |
| US-28 | As a support employee, I want a payment to move only through the allowed states so that its status can always be trusted. | Must | FR-11 |
| US-29 | As a customer, I want my held money returned when the biller refuses my payment so that I don't lose it. | Must | FR-12 (hard case 3) |
| US-30 | As a customer, I want a payment the biller doesn't answer to be marked as processing and re-checked automatically so that I learn its real result. | Must | FR-13 (hard case 2) |
| US-31 | As a support employee, I want an Unknown payment to be refunded only when it is certain the biller did not receive it so that money is never returned by mistake. | Must | FR-11, FR-13 |
| US-32 | As the system, I want to accept TopUpNet's asynchronous callbacks and ignore duplicates so that a top-up completes exactly once. | Must | FR-14 (hard case 6) |
| US-33 | As a customer, I want to pay ElectroCo, AquaCo and TopUpNet even though they use different formats so that I can pay all my bills in one place. | Must | FR-15 |
| US-34 | As a customer, I want the fee calculated by the rule for my bill type so that I am charged the correct fee. | Must | FR-16 |
| US-35 | As a customer, I want no fee during a promotion for the chosen biller so that I benefit from the promotion. | Must | FR-16 |
| US-36 | As a customer, I want payments outside the single-payment limits to be rejected with a clear reason so that I know what amount is allowed. | Must | FR-18 |
| US-37 | As a customer, I want payments above my daily limit to be rejected with a clear reason so that my daily limit is respected. | Must | FR-18 |
| US-38 | As a support employee, I want an account making more than 5 payment attempts in 60 seconds to be blocked for 10 minutes so that suspicious bursts are stopped. | Should | FR-19 |
| US-39 | As a customer, I want to be upgraded to verified after support approves my ID so that my daily limit is raised. | Should | FR-2 |
| US-40 | As an agent, I want to pay a bill for a customer from my float and earn commission so that customers can pay with cash at my shop. | Should | FR-17 |
| US-41 | As a support employee, I want to search a payment by reference and see its full history so that I can answer customer questions. | Must | FR-20 |
| US-42 | As a support employee, I want to block and unblock an account so that I can stop suspicious activity. | Should | FR-21 |
| US-43 | As a customer, I want an SMS, a push message and (if I gave one) an email when my payment completes or fails, when I top up, and when I am refunded so that I always know what happened to my money. | Must | FR-22 |
| US-44 | As a customer, I want a failed notification to be retried without affecting my payment so that a messaging outage never blocks my payment. | Should | FR-23 (hard case 5) |
| US-45 | As an admin, I want to edit fee and limit values without redeploying so that business rules can change quickly. | Should | FR-24 |
| US-46 | As a support employee, I want every money movement and admin action written to an audit log so that I can see who did what, when and why. | Must | FR-25 |
| US-47 | As a support employee, I want a daily reconciliation report from each biller's settlement file so that I can review every difference. | Should | FR-26 (hard case 7) |
| US-48 | As a customer, I want to request a refund of a completed payment within 14 days, approved by support, so that I can get my money back for a valid reason. | Could | FR-27 |
| US-49 | As an admin, I want to see daily totals so that I can monitor the business. | Could | FR-28 |
| US-50 | As a user (customer, agent, support employee or admin), I want to sign in with my phone number and password so that I can use the features of my account type. | Must | FR-1, §2.2 step 1 |

## Enriched user stories

### US-01: Register account

| User Story ID | US-01 |
|---|---|
| User Story Name | Register account |
| Actors | Customer |
| Priority | Must (FR-1) |
| Description | **As a** customer, **I want to** register with my phone number, a password and an optional email **so that** I get a PayLink account and wallet. |
| Pre condition | The phone number is not registered in PayLink. |
| Post condition | An account exists with verification level `basic` and status `pending_verification`, a wallet exists with 0.00 EGP available and 0.00 EGP held, the password is stored as a hash, and an OTP has been issued. |
| Acceptance Criteria | **Given** a phone number that is not registered<br>**When** I register with that phone number and a password<br>**Then** an account is created with level `basic` and status `pending_verification`, and a wallet with 0.00 EGP available and 0.00 EGP held.<br><br>**Given** a phone number that is already registered<br>**When** someone registers with it again<br>**Then** the request is rejected with `PHONE_ALREADY_REGISTERED` and no account or wallet is created.<br><br>**Given** a registration<br>**When** the account is saved<br>**Then** the stored password is a hash, never the plain text.<br><br>**Given** a registration with an email in a valid format<br>**When** it is saved<br>**Then** the email is stored and used for email notifications (US-43).<br><br>**Given** a registration with an invalid email such as `abc@`<br>**When** it is submitted<br>**Then** it is rejected with `INVALID_EMAIL`. A registration without an email is accepted. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens the registration screen and enters a phone number, a password and (optionally) an email. | System checks that the phone number is not registered and that the email, if given, is valid. |
| Customer clicks **Register**. | System creates the account (`basic`, `pending_verification`) and a wallet with 0.00 / 0.00, issues an OTP (simulated), and shows the **Verify phone** screen. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters a phone number that is already registered and clicks **Register**. | System rejects the request (`PHONE_ALREADY_REGISTERED`) and shows: "This phone number is already registered." No account or wallet is created. |

### US-02: Verify phone with OTP

| User Story ID | US-02 |
|---|---|
| User Story Name | Verify phone with OTP |
| Actors | Customer |
| Priority | Must (FR-1) |
| Description | **As a** customer, **I want to** verify my phone number with an OTP **so that** my account is activated. |
| Pre condition | The account is in status `pending_verification` and an OTP has been issued. |
| Post condition | The account status is `active`. |
| Acceptance Criteria | **Given** an account in `pending_verification`<br>**When** I submit the correct OTP<br>**Then** the account status becomes `active`.<br><br>**Given** an account in `pending_verification`<br>**When** I submit a wrong OTP<br>**Then** the request is rejected with `INVALID_OTP` and the status stays `pending_verification`.<br><br>**Given** an account in `pending_verification`<br>**When** I try to top up<br>**Then** the request is rejected with `ACCOUNT_NOT_VERIFIED`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer receives the OTP (simulated) and enters it. | System checks that the OTP matches the one issued. |
| Customer clicks **Verify**. | System sets the account to `active` and shows the wallet home screen. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters a wrong OTP and clicks **Verify**. | System rejects it (`INVALID_OTP`) and shows: "The code is incorrect." The account stays `pending_verification`. |

### US-03: View wallet balance

| User Story ID | US-03 |
|---|---|
| User Story Name | View wallet balance |
| Actors | Customer |
| Priority | Must (FR-3) |
| Description | **As a** customer, **I want to** see my available and held balance **so that** I know how much I can spend. |
| Pre condition | The customer is signed in with an `active` account. |
| Post condition | No data is changed. |
| Acceptance Criteria | **Given** a wallet whose ledger entries sum to 500.00 available and 352.50 held<br>**When** I request my balance<br>**Then** the response shows `available: "500.00"` and `held: "352.50"` in EGP.<br><br>**Given** a new wallet with no ledger entries<br>**When** I request my balance<br>**Then** both values are `"0.00"`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens the wallet screen. | System computes the available and held balances from the ledger. |
| | System shows "Available: 500.00 EGP, Held: 352.50 EGP". |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A customer with a new wallet (no ledger entries) opens the wallet screen. | System shows "Available: 0.00 EGP, Held: 0.00 EGP". |

### US-04: View transaction history

| User Story ID | US-04 |
|---|---|
| User Story Name | View transaction history |
| Actors | Customer |
| Priority | Must (FR-3) |
| Description | **As a** customer, **I want to** see my transaction history **so that** I can track what I paid and topped up. |
| Pre condition | The customer is signed in with an `active` account. |
| Post condition | No data is changed. |
| Acceptance Criteria | **Given** a customer with 40 transactions<br>**When** they request page 1<br>**Then** 15 items are returned, newest first, with a total of 40 items and 3 pages.<br><br>**Given** the same customer<br>**When** they request page 3<br>**Then** the last 10 items are returned.<br><br>**Given** a completed bill payment that produced several ledger entries<br>**When** the customer views the history<br>**Then** it appears as **one** line with type, biller, amount, status and date. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens **History**. | System returns page 1: the 15 newest transactions, one line per action (for example "Paid ElectroCo, −352.50, Completed"). |
| Customer clicks **Next page**. | System returns the next 15 transactions. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A customer with no transactions opens **History**. | System shows an empty list with the message "No transactions yet." |

### US-05: Top up with a card

| User Story ID | US-05 |
|---|---|
| User Story Name | Top up with a card |
| Actors | Customer, simulated card service |
| Priority | Must (FR-4) |
| Description | **As a** customer, **I want to** top up my wallet with a (simulated) card **so that** I can pay bills. |
| Pre condition | The customer's account is `active`. |
| Post condition | The available balance increased by the top-up amount, and one top-up ledger entry was created. |
| Acceptance Criteria | **Given** an active customer with 0.00 available<br>**When** they top up 500.00 with a card the simulated card service approves<br>**Then** available becomes 500.00 and one ledger entry of +500.00 (type `TOPUP`) is created. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer chooses **Top up by card**, enters 500.00 and the card details. | System checks the amount is within the top-up limits (US-09). |
| Customer clicks **Top up**. | System sends the charge to the simulated card service, which approves it. |
| | System creates a +500.00 ledger entry and shows the new balance: 500.00 EGP. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A customer whose account is still `pending_verification` tries to top up. | System rejects it (`ACCOUNT_NOT_VERIFIED`) and shows: "Please verify your phone number first." |

### US-06: Card top-up declined

| User Story ID | US-06 |
|---|---|
| User Story Name | Card top-up declined |
| Actors | Customer, simulated card service |
| Priority | Must (FR-4) |
| Description | **As a** customer, **I want** a clear message when my card top-up is declined **so that** I know my wallet was not credited. |
| Pre condition | The customer's account is `active`, and the card is one the simulated service declines. |
| Post condition | The balance is unchanged, and no credit ledger entry was created. |
| Acceptance Criteria | **Given** an active customer with 100.00 available<br>**When** they top up 500.00 with a card the simulated service declines<br>**Then** the request fails with `CARD_DECLINED`, available stays 100.00, and no credit ledger entry is created. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer enters 500.00 and a card that will be declined, and clicks **Top up**. | System sends the charge to the simulated card service, which declines it. |
| | System shows: "Your card was declined. Your wallet was not charged." The balance stays 100.00 EGP. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer retries with a different card that is approved. | System processes it as a normal top-up (US-05). |

### US-07: Agent cash top-up

| User Story ID | US-07 |
|---|---|
| User Story Name | Agent cash top-up |
| Actors | Agent, Customer |
| Priority | Must (FR-4) |
| Description | **As an** agent, **I want to** top up a customer's wallet from my float when they give me cash **so that** customers without cards can use PayLink. |
| Pre condition | The agent's float is at least the top-up amount, and the customer's account is `active`. |
| Post condition | The agent's float decreased and the customer's available balance increased by the amount. Two ledger entries share one reference, and no commission is earned. |
| Acceptance Criteria | **Given** an agent with float 1,000.00 and a customer with 0.00 available<br>**When** the agent tops up the customer with 500.00 cash<br>**Then** the agent's float becomes 500.00, the customer's available becomes 500.00, and two ledger entries (agent −500.00, customer +500.00) share one reference.<br><br>**Given** an agent cash top-up<br>**When** it completes<br>**Then** the agent earns no commission (commission applies only to bill-payment service fees, brief §2.6). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer gives the agent 500 EGP in cash. | |
| Agent enters the customer's phone number and 500.00, and clicks **Top up**. | System checks the customer is `active`, the amount is within limits, and the agent's float is at least 500.00. |
| | System debits the agent's float by 500.00, credits the customer 500.00, records two ledger entries with one reference, and shows a confirmation with the agent's new float. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Agent enters a phone number that is not registered. | System rejects it (`CUSTOMER_NOT_FOUND`) and shows: "No PayLink account for this number." Nothing changes. |

### US-08: Agent float too low

| User Story ID | US-08 |
|---|---|
| User Story Name | Agent float too low |
| Actors | Agent |
| Priority | Must (FR-4) |
| Description | **As an** agent, **I want** a cash top-up to be refused when my float is too low **so that** my float never goes below zero. |
| Pre condition | The agent's float is less than the requested amount. |
| Post condition | No balance or ledger entry changed. |
| Acceptance Criteria | **Given** an agent with float 300.00<br>**When** they try to top up a customer with 500.00<br>**Then** the request is rejected with `INSUFFICIENT_AGENT_FLOAT`, and neither balance nor the ledger changes. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Agent with float 300.00 enters 500.00 for a customer and clicks **Top up**. | System finds the float is too low and rejects it (`INSUFFICIENT_AGENT_FLOAT`). |
| | System shows: "Your float balance is too low for this top-up." Nothing changes. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Agent lowers the amount to 300.00 or less and retries. | System processes it as a normal cash top-up (US-07). |

### US-09: Top-up amount limits

| User Story ID | US-09 |
|---|---|
| User Story Name | Top-up amount limits |
| Actors | Customer, Agent |
| Priority | Must (FR-4, team decision A2) |
| Description | **As a** customer or agent, **I want** top-up amounts outside the allowed limits to be rejected **so that** only valid top-ups are processed. |
| Pre condition | The top-up limits are set in configuration: minimum 5.00 EGP, maximum 70,000.00 EGP per top-up. |
| Post condition | Valid amounts are processed. Invalid amounts change nothing. |
| Acceptance Criteria | **Given** an active customer<br>**When** they top up 4.99<br>**Then** it is rejected with `AMOUNT_BELOW_MINIMUM`.<br><br>**When** they top up 5.00 or 70,000.00<br>**Then** it is accepted.<br><br>**When** they top up 70,000.01<br>**Then** it is rejected with `AMOUNT_ABOVE_MAXIMUM`.<br><br>**Given** the limits<br>**When** they are changed in configuration<br>**Then** the new values apply without code changes. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer enters 5.00 and clicks **Top up**. | System accepts the amount and continues the top-up (US-05 or US-07). |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters 4.99. | System rejects it (`AMOUNT_BELOW_MINIMUM`): "The minimum top-up is 5.00 EGP." |
| Customer enters 70,000.01. | System rejects it (`AMOUNT_ABOVE_MAXIMUM`): "The maximum top-up is 70,000.00 EGP." |

### US-10: Idempotent top-up

| User Story ID | US-10 |
|---|---|
| User Story Name | Idempotent top-up |
| Actors | Customer (mobile app) |
| Priority | Must (FR-4, FR-10) |
| Description | **As a** customer, **I want** a repeated top-up request to be applied only once **so that** a slow network never credits or charges me twice. |
| Pre condition | Every top-up request carries an idempotency key generated by the app. |
| Post condition | Each idempotency key causes at most one top-up. |
| Acceptance Criteria | **Given** a successful top-up of 500.00 with key `K1`<br>**When** the same request with key `K1` is sent again<br>**Then** the original result is returned, the wallet is credited once, and the card is charged once.<br><br>**Given** a top-up with key `K1`<br>**When** a different top-up is sent with key `K2`<br>**Then** it is processed as a new top-up. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| App sends a 500.00 top-up with key `K1`. | System processes it, credits 500.00, and stores the result against `K1`. |
| The network times out, so the app resends the same request with `K1`. | System finds `K1` was already processed and returns the original result. No new charge or credit. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| App sends key `K1` again but with a different amount (700.00). | System rejects it (`IDEMPOTENCY_KEY_REUSED`), because the key was already used for a different request. Nothing changes. |

### US-11: Ledger entry for every balance change

| User Story ID | US-11 |
|---|---|
| User Story Name | Ledger entry for every balance change |
| Actors | Support employee, System |
| Priority | Must (FR-5) |
| Description | **As a** support employee, **I want** every balance change to create a ledger entry **so that** every money movement is traceable. |
| Pre condition | An operation that changes a balance is requested (top-up, hold, release, charge or refund). |
| Post condition | The balance change and its ledger entry or entries are saved together, or neither is saved. |
| Acceptance Criteria | **Given** any operation that changes a balance<br>**When** it completes<br>**Then** at least one ledger entry is created with amount, direction, type, reference, timestamp and the actor who caused it.<br><br>**Given** a ledger entry cannot be saved<br>**When** the operation runs<br>**Then** the whole operation is rolled back and no balance changes. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer completes a 500.00 card top-up. | System writes a ledger entry: +500.00, `TOPUP`, its reference, time, and actor = the customer. |
| Support employee searches by that reference. | System shows the ledger entry with all its fields. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A top-up runs, but the database fails while saving the ledger entry. | System rolls back the whole operation. The balance is unchanged, and an error is returned. |

### US-12: Balance computed only from the ledger

| User Story ID | US-12 |
|---|---|
| User Story Name | Balance computed only from the ledger |
| Actors | Support employee, System |
| Priority | Must (FR-5) |
| Description | **As a** support employee, **I want** balances to be computed only from the ledger **so that** a balance can never be overwritten directly. |
| Pre condition | The wallet has ledger entries. |
| Post condition | The balance shown always equals the sum of the ledger entries. |
| Acceptance Criteria | **Given** a wallet<br>**When** its balance is read<br>**Then** available equals the sum of its available ledger entries, and held equals the sum of its held ledger entries.<br><br>**Given** an existing ledger entry<br>**When** anyone tries to update or delete it<br>**Then** the operation is not allowed. Corrections are made with a new, reversing entry.<br><br>**Given** the API<br>**When** its endpoints are listed<br>**Then** no endpoint sets a balance value directly. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Support employee opens a customer's wallet. | System sums the wallet's ledger entries and shows the available and held balances. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Someone tries to edit or delete a ledger entry to "fix" a balance. | System refuses. A correction must be a new, reversing ledger entry with a reason. |

### US-13: Create another admin

| User Story ID | US-13 |
|---|---|
| User Story Name | Create another admin |
| Actors | Admin |
| Priority | Should (FR-6, team decision B3) |
| Description | **As an** admin, **I want to** create other admin accounts **so that** more than one person can manage the catalog. |
| Pre condition | One initial admin account exists, created when the system is first set up. The admin is signed in. |
| Post condition | A new admin account exists, and the action is written to the audit log. |
| Acceptance Criteria | **Given** a signed-in admin<br>**When** they create an admin account with a new phone number and password<br>**Then** the account is created with type `admin`, and an audit record stores who created it and when.<br><br>**Given** a signed-in customer or agent<br>**When** they try to create an admin account<br>**Then** the request is rejected with `FORBIDDEN`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens **Admins** and enters the new admin's phone number and password. | System checks the phone number is not already registered. |
| Admin clicks **Create**. | System creates the admin account, writes an audit record, and shows it in the admin list. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A customer calls the create-admin endpoint. | System rejects it (`FORBIDDEN`). Nothing is created. |

### US-14: Add a biller and its services

| User Story ID | US-14 |
|---|---|
| User Story Name | Add a biller and its services |
| Actors | Admin |
| Priority | Must (FR-6) |
| Description | **As an** admin, **I want to** add a biller and its services, with their input fields and amount limits, **so that** customers can pay them. |
| Pre condition | The admin is signed in. |
| Post condition | The biller and its services are saved and `active`, and the action is audited. Fees are not set here; the Fees module owns them. |
| Acceptance Criteria | **Given** a signed-in admin<br>**When** they add biller "ElectroCo" with service "Electricity bill", an input field "Meter number" (required, exactly 11 digits), min 5.00, max 10,000.00, and partial payment "not allowed"<br>**Then** the biller and service are saved as `active` and an audit record is written.<br><br>**Given** a service with min 500.00 and max 100.00<br>**When** the admin saves it<br>**Then** it is rejected with `INVALID_AMOUNT_RANGE`.<br><br>**Given** a service with no input fields<br>**When** the admin saves it<br>**Then** it is rejected with `SERVICE_NEEDS_INPUT_FIELD`.<br><br>**Given** a biller named "ElectroCo" already exists<br>**When** the admin adds another biller with the same name<br>**Then** it is rejected with `BILLER_ALREADY_EXISTS`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens **Billers**, clicks **Add biller**, and enters the biller's name and integration type. | |
| Admin adds a service with its input fields (name, type, required, validation rule), min and max amounts, and the partial-payment setting. | System validates the service settings. |
| Admin clicks **Save**. | System saves the biller and service as `active`, writes an audit record, and shows them in the list. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Admin enters a minimum amount larger than the maximum and clicks **Save**. | System rejects it (`INVALID_AMOUNT_RANGE`): "Minimum amount must not exceed maximum amount." Nothing is saved. |

### US-15: Edit a biller or service

| User Story ID | US-15 |
|---|---|
| User Story Name | Edit a biller or service |
| Actors | Admin |
| Priority | Must (FR-6) |
| Description | **As an** admin, **I want to** edit a biller or service **so that** the catalog stays correct. |
| Pre condition | The biller or service exists and is not deleted. |
| Post condition | The changes apply to new inquiries and payments, and the old and new values are written to the audit log. |
| Acceptance Criteria | **Given** service "Electricity bill" with max 10,000.00<br>**When** an admin changes the max to 8,000.00<br>**Then** a new inquiry for 9,000.00 is rejected with `AMOUNT_ABOVE_SERVICE_MAX`, and the audit log stores the old value, the new value, who changed it and when.<br><br>**Given** a payment already in progress<br>**When** the service is edited<br>**Then** that payment continues with the values it started with. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens the service and changes the maximum amount to 8,000.00. | System validates the new values. |
| Admin clicks **Save**. | System saves the change, writes an audit record (old and new value), and new inquiries use the new limit. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Admin removes the only input field of a service and clicks **Save**. | System rejects it (`SERVICE_NEEDS_INPUT_FIELD`): "A service must have at least one input field." Nothing is saved. |

### US-16: Disable and re-enable a biller or service

| User Story ID | US-16 |
|---|---|
| User Story Name | Disable and re-enable a biller or service |
| Actors | Admin, Customer |
| Priority | Must (FR-6, team decision B2) |
| Description | **As an** admin, **I want to** disable and re-enable a biller or service **so that** I can stop new payments to it without losing it. |
| Pre condition | The biller or service exists and is not deleted. |
| Post condition | A disabled biller or service is shown to customers as **unavailable** and accepts no new inquiries or payments. Payments already in progress follow their normal life cycle (§2.5). |
| Acceptance Criteria | **Given** ElectroCo is `active`<br>**When** an admin disables it<br>**Then** customers see ElectroCo marked "unavailable", and a new inquiry or payment is rejected with `BILLER_UNAVAILABLE` and creates no payment.<br><br>**Given** ElectroCo has a payment in `SentToBiller`<br>**When** an admin disables ElectroCo<br>**Then** that payment continues normally: Completed if the biller confirms, Failed then Refunded if it refuses, Unknown if it times out.<br><br>**Given** ElectroCo is disabled<br>**When** an admin re-enables it<br>**Then** customers can inquire and pay again. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens ElectroCo and clicks **Disable**. | System sets ElectroCo to `disabled` and writes an audit record. |
| Customer opens the biller list. | System shows ElectroCo greyed out as "unavailable". |
| Admin later clicks **Enable**. | System sets ElectroCo to `active`, and customers can pay it again. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer tries to pay a disabled biller through the API. | System rejects it (`BILLER_UNAVAILABLE`): "This biller is currently unavailable." No payment is created and no money is held. |

### US-17: Delete a biller or service

| User Story ID | US-17 |
|---|---|
| User Story Name | Delete a biller or service |
| Actors | Admin |
| Priority | Must (FR-6, team decision B2) |
| Description | **As an** admin, **I want to** delete a biller or service **so that** it no longer appears in the catalog. |
| Pre condition | The biller or service exists. |
| Post condition | It no longer appears to customers or in the admin's catalog list. Its record is kept so that past payments, their history and reconciliation still work. |
| Acceptance Criteria | **Given** AquaCo with past payments<br>**When** an admin deletes it<br>**Then** AquaCo no longer appears in the customer or admin catalog, and its past payments can still be found by reference with the biller name shown.<br><br>**Given** AquaCo is deleted<br>**When** a customer tries to inquire or pay it<br>**Then** the request is rejected with `BILLER_NOT_FOUND`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens AquaCo and clicks **Delete**, then confirms. | System marks AquaCo as deleted, hides it from the catalog, and writes an audit record. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Support employee searches an old AquaCo payment by reference. | System still shows the payment and its biller name, because the biller record was kept. |

### US-18: View billers and required input fields

| User Story ID | US-18 |
|---|---|
| User Story Name | View billers and required input fields |
| Actors | Customer |
| Priority | Must (FR-7) |
| Description | **As a** customer, **I want to** see the list of billers and the input fields each service requires **so that** I know what to enter. |
| Pre condition | The customer is signed in. |
| Post condition | No data is changed. |
| Acceptance Criteria | **Given** ElectroCo (active), AquaCo (disabled) and a deleted biller<br>**When** the customer requests the biller list<br>**Then** ElectroCo is listed as available, AquaCo as unavailable, and the deleted biller is not listed.<br><br>**Given** service "Electricity bill"<br>**When** the customer opens it<br>**Then** they see its input fields with name, type, whether required, and the validation rule (for example "Meter number, 11 digits, required"). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens **Pay a bill**. | System lists billers, grouped by category, with unavailable ones marked. |
| Customer selects ElectroCo → "Electricity bill". | System shows the required input fields: "Meter number (11 digits)". |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer selects a biller marked unavailable. | System shows "This biller is currently unavailable" and does not open the input form. |

### US-19: Bill inquiry

| User Story ID | US-19 |
|---|---|
| User Story Name | Bill inquiry |
| Actors | Customer, Biller (e.g. ElectroCo) |
| Priority | Must (FR-8) |
| Description | **As a** customer, **I want to** run a bill inquiry and see the amount, fee and total before paying **so that** I know exactly what I will be charged. |
| Pre condition | The customer is signed in and the service is `active` and supports inquiry. |
| Post condition | The customer sees amount, fee and total. No money moves and no payment is created. |
| Acceptance Criteria | **Given** ElectroCo reports 350.00 EGP due for meter `12345678901`<br>**When** the customer runs an inquiry<br>**Then** they see amount 350.00, fee 2.50 (from the Fees module) and total 352.50.<br><br>**Given** a meter number with 5 digits<br>**When** the customer runs an inquiry<br>**Then** it is rejected with `INVALID_INPUT` ("Meter number must be 11 digits") and the biller is not called.<br><br>**Given** any inquiry<br>**When** it completes<br>**Then** the wallet balance and ledger are unchanged. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer enters meter number `12345678901` and clicks **Inquire**. | System validates the input against the service's rules. |
| | System asks ElectroCo for the bill (350.00), gets the fee from the Fees module (2.50), and shows: Amount 350.00, Fee 2.50, Total 352.50. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters a meter number with 5 digits. | System rejects it (`INVALID_INPUT`) without calling the biller: "Meter number must be 11 digits." |

### US-20: Enter the amount for services without a bill

| User Story ID | US-20 |
|---|---|
| User Story Name | Enter the amount for services without a bill |
| Actors | Customer |
| Priority | Must (FR-8, team decision B4) |
| Description | **As a** customer, **I want to** enter the amount myself for services without a bill (mobile top-up) **and** see the fee and total **so that** I can pay them too. |
| Pre condition | The service is `active` and is configured as "customer enters amount" (no inquiry). |
| Post condition | The customer sees amount, fee and total. No money moves and no payment is created. |
| Acceptance Criteria | **Given** TopUpNet "Prepaid credit" (customer enters amount)<br>**When** the customer enters phone `01000000000` and 100.00<br>**Then** they see amount 100.00, fee 1.50 (1.5%) and total 101.50, without any call to TopUpNet.<br><br>**Given** the same service<br>**When** the customer enters 50.00<br>**Then** the fee is 1.00 (the minimum fee) and the total is 51.00.<br><br>**Given** the service max is 10,000.00<br>**When** the customer enters 10,000.01<br>**Then** it is rejected with `AMOUNT_ABOVE_SERVICE_MAX`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer selects TopUpNet → "Prepaid credit", enters the phone number and 100.00. | System validates the input and the amount against the service limits. |
| | System gets the fee from the Fees module and shows: Amount 100.00, Fee 1.50, Total 101.50. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters 0.00. | System rejects it (`AMOUNT_BELOW_SERVICE_MIN`): "The minimum amount is 5.00 EGP." |

### US-21: Inquiry fails or times out

| User Story ID | US-21 |
|---|---|
| User Story Name | Inquiry fails or times out |
| Actors | Customer, Biller |
| Priority | Must (FR-8, team decision B5) |
| Description | **As a** customer, **I want** a clear "try again later" message when the biller does not answer my inquiry **so that** I am not left waiting. |
| Pre condition | The service supports inquiry. |
| Post condition | No payment is created and no money moves. |
| Acceptance Criteria | **Given** the AquaCo mock is set to answer after 12 seconds<br>**When** the customer runs an inquiry<br>**Then** after 10 seconds the request fails with `BILLER_TIMEOUT` and the message "The biller is not responding. Please try again later."<br><br>**Given** the biller returns an error (for example "account not found")<br>**When** the customer runs an inquiry<br>**Then** the request fails with `BILL_NOT_FOUND` and a clear message, and no payment is created. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer runs an inquiry on AquaCo, which does not answer. | System waits up to the 10-second timeout. |
| | System stops waiting and shows: "The biller is not responding. Please try again later." |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters a meter number the biller doesn't know. | System shows "No bill found for this number." No payment is created. |

### US-22: Pay a bill from the wallet

| User Story ID | US-22 |
|---|---|
| User Story Name | Pay a bill from the wallet |
| Actors | Customer, Biller (ElectroCo) |
| Priority | Must (FR-9, FR-12) |
| Description | **As a** customer, **I want to** pay a bill from my wallet **so that** I don't have to go to the biller's office. |
| Pre condition | The customer is `active`, has run an inquiry, and the wallet's available balance covers the total. |
| Post condition | The payment is `Completed`. The hold became a final charge, the fee is credited to PayLink's fee income, and every money movement has a ledger entry. |
| Acceptance Criteria | **Given** available 1,000.00 and an inquiry total of 352.50 (350.00 + 2.50 fee)<br>**When** the customer pays<br>**Then** the payment moves Initiated → FundsHeld → SentToBiller, with available 647.50 and held 352.50 while it waits.<br><br>**Given** ElectroCo confirms<br>**When** the confirmation arrives<br>**Then** the payment is `Completed`, held returns to 0.00, available stays 647.50, PayLink fee income is credited 2.50, and the 350.00 is recorded as owed to ElectroCo.<br><br>**Given** any payment<br>**When** it is sent to the biller<br>**Then** it carries a unique reference. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer clicks **Pay** on the 352.50 inquiry result. | System creates the payment (`Initiated`), runs the fraud checks (US-36 to US-38), then checks the funds. |
| | System moves 352.50 from available to held (`FundsHeld`) and records the ledger entries. |
| | System sends the payment to ElectroCo with a unique reference (`SentToBiller`). |
| | ElectroCo confirms. The system turns the hold into a final charge, credits the 2.50 fee to fee income (`Completed`), and shows "Payment successful" with the reference. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer pays, but ElectroCo refuses. | System handles it as in US-29: Failed, then Refunded. |

### US-23: Re-check the bill amount when paying

| User Story ID | US-23 |
|---|---|
| User Story Name | Re-check the bill amount when paying |
| Actors | Customer, Biller |
| Priority | Must (FR-8, FR-9, team decision B5) |
| Description | **As a** customer, **I want** the bill amount to be checked again when I pay **so that** I never pay an outdated amount. |
| Pre condition | The customer ran an inquiry earlier and now clicks **Pay**. |
| Post condition | The payment is created only if the bill amount is unchanged. |
| Acceptance Criteria | **Given** an inquiry showed 350.00<br>**When** the customer pays and the biller still reports 350.00<br>**Then** the payment proceeds as in US-22.<br><br>**Given** an inquiry showed 350.00<br>**When** the customer pays and the biller now reports 400.00<br>**Then** the request is rejected with `BILL_AMOUNT_CHANGED`, the new amount, fee and total are shown, no payment is created, and no money is held. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer clicks **Pay** on a 350.00 inquiry. | System re-runs the inquiry with the biller. The amount is still 350.00, so the payment continues (US-22). |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer clicks **Pay**, but the biller now reports 400.00. | System rejects it (`BILL_AMOUNT_CHANGED`) and shows: "Your bill changed: Amount 400.00, Fee 2.50, Total 402.50. Please confirm again." |

### US-24: Partial payment

| User Story ID | US-24 |
|---|---|
| User Story Name | Partial payment |
| Actors | Customer |
| Priority | Should (FR-9, team decision B4) |
| Description | **As a** customer, **I want to** pay part of a bill when the biller allows it **so that** I can pay what I can afford. |
| Pre condition | The service's catalog setting says whether partial payment is allowed. |
| Post condition | A partial payment is processed only for services that allow it. |
| Acceptance Criteria | **Given** a service that allows partial payment and a 350.00 bill<br>**When** the customer pays 200.00<br>**Then** the payment is processed for 200.00 plus the fee.<br><br>**Given** a service that does not allow partial payment<br>**When** the customer pays 200.00 of a 350.00 bill<br>**Then** it is rejected with `PARTIAL_PAYMENT_NOT_ALLOWED`.<br><br>**Given** any service<br>**When** the customer pays more than the bill amount (400.00 of 350.00)<br>**Then** it is rejected with `AMOUNT_EXCEEDS_BILL`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer changes the amount from 350.00 to 200.00 on a service that allows partial payment. | System recalculates: Amount 200.00, Fee 2.50, Total 202.50. |
| Customer clicks **Pay**. | System processes the payment as in US-22. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters 200.00 on a service that does not allow partial payment. | System rejects it (`PARTIAL_PAYMENT_NOT_ALLOWED`): "This biller requires the full amount." |

### US-25: Insufficient funds

| User Story ID | US-25 |
|---|---|
| User Story Name | Insufficient funds |
| Actors | Customer |
| Priority | Must (FR-11, FR-12) |
| Description | **As a** customer, **I want** a payment to be rejected when my wallet does not cover the total **so that** my balance never goes negative. |
| Pre condition | The wallet's available balance is less than the payment total. |
| Post condition | The payment is `Rejected` (a final state). No money is held and the ledger is unchanged. |
| Acceptance Criteria | **Given** available 100.00<br>**When** the customer pays a total of 352.50<br>**Then** the payment moves Initiated → `Rejected` with reason `INSUFFICIENT_FUNDS`, available stays 100.00, held stays 0.00, and no ledger entry is created. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer with 100.00 available clicks **Pay** on a 352.50 total. | System creates the payment (`Initiated`) and finds the funds are insufficient. |
| | System sets the payment to `Rejected` and shows: "Insufficient balance. Please top up your wallet." |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer tops up 300.00 and pays again. | System processes it as a new payment (US-22). The rejected payment stays `Rejected`. |

### US-26: Simultaneous payments never overdraw

| User Story ID | US-26 |
|---|---|
| User Story Name | Simultaneous payments never overdraw |
| Actors | Customer |
| Priority | Must (FR-9, FR-12, hard case 4) |
| Description | **As a** customer, **I want** two payments sent at the same moment to never overdraw my wallet **so that** I am never charged more than I have. |
| Pre condition | The available balance covers only one of the two payments. |
| Post condition | Exactly one payment is held. The other is `Rejected`, and the balance is never negative. |
| Acceptance Criteria | **Given** available 400.00<br>**When** two payments of 352.50 each (different idempotency keys) arrive at the same moment<br>**Then** exactly one reaches `FundsHeld`, the other is `Rejected` with `INSUFFICIENT_FUNDS`, and available never goes below 0.00 (it ends at 47.50). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| The app sends two 352.50 payments at the same moment. | System processes the holds one at a time for this wallet (locking). |
| | The first payment holds 352.50 (available 47.50). The second finds insufficient funds and is `Rejected`. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| The two simultaneous payments together fit the balance (available 800.00). | Both are held, and available ends at 95.00. |

### US-27: Idempotent payment

| User Story ID | US-27 |
|---|---|
| User Story Name | Idempotent payment |
| Actors | Customer (mobile app) |
| Priority | Must (FR-10, hard case 1) |
| Description | **As a** customer, **I want** a repeated payment request to be applied only once **so that** I am never charged twice. |
| Pre condition | Every payment request carries an idempotency key generated by the app. |
| Post condition | Each idempotency key creates at most one payment. |
| Acceptance Criteria | **Given** a payment of 352.50 with key `P1`<br>**When** the same request with key `P1` arrives again (before or after the first completes)<br>**Then** the original payment and its current result are returned, only one payment exists, and the wallet is charged once.<br><br>**Given** key `P1` was used for a 352.50 ElectroCo payment<br>**When** key `P1` is sent with a different amount or biller<br>**Then** it is rejected with `IDEMPOTENCY_KEY_REUSED`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| App sends the payment with key `P1`. | System creates and processes the payment and stores its result against `P1`. |
| The network is slow, so the app resends with `P1`. | System finds `P1` and returns the original payment's result. No second payment or hold. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| App sends key `P1` with a different amount. | System rejects it (`IDEMPOTENCY_KEY_REUSED`). Nothing changes. |

### US-28: Only allowed state transitions

| User Story ID | US-28 |
|---|---|
| User Story Name | Only allowed state transitions |
| Actors | Support employee, System |
| Priority | Must (FR-11) |
| Description | **As a** support employee, **I want** a payment to move only through the allowed states **so that** its status can always be trusted. |
| Pre condition | A payment exists. |
| Post condition | The payment's state changes only along the transitions in §2.5. |
| Acceptance Criteria | **Given** a payment in `Completed`, `Rejected` or `Refunded`<br>**When** any state change is attempted<br>**Then** it is refused with `INVALID_STATE_TRANSITION` and the state is unchanged.<br><br>**Given** a payment in `Unknown`<br>**When** a change to `Refunded` is attempted<br>**Then** it is refused (Unknown can only become Completed or Failed).<br><br>**Given** a payment in `SentToBiller`<br>**When** a change to `Refunded` is attempted<br>**Then** it is refused (it must become Failed first). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| A payment goes through Initiated → FundsHeld → SentToBiller → Completed. | System accepts each transition, because each is in the allowed list. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Code or a support action tries to move a `Completed` payment to `Refunded`. | System refuses it (`INVALID_STATE_TRANSITION`). The payment stays `Completed`. |

### US-29: Biller refuses, so the hold is refunded

| User Story ID | US-29 |
|---|---|
| User Story Name | Biller refuses, so the hold is refunded |
| Actors | Customer, Biller (AquaCo) |
| Priority | Must (FR-12, hard case 3) |
| Description | **As a** customer, **I want** my held money returned when the biller refuses my payment **so that** I don't lose it. |
| Pre condition | The payment is in `SentToBiller` with 122.50 held. |
| Post condition | The payment is `Refunded`, and the held amount is back in available. |
| Acceptance Criteria | **Given** a 122.50 AquaCo payment in `SentToBiller` (available 877.50, held 122.50)<br>**When** AquaCo refuses with an error code<br>**Then** the payment becomes `Failed` with the reason mapped from AquaCo's code, then `Refunded`, with available 1,000.00, held 0.00, and a release ledger entry of +122.50 available / −122.50 held.<br><br>**Given** the refund<br>**When** it completes<br>**Then** no fee is credited to PayLink for this payment. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer pays a 122.50 AquaCo bill. | System holds 122.50 and sends the payment to AquaCo. |
| | AquaCo refuses (for example, amount above the bill). System sets `Failed` with a clear reason. |
| | System releases the hold (`Refunded`), records the ledger entries, and shows the customer the reason. *(The SMS is FR-22, later.)* |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| AquaCo returns an error code PayLink does not recognise. | System still sets `Failed` then `Refunded`, with the reason "Biller refused the payment (code X)", and logs the unknown code. |

### US-30: Timeout, then Unknown, then retries

| User Story ID | US-30 |
|---|---|
| User Story Name | Timeout, then Unknown, then retries |
| Actors | Customer, Biller, System (retry scheduler) |
| Priority | Must (FR-13, hard case 2) |
| Description | **As a** customer, **I want** a payment the biller doesn't answer to be marked as processing and re-checked automatically **so that** I learn its real result. |
| Pre condition | The payment is in `SentToBiller`. |
| Post condition | The payment is `Unknown`, the money stays held, and re-queries are scheduled. |
| Acceptance Criteria | **Given** the ElectroCo mock is set to answer after 12 seconds<br>**When** the customer pays 352.50<br>**Then** after 10 seconds the payment is `Unknown`, held stays 352.50, and the customer sees "Your payment is being processed."<br><br>**Given** a payment that became `Unknown` at time T<br>**When** time passes<br>**Then** it is re-queried at T+1 min, T+5 min and T+15 min. After the third re-query with no answer, it stays `Unknown` and waits for reconciliation.<br><br>**Given** the timeout and retry times<br>**When** they are changed in configuration<br>**Then** the new values apply without code changes. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer pays ElectroCo, which does not answer within 10 seconds. | System sets the payment to `Unknown`, keeps the money held, and shows "Your payment is being processed." |
| | System re-queries ElectroCo after 1 minute, which confirms. The payment becomes `Completed` (US-31). |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| ElectroCo does not answer any of the 3 re-queries. | Payment stays `Unknown` with the money held, waiting for the nightly settlement file (FR-26, later). No automatic refund. |

### US-31: Resolving an Unknown payment

| User Story ID | US-31 |
|---|---|
| User Story Name | Resolving an Unknown payment |
| Actors | Support employee, Biller, System |
| Priority | Must (FR-11, FR-13) |
| Description | **As a** support employee, **I want** an Unknown payment to be refunded only when it is certain the biller did not receive it **so that** money is never returned by mistake. |
| Pre condition | The payment is `Unknown` with its money held. |
| Post condition | The payment becomes `Completed` if the biller confirms, or `Failed` then `Refunded` if the biller refuses or reconciliation finds no payment. |
| Acceptance Criteria | **Given** an `Unknown` payment<br>**When** a re-query, callback or settlement file confirms it<br>**Then** it becomes `Completed` and the hold becomes a final charge.<br><br>**Given** an `Unknown` payment<br>**When** the biller later refuses it<br>**Then** it becomes `Failed` then `Refunded`, and the money returns to available.<br><br>**Given** an `Unknown` payment<br>**When** no answer has arrived yet<br>**Then** no automatic refund happens, however much time has passed. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| A re-query of an `Unknown` payment returns "paid". | System sets `Completed`, turns the hold into a charge, and credits the fee. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A re-query returns "no such payment". | System sets `Failed`, then releases the hold (`Refunded`). |

### US-32: TopUpNet callbacks and duplicates

| User Story ID | US-32 |
|---|---|
| User Story Name | TopUpNet callbacks and duplicates |
| Actors | TopUpNet (biller), System |
| Priority | Must (FR-14, hard case 6) |
| Description | **As the** system, **I want to** accept TopUpNet's asynchronous callbacks and ignore duplicates **so that** a top-up completes exactly once. |
| Pre condition | The payment was sent to TopUpNet, which replied "accepted". The payment is in `SentToBiller`. |
| Post condition | The payment reaches its final result exactly once. Duplicate callbacks are logged and ignored. |
| Acceptance Criteria | **Given** a TopUpNet payment in `SentToBiller`<br>**When** TopUpNet calls the callback URL with "success"<br>**Then** the payment becomes `Completed` and the hold becomes a charge.<br><br>**Given** the payment is already `Completed`<br>**When** TopUpNet calls the callback again with "success"<br>**Then** nothing changes (one charge, one fee), and the duplicate is logged.<br><br>**Given** a TopUpNet payment in `SentToBiller`<br>**When** the callback says "failed"<br>**Then** the payment becomes `Failed` then `Refunded`.<br><br>**Given** a TopUpNet payment in `SentToBiller`<br>**When** no callback arrives within 30 minutes (set in configuration)<br>**Then** the payment becomes `Unknown` and follows the retry rules of US-30.<br><br>**Given** a callback with a reference PayLink does not know<br>**When** it arrives<br>**Then** it is rejected and logged. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| PayLink sends a 100.00 top-up to TopUpNet. | TopUpNet replies "accepted". The payment stays `SentToBiller`. |
| Minutes later, TopUpNet calls the callback with "success". | System sets `Completed`, charges the hold, and credits the fee. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| TopUpNet sends the same "success" callback a second time. | System sees the payment is already `Completed`, ignores the callback, and logs "duplicate callback". |

### US-33: Pay billers with different formats

| User Story ID | US-33 |
|---|---|
| User Story Name | Pay billers with different formats |
| Actors | Customer, ElectroCo, AquaCo, TopUpNet |
| Priority | Must (FR-15) |
| Description | **As a** customer, **I want to** pay ElectroCo, AquaCo and TopUpNet even though they use different formats **so that** I can pay all my bills in one place. |
| Pre condition | The three mock billers are running: ElectroCo (REST/JSON), AquaCo (XML over HTTP) and TopUpNet (asynchronous REST/JSON). NetCo (batch CSV) is optional. |
| Post condition | Payments to each biller follow the same life cycle, whatever the biller's format. |
| Acceptance Criteria | **Given** each of the three mock billers<br>**When** the customer inquires and pays one bill with each<br>**Then** all three payments reach `Completed`, and each request was sent in that biller's own format.<br><br>**Given** AquaCo's XML response uses different field names and error codes<br>**When** it is received<br>**Then** it is translated into PayLink's own result (confirmed or refused with a reason) before the payment's state changes. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer pays an AquaCo water bill. | System sends the request through the AquaCo integration in XML. |
| | AquaCo answers in XML after 3 seconds. System translates it and continues the life cycle exactly as for ElectroCo. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| AquaCo is down while ElectroCo is up. | AquaCo payments time out (US-30), and ElectroCo payments still complete normally. |

### US-34: Fee by bill type

| User Story ID | US-34 |
|---|---|
| User Story Name | Fee by bill type |
| Actors | Customer |
| Priority | Must (FR-16) |
| Description | **As a** customer, **I want** the fee calculated by the rule for my bill type **so that** I am charged the correct fee. |
| Pre condition | Fee rules are set in configuration: electricity and water fixed 2.50 EGP; mobile top-up 1.5% with a minimum of 1.00 EGP; internet 2.00 EGP up to 200.00 EGP, 4.00 EGP above. |
| Post condition | The inquiry and the payment show the fee given by the rule. |
| Acceptance Criteria | **Given** an electricity bill of 350.00 or a water bill of 120.00<br>**When** the fee is calculated<br>**Then** it is 2.50.<br><br>**Given** a mobile top-up of 100.00<br>**When** the fee is calculated<br>**Then** it is 1.50. For 50.00 it is 1.00 (the minimum, since 1.5% is 0.75).<br><br>**Given** an internet bill of 200.00<br>**When** the fee is calculated<br>**Then** it is 2.00. For 200.01 it is 4.00.<br><br>**Given** any fee<br>**When** it is calculated<br>**Then** exact decimals are used, never floating point. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer inquires a 350.00 electricity bill. | System asks the Fees module for the electricity fee and shows Fee 2.50, Total 352.50. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters a 123.45 mobile top-up (1.5% = 1.85175). | System rounds the fee to 1.85 *(rounding rule: see assumptions)* and shows Total 125.30. |

### US-35: Promotion with zero fee

| User Story ID | US-35 |
|---|---|
| User Story Name | Promotion with zero fee |
| Actors | Customer, Admin |
| Priority | Must (FR-16) |
| Description | **As a** customer, **I want** no fee during a promotion for the chosen biller **so that** I benefit from the promotion. |
| Pre condition | A promotion is set in configuration: one biller, a start date and an end date. |
| Post condition | Payments to that biller inside the promotion period have a 0.00 fee. All others are unchanged. |
| Acceptance Criteria | **Given** a promotion for AquaCo from 2026-12-01 to 2026-12-07<br>**When** a customer pays a 120.00 water bill on 2026-12-03<br>**Then** the fee is 0.00 and the total is 120.00.<br><br>**Given** the same promotion<br>**When** a customer pays ElectroCo on 2026-12-03<br>**Then** the normal 2.50 fee applies.<br><br>**Given** the same promotion<br>**When** a customer pays AquaCo on 2026-12-08<br>**Then** the normal 2.50 fee applies.<br><br>**Given** an agent payment during the promotion<br>**When** it completes<br>**Then** the commission is 0.00 (40% of a 0.00 fee). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer inquires a 120.00 AquaCo bill during the promotion. | System finds the active promotion for AquaCo and shows Fee 0.00, Total 120.00. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer inquires during the promotion, but pays after it has ended. | The payment re-checks the bill (US-23), the fee is recalculated as 2.50, and the customer is shown the new total before paying. |

### US-36: Single-payment limits

| User Story ID | US-36 |
|---|---|
| User Story Name | Single-payment limits |
| Actors | Customer, Agent |
| Priority | Must (FR-18) |
| Description | **As a** customer, **I want** payments outside the single-payment limits to be rejected with a clear reason **so that** I know what amount is allowed. |
| Pre condition | Limits are set in configuration: minimum 5.00 EGP, maximum 10,000.00 EGP per payment. |
| Post condition | Payments outside the limits are `Rejected`, and nothing is held. |
| Acceptance Criteria | **Given** a payment of 4.99<br>**When** it is checked<br>**Then** it is `Rejected` with `BELOW_MIN_PAYMENT` ("The minimum payment is 5.00 EGP").<br><br>**Given** payments of 5.00 and 10,000.00<br>**When** they are checked<br>**Then** both pass.<br><br>**Given** a payment of 10,000.01<br>**When** it is checked<br>**Then** it is `Rejected` with `ABOVE_MAX_PAYMENT` ("The maximum payment is 10,000.00 EGP"). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer pays a 350.00 bill. | System checks 5.00 ≤ 350.00 ≤ 10,000.00 and continues the payment. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer pays a 12,000.00 bill. | System sets the payment to `Rejected` (`ABOVE_MAX_PAYMENT`) and shows "The maximum payment is 10,000.00 EGP." Nothing is held. |

### US-37: Daily payment limit

| User Story ID | US-37 |
|---|---|
| User Story Name | Daily payment limit |
| Actors | Customer, Agent |
| Priority | Must (FR-18, team decisions C2 and C3) |
| Description | **As a** customer, **I want** payments above my daily limit to be rejected with a clear reason **so that** my daily limit is respected. |
| Pre condition | Daily limits are set in configuration: 5,000.00 EGP for basic accounts, 30,000.00 EGP for verified accounts. |
| Post condition | A payment that would exceed the limit is `Rejected`, and nothing is held. |
| Acceptance Criteria | **Given** a basic customer with 4,800.00 of Completed and in-progress payments today<br>**When** they pay a 200.00 bill (fee 2.50)<br>**Then** it passes: the limit counts the bill amount only, so 5,000.00 is exactly the limit.<br><br>**Given** the same customer<br>**When** they pay a 300.00 bill<br>**Then** it is `Rejected` with `DAILY_LIMIT_EXCEEDED` ("You can pay 200.00 EGP more today").<br><br>**Given** a 1,000.00 payment earlier today that `Failed`<br>**When** the daily total is calculated<br>**Then** it is not counted.<br><br>**Given** a customer who reached the limit at 23:50 Cairo time<br>**When** they pay at 00:05<br>**Then** the limit has reset.<br><br>**Given** an agent paying a bill for a customer<br>**When** the limit is checked<br>**Then** the payment counts toward the **customer's** daily limit, and the agent's own account has no daily limit. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Basic customer with 1,000.00 paid today pays a 350.00 bill. | System adds 1,000.00 + 350.00 = 1,350.00 ≤ 5,000.00 and continues the payment. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Basic customer with 4,800.00 paid today pays a 300.00 bill. | System sets the payment to `Rejected` (`DAILY_LIMIT_EXCEEDED`) and shows "You can pay 200.00 EGP more today." |

### US-38: Velocity block

| User Story ID | US-38 |
|---|---|
| User Story Name | Velocity block |
| Actors | Customer, Support employee |
| Priority | Should (FR-19, team decisions C2 and C3) |
| Description | **As a** support employee, **I want** an account making more than 5 payment attempts in 60 seconds to be blocked for 10 minutes **so that** suspicious bursts are stopped. |
| Pre condition | Velocity rules are set in configuration: more than 5 attempts in 60 seconds blocks the account for 10 minutes. |
| Post condition | The account cannot pay or top up until the 10 minutes pass. |
| Acceptance Criteria | **Given** a customer who made 5 payment attempts (accepted or rejected) in the last 60 seconds<br>**When** they make a 6th attempt<br>**Then** it is `Rejected` with `VELOCITY_LIMIT`, and the account is blocked for 10 minutes.<br><br>**Given** a blocked account<br>**When** it tries to pay or top up during the 10 minutes<br>**Then** it is rejected with `ACCOUNT_TEMPORARILY_BLOCKED`.<br><br>**Given** the 10 minutes have passed<br>**When** the customer pays<br>**Then** the payment is processed normally.<br><br>**Given** an agent who makes 20 payments in 60 seconds for different customers<br>**When** they are checked<br>**Then** the agent's own account is not blocked; each payment counts toward its **customer's** velocity. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer makes 5 payments within 60 seconds. | System processes them normally (5 is allowed). |
| Customer makes a 6th payment within the same 60 seconds. | System rejects it (`VELOCITY_LIMIT`), blocks payments and top-ups for 10 minutes, and shows "Too many payments. Try again in 10 minutes." |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Blocked customer tries to top up 5 minutes later. | System rejects it (`ACCOUNT_TEMPORARILY_BLOCKED`): "Try again in 5 minutes." |

### US-39: Upgrade to verified

| User Story ID | US-39 |
|---|---|
| User Story Name | Upgrade to verified |
| Actors | Customer, Support employee |
| Priority | Should (FR-2, team decision C4) |
| Description | **As a** customer, **I want to** be upgraded to verified after support approves my ID **so that** my daily limit is raised. |
| Pre condition | The customer's account is `active` and `basic`, with no verification request pending. |
| Post condition | If approved, the account is `verified` and its daily limit is 30,000.00 EGP. The decision is audited. |
| Acceptance Criteria | **Given** a basic customer<br>**When** they submit a (simulated) national ID number<br>**Then** a verification request is created with status `Pending`.<br><br>**Given** a `Pending` request<br>**When** support approves it<br>**Then** the account becomes `verified`, and the next payment uses the 30,000.00 limit.<br><br>**Given** a `Pending` request<br>**When** support rejects it with a reason<br>**Then** the account stays `basic`, and the customer sees the reason.<br><br>**Given** a customer with a `Pending` request<br>**When** they submit another<br>**Then** it is rejected with `VERIFICATION_ALREADY_PENDING`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens **Verify my account** and submits a (fake) ID number. | System creates a `Pending` verification request. |
| Support employee opens the request and clicks **Approve**. | System sets the account to `verified`, writes an audit record, and notifies the customer. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Support employee rejects the request with reason "ID unreadable". | System keeps the account `basic` and shows the customer "Verification rejected: ID unreadable." |

### US-40: Agent pays a bill for a customer

| User Story ID | US-40 |
|---|---|
| User Story Name | Agent pays a bill for a customer |
| Actors | Agent, Customer, Biller |
| Priority | Should (FR-17, team decision C2) |
| Description | **As an** agent, **I want to** pay a bill for a customer from my float and earn commission **so that** customers can pay with cash at my shop. |
| Pre condition | The customer has an `active` PayLink account. The agent's float covers the total. |
| Post condition | The payment is `Completed`, paid from the agent's float, and the agent earns 40% of the fee as commission. |
| Acceptance Criteria | **Given** an agent with float 1,000.00 and a customer with an active account<br>**When** the agent pays the customer's 350.00 electricity bill (total 352.50)<br>**Then** 352.50 is held from the agent's float, and the payment follows the normal life cycle (US-22).<br><br>**Given** that payment<br>**When** it becomes `Completed`<br>**Then** the agent's wallet is credited 1.00 commission (40% of 2.50).<br><br>**Given** the payment `Failed`<br>**When** it is refunded<br>**Then** the 352.50 returns to the agent's float, and no commission is paid.<br><br>**Given** a phone number with no PayLink account<br>**When** the agent tries to pay for it<br>**Then** it is rejected with `CUSTOMER_NOT_FOUND`.<br><br>**Given** an agent payment<br>**When** limits are checked<br>**Then** it counts toward the customer's daily limit and velocity (US-37, US-38). |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer gives the agent 352.50 in cash and their phone and meter numbers. | |
| Agent enters them and runs an inquiry. | System shows Amount 350.00, Fee 2.50, Total 352.50. |
| Agent clicks **Pay**. | System checks the customer's limits, holds 352.50 from the agent's float, and sends the payment to the biller. |
| | Biller confirms. System completes the payment and credits the agent 1.00 commission. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Agent with float 200.00 pays a 352.50 total. | System sets the payment to `Rejected` (`INSUFFICIENT_AGENT_FLOAT`): "Your float balance is too low." |

### US-41: Search a payment by reference

| User Story ID | US-41 |
|---|---|
| User Story Name | Search a payment by reference |
| Actors | Support employee |
| Priority | Must (FR-20) |
| Description | **As a** support employee, **I want to** search a payment by reference and see its full history **so that** I can answer customer questions. |
| Pre condition | The support employee is signed in. |
| Post condition | No data is changed. |
| Acceptance Criteria | **Given** a payment that went Initiated → FundsHeld → SentToBiller → Unknown → Completed<br>**When** support searches its reference<br>**Then** they see the payment details (customer, biller, amount, fee, agent if any) and **every** state change with its time and reason, plus its ledger entries and notifications.<br><br>**Given** a reference that doesn't exist<br>**When** support searches it<br>**Then** the result is `PAYMENT_NOT_FOUND`.<br><br>**Given** a customer<br>**When** they call the support search<br>**Then** it is rejected with `FORBIDDEN`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Support employee enters reference `PL-2026-000123`. | System shows the payment details and a timeline of all its state changes, ledger entries and notifications. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Support employee enters a reference with a typo. | System shows "No payment found with this reference." |

### US-42: Block and unblock an account

| User Story ID | US-42 |
|---|---|
| User Story Name | Block and unblock an account |
| Actors | Support employee, Customer |
| Priority | Should (FR-21, team decision C4) |
| Description | **As a** support employee, **I want to** block and unblock an account **so that** I can stop suspicious activity. |
| Pre condition | The support employee is signed in. |
| Post condition | A blocked account can only sign in and view its balance and history. The action is audited with a reason. |
| Acceptance Criteria | **Given** an active account<br>**When** support blocks it with a reason<br>**Then** its status becomes `blocked`, and an audit record stores who, when and why.<br><br>**Given** a blocked account<br>**When** it signs in, views its balance or views its history<br>**Then** this is allowed.<br><br>**Given** a blocked account<br>**When** it tries to pay, top up, request a refund, or receive an agent cash top-up<br>**Then** it is rejected with `ACCOUNT_BLOCKED`.<br><br>**Given** a blocked account with a payment in `SentToBiller`<br>**When** the biller answers<br>**Then** the payment finishes its normal life cycle, and if it fails it is refunded as usual.<br><br>**Given** a blocked account<br>**When** support unblocks it<br>**Then** it becomes `active` again. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Support employee opens a customer and clicks **Block**, entering the reason "Reported stolen phone". | System sets the account to `blocked` and writes an audit record. |
| Customer signs in and tries to pay. | System shows the balance and history, but rejects the payment: "Your account is blocked. Please contact support." |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Support employee tries to block without a reason. | System rejects it (`REASON_REQUIRED`): "Please enter a reason." |

### US-43: Notifications

| User Story ID | US-43 |
|---|---|
| User Story Name | Notifications |
| Actors | Customer, SMS / push / email providers |
| Priority | Must (FR-22, team decision C5) |
| Description | **As a** customer, **I want** an SMS, a push message and (if I gave one) an email when my payment completes or fails, when I top up, and when I am refunded **so that** I always know what happened to my money. |
| Pre condition | The customer has a phone number, may have registered an email, and uses the app (for push). |
| Post condition | One notification per channel is created for the event, from a message template. |
| Acceptance Criteria | **Given** a payment that becomes `Completed`<br>**When** notifications are sent<br>**Then** the customer gets an SMS and a push message with the biller, amount, reference and new balance.<br><br>**Given** a payment that becomes `Failed`<br>**When** notifications are sent<br>**Then** the SMS and push message state the reason and that the money was returned.<br><br>**Given** a completed top-up or an approved refund<br>**When** notifications are sent<br>**Then** the customer gets an SMS and a push message with the amount and new balance.<br><br>**Given** a customer with an email<br>**When** any of these events happens<br>**Then** an email is also sent. Without an email, no email is attempted. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer's 352.50 electricity payment completes. | System sends an SMS, a push message and an email: "You paid ElectroCo 350.00 EGP (fee 2.50). Ref PL-2026-000123. Balance: 647.50 EGP." |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| A customer without an email tops up 500.00. | System sends only the SMS and the push message. |

### US-44: Notification retries

| User Story ID | US-44 |
|---|---|
| User Story Name | Notification retries |
| Actors | Customer, SMS / push / email providers |
| Priority | Should (FR-23, hard case 5, team decision C5) |
| Description | **As a** customer, **I want** a failed notification to be retried without affecting my payment **so that** a messaging outage never blocks my payment. |
| Pre condition | A notification was created for an event. |
| Post condition | The notification is `Delivered`, or `Undelivered` after 3 failed retries. The payment is never affected. |
| Acceptance Criteria | **Given** the SMS provider is down<br>**When** a payment completes<br>**Then** the payment is still `Completed`, and the SMS is retried after 30 seconds, 5 minutes and 15 minutes.<br><br>**Given** all 3 retries fail<br>**When** the last one fails<br>**Then** the SMS is marked `Undelivered`.<br><br>**Given** the provider recovers before the 2nd retry<br>**When** the 2nd retry runs<br>**Then** the SMS is `Delivered`, and no further retries happen.<br><br>**Given** the SMS fails but the push succeeds<br>**When** retries run<br>**Then** only the SMS is retried, because each channel is retried independently. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Payment completes while the SMS provider is down. | Payment is `Completed`. The SMS fails and is scheduled for retry. |
| | Retry after 30 seconds succeeds. The SMS is `Delivered`. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| The SMS provider stays down for 30 minutes. | Retries at 30 seconds, 5 minutes and 15 minutes all fail, so the SMS is marked `Undelivered`. The payment stays `Completed`. |

### US-45: Edit fee and limit values

| User Story ID | US-45 |
|---|---|
| User Story Name | Edit fee and limit values |
| Actors | Admin |
| Priority | Should (FR-24) |
| Description | **As an** admin, **I want to** edit fee and limit values without redeploying **so that** business rules can change quickly. |
| Pre condition | The admin is signed in. |
| Post condition | New inquiries and payments use the new values without a restart or redeploy. The change is audited. |
| Acceptance Criteria | **Given** the electricity fee is 2.50<br>**When** an admin changes it to 3.00<br>**Then** the next inquiry shows a fee of 3.00 without a restart, and the audit log stores the old value, the new value, who, when and why.<br><br>**Given** a payment already in progress at 2.50<br>**When** the fee changes<br>**Then** that payment keeps the 2.50 fee.<br><br>**Given** an admin enters a negative fee or a percentage above 100%<br>**When** they save<br>**Then** it is rejected with `INVALID_CONFIG_VALUE`. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens **Fees and limits**, changes the basic daily limit from 5,000.00 to 6,000.00, and enters a reason. | System validates and saves the value, and writes an audit record. |
| A basic customer pays 5,500.00 in total today. | System applies the new 6,000.00 limit. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Admin enters −1.00 as a fee. | System rejects it (`INVALID_CONFIG_VALUE`): "Fees cannot be negative." |

### US-46: Audit log

| User Story ID | US-46 |
|---|---|
| User Story Name | Audit log |
| Actors | Support employee, Admin, System |
| Priority | Must (FR-25) |
| Description | **As a** support employee, **I want** every money movement and admin action written to an audit log **so that** I can see who did what, when and why. |
| Pre condition | A money movement or admin action happens. |
| Post condition | An audit record exists with who, when, what and why. Audit records can never be changed or deleted. |
| Acceptance Criteria | **Given** any money movement (top-up, hold, release, charge, refund, commission)<br>**When** it happens<br>**Then** an audit record stores who (user or system), when, what (type, amount, reference) and why.<br><br>**Given** any admin action (biller change, fee or limit change, block, verification decision, refund decision)<br>**When** it happens<br>**Then** an audit record stores the admin, the time, the old and new values, and the reason.<br><br>**Given** a test run of 100 payments and top-ups<br>**When** the audit log is checked<br>**Then** 100% of the money movements have an audit record.<br><br>**Given** an audit record<br>**When** anyone tries to update or delete it<br>**Then** this is not allowed. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin disables AquaCo with the reason "maintenance". | System disables AquaCo and writes an audit record: admin, time, "AquaCo active → disabled", "maintenance". |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Someone tries to delete an audit record through the API or database user. | System refuses. There is no delete operation, and the database user has insert-only rights on the audit table. |

### US-47: Daily reconciliation report

| User Story ID | US-47 |
|---|---|
| User Story Name | Daily reconciliation report |
| Actors | Support employee, Biller, System |
| Priority | Should (FR-26, hard case 7) |
| Description | **As a** support employee, **I want** a daily reconciliation report from each biller's settlement file **so that** I can review every difference. |
| Pre condition | A biller's settlement file for the day has been received. |
| Post condition | A report lists matched payments and every difference. `Unknown` payments are resolved as §2.5 allows. |
| Acceptance Criteria | **Given** a payment PayLink has as `Completed` that is in the file with the same amount<br>**When** reconciliation runs<br>**Then** it is counted as matched.<br><br>**Given** a payment PayLink has as `Unknown` that is in the file<br>**When** reconciliation runs<br>**Then** it becomes `Completed`.<br><br>**Given** a payment PayLink has as `Unknown` that is **not** in the file<br>**When** reconciliation runs<br>**Then** it becomes `Failed` then `Refunded`.<br><br>**Given** a payment PayLink has as `Failed` that the file lists as received<br>**When** reconciliation runs<br>**Then** it is flagged in the report for support, and nothing changes automatically.<br><br>**Given** a `Completed` payment missing from the file, a different amount, or a file line with an unknown reference<br>**When** reconciliation runs<br>**Then** each is flagged in the report. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| ElectroCo's settlement file for the day arrives. | System compares every line with PayLink's payments for that biller and that day. |
| Support employee opens the report. | System shows matched counts and a list of differences, each with its type and both records. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| The file lists payment `PL-2026-000200`, which PayLink has as `Failed`. | System flags "Failed in PayLink, received by biller" for support to review. It does not change the payment. |

### US-48: Refund a completed payment

| User Story ID | US-48 |
|---|---|
| User Story Name | Refund a completed payment |
| Actors | Customer, Support employee, Agent |
| Priority | Could (FR-27, team decision C1) |
| Description | **As a** customer, **I want to** request a refund of a completed payment within 14 days, approved by support, **so that** I can get my money back for a valid reason. |
| Pre condition | The payment is `Completed`, completed no more than 14 days ago, and has no other refund request. The customer's account is not blocked. |
| Post condition | The payment stays `Completed`. The refund request is `Approved` (money returned) or `Rejected`. |
| Acceptance Criteria | **Given** a 352.50 payment completed 3 days ago<br>**When** the customer requests a refund with a reason<br>**Then** a refund request is created with status `Pending`.<br><br>**Given** a `Pending` request<br>**When** support approves it<br>**Then** 352.50 is credited to the customer's wallet, funded by −350.00 from the amount PayLink owes ElectroCo (deducted from the next settlement) and −2.50 from PayLink's fee income, all as ledger entries. The request becomes `Approved`, and the payment stays `Completed`.<br><br>**Given** the payment was made by an agent with 1.00 commission<br>**When** the refund is approved<br>**Then** 1.00 is taken back from the agent's wallet. If the agent's wallet has less than 1.00, the 1.00 is recorded as **owed** and taken from the agent's next commissions; the agent's balance never goes negative.<br><br>**Given** a payment completed 15 days ago<br>**When** a refund is requested<br>**Then** it is rejected with `REFUND_WINDOW_EXPIRED`.<br><br>**Given** a `Pending` request<br>**When** support rejects it with a reason<br>**Then** no money moves, and the customer sees the reason. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens a completed payment and clicks **Request refund**, entering a reason. | System checks the 14-day window and creates a `Pending` refund request. |
| Support employee reviews and clicks **Approve**. | System credits 352.50 to the customer's wallet, reverses the agent's commission (if any), audits the decision, and notifies the customer. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer requests a refund of a payment completed 20 days ago. | System rejects it (`REFUND_WINDOW_EXPIRED`): "Refunds are only possible within 14 days." |

### US-49: Daily totals

| User Story ID | US-49 |
|---|---|
| User Story Name | Daily totals |
| Actors | Admin |
| Priority | Could (FR-28) |
| Description | **As an** admin, **I want to** see daily totals **so that** I can monitor the business. |
| Pre condition | The admin is signed in. |
| Post condition | No data is changed. |
| Acceptance Criteria | **Given** a day with 3 completed payments (fees 2.50, 2.50, 1.50), one agent commission of 1.00, and 2 failed AquaCo payments<br>**When** the admin views the totals for that day<br>**Then** they see payments 3, fees earned 6.50, commissions paid 1.00, and failures per biller "AquaCo: 2".<br><br>**Given** a date with no activity<br>**When** the admin views it<br>**Then** every total is 0. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Admin opens **Daily totals** and picks a date. | System shows payments, fees earned, commissions paid and failures per biller for that calendar day (Cairo time). |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Admin picks a future date. | System shows "No data for this date." |

### US-50: Sign in

| User Story ID | US-50 |
|---|---|
| User Story Name | Sign in |
| Actors | Customer, Agent, Support employee, Admin |
| Priority | Must (FR-1, §2.2 step 1 "the system identifies Sara") |
| Description | **As a** user (customer, agent, support employee or admin), **I want to** sign in with my phone number and password **so that** I can use the features of my account type. |
| Pre condition | The user has a registered account. |
| Post condition | The user has a session that identifies them and their account type. Each later request is allowed or refused based on that account type. |
| Acceptance Criteria | **Given** an active customer<br>**When** they sign in with the correct phone number and password<br>**Then** they receive a session token, and requests made with it are identified as that customer.<br><br>**Given** a wrong password, or a phone number that isn't registered<br>**When** someone signs in<br>**Then** it is rejected with the same error `INVALID_CREDENTIALS` ("Phone number or password is incorrect"), so it doesn't reveal which part was wrong.<br><br>**Given** an account in `pending_verification`<br>**When** it signs in with the correct password<br>**Then** it is rejected with `ACCOUNT_NOT_VERIFIED` and asked to enter the OTP (US-02).<br><br>**Given** a `blocked` account<br>**When** it signs in with the correct password<br>**Then** sign-in succeeds, but only viewing the balance and history is allowed (US-42).<br><br>**Given** a customer's session token<br>**When** it calls an admin or support endpoint<br>**Then** it is rejected with `FORBIDDEN`.<br><br>**Given** no session token<br>**When** any endpoint other than register, verify or sign-in is called<br>**Then** it is rejected with `UNAUTHENTICATED`.<br><br>**Given** a session created at 10:00<br>**When** it is used at 10:16<br>**Then** it is rejected with `SESSION_EXPIRED` (sessions last 15 minutes).<br><br>**Given** 5 wrong passwords in a row for one phone number<br>**When** a 6th sign-in is tried within 15 minutes, even with the correct password<br>**Then** it is rejected with `ACCOUNT_LOCKED` ("Too many attempts. Try again in 15 minutes"). After 15 minutes, sign-in works again. |

**Normal scenario**

| Actor Action | System Response |
|---|---|
| Customer opens the app and enters their phone number and password. | System checks the password against the stored hash. |
| Customer clicks **Sign in**. | System creates a session for the customer and shows the wallet home screen. |

**Exceptional scenario**

| Actor Action | System Response |
|---|---|
| Customer enters a wrong password. | System rejects it (`INVALID_CREDENTIALS`): "Phone number or password is incorrect." |

## Non-functional requirements

| ID | Quality | Requirement | How measured | Priority |
|---|---|---|---|---|
| NFR-1 | Correctness | • A payment request repeated with the same idempotency key charges the wallet **at most once** (zero double charges).<br>• Simultaneous payments never make an available balance go **below 0.00** (zero negative balances). | Automated tests run in CI on every push:<br>• Concurrency test: **50 simultaneous payments** on one wallet whose balance covers only some of them.<br>• Duplicate test: the same idempotency key sent **20 times**.<br>Pass: **0 double charges and 0 negative balances** in every run. (US-26, US-27) | Must |
| NFR-2 | Performance | • The system sustains **100 payment requests per second for 1 minute** (6,000 payments) against the mock billers, split equally between ElectroCo, AquaCo and TopUpNet.<br>• **0 requests** fail with a server error (HTTP 5xx) during the test.<br>• After the test, **every** payment is in a valid §2.5 state, and none is lost. | Load test (k6 or Locust) against the docker compose stack. The tool reports the requests per second and the error count. Afterwards, a database query checks that the number of payments equals the accepted requests and that every state is valid. | Must |
| NFR-3 | Resilience | • While one biller is down, **100%** of payments to the other billers still complete.<br>• Each of those payments completes within **2 seconds**, so none waits on the down biller's 10-second timeout.<br>• Payments to the down biller end as `Unknown` with their money held, and none is lost. | Integration test: stop the AquaCo mock container, then send 50 ElectroCo payments and 10 AquaCo payments. Check each result and its duration. | Must |
| NFR-4 | Modifiability | • Adding a new biller changes **only** files in the Biller Integration module and configuration.<br>• The ElectroCo v2 change (Phase 2) changes **only** the ElectroCo integration. | The list of changed files from the change request's git diff: every file is under the Biller Integration folder or configuration, and **0** files change in other modules. Shown in the Phase 2 report. | Must |
| NFR-5 | Auditability | • **100%** of money movements have an audit record stating who, when and why.<br>• **100%** of admin actions have an audit record with the old value, new value and reason. | Automated test after a scripted run of payments, top-ups, refunds and admin changes: the number of money movements equals the number of matching audit records, and every record has a non-empty who, when and why. | Must |
| NFR-6 | Testability | • At least **70% line coverage** on domain logic: the payment state machine, fees, limits, ledger and fraud rules. Controllers, DTOs, database setup and biller adapters are not counted. | Jest coverage in CI with a 70% threshold on the domain folders. The pipeline fails below 70%, and the percentage appears in the CI report. | Must |

## Ambiguities and decisions

| # | Question (asked by the AI) | Team decision | Reason |
|---|---|---|---|
| A1 | What does a customer need to register? Is OTP in scope? | Phone number (unique) + password + OTP verification of the phone. Email is **optional** (added in C5) | A password is safer than phone only, and OTP is the standard. Email is needed only for email notifications |
| A2 | Are there top-up limits? | Minimum 5.00 EGP and maximum 70,000.00 EGP **per top-up** | Team decision. The brief's limits only cover payments |
| A3 | Does an agent cash top-up debit the agent? Do agents earn commission on it? | Yes, it debits the agent's float. No commission | Float is more realistic and keeps the ledger balanced. Commission is a % of the service fee, and top-ups have no fee (§2.6) |
| A4 | Can a simulated card fail? Is top-up idempotent? | Yes, the card can be declined. Yes, top-ups are idempotent | Failures make for more realistic tests. FR-10 applies to any repeated request |
| A5 | What does the history show? Is it paginated? | Customer view (one line per action), 15 items per page, newest first | More user-friendly |
| B1 | How do billers and services relate? What does an admin configure? | A biller has one or more services. A service has input fields with validation rules, min and max amounts, and a partial-payment setting. **Fees are owned by the Fees module**, not the catalog | Matches §3.1 and keeps fee logic in one module |
| B2 | What does "disable" do? Can billers be deleted? | Disabled billers are shown as **unavailable** and accept no new inquiries or payments. Payments already in progress finish their normal life cycle. Billers can be re-enabled. Delete is a **soft delete**: hidden from the catalog, but the record is kept | §2.5 has no "Cancelled" state, and Unknown is never refunded automatically. Past payments, support search (FR-20), the audit log (FR-25) and reconciliation (FR-26) need the biller record |
| B3 | Who is the admin? | Separate account type. One initial admin is created at setup, and admins create other admins | Simple and controlled |
| B4 | Inquiry for billers with no bill? Partial payment? | The customer enters the amount for services without a bill (TopUpNet). Partial payment depends on the biller, as a per-service setting | Billers differ, so it belongs in the catalog |
| B5 | How long is an inquiry valid? What if it fails? | The bill is **re-inquired when paying**, before the payment is created: if the amount changed, no payment is created and nothing is held. Inquiries use the same 10-second timeout as payments. A failed or timed-out inquiry shows an error or "try again later" | Avoids paying an outdated amount. §2.5 only allows Rejected for failed checks or insufficient funds |
| B6 | Can a service have no input fields? | No. Every service needs **at least one** input field | Every biller needs something to identify the customer (meter number, phone number) |
| B7 | How long do we wait for TopUpNet's callback? | **30 minutes** (in configuration). Then the payment becomes `Unknown` and follows the retry rules | The brief only says "minutes later". SentToBiller → Unknown on timeout is allowed by §2.5 |
| C1 | How do we refund a **completed** payment (FR-27)? | A separate refund request (`Pending` → `Approved` / `Rejected`). The payment stays `Completed`. Allowed within **14 days**. The fee is refunded too, and the money goes to the **customer's wallet**. The agent's commission is reversed; if the agent's wallet can't cover it, it is recorded as owed and taken from the agent's next commissions | §2.5: Completed is final, and Refunded only comes from Failed. Balances must never go negative |
| C2 | How does an agent pay for a customer (FR-17)? | From the **agent's float**. The customer must have a PayLink account. On-behalf payments count toward the **customer's** daily limit and velocity. The agent's own account has no daily limit and no velocity check | Otherwise a basic customer could bypass the 5,000 limit through agents (a loophole), and a busy shop would be blocked constantly |
| C3 | How are limits counted (FR-18, FR-19)? | The daily limit counts the **bill amount only** (not the fee), per **calendar day, Cairo time**, counting Completed and in-progress payments. Payments that later fail stop counting. Velocity counts **attempts**, including rejected ones. The 10-minute block stops **payments and top-ups** | Team decision |
| C4 | How does verification work? What can a blocked account do (FR-2, FR-21)? | A customer submits a (simulated) ID, and support approves or rejects it. A blocked account can only **sign in, view its balance and view its history**. Its in-progress payments finish their normal life cycle, and any that fail are refunded as usual | §2.5 forbids cancelling payments or refunding Unknown automatically |
| C5 | Which notifications, channels and retries (FR-22, FR-23)? | For payment completion, payment failure, top-ups and refunds, over **SMS, push and email**. Email is sent only if the customer gave one (email is optional at registration). Each channel is retried 3 times (after **30 s, 5 min, 15 min**), then marked undelivered. A failed notification never blocks or reverses a payment | Registration collected no email before, so email had to become optional |

### Assumptions confirmed by the team

| # | Story | Decision |
|---|---|---|
| D1 | US-09 | "Maximum 70,000" means **per top-up**, not a maximum wallet balance or a daily total |
| D2 | US-06 | The simulated card service **declines any card number ending in `0000`** |
| D3 | US-02, US-43 | OTPs and SMS are sent through a **mock SMS provider**, like the mock billers: the OTP is written to its log, and no real SMS is sent. A real provider (paid, needs real phone numbers) could replace it later without changing other modules |
| D4 | US-10, US-27 | Reusing an idempotency key for a **different** request is rejected with `IDEMPOTENCY_KEY_REUSED` |
| D5 | US-34 | Fees are rounded **half up to 0.01 EGP** (1.5% of 123.45 = 1.85175 → 1.85) |
| D6 | US-35 | Promotion dates **include** both the start and end day, in Cairo time |
| D7 | US-38 | Attempts rejected *because of* a velocity block **don't extend** the block |
| D8 | US-47 | Each biller sends **one settlement file per day** (reference, amount, date). Only PayLink payments of that same day are compared |
| D9 | US-48 | PayLink is a **middleman** and does not refund from its own funds. The refunded bill amount is taken from what PayLink **owes the biller** (deducted from its next settlement), and the fee from PayLink's fee income. One refund request per payment |
| D10 | US-42, 45, 46 | Admin and support actions **require a reason** (§3.3: "who, when and why") |
| D11 | US-50 | Sessions expire after **15 minutes**. **5 wrong passwords** in a row lock sign-in for **15 minutes** |

### Non-functional requirement decisions

| # | Question (asked by the AI) | Decision | Reason |
|---|---|---|---|
| E1 | Which NFRs? Which format? | Only the brief's 6 (§3.3). Same layout as our SRS template, plus a **How measured** column and a **Priority** | The brief says "your tests or reports must show the number" |
| E2 | What counts as passing the performance test? | All 3 live billers in equal share, 0 server errors, every payment in a valid §2.5 state afterwards (proposed by the AI, accepted by the team) | Based on the brief's wording ("against the mock billers", "sustained") and what a load-test tool can report |
| E3 | What counts as passing the resilience test? | 100% of payments to the other billers complete, each within 2 seconds. Payments to the down biller end `Unknown` with money held (proposed by the AI, accepted by the team) | Same basis as E2. The 2-second limit shows nothing waits on the 10-second timeout |
| E4 | What is "domain logic" for the 70% coverage? | Payment state machine, fees, limits, ledger and fraud rules. Not controllers, DTOs, database setup or biller adapters | Business rules are where bugs cost money |
| E5 | How many runs prove "zero" for correctness? | 50 simultaneous payments in the concurrency test, 20 repeats in the duplicate test, in every CI run | Enough load to expose race conditions while staying fast in CI |

No open assumptions remain.
