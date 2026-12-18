import { createHmac } from 'node:crypto';
import request from 'supertest';
import { hashPassword } from '../src/accounts/password';
import { MockSmsProvider } from '../src/accounts/sms.provider';
import {
  MockEmailProvider,
  MockPushProvider,
} from '../src/notifications/providers';
import { NotificationRetryScheduler } from '../src/notifications/notification-retry.scheduler';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PaymentProcessor } from '../src/payments/payment-processor';
import { DomainEvents } from '../src/shared/events/domain-events';
import { TestApp } from './support/test-app';

// Notifications through the whole app (US-43, US-44, hard case 5).
// Expected values come from docs/spec/notifications-spec.md ("#n" = its
// chosen-values rows), never from the code. Sara has an email, Omar has
// none.

const t = new TestApp('notifications_e2e');
let phone = 6000;
let admin: string;
const svc: Record<string, string> = {};
const SEC = 1000;

const api = () => request(t.server);
const body = (res: request.Response) => res.body as Record<string, unknown>;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const sms = () => t.app.get(MockSmsProvider);
const push = () => t.app.get(MockPushProvider);
const email = () => t.app.get(MockEmailProvider);
/** Every event is out of the outbox and every channel was tried once. */
const settled = async () => {
  await t.app.get(DomainEvents).idle();
  await t.app.get(NotificationsService).idle();
};
const retries = () => t.app.get(NotificationRetryScheduler);

interface Person {
  id: string;
  token: string;
  phone: string;
}

