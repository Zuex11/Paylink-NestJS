import { DataSource } from 'typeorm';
import { BillerGatewayFactory } from '../src/billers/biller-gateway.factory';
import { AccountAccess } from '../src/accounts/account-access';
import { CatalogService } from '../src/catalog/catalog.service';
import { FeesService } from '../src/fees/fees.service';
import { PaymentEntity } from '../src/payments/entities/payment.entity';
import { PaymentProcessor } from '../src/payments/payment-processor';
import { PaymentsService } from '../src/payments/payments.service';
import { Money } from '../src/shared/money/money';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// Sending payments to the REAL mock billers (started in global-setup.mjs)
// and finishing them. Expected values come from
// docs/spec/payment-states-spec.md ("#n" = its chosen-values row, PAY-xx
// = its rules), never from the code.

const m = (raw: string) => Money.of(raw);
const db = new TestDatabase('payments_process');
let ds: DataSource;
let wallets: WalletService;
let payments: PaymentsService;
let processor: PaymentProcessor;
const services: Record<string, string> = {};
const billers: Record<string, string> = {};
let phone = 3000;

beforeAll(async () => {
  ds = await db.start();
  wallets = new WalletService(ds);
  const fees = new FeesService(ds);
  payments = new PaymentsService(
    ds,
    wallets,
    fees,
    new CatalogService(ds),
    new AccountAccess(),
  );
  processor = new PaymentProcessor(
    ds,
    wallets,
    fees,
    new BillerGatewayFactory(),
  );
  for (const [name, category, type] of [
    ['ElectroCo', 'ELECTRICITY', 'REST_JSON'],
    ['AquaCo', 'WATER', 'SOAP_XML'],
    ['TopUpNet', 'MOBILE', 'ASYNC_CALLBACK'],
  ]) {
    const [b]: { id: string }[] = await ds.query(
      `INSERT INTO billers (name, category, integration_type, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id`,
      [name, category, type],
    );
    const [s]: { id: string }[] = await ds.query(
      `INSERT INTO biller_services (biller_id, name, min_amount, max_amount, allows_partial_payment, amount_source, status)
       VALUES ($1, 'Bill', 5.00, 10000.00, false, 'BILL_INQUIRY', 'ACTIVE') RETURNING id`,
      [b.id],
    );
    billers[name] = b.id;
    services[name] = s.id;
  }
});

afterAll(async () => {
  await db.stop();
});

interface Person {
  id: string;
  wallet: string;
}

