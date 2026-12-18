# Deployment: pipeline, health check and rollback

Every push to `main` deploys the full stack (API with the web page, PostgreSQL, RabbitMQ, mock billers) to one team laptop. The laptop runs a self-hosted GitHub runner; `scripts/paylink.sh` does the work.

## What happens on a push to main

| Step | Where | What |
|---|---|---|
| 1 | GitHub | Build, lint, unit / integration / API tests, coverage gate, mock biller tests |
| 2 | GitHub | Docker smoke test: the images build and the stack starts |
| 3 | GitHub | Deploy rehearsal: a good version, a broken one that must be rolled back, a rollback by hand |
| 4 | Laptop | Build the images of this commit and tag them with it, for example `paylink-api:1a2b3c4d5e6f` |
| 5 | Laptop | Save the database in `~/.paylink/releases/<version>/before.sql.gz` |
| 6 | Laptop | Start the new version and wait up to 120 s for healthy containers |
| 7 | Laptop | Health check: the API runs this commit's image, `/health` says the database is up, and the web page answers |
| 8 | Laptop | Healthy: done. Not healthy: start the version that worked before, and fail the pipeline |

Pull requests and other branches stop after step 3. Two deploys never run at the same time.

## Rollback

**Automatic:** when step 6 or 7 fails, the last version that worked is started again. The pipeline is red, the API's last log lines are in the job, and the laptop keeps working.

**By hand,** when a version is healthy but wrong:

- On GitHub: **Actions -> Rollback -> Run workflow**. Leave the version empty to go back one version.
- On the laptop:

```bash
bash scripts/paylink.sh status               # what runs, and the versions that worked
bash scripts/paylink.sh rollback             # the version before the current one
bash scripts/paylink.sh rollback 1a2b3c4d5e6f
```

Nothing is rebuilt, so it takes seconds. The last 5 versions that worked are kept. Versions newer than the one you go back to are no longer offered; deploy them again if you need them. After a rollback, revert the bad commit on `main`; otherwise the next push deploys it again.

**The database is not rolled back.** Undoing it would delete the payments made since the deploy. Migrations must therefore only add things (tables, columns, indexes) that the previous version can ignore. If a migration damaged data, restore the backup by hand, knowing that everything after it is lost:

```bash
docker stop paylink-api-1
docker exec paylink-db-1 sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
gunzip -c ~/.paylink/releases/<version>/before.sql.gz | docker exec -i paylink-db-1 sh -c 'psql -q -U "$POSTGRES_USER" "$POSTGRES_DB"'
bash scripts/paylink.sh rollback
```

## The runner

The laptop runs a self-hosted GitHub runner with the label `paylink`. The deploy job is skipped unless the repository variable `DEPLOY_ENABLED` is `true`, so CI does not depend on the laptop. Passwords and secrets of the deployment are in `~/.paylink/.env` on the laptop, in the format of `.env.example`, never in the repository.

A self-hosted runner executes what is on `main`. The repository is therefore private, `main` is protected, and the deploy job never runs for a pull request.
