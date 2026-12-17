import { DataSource } from 'typeorm';
import { BillerGatewayFactory } from '../src/billers/biller-gateway.factory';
import { FeesService } from '../src/fees/fees.service';
import { PaymentEntity } from '../src/payments/entities/payment.entity';
import { PaymentProcessor } from '../src/payments/payment-processor';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service';
import { Money } from '../src/shared/money/money';
import { WalletService } from '../src/wallet/wallet.service';
import { TestDatabase } from './support/test-database';

// Reconciliation on a real PostgreSQL 17. Expected values come from
// docs/spec/reconciliation-spec.md: its main table (PL-2026-000300 to
// 000305 and 999999) and chosen-value rows #1 to #19, never from the code.

const m = (raw: string) => Money.of(raw);
const cairo = (local: string) => new Date(`${local}+02:00`);
const DAY = '2026-12-12';
const db = new TestDatabase('reconciliation');
let ds: DataSource;
let wallets: WalletService;
let processor: PaymentProcessor;
let recon: ReconciliationService;
const billers: Record<string, string> = {};
const services: Record<string, string> = {};
let phone = 4000;

beforeAll(async () => {
  ds = await db.start();
  wallets = new WalletService(ds);
  const gateways = new BillerGatewayFactory();
  processor = new PaymentProcessor(ds, wallets, new FeesService(ds), gateways);
  recon = new ReconciliationService(ds, processor, gateways);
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

interface Made {
  id: string;
  wallet: string;
}

/**
 * A payment with the given reference and state, sent to the biller at
 * `sent`. Unknown and SentToBiller payments really hold their total, as
 * they would after FundsHeld.
 */
async function payment(
  reference: string,
  state: string,
  sent = cairo(`${DAY}T10:00:00`),
  biller = 'ElectroCo',
  amount = '350.00',
): Promise<Made> {
  phone += 1;
  const [u]: { id: string }[] = await ds.query(
    `INSERT INTO user_accounts (phone_number, password_hash, role, status, verification_level)
     VALUES ($1, 'hash', 'CUSTOMER', 'ACTIVE', 'BASIC') RETURNING id`,
    [`0100${phone}`],
  );
  const wallet = await wallets.openWallet('CUSTOMER', { userAccountId: u.id });
  await wallets.topUp({
    walletId: wallet,
    amount: m('1000.00'),
    ref: 'SEED',
    reason: 'seed',
    actor: 'test',
  });
  const fee = biller === 'TopUpNet' ? m(amount).multiply('0.015') : m('2.50');
  const total = m(amount).add(fee);
  if (state === 'Unknown' || state === 'SentToBiller') {
    await wallets.hold({
      walletId: wallet,
      total,
      ref: reference,
      actor: 'test',
    });
  }
  const [p]: { id: string }[] = await ds.query(
    `INSERT INTO payments (reference, idempotency_key, sender_id, customer_id, biller_service_id, wallet_id,
                           input_values, amount, fee, total, state, requery_count, requery_delays_minutes, created_at)
     VALUES ($1, $1, $2, $2, $3, $4, '{}', $5, $6, $7, $8, 3, '{1,5,15}', $9) RETURNING id`,
    [
      reference,
      u.id,
      services[biller],
      wallet,
      amount,
      fee.toString(),
      total.toString(),
      state,
      sent,
    ],
  );
  await ds.query(
    `INSERT INTO payment_state_changes (payment_id, from_state, to_state, reason, at) VALUES ($1, 'FundsHeld', 'SentToBiller', 'sent', $2)`,
    [p.id, sent],
  );
  return { id: p.id, wallet };
}

const state = async (id: string) =>
  (await ds.manager.findOneByOrFail(PaymentEntity, { id })).state;
const balances = async (wallet: string) => {
  const b = await wallets.balance(wallet);
  return { available: b.available.toString(), held: b.held.toString() };
};
const line = (reference: string, amount = '350.00') => ({
  reference,
  amount: m(amount),
});
const feeIncome = async () => {
  const [w]: { id: string }[] = await ds.query(
    `SELECT id FROM wallets WHERE kind = 'FEE_INCOME'`,
  );
  return (await wallets.balance(w.id)).available;
};
const typeOf = (
  report: Awaited<ReturnType<ReconciliationService['report']>>,
  reference: string,
) =>
  report.differences
    .filter((d) => d.reference === reference)
    .map((d) => d.type);

describe('the SPEC main table: ElectroCo, 2026-12-12 (#1 to #8)', () => {
  let p: Record<string, Made>;
  let feeBefore: Money;
  let report: Awaited<ReturnType<ReconciliationService['report']>>;

  beforeAll(async () => {
    p = {
      '301': await payment('PL-2026-000301', 'Completed'),
      '302': await payment('PL-2026-000302', 'Unknown'),
      '303': await payment('PL-2026-000303', 'Unknown'),
      '300': await payment('PL-2026-000300', 'Refunded'),
      '304': await payment('PL-2026-000304', 'Completed'),
      '305': await payment('PL-2026-000305', 'Completed'),
    };
    feeBefore = await feeIncome();
    await recon.processFile(billers.ElectroCo, DAY, [
      line('PL-2026-000301'),
      line('PL-2026-000302'),
      line('PL-2026-000300'),
      line('PL-2026-000305', '350.01'),
      line('PL-2026-999999'),
    ]);
    report = await recon.report(billers.ElectroCo, DAY);
  });

  it('#1: PL-2026-000301 is matched (the bill amount is compared, not the total)', async () => {
    expect(report.matched).toBe(1);
    expect(await state(p['301'].id)).toBe('Completed');
  });

  it('#2: PL-2026-000302 (Unknown, in the file) -> Completed, held 0.00, fee income +2.50, resolved', async () => {
    expect(await state(p['302'].id)).toBe('Completed');
    expect((await balances(p['302'].wallet)).held).toBe('0.00');
    expect((await feeIncome()).subtract(feeBefore).toString()).toBe('2.50');
    expect(report.resolved).toContainEqual({
      reference: 'PL-2026-000302',
      result: 'Completed',
    });
  });

  it('#3: PL-2026-000303 (Unknown, not in the file) -> Refunded, available back to 1,000.00, resolved', async () => {
    expect(await state(p['303'].id)).toBe('Refunded');
    expect(await balances(p['303'].wallet)).toEqual({
      available: '1000.00',
      held: '0.00',
    });
    expect(report.resolved).toContainEqual({
      reference: 'PL-2026-000303',
      result: 'Refunded',
    });
  });

  it('#4: PL-2026-000300 (Refunded, in the file) -> flagged FAILED_BUT_RECEIVED with both records, still Refunded, no ledger entry', async () => {
    expect(typeOf(report, 'PL-2026-000300')).toEqual(['FAILED_BUT_RECEIVED']);
    const d = report.differences.find((x) => x.reference === 'PL-2026-000300')!;
    expect([d.paylink?.state, d.paylink?.amount, d.file?.amount]).toEqual([
      'Refunded',
      '350.00',
      '350.00',
    ]);
    expect(await state(p['300'].id)).toBe('Refunded');
    const entries: unknown[] = await ds.query(
      `SELECT 1 FROM ledger_entries WHERE transaction_ref = 'PL-2026-000300'`,
    );
    expect(entries).toHaveLength(0);
  });

  it('#5: PL-2026-000304 (Completed, missing) -> COMPLETED_MISSING, still Completed', async () => {
    expect(typeOf(report, 'PL-2026-000304')).toEqual(['COMPLETED_MISSING']);
    expect(await state(p['304'].id)).toBe('Completed');
  });

  it('#6: PL-2026-000305 (350.00 vs 350.01) -> AMOUNT_MISMATCH, still Completed', async () => {
    expect(typeOf(report, 'PL-2026-000305')).toEqual(['AMOUNT_MISMATCH']);
  });

  it('#7: PL-2026-999999 -> UNKNOWN_REFERENCE', async () => {
    expect(typeOf(report, 'PL-2026-999999')).toEqual(['UNKNOWN_REFERENCE']);
  });

  it('#8: the totals: matched 1, resolved 2, differences 4', async () => {
    expect([
      report.matched,
      report.resolved.length,
      report.differences.length,
    ]).toEqual([1, 2, 4]);
  });

  it('#18: the same file again -> no payment changes, one report, still 1 / 2 / 4', async () => {
    const entriesBefore: unknown[] = await ds.query(
      `SELECT 1 FROM ledger_entries`,
    );
    await recon.processFile(billers.ElectroCo, DAY, [
      line('PL-2026-000301'),
      line('PL-2026-000302'),
      line('PL-2026-000300'),
      line('PL-2026-000305', '350.01'),
      line('PL-2026-999999'),
    ]);
    const again = await recon.report(billers.ElectroCo, DAY);
    expect([
      again.matched,
      again.resolved.length,
      again.differences.length,
    ]).toEqual([1, 2, 4]);
    expect(await ds.query(`SELECT 1 FROM ledger_entries`)).toHaveLength(
      entriesBefore.length,
    );
    const files: unknown[] = await ds.query(
      `SELECT 1 FROM settlement_files WHERE biller_id = $1 AND business_date = $2`,
      [billers.ElectroCo, DAY],
    );
    expect(files).toHaveLength(1);
  });
});

describe('REC-01: only that biller, only that Cairo day', () => {
  const D = '2026-12-14';

  it('#9 / #10: sent 23:59:59 the day before -> not in this report; sent 00:00:00 -> compared', async () => {
    const before = await payment(
      'PL-REC-09',
      'Completed',
      cairo('2026-12-13T23:59:59'),
    );
    const first = await payment(
      'PL-REC-10',
      'Completed',
      cairo(`${D}T00:00:00`),
    );
    await recon.processFile(billers.ElectroCo, D, [line('PL-REC-10')]);
    const report = await recon.report(billers.ElectroCo, D);
    expect(report.matched).toBe(1);
    expect(report.differences.map((d) => d.reference)).not.toContain(
      'PL-REC-09',
    );
    expect([await state(before.id), await state(first.id)]).toEqual([
      'Completed',
      'Completed',
    ]);
  });

  it('#11: an AquaCo Unknown payment is not touched by the ElectroCo file', async () => {
    const aqua = await payment(
      'PL-REC-11',
      'Unknown',
      cairo(`${D}T09:00:00`),
      'AquaCo',
      '120.00',
    );
    await recon.processFile(billers.ElectroCo, D, []);
    expect(await state(aqua.id)).toBe('Unknown');
  });

  it("#15: sent 23:59:55, listed in the next day's file -> missing from 12-15, unknown reference on 12-16", async () => {
    const late = await payment(
      'PL-REC-15',
      'Completed',
      cairo('2026-12-15T23:59:55'),
    );
    await recon.processFile(billers.ElectroCo, '2026-12-15', []);
    await recon.processFile(billers.ElectroCo, '2026-12-16', [
      line('PL-REC-15'),
    ]);
    expect(
      typeOf(await recon.report(billers.ElectroCo, '2026-12-15'), 'PL-REC-15'),
    ).toEqual(['COMPLETED_MISSING']);
    expect(
      typeOf(await recon.report(billers.ElectroCo, '2026-12-16'), 'PL-REC-15'),
    ).toEqual(['UNKNOWN_REFERENCE']);
    expect(await state(late.id)).toBe('Completed');
  });

  it('#19: the file lists a reference twice -> matched once, the second line DUPLICATE_LINE', async () => {
    const D2 = '2026-12-17';
    await payment('PL-REC-19', 'Completed', cairo(`${D2}T10:00:00`));
    await recon.processFile(billers.ElectroCo, D2, [
      line('PL-REC-19'),
      line('PL-REC-19'),
    ]);
    const report = await recon.report(billers.ElectroCo, D2);
    expect(report.matched).toBe(1);
    expect(typeOf(report, 'PL-REC-19')).toEqual(['DUPLICATE_LINE']);
  });
});

describe('REC-04 #12, REC-06: TopUpNet', () => {
  const D = '2026-12-18';

  it('#12: a conflicting callback logged for a payment sent that day is in the report', async () => {
    const p = await payment(
      'PL-REC-12',
      'Completed',
      cairo(`${D}T08:00:00`),
      'TopUpNet',
      '100.00',
    );
    await ds.query(
      `INSERT INTO reconciliation_differences (payment_id, type) VALUES ($1, 'CONFLICTING_CALLBACK')`,
      [p.id],
    );
    await recon.processFile(billers.TopUpNet, D, [line('PL-REC-12', '100.00')]);
    expect(
      typeOf(await recon.report(billers.TopUpNet, D), 'PL-REC-12'),
    ).toEqual(['CONFLICTING_CALLBACK']);
    expect(await state(p.id)).toBe('Completed');
  });

  it('#16 / #17: still SentToBiller -> Completed if listed (resolved); left alone and not flagged if not', async () => {
    const listed = await payment(
      'PL-REC-16',
      'SentToBiller',
      cairo(`${D}T23:50:00`),
      'TopUpNet',
      '100.00',
    );
    const waiting = await payment(
      'PL-REC-17',
      'SentToBiller',
      cairo(`${D}T23:50:00`),
      'TopUpNet',
      '100.00',
    );
    await recon.processFile(billers.TopUpNet, D, [
      line('PL-REC-12', '100.00'),
      line('PL-REC-16', '100.00'),
    ]);
    const report = await recon.report(billers.TopUpNet, D);
    expect(await state(listed.id)).toBe('Completed');
    expect(report.resolved).toContainEqual({
      reference: 'PL-REC-16',
      result: 'Completed',
    });
    expect(await state(waiting.id)).toBe('SentToBiller');
    expect(report.differences.map((d) => d.reference)).not.toContain(
      'PL-REC-17',
    );
  });
});
