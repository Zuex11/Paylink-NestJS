# PayLink

A bill-payment and wallet backend (NestJS + PostgreSQL), built for the Software Design & Architecture year-work project.

## Run it (two commands)

Requires Git and Docker Desktop.

```bash
git clone <this-repo-url> paylink && cd paylink
docker compose up --build
```

Then open http://localhost:3000/health. It should return:

```json
{ "status": "ok", "database": "up" }
```

Stop with `Ctrl+C`, then `docker compose down` (add `-v` to also delete the database data).

## Project layout

| Path | What it is |
|---|---|
| `api/` | The PayLink NestJS application |
| `docker-compose.yml` | Starts the API and PostgreSQL (mock billers and RabbitMQ come in Phase 2) |
| `.github/workflows/ci.yml` | CI: build, lint, tests with coverage, and a docker compose smoke test on every push |
| `docs/requirements.md` | Requirements pack: problem summary, stakeholders, user stories, NFRs, decisions (also as `.docx` and `.pdf`) |
| `docs/design/` | PlantUML diagrams: use case, domain class, sequences (pay a bill, refund), payment state, ER |
| `docs/prompt-log.md` | AI prompt log |

## Develop without Docker

```bash
cd api
npm install
npm run start:dev      # needs a PostgreSQL at DATABASE_URL for /health to return 200
npm run lint:check
npm test               # unit tests
npm run test:e2e       # API tests
npm run test:cov       # unit tests with coverage report
```
