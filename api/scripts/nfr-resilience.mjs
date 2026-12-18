// NFR-3 (Resilience), three parts:
//   1. AquaCo takes no payments: 50 ElectroCo payments complete within 2 s
//      each, at the same time as 10 AquaCo payments, which end Unknown with
//      their money held (E3).
//   2. AquaCo is down completely: its inquiry says so clearly, no payment is
//      created, and ElectroCo does not notice.
//   3. AquaCo is back: the re-query decides the 10 payments; none is lost.
// Run it with scripts/test-nfr.sh (own stack and database).
import {
  BASE,
  billers,
  customers,
  db,
  finish,
  moneyChecks,
  pay,
  percentile,
  setBiller,
  start,
  states,
  until,
} from './nfr-lib.mjs';

const LIMIT_MS = 2000;
/**
 * 10 payments per second. All 50 in the same instant would measure how many
 * CPU cores the machine has, not whether ElectroCo waits for AquaCo.
 */
const EVERY_MS = 100;

await start();
const services = await billers();
const before = await states();
const people = await customers(120, '1000.00');
const count = (list, state) =>
  list.filter((r) => r.body.state === state).length;
const slowest = (list) => Math.round(percentile(list.map((r) => r.ms), 1));

/** One ElectroCo payment for each of them, one every EVERY_MS. */
const payElectroCo = (list) =>
  Promise.all(
    list.map(async (c, i) => {
      await new Promise((r) => setTimeout(r, i * EVERY_MS));
      return pay(c, 'ElectroCo', services.ElectroCo);
    }),
  );

try {
  console.log('AquaCo takes no payments: 10 to AquaCo, 50 to ElectroCo');
  await setBiller('aquaco', 'no-payments');
  let aquaAnswered = false;
  const aquaWork = Promise.all(
    people.slice(0, 10).map((c) =>
      pay(c, 'AquaCo', services.AquaCo).finally(() => (aquaAnswered = true)),
    ),
  );
  // ElectroCo's are sent while AquaCo's are waiting for the 10 s timeout.
  await new Promise((r) => setTimeout(r, 5000));
  const electro = await payElectroCo(people.slice(10, 60));
  const allWhileWaiting = !aquaAnswered;
  const aqua = await aquaWork;
  const moneyWhileDown = await moneyChecks();
  const unknown = aqua.map((r) => r.body.reference);
  const { rows: held } = await db.query(
    `SELECT COALESCE(sum(l.amount), 0)::text AS held FROM ledger_entries l
      WHERE l.bucket = 'HELD' AND l.transaction_ref = ANY($1)`,
    [unknown],
  );

  console.log('AquaCo is down completely');
  await setBiller('aquaco', 'down');
  const ask = await fetch(`${BASE}/payments/inquiry`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${people[60].token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      billerServiceId: services.AquaCo,
      inputValues: { 'Account number': '20001' },
    }),
  });
  const answer = await ask.json();
  const refused = await pay(people[61], 'AquaCo', services.AquaCo);
  const electroAgain = await payElectroCo(people.slice(62, 112));
  const { rows: created } = await db.query(
    `SELECT count(*)::int AS n FROM payments WHERE customer_id = $1`,
    [people[61].id],
  );

  console.log('AquaCo is back: waiting for the re-queries (about a minute)');
  await setBiller('aquaco', 'up');
  const decided = await until(async () => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM payments WHERE reference = ANY($1) AND state = 'Unknown'`,
      [unknown],
    );
    return rows[0].n === 0;
  }, 120);
  const { rows: ends } = await db.query(
    `SELECT state, count(*)::int AS n FROM payments WHERE reference = ANY($1) GROUP BY state`,
    [unknown],
  );

  await finish(
    'NFR-3 one biller down',
    [
      ['payments before the test', JSON.stringify(before)],
      ['AquaCo takes no payments: ElectroCo', `${count(electro, 'Completed')} of 50 Completed, slowest ${slowest(electro)} ms`],
      ['AquaCo takes no payments: AquaCo', `${count(aqua, 'Unknown')} of 10 Unknown, ${held[0].held} EGP on hold`],
      ['AquaCo down: ElectroCo', `${count(electroAgain, 'Completed')} of 50 Completed, slowest ${slowest(electroAgain)} ms`],
      ['AquaCo down: inquiry', `${ask.status} ${answer.code}`],
      ['AquaCo back: the 10 payments', ends.map((r) => `${r.n} ${r.state}`).join(', ')],
    ],
    [
      ['100% of ElectroCo payments completed', count(electro, 'Completed') === 50 && count(electroAgain, 'Completed') === 50],
      ['all of them while every AquaCo payment was still waiting', allWhileWaiting],
      ['each within 2 seconds', slowest(electro) <= LIMIT_MS && slowest(electroAgain) <= LIMIT_MS],
      ['every AquaCo payment is Unknown with its 122.50 held', count(aqua, 'Unknown') === 10 && held[0].held === '1225.00'],
      ...moneyWhileDown.map(([name, ok]) => [`while down: ${name}`, ok]),
      ['a biller that is down is named (BILLER_TIMEOUT), no server error', ask.status === 504 && answer.code === 'BILLER_TIMEOUT'],
      ['and no payment is created for it', refused.status === 504 && created[0].n === 0],
      ['none is lost: the re-query decided all 10', decided && ends.length === 1 && ends[0].state === 'Refunded'],
      ...(await moneyChecks()),
    ],
  );
} finally {
  await setBiller('aquaco', 'up').catch(() => undefined);
}
