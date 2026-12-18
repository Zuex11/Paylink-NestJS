// PayLink on one machine without Docker, to try the web page:
//   npm run local        then open http://localhost:3000
// Starts an empty PostgreSQL, the mock billers and the built API, with
// fake data only. Everything is deleted when it stops (Ctrl+C). The real
// way to run PayLink is docker compose (README); this has no RabbitMQ, so
// events stay inside the process.
import EmbeddedPostgres from 'embedded-postgres';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../mock-billers/src/app.js';

const here = dirname(fileURLToPath(import.meta.url));
const port = process.env.PORT ?? '3000';
const PG_PORT = 54351;
const BILLERS_PORT = 54420;

// Left behind when the last run was closed without Ctrl+C.
const databaseDir = join(here, '..', '.pg-test', 'local');
rmSync(databaseDir, { recursive: true, force: true });

const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'paylink',
  password: 'paylink',
  port: PG_PORT,
  persistent: false,
  onLog: () => undefined,
});
await pg.initialise();
await pg.start();
await pg.createDatabase('paylink');

Object.assign(process.env, {
  PORT: port,
  DATABASE_URL: `postgres://paylink:paylink@localhost:${PG_PORT}/paylink`,
  MOCK_BILLERS_URL: `http://localhost:${BILLERS_PORT}`,
  PUBLIC_URL: `http://localhost:${port}`,
  TOPUPNET_SECRET: 'local-dev-only-topupnet-secret',
  ELECTROCO_SECRET: 'local-dev-only-electroco-secret',
  INITIAL_ADMIN_PHONE: '01000000001',
  INITIAL_ADMIN_PASSWORD: 'local-dev-only-admin',
});
createServer({
  topUpNetSecret: process.env.TOPUPNET_SECRET,
  electroCoSecret: process.env.ELECTROCO_SECRET,
}).listen(BILLERS_PORT);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void pg.stop().finally(() => process.exit(0)));
}
createRequire(import.meta.url)('../dist/main.js');
