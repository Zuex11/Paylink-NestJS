import { ChildProcess, spawn } from 'node:child_process';
import { get } from 'node:http';
import { join } from 'node:path';
import { Client } from 'pg';

// Several API processes behind one port (API_WORKERS), started like in the
// container but from the TypeScript source. Expectations: NFR-2 (more than
// one CPU core), and one worker that dies does not stop the API.

const PORT = 3391;
const server = () => process.env.TEST_PG_SERVER_URL!;
let api: ChildProcess;
let log = '';

async function freshDatabase(name: string): Promise<string> {
  const admin = new Client({ connectionString: `${server()}/postgres` });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  return `${server()}/${name}`;
}

function start(databaseUrl: string, more: Record<string, string> = {}) {
  log = '';
  api = spawn(
    process.execPath,
    ['-r', 'ts-node/register/transpile-only', join('src', 'main.ts')],
    {
      cwd: join(__dirname, '..'),
      env: {
        ...process.env,
        PORT: String(PORT),
        DATABASE_URL: databaseUrl,
        API_WORKERS: '3',
        RATE_LIMIT: '100000',
        RABBITMQ_URL: '',
        ...more,
      },
    },
  );
  api.stdout!.on('data', (d) => (log += String(d)));
  api.stderr!.on('data', (d) => (log += String(d)));
}

const listening = () => [...log.matchAll(/worker (\d+) is listening/g)];
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 300; i += 1) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out: ${what}\n${log}`);
}
/** On a new connection each time: an old one may belong to a dead worker. */
const healthy = () =>
  new Promise<boolean>((resolve) => {
    get(
      `http://localhost:${PORT}/health`,
      { agent: false, timeout: 5000 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    )
      .on('timeout', () => resolve(false))
      .on('error', () => resolve(false));
  });

afterEach(async () => {
  if (api.exitCode === null) {
    const gone = new Promise((r) => api.once('exit', r));
    api.kill();
    await gone;
  }
});

it('3 workers on one port and one empty database: migrated once, one admin, all answer', async () => {
  const url = await freshDatabase('workers_test');
  start(url, {
    INITIAL_ADMIN_PHONE: '01000000001',
    INITIAL_ADMIN_PASSWORD: 'admin-pass-123',
  });
  await until(() => listening().length === 3, '3 workers');
  expect(await healthy()).toBe(true);
  const db = new Client({ connectionString: url });
  await db.connect();
  const admins = await db.query(
    `SELECT 1 FROM user_accounts WHERE role = 'ADMIN'`,
  );
  expect(admins.rowCount).toBe(1);
  await db.end();

  // One worker dies. The requests it was handling die with it; from the
  // moment the main process notices, every new one must be answered.
  const pid = listening()[0][1];
  process.kill(Number(pid), 'SIGKILL');
  await until(() => log.includes(`worker ${pid} ended`), 'the death noticed');
  expect(listening()).toHaveLength(3); // its replacement is not up yet
  for (let i = 0; i < 20; i += 1) {
    expect(await healthy()).toBe(true);
  }
  await until(() => listening().length === 4, 'a new worker');
});

it('a worker that cannot start ends the API with an error, instead of trying for ever', async () => {
  const url = await freshDatabase('workers_bad_test');
  start(url, { INITIAL_ADMIN_PHONE: '123', INITIAL_ADMIN_PASSWORD: 'x' });
  await until(() => api.exitCode !== null, 'the API to stop');
  expect(api.exitCode).not.toBe(0);
  expect(log).toContain('INITIAL_ADMIN_INVALID');
});
