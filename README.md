# PayLink

A bill-payment and wallet backend (NestJS + PostgreSQL + RabbitMQ), built for the Software Design & Architecture year-work project. Customers top up a wallet and pay electricity, water and mobile bills to three mock billers; agents take cash; support and admins manage the system.

## Run it (two commands)

Requires Git and Docker with the compose plugin (Docker Desktop on Windows or macOS, Docker Engine on Linux).

```bash
git clone https://github.com/Zuex11/Paylink-NestJS.git paylink && cd paylink
docker compose up --build
```

The first build takes a few minutes. Then open http://localhost:3000/health. It should return:

```json
{ "status": "ok", "database": "up" }
```

Stop with `Ctrl+C`, then `docker compose down` (add `-v` to also delete the database data).

## What is running

| Service | Address | What it is |
|---|---|---|
| Web page | http://localhost:3000 | A simple page for customers (register, top up, pay) and admins (add the billers) |
| API | http://localhost:3000 | PayLink, on the same address; `/health` shows it is up |
| API docs (Swagger) | http://localhost:3000/docs | Every endpoint, with "Try it out" |
| PostgreSQL | localhost:5432 | The database; migrations run when the API starts |
| RabbitMQ | http://localhost:15672 (guest / guest) | Events for Notifications and Reconciliation |
| Mock billers | http://localhost:4000 | ElectroCo (JSON, API v2, signed requests), AquaCo (XML, 2 to 4 s), TopUpNet (asynchronous callbacks) |

## Try it on the web page

Open http://localhost:3000.

1. **Sign in as the admin:** phone `01000000001`, password `local-dev-only-admin` (fake, for development only). Click **Add the demo billers**, then sign out.
2. **Create an account** with any made-up number such as `01012345678`. The code is not sent by SMS; find it in the API log: `docker compose logs api | grep "Your PayLink code"`.
3. **Top up** with any made-up 16-digit card number. A number ending in `0000` is declined.
4. **Pay ElectroCo** for meter `12345678901`: it is paid at once. Meter `12345678888` is refused, and the money comes back. Meter `12345677777` answers too late: the money is held, then returned.

More than 5 payments in a minute block the account for 10 minutes (the velocity rule).

## Try it in Swagger

The page covers customers and admins; agents and support use Swagger. Everything below can be done in Swagger at http://localhost:3000/docs: call **POST /auth/sign-in**, copy the `token`, click **Authorize** and paste it.

1. **Sign in as the admin.** On a fresh database the API creates one admin from configuration (decision B3). Local defaults (fake, for development only): phone `01000000001`, password `local-dev-only-admin`. Change them in `.env` (see `.env.example`).
2. **Add a biller** with **POST /admin/billers** as the admin, for example:

   ```json
   {
     "name": "ElectroCo",
     "category": "ELECTRICITY",
     "integrationType": "REST_JSON",
     "services": [{
       "name": "Electricity bill",
       "minAmount": "5.00",
       "maxAmount": "10000.00",
       "allowsPartialPayment": false,
       "amountSource": "BILL_INQUIRY",
       "inputFields": [{ "name": "Meter number", "type": "text", "required": true, "validationRule": "^\\d{11}$" }]
     }]
   }
   ```

   AquaCo uses `"integrationType": "SOAP_XML"`, TopUpNet `"ASYNC_CALLBACK"` with `"amountSource": "CUSTOMER_ENTERED"`.
3. **Register a customer** with **POST /auth/register** (`phoneNumber`, `password`). The OTP is not sent by SMS: the mock SMS provider writes it to the API log:

   ```bash
   docker compose logs api | grep "Your PayLink code"
   ```

   Then **POST /auth/verify-otp** and **POST /auth/sign-in**.
4. **Top up** with **POST /top-ups/card** (header `Idempotency-Key`, a 16-digit card number such as `4111111111111111`; any number ending in `0000` is declined), then check **GET /wallet**.
5. **Pay a bill:** **GET /billers** for the service id, **POST /payments/inquiry**, then **POST /payments** with an `Idempotency-Key`. Input values are keyed by field name, e.g. `{ "Meter number": "12345678901" }`.

**Mock biller test data:** an account ending in `0000` is refused; ElectroCo meters ending in `8888` give an unknown error, `9999` answer after the 10 s timeout (the payment becomes `Unknown` and is re-queried), `7777` are refused after the timeout; a TopUpNet number ending in `22` gets its callback twice.

## Configuration

Set in `.env` (copy `.env.example`); every value has a local default in `docker-compose.yml`.

| Variable | What it is |
|---|---|
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Database |
| `INITIAL_ADMIN_PHONE`, `INITIAL_ADMIN_PASSWORD` | The first admin, created only when no admin exists |
| `TOPUPNET_SECRET` | Shared secret for TopUpNet callback signatures |
| `ELECTROCO_SECRET` | Shared secret for ElectroCo v2 request signatures |
| `JWT_SECRET` | Signs sessions (15 minutes) |
| `API_WORKERS` | Copies of the API behind one port (default 4 in Docker), to use more than one CPU core |
| `RATE_LIMIT` | Requests per minute from one client, counted by each worker (default 100) |

Business rules (fees, limits, timeouts, retry delays) are in the database (`fee_rules`, `promotions`, `business_settings`), seeded by migrations.

## Project layout

| Path | What it is |
|---|---|
| `api/` | The PayLink NestJS application, one folder per module |
| `api/public/` | The simple web page (plain HTML, CSS and JavaScript) |
| `mock-billers/` | The three mock billers (plain Node, no dependencies) |
| `docker-compose.yml` | API, PostgreSQL, RabbitMQ and the mock billers |
| `.github/workflows/ci.yml` | CI: build, lint, unit / integration / API tests, coverage gate (70% on domain logic), mock biller tests, docker compose smoke test |
| `docs/requirements.md` | Requirements: user stories, NFRs, team decisions |
| `docs/spec/` | Testable rules (SPECs) the tests are checked against |
| `docs/design/` | PlantUML diagrams and the design pattern notes |
| `docs/adr/` | Architecture decision records and the quality analysis |
| `scripts/test-nfr.sh` | Measures the load (NFR-2) and one biller being down (NFR-3) on a stack of its own |
| `scripts/paylink.sh` | Deploy, rollback and status, by hand or from the pipeline |
| `docs/deployment.md` | How the pipeline deploys, the health check and the rollback step |
| `docs/deployment-comparison.md` | Local deployment vs two cloud options |
| `docs/prompt-log.md` | AI prompt log |

## Develop without Docker

Needs Node 22. The integration and API tests start their own PostgreSQL and mock billers, so no database is needed.

```bash
cd api
npm install
npm run lint:check
npm test              # unit tests
npm run test:cov      # unit tests with the coverage gate
npm run test:int      # integration tests (real PostgreSQL)
npm run test:e2e      # API tests
npm run local         # the whole app at http://localhost:3000, with an empty database that is deleted when you stop it

cd ../mock-billers
npm test
```