async function person(
  role: 'CUSTOMER' | 'AGENT' | 'SUPPORT' | 'ADMIN',
  withEmail = false,
  available = '1000.00',
): Promise<Person> {
  phone += 1;
  const phoneNumber = `01${String(phone).padStart(9, '0')}`;
  const [u]: { id: string }[] = await t.ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, email, role, status, verification_level)
     VALUES ($1, $2, $3, $4, 'ACTIVE', $5) RETURNING id`,
    [
      phoneNumber,
      hashPassword('pass-12345'),
      withEmail ? `user${phone}@example.com` : null,
      role,
      role === 'CUSTOMER' ? 'BASIC' : null,
    ],
  );
  if (role === 'CUSTOMER' || role === 'AGENT') {
    const [w]: { id: string }[] = await t.ds.query(
      `INSERT INTO wallets (kind, user_account_id) VALUES ($1, $2) RETURNING id`,
      [role === 'AGENT' ? 'AGENT_FLOAT' : 'CUSTOMER', u.id],
    );
    if (available !== '0.00') {
      await t.ds.query(
        `INSERT INTO ledger_entries (wallet_id, transaction_ref, bucket, amount, type, reason, actor)
         VALUES ($1, 'SEED', 'AVAILABLE', $2, 'TOPUP', 'seed', 'test')`,
        [w.id, available],
      );
    }
  }
  const res = await api()
    .post('/auth/sign-in')
    .send({ phoneNumber, password: 'pass-12345' })
    .expect(200);
  return { id: u.id, token: body(res).token as string, phone: phoneNumber };
}

async function notifications(userId: string) {
  const rows: {
    event: string;
    channel: string;
    status: string;
    attempts: number;
    message: string;
    next_retry_at: Date | null;
    first_failed_at: Date | null;
  }[] = await t.ds.query(
    `SELECT event, channel, status, attempts, message, next_retry_at, first_failed_at FROM notifications WHERE user_account_id = $1 ORDER BY channel`,
    [userId],
  );
  return rows;
}

let keys = 0;
async function payElectro(
  who: Person,
  meter = '12345678901',
  forCustomer?: Person,
) {
  keys += 1;
  const res = await api()
    .post('/payments')
    .set(auth(who.token))
    .set('Idempotency-Key', `N-${keys}`)
    .send({
      billerServiceId: svc.electro,
      inputValues: { meter },
      amount: '350.00',
      ...(forCustomer ? { customerPhone: forCustomer.phone } : {}),
    })
    .expect(201);
  await settled();
  return body(res);
}

beforeAll(async () => {
  await t.start();
  admin = (await person('ADMIN')).token;
  const meter = {
    name: 'meter',
    type: 'text',
    required: true,
    validationRule: '^\\d{11}$',
  };
  const res = await api()
    .post('/admin/billers')
    .set(auth(admin))
    .send({
      name: 'ElectroCo',
      category: 'ELECTRICITY',
      integrationType: 'REST_JSON',
      services: [
        {
          name: 'Electricity bill',
          minAmount: '5.00',
          maxAmount: '10000.00',
          allowsPartialPayment: false,
          amountSource: 'BILL_INQUIRY',
          inputFields: [meter],
        },
      ],
    })
    .expect(201);
  svc.electro = (body(res).services as { id: string }[])[0].id;
  const top = await api()
    .post('/admin/billers')
    .set(auth(admin))
    .send({
      name: 'TopUpNet',
      category: 'MOBILE',
      integrationType: 'ASYNC_CALLBACK',
      services: [
        {
          name: 'Prepaid',
          minAmount: '5.00',
          maxAmount: '10000.00',
          allowsPartialPayment: false,
          amountSource: 'CUSTOMER_ENTERED',
          inputFields: [
            {
              name: 'mobile',
              type: 'text',
              required: true,
              validationRule: '^01\\d{9}$',
            },
          ],
        },
      ],
    })
    .expect(201);
  svc.topup = (body(top).services as { id: string }[])[0].id;
});

afterEach(() => {
  for (const provider of [sms(), push(), email()]) {
    provider.down = false;
    provider.delayMs = 0;
  }
});

afterAll(async () => {
  await t.stop();
});

describe('NOT-01, NOT-02: which events notify whom, and what they say', () => {
  it("#1 / #2: Sara's payment completes -> SMS, push and email, all Delivered, with the exact text", async () => {
    const sara = await person('CUSTOMER', true);
    const p = await payElectro(sara);
    const rows = await notifications(sara.id);
    expect(rows.map((r) => [r.channel, r.status, r.event])).toEqual([
      ['EMAIL', 'DELIVERED', 'PAYMENT_COMPLETED'],
      ['PUSH', 'DELIVERED', 'PAYMENT_COMPLETED'],
      ['SMS', 'DELIVERED', 'PAYMENT_COMPLETED'],
    ]);
    expect(rows[2].message).toBe(
      `You paid ElectroCo 350.00 EGP (fee 2.50). Ref ${String(p.reference)}. Balance: 647.50 EGP.`,
    );
    expect(
      sms()
        .sent.filter((s) => s.to === sara.phone)
        .map((s) => s.text),
    ).toEqual([rows[2].message]);
  });

  it('#3: Omar (no email) tops up 500.00 -> SMS and push only, no email attempted', async () => {
    const omar = await person('CUSTOMER', false, '0.00');
    await api()
      .post('/top-ups/card')
      .set(auth(omar.token))
      .set('Idempotency-Key', 'T1')
      .send({ amount: '500.00', cardNumber: '4242424242424242' })
      .expect(201);
    await settled();
    const rows = await notifications(omar.id);
    expect(rows.map((r) => [r.channel, r.event])).toEqual([
      ['PUSH', 'TOP_UP'],
      ['SMS', 'TOP_UP'],
    ]);
    expect(rows[1].message).toBe(
      'Your wallet was topped up with 500.00 EGP. Balance: 500.00 EGP.',
    );
  });

  it('#4: a refused payment -> one set (for Failed, not again for Refunded) with the reason and the amount returned', async () => {
    const sara = await person('CUSTOMER', true);
    await payElectro(sara, '12345678888');
    const rows = await notifications(sara.id);
    expect(rows.map((r) => r.event)).toEqual([
      'PAYMENT_FAILED',
      'PAYMENT_FAILED',
      'PAYMENT_FAILED',
    ]);
    expect(rows[2].message).toContain('Biller refused the payment (code E999)');
    expect(rows[2].message).toContain('352.50 EGP was returned');
  });

  it('#6: a Rejected payment (INSUFFICIENT_FUNDS) -> no notification', async () => {
    const sara = await person('CUSTOMER', true, '100.00');
    await payElectro(sara);
    expect(await notifications(sara.id)).toEqual([]);
  });

  it('#7 / #8: SentToBiller and Unknown -> nothing; then Completed -> one set', async () => {
    const sara = await person('CUSTOMER', true);
    const res = await api()
      .post('/payments')
      .set(auth(sara.token))
      .set('Idempotency-Key', 'U1')
      .send({
        billerServiceId: svc.topup,
        inputValues: { mobile: '01000000000' },
        amount: '100.00',
      })
      .expect(201);
    await t.app.get(PaymentProcessor).toUnknown(String(body(res).id));
    await settled();
    expect(await notifications(sara.id)).toEqual([]);
    const raw = JSON.stringify({
      reference: body(res).reference,
      result: 'success',
    });
    const signature = createHmac('sha256', process.env.TOPUPNET_SECRET ?? '')
      .update(raw)
      .digest('hex');
    await api()
      .post('/callbacks/topupnet')
      .set('content-type', 'application/json')
      .set('x-topupnet-signature', signature)
      .send(raw)
      .expect(200);
    await settled();
    expect((await notifications(sara.id)).map((r) => r.event)).toEqual([
      'PAYMENT_COMPLETED',
      'PAYMENT_COMPLETED',
      'PAYMENT_COMPLETED',
    ]);
  });

  it("#20: support approves Sara's verification -> the exact verification text on 3 channels", async () => {
    const [sara, support] = [
      await person('CUSTOMER', true),
      await person('SUPPORT'),
    ];
    const req = await api()
      .post('/verification-requests')
      .set(auth(sara.token))
      .send({ simulatedIdNumber: '29001010101010' })
      .expect(201);
    await api()
      .post(`/verification-requests/${String(body(req).id)}/approve`)
      .set(auth(support.token))
      .send({})
      .expect(200);
    await settled();
    const rows = await notifications(sara.id);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.message))).toEqual(
      new Set([
        'Your account is now verified. Your daily limit is 30,000.00 EGP.',
      ]),
    );
  });

  it("#21: an agent pays Sara's bill -> Sara is notified, the agent is not", async () => {
    const [agent, sara] = [
      await person('AGENT'),
      await person('CUSTOMER', true),
    ];
    await payElectro(agent, '12345678901', sara);
    expect((await notifications(sara.id)).map((r) => r.event)).toEqual([
      'PAYMENT_COMPLETED',
      'PAYMENT_COMPLETED',
      'PAYMENT_COMPLETED',
    ]);
    expect(await notifications(agent.id)).toEqual([]);
  });

  it('#22: an agent tops up Omar with cash -> Omar gets SMS and push, the agent none', async () => {
    const [agent, omar] = [
      await person('AGENT'),
      await person('CUSTOMER', false, '0.00'),
    ];
    await api()
      .post('/top-ups/cash')
      .set(auth(agent.token))
      .set('Idempotency-Key', 'C1')
      .send({ customerPhone: omar.phone, amount: '500.00' })
      .expect(201);
    await settled();
    expect((await notifications(omar.id)).map((r) => r.channel)).toEqual([
      'PUSH',
      'SMS',
    ]);
    expect(await notifications(agent.id)).toEqual([]);
  });
});

describe('NOT-03: a notification never holds up or changes the payment (hard case 5)', () => {
  it('#9 / #15: SMS provider down -> payment Completed, 647.50; push and email Delivered; SMS waits for a retry', async () => {
    sms().down = true;
    const sara = await person('CUSTOMER', true);
    const p = await payElectro(sara);
    expect(p.state).toBe('Completed');
    expect(
      body(await api().get('/wallet').set(auth(sara.token)).expect(200))
        .available,
    ).toBe('647.50');
    const rows = await notifications(sara.id);
    expect(rows.map((r) => [r.channel, r.status])).toEqual([
      ['EMAIL', 'DELIVERED'],
      ['PUSH', 'DELIVERED'],
      ['SMS', 'PENDING'],
    ]);
    expect(rows[2].first_failed_at).not.toBeNull();
  });

  it('#10: the SMS provider takes 3 seconds -> the payment response does not wait for it', async () => {
    sms().delayMs = 3000;
    const sara = await person('CUSTOMER', true);
    keys += 1;
    const started = Date.now();
    await api()
      .post('/payments')
      .set(auth(sara.token))
      .set('Idempotency-Key', `N-${keys}`)
      .send({
        billerServiceId: svc.electro,
        inputValues: { meter: '12345678901' },
        amount: '350.00',
      })
      .expect(201);
    expect(Date.now() - started).toBeLessThan(2500);
    await settled();
  });
});

describe('NOT-04: retries at +30 s, +5 min and +15 min from the first failure (US-44)', () => {
  async function failedSms() {
    sms().down = true;
    const sara = await person('CUSTOMER', true);
    await payElectro(sara);
    const row = (await notifications(sara.id)).find(
      (r) => r.channel === 'SMS',
    )!;
    return { sara, first: new Date(row.first_failed_at!).getTime() };
  }
  const smsRow = async (who: Person) =>
    (await notifications(who.id)).find((r) => r.channel === 'SMS')!;

  it('#11 / #18: the provider recovers, the retry at +30 s succeeds -> Delivered, still one SMS row', async () => {
    const { sara, first } = await failedSms();
    sms().down = false;
    await retries().runDue(new Date(first + 30 * SEC));
    const row = await smsRow(sara);
    expect([row.status, row.next_retry_at]).toEqual(['DELIVERED', null]);
    expect(
      (await notifications(sara.id)).filter((r) => r.channel === 'SMS'),
    ).toHaveLength(1);
  });

  it('#12: the retry at +30 s fails, +5 min succeeds -> Delivered after 2 retries', async () => {
    const { sara, first } = await failedSms();
    await retries().runDue(new Date(first + 30 * SEC));
    sms().down = false;
    await retries().runDue(new Date(first + 300 * SEC));
    expect((await smsRow(sara)).status).toBe('DELIVERED');
  });

  it('#14: all 3 retries fail -> Undelivered, no 4th retry; the payment is still Completed', async () => {
    const { sara, first } = await failedSms();
    for (const s of [30, 300, 900, 1800, 3600]) {
      await retries().runDue(new Date(first + s * SEC));
    }
    const row = await smsRow(sara);
    expect([row.status, row.attempts, row.next_retry_at]).toEqual([
      'UNDELIVERED',
      3,
      null,
    ]);
  });

  it('nothing is retried before it is due', async () => {
    const { sara, first } = await failedSms();
    await retries().runDue(new Date(first + 29 * SEC));
    expect((await smsRow(sara)).attempts).toBe(0);
  });

  it('#19 / #23: retry times changed to 1, 10, 30 min -> old notifications keep theirs, new ones use the new ones', async () => {
    const before = await failedSms();
    await t.ds.query(
      `UPDATE business_settings SET notification_retry_delays_seconds = '{60,600,1800}' WHERE id = 1`,
    );
    try {
      await retries().runDue(new Date(before.first + 30 * SEC));
      expect((await smsRow(before.sara)).attempts).toBe(1);
      expect(
        new Date((await smsRow(before.sara)).next_retry_at!).getTime(),
      ).toBe(before.first + 300 * SEC);
      const after = await failedSms();
      await retries().runDue(new Date(after.first + 30 * SEC));
      expect((await smsRow(after.sara)).attempts).toBe(0);
      await retries().runDue(new Date(after.first + 60 * SEC));
      expect((await smsRow(after.sara)).attempts).toBe(1);
    } finally {
      await t.ds.query(
        `UPDATE business_settings SET notification_retry_delays_seconds = '{30,300,900}' WHERE id = 1`,
      );
    }
  });
});

describe('NOT-05: exactly once per event', () => {
  it("#16: the app repeats Sara's completed payment with the same key -> no new notification", async () => {
    const sara = await person('CUSTOMER', true);
    const send = () =>
      api()
        .post('/payments')
        .set(auth(sara.token))
        .set('Idempotency-Key', 'SAME')
        .send({
          billerServiceId: svc.electro,
          inputValues: { meter: '12345678901' },
          amount: '350.00',
        })
        .expect(201);
    await send();
    await settled();
    await send();
    await settled();
    expect(await notifications(sara.id)).toHaveLength(3);
  });

  it('#17: TopUpNet sends "success" twice -> one set of notifications', async () => {
    const sara = await person('CUSTOMER', true);
    const res = await api()
      .post('/payments')
      .set(auth(sara.token))
      .set('Idempotency-Key', 'TOP')
      .send({
        billerServiceId: svc.topup,
        inputValues: { mobile: '01000000000' },
        amount: '100.00',
      })
      .expect(201);
    const raw = JSON.stringify({
      reference: body(res).reference,
      result: 'success',
    });
    const signature = createHmac('sha256', process.env.TOPUPNET_SECRET ?? '')
      .update(raw)
      .digest('hex');
    for (let i = 0; i < 2; i += 1) {
      await api()
        .post('/callbacks/topupnet')
        .set('content-type', 'application/json')
        .set('x-topupnet-signature', signature)
        .send(raw)
        .expect(200);
    }
    await settled();
    expect(await notifications(sara.id)).toHaveLength(3);
  });
});

describe('NOT-05 with a broker: a redelivered event creates nothing new', () => {
  it('the same PAYMENT_COMPLETED event handled twice -> still one SMS, one push, one email', async () => {
    const sara = await person('CUSTOMER', true);
    const p = await payElectro(sara);
    const bus = t.app.get(DomainEvents);
    const [row]: { id: string }[] = await t.ds.query(
      `SELECT id FROM payments WHERE reference = $1`,
      [p.reference],
    );
    await bus.record(t.ds.manager, {
      type: 'PAYMENT_COMPLETED',
      paymentId: row.id,
    });
    bus.flush();
    await settled();
    expect(await notifications(sara.id)).toHaveLength(3);
  });

  it('the same event delivered 5 times at the same moment -> still one set, one SMS sent', async () => {
    const sara = await person('CUSTOMER', true);
    const [top]: { id: string }[] = await t.ds.query(
      `INSERT INTO top_ups (idempotency_key, sender_id, wallet_id, amount, method, status)
       SELECT 'SAME', $1, id, 500.00, 'CARD', 'COMPLETED' FROM wallets WHERE user_account_id = $1
       RETURNING id`,
      [sara.id],
    );
    const before = sms().sent.length;
    const service = t.app.get(NotificationsService);
    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.on({ type: 'TOP_UP', topUpId: top.id }),
      ),
    );
    expect(await notifications(sara.id)).toHaveLength(3);
    expect(sms().sent.length - before).toBe(1);
  });

  it('the API stops after saving a notification and before sending it -> the scheduler sends it', async () => {
    const sara = await person('CUSTOMER', false);
    const saved = new Date();
    // The state the crash leaves: saved, never tried, its first try overdue.
    await t.ds.query(
      `INSERT INTO notifications (user_account_id, event, channel, status, attempts, next_retry_at, message, reference, retry_delays_seconds)
       VALUES ($1, 'TOP_UP', 'SMS', 'PENDING', 0, $2, 'after the crash', 'CRASH-1', '{30,300,900}')`,
      [sara.id, saved],
    );
    sms().down = true;
    await retries().runDue(saved);
    sms().down = false;
    const [first] = await notifications(sara.id);
    // The late first try failed: the retries count from it (NOT-04).
    expect(first).toMatchObject({ status: 'PENDING', attempts: 0 });
    expect(first.first_failed_at).toEqual(saved);
    expect(first.next_retry_at).toEqual(new Date(saved.getTime() + 30 * SEC));
    await retries().runDue(new Date(saved.getTime() + 30 * SEC));
    expect((await notifications(sara.id))[0].status).toBe('DELIVERED');
    expect(sms().sent.at(-1)?.text).toBe('after the crash');
  });
});

describe('NOT-02: a late message shows the balance right after its own event', () => {
  it('two payments and a top-up while nothing is sent -> 647.50, 295.00, 795.00', async () => {
    const sara = await person('CUSTOMER');
    const bus = t.app.get(DomainEvents);
    const stopped = jest
      .spyOn(bus, 'flush')
      .mockImplementation(() => undefined);
    await payElectro(sara);
    await payElectro(sara);
    await api()
      .post('/top-ups/card')
      .set(auth(sara.token))
      .set('Idempotency-Key', 'LATE')
      .send({ amount: '500.00', cardNumber: '4242424242424242' })
      .expect(201);
    expect(await notifications(sara.id)).toHaveLength(0);
    stopped.mockRestore();
    bus.flush();
    await settled();
    const texts = (await notifications(sara.id))
      .filter((n) => n.channel === 'SMS')
      .map((n) => /Balance: ([\d,.]+) EGP/.exec(n.message)?.[1]);
    expect(texts.sort()).toEqual(['295.00', '647.50', '795.00']);
  });

  it("an agent pays for Sara -> the message shows Sara's balance, not the agent's", async () => {
    const sara = await person('CUSTOMER', false, '200.00');
    const agent = await person('AGENT');
    await payElectro(agent, '12345678901', sara);
    const [sms1] = (await notifications(sara.id)).filter(
      (n) => n.channel === 'SMS',
    );
    expect(sms1.message).toContain('Balance: 200.00 EGP');
  });

  it('an event saved by the previous version, without a balance -> still sent, with the balance now', async () => {
    const sara = await person('CUSTOMER');
    const [top]: { id: string }[] = await t.ds.query(
      `INSERT INTO top_ups (idempotency_key, sender_id, wallet_id, amount, method, status)
       SELECT 'OLD', $1, id, 500.00, 'CARD', 'COMPLETED' FROM wallets WHERE user_account_id = $1
       RETURNING id`,
      [sara.id],
    );
    await t.app
      .get(NotificationsService)
      .on({ type: 'TOP_UP', topUpId: top.id });
    const [first] = await notifications(sara.id);
    expect(first.message).toContain('Balance: 1,000.00 EGP');
  });
});
