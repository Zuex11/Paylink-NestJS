// NFR-2 (Performance): RATE payment requests per second for DURATION s, split
// equally over ElectroCo, AquaCo and TopUpNet. Pass: the API keeps up (no
// growing queue), no server error, and afterwards every accepted payment is in the database in a valid state,
// with the money adding up (E2).
//
// Requests leave at fixed times, whether the API keeps up or not, so a slow
// API shows as long answers and not as a lower rate. Run it with
// scripts/test-nfr.sh (own stack and database, only Docker needed).
import {
  billers,
  customers,
  db,
  finish,
  moneyChecks,
  pay,
  percentile,
  start,
  states,
  until,
} from './nfr-lib.mjs';

const RATE = Number(process.env.RATE ?? 100);
const SECONDS = Number(process.env.DURATION ?? 60);
const TOTAL = RATE * SECONDS;
const NAMES = ['ElectroCo', 'AquaCo', 'TopUpNet'];
/** VEL-03 blocks more than 5 payments in 60 s; 3 each stays well below. */
const EACH = 3;
/**
 * ElectroCo answers at once, so longer waits mean a growing queue: the rate
 * is not sustained, even if every request is answered in the end.
 */
const KEEP_UP_MS = 2000;

await start();
const services = await billers();
const before = await states();
const people = await customers(Math.ceil(TOTAL / EACH), '5000.00');
console.log(
  `${TOTAL} payments from ${people.length} customers, ${RATE} per second for ${SECONDS} s`,
);

const answers = [];
const began = performance.now();
let sent = 0;
let open = 0;
let mostOpen = 0;
await new Promise((resolve) => {
  const timer = setInterval(() => {
    const due = Math.min(
      TOTAL,
      Math.floor(((performance.now() - began) / 1000) * RATE) + 1,
    );
    for (; sent < due; sent += 1) {
      const biller = NAMES[sent % NAMES.length];
      open += 1;
      mostOpen = Math.max(mostOpen, open);
      answers.push(
        pay(people[sent % people.length], biller, services[biller]).finally(
          () => (open -= 1),
        ),
      );
    }
    if (sent === TOTAL) {
      clearInterval(timer);
      resolve();
    }
  }, 5);
});
const sending = (performance.now() - began) / 1000;
console.log(`all sent after ${sending.toFixed(1)} s, waiting for the answers`);

const results = await Promise.all(answers);
const answered = (performance.now() - began) / 1000;
// TopUpNet decides by callback, and notifications follow the payment.
const settled = await until(async () => {
  const s = await states();
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM outbox_events WHERE published_at IS NULL`,
  );
  return !s.FundsHeld && !s.SentToBiller && !s.Unknown && rows[0].n === 0;
}, 60);

// Only this test's payments: the biller-down test may have run before it.
const after = Object.fromEntries(
  Object.entries(await states())
    .map(([state, n]) => [state, n - (before[state] ?? 0)])
    .filter(([, n]) => n > 0),
);
const accepted = results.filter((r) => r.status === 201).length;
const errors = results.filter((r) => r.status >= 500 || r.status === 0);
const codes = {};
for (const r of results.filter((x) => x.status !== 201)) {
  const name = `${r.status} ${r.body.code}`;
  codes[name] = (codes[name] ?? 0) + 1;
}
const saved = Object.values(after).reduce((a, b) => a + b, 0);
const msOf = (biller) =>
  results.filter((r) => r.biller === biller).map((r) => r.ms);
const times = (biller) => {
  const ms = msOf(biller);
  return `median ${Math.round(percentile(ms, 0.5))} ms, 95% within ${Math.round(percentile(ms, 0.95))} ms, slowest ${Math.round(percentile(ms, 1))} ms`;
};

await finish(
  'NFR-2 load test',
  [
    ['requests sent', `${TOTAL} in ${sending.toFixed(1)} s = ${(TOTAL / sending).toFixed(1)} per second`],
    ['accepted (201)', accepted],
    ['server errors or no answer', errors.length],
    ['other answers', Object.keys(codes).length ? JSON.stringify(codes) : 'none'],
    ['last answer after', `${answered.toFixed(1)} s`],
    ['most requests open at once', mostOpen],
    ...NAMES.map((n) => [`${n} answers`, times(n)]),
    ['payment states afterwards', JSON.stringify(after)],
  ],
  [
    [`the rate was held (at least ${RATE * 0.99} per second)`, TOTAL / sending >= RATE * 0.99],
    [
      `the API kept up: 95% of ElectroCo answers within ${KEEP_UP_MS} ms`,
      percentile(msOf('ElectroCo'), 0.95) <= KEEP_UP_MS,
    ],
    ['0 server errors', errors.length === 0],
    ['every request was accepted', accepted === TOTAL],
    ['payments in the database = accepted requests', saved === accepted],
    ['every payment has a final state and every event was sent', settled],
    ['every payment is Completed', after.Completed === accepted],
    ...(await moneyChecks()),
  ],
);