async function person(
  role: 'CUSTOMER' | 'AGENT',
  available = '1000.00',
): Promise<Person> {
  phone += 1;
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'hash', $2, 'ACTIVE', $3) RETURNING id`,
    [`0100${phone}`, role, role === 'CUSTOMER' ? 'BASIC' : null],
  );
  const wallet = await wallets.openWallet(
    role === 'AGENT' ? 'AGENT_FLOAT' : 'CUSTOMER',
    { userAccountId: u.id },
  );
  await wallets.topUp({
    walletId: wallet,
    amount: m(available),
    ref: 'SEED',
    reason: 'seed',
    actor: 'test',
  });
  return { id: u.id, wallet };
}

let keys = 0;
async function payAndSend(
  who: Person,
  biller: string,
  account: string,
  amount: string,
  forCustomer?: Person,
): Promise<PaymentEntity> {
  keys += 1;
  const p = await payments.create({
    idempotencyKey: `K-${keys}`,
    senderId: who.id,
    customerId: (forCustomer ?? who).id,
    billerServiceId: services[biller],
    inputValues: { account },
    amount: m(amount),
  });
  expect(p.state).toBe('FundsHeld');
  return processor.process(p.id);
}

async function available(walletId: string): Promise<string> {
  return (await wallets.balance(walletId)).available.toString();
}
async function held(walletId: string): Promise<string> {
  return (await wallets.balance(walletId)).held.toString();
}
async function systemWallet(
  kind: 'FEE_INCOME' | 'BILLER_PAYABLE',
  billerName?: string,
): Promise<string> {
  const rows: { id: string }[] = await ds.query(
    kind === 'FEE_INCOME'
      ? `SELECT id FROM wallets WHERE kind = 'FEE_INCOME'`
      : `SELECT id FROM wallets WHERE kind = 'BILLER_PAYABLE' AND biller_id = $1`,
    kind === 'FEE_INCOME' ? [] : [billers[billerName!]],
  );
  return rows[0]?.id ?? '';
}
async function balanceOf(walletId: string): Promise<Money> {
  return walletId ? (await wallets.balance(walletId)).available : Money.zero();
}
async function states(paymentId: string): Promise<string[]> {
  const rows: { to_state: string }[] = await ds.query(
    `SELECT to_state FROM payment_state_changes WHERE payment_id = $1 ORDER BY at, id`,
    [paymentId],
  );
  return rows.map((r) => r.to_state);
}
async function settle(
  paymentId: string,
  done: (p: PaymentEntity) => boolean,
): Promise<PaymentEntity> {
  const end = Date.now() + 5000;
  for (;;) {
    const p = await ds.manager.findOneByOrFail(PaymentEntity, {
      id: paymentId,
    });
    if (done(p) || Date.now() > end) return p;
    await new Promise((r) => setTimeout(r, 50));
  }
}
async function setTimeoutSeconds(seconds: number) {
  await ds.query(
    `UPDATE business_settings SET biller_timeout_seconds = $1 WHERE id = 1`,
    [seconds],
  );
}

describe('PAY-03: the biller confirms', () => {
  it('#3: ElectroCo confirms -> Completed; held 0.00, available 647.50, fee income +2.50, owed to ElectroCo +350.00', async () => {
    const sara = await person('CUSTOMER');
    const feeBefore = await balanceOf(await systemWallet('FEE_INCOME'));
    const owedBefore = await balanceOf(
      await systemWallet('BILLER_PAYABLE', 'ElectroCo'),
    );
    const p = await payAndSend(sara, 'ElectroCo', '12345678901', '350.00');
    expect(p.state).toBe('Completed');
    expect([await available(sara.wallet), await held(sara.wallet)]).toEqual([
      '647.50',
      '0.00',
    ]);
    expect(
      (await balanceOf(await systemWallet('FEE_INCOME')))
        .subtract(feeBefore)
        .toString(),
    ).toBe('2.50');
    expect(
      (await balanceOf(await systemWallet('BILLER_PAYABLE', 'ElectroCo')))
        .subtract(owedBefore)
        .toString(),
    ).toBe('350.00');
    expect(await states(p.id)).toEqual([
      'Initiated',
      'FundsHeld',
      'SentToBiller',
      'Completed',
    ]);
  });

  it("#5: an agent pays Sara's bill -> float charged 352.50 and commission +1.00, credited at Completed", async () => {
    const [agent, sara] = [await person('AGENT'), await person('CUSTOMER')];
    const p = await payAndSend(
      agent,
      'ElectroCo',
      '12345678901',
      '350.00',
      sara,
    );
    expect([p.state, p.commission?.toString()]).toEqual(['Completed', '1.00']);
    const entries: { type: string; amount: string }[] = await ds.query(
      `SELECT type, amount FROM ledger_entries WHERE wallet_id = $1 AND transaction_ref = $2 AND bucket = 'AVAILABLE'`,
      [agent.wallet, p.reference],
    );
    expect(
      entries.filter((e) => e.type === 'COMMISSION').map((e) => e.amount),
    ).toEqual(['1.00']);
    expect(await available(agent.wallet)).toBe('648.50'); // 1,000.00 - 352.50 + 1.00
    expect(await available(sara.wallet)).toBe('1000.00');
  });
});

describe('PAY-04: the biller refuses (hard case 3)', () => {
  it('#6: AquaCo refuses (amount above the bill) -> Failed with the mapped reason, then Refunded; no fee income', async () => {
    const sara = await person('CUSTOMER');
    const feeBefore = await balanceOf(await systemWallet('FEE_INCOME'));
    const p = await payAndSend(sara, 'AquaCo', '20001', '150.00');
    expect([p.state, p.reasonCode, p.reason]).toEqual([
      'Refunded',
      'AQ-02',
      'The amount is above the bill.',
    ]);
    expect([await available(sara.wallet), await held(sara.wallet)]).toEqual([
      '1000.00',
      '0.00',
    ]);
    expect(
      (await balanceOf(await systemWallet('FEE_INCOME'))).equals(feeBefore),
    ).toBe(true);
    expect(await states(p.id)).toEqual([
      'Initiated',
      'FundsHeld',
      'SentToBiller',
      'Failed',
      'Refunded',
    ]);
  });

  it('#7: an unknown code E999 -> "Biller refused the payment (code E999)", Refunded', async () => {
    const sara = await person('CUSTOMER');
    const p = await payAndSend(sara, 'ElectroCo', '12345678888', '350.00');
    expect([p.state, p.reasonCode, p.reason]).toEqual([
      'Refunded',
      'E999',
      'Biller refused the payment (code E999)',
    ]);
    expect(await available(sara.wallet)).toBe('1000.00');
  });

  it("#8: an agent's refused payment -> float back to 1,000.00, no commission", async () => {
    const [agent, sara] = [await person('AGENT'), await person('CUSTOMER')];
    const p = await payAndSend(agent, 'AquaCo', '20001', '150.00', sara);
    expect([p.state, p.commission]).toEqual(['Refunded', null]);
    expect(await available(agent.wallet)).toBe('1000.00');
  });
});

describe('PAY-05, PAY-07: no answer in time (hard case 2)', () => {
  afterEach(async () => {
    await setTimeoutSeconds(10);
  });

  it('#11 / #27: no answer within the timeout -> Unknown, money held; the late "paid" then completes it', async () => {
    await setTimeoutSeconds(1);
    const sara = await person('CUSTOMER');
    const p = await payAndSend(sara, 'ElectroCo', '12345679999', '350.00');
    expect([p.state, p.reason]).toEqual([
      'Unknown',
      'Your payment is being processed.',
    ]);
    expect(await held(sara.wallet)).toBe('352.50');
    expect(p.nextRequeryAt).not.toBeNull();
    const later = await settle(p.id, (x) => x.state !== 'Unknown');
    expect(later.state).toBe('Completed');
    expect([await available(sara.wallet), await held(sara.wallet)]).toEqual([
      '647.50',
      '0.00',
    ]);
    expect(later.nextRequeryAt).toBeNull(); // no re-query after a late answer
  });

  it('#28: no answer in time, then a late refusal -> Unknown, then Failed -> Refunded', async () => {
    await setTimeoutSeconds(1);
    const sara = await person('CUSTOMER');
    const p = await payAndSend(sara, 'ElectroCo', '12345677777', '350.00');
    expect(p.state).toBe('Unknown');
    const later = await settle(p.id, (x) => x.state !== 'Unknown');
    expect(later.state).toBe('Refunded');
    expect(await available(sara.wallet)).toBe('1000.00');
  });

  it('#25: the timeout raised (here to 2 s) -> the slow answer arrives in time, never Unknown', async () => {
    await setTimeoutSeconds(2);
    const sara = await person('CUSTOMER');
    const p = await payAndSend(sara, 'ElectroCo', '12345679999', '350.00');
    expect(p.state).toBe('Completed');
    expect(await states(p.id)).not.toContain('Unknown');
  });

  it('#29: the timeout changed after the payment was sent -> the old value is kept', async () => {
    await setTimeoutSeconds(1);
    const sara = await person('CUSTOMER');
    const result = payAndSend(sara, 'ElectroCo', '12345679999', '350.00');
    await new Promise((r) => setTimeout(r, 400)); // sent by now
    await setTimeoutSeconds(5);
    expect((await result).state).toBe('Unknown');
  });
});

describe('TopUpNet answers later by callback', () => {
  it('the payment is accepted and stays SentToBiller, money held', async () => {
    const sara = await person('CUSTOMER');
    const p = await payAndSend(sara, 'TopUpNet', '01011111111', '100.00');
    expect(p.state).toBe('SentToBiller');
    expect(await held(sara.wallet)).toBe('101.50');
  });
});
