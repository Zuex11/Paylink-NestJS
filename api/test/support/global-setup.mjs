// Starts one real PostgreSQL 17 (embedded-postgres, no Docker) for all
// integration tests. This file is plain ESM because embedded-postgres is
// ESM-only; Jest loads globalSetup files with Node directly.
import EmbeddedPostgres from 'embedded-postgres';
import { createServer } from '../../../mock-billers/src/app.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// Two runs at the same time (integration and e2e) need their own ports and
// data folder: set TEST_PORT_OFFSET for the second one.
const OFFSET = Number(process.env.TEST_PORT_OFFSET ?? 0);
const PORT = 54331 + OFFSET;
const MOCK_BILLERS_PORT = 54400 + OFFSET;

export default async function globalSetup() {
  const server = new EmbeddedPostgres({
    databaseDir: join(here, '..', '..', '.pg-test', `integration${OFFSET || ''}`),
    user: 'paylink',
    password: 'paylink',
    port: PORT,
    persistent: false,
    onLog: () => undefined,
  });
  await server.initialise();
  await server.start();
  globalThis.__PAYLINK_PG__ = server;
  process.env.TEST_PG_SERVER_URL = `postgres://paylink:paylink@localhost:${PORT}`;

  // The real mock billers, with instant AquaCo delays and a slow answer
  // (meters ending 9999 / 7777) of 1.5 s, so a test can set the biller
  // timeout to 1 s instead of waiting 10 s.
  process.env.TOPUPNET_SECRET = 'test-only-topupnet-secret';
  process.env.ELECTROCO_SECRET = 'test-only-electroco-secret';
  const billers = createServer({
    delayScale: 0,
    callbackDelayMs: 50,
    timeoutMs: 1500,
    topUpNetSecret: process.env.TOPUPNET_SECRET,
    electroCoSecret: process.env.ELECTROCO_SECRET,
  });
  await new Promise((resolve) => billers.listen(MOCK_BILLERS_PORT, resolve));
  globalThis.__PAYLINK_BILLERS__ = billers;
  process.env.MOCK_BILLERS_URL = `http://localhost:${MOCK_BILLERS_PORT}`;
}
