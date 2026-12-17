// Starts one real PostgreSQL 17 (embedded-postgres, no Docker) for all
// integration tests. This file is plain ESM because embedded-postgres is
// ESM-only; Jest loads globalSetup files with Node directly.
import EmbeddedPostgres from 'embedded-postgres';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 54331;

export default async function globalSetup() {
  const server = new EmbeddedPostgres({
    databaseDir: join(here, '..', '..', '.pg-test', 'integration'),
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
}
