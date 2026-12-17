import { DataSource } from 'typeorm';
import { FeesService } from '../src/fees/fees.service';
import { Money } from '../src/shared/money/money';
import { TestDatabase } from './support/test-database';

// FeesService on a real PostgreSQL 17, with the configuration the seed
// migration puts in. Expected values come from docs/spec/fees-spec.md
// ("#n" = its chosen-values row), PAY-03 (commission) and the fixed
// business rules table in CLAUDE.md, never from the code.

const m = (raw: string) => Money.of(raw);
const cairo = (local: string) => new Date(`${local}:00+02:00`); // December
const db = new TestDatabase('fees');
let ds: DataSource;
let fees: FeesService;
let aquaCo: string;
let electroCo: string;
let topUpNet: string;
let netCo: string;

async function biller(name: string, category: string): Promise<string> {
  const rows: { id: string }[] = await ds.query(
    `INSERT INTO billers (name, category, integration_type, status)
     VALUES ($1, $2, 'REST_JSON', 'ACTIVE') RETURNING id`,
    [name, category],
  );
  return rows[0].id;
}

beforeAll(async () => {
  ds = await db.start();
  fees = new FeesService(ds);
  electroCo = await biller('ElectroCo', 'ELECTRICITY');
  aquaCo = await biller('AquaCo', 'WATER');
  topUpNet = await biller('TopUpNet', 'MOBILE');
  netCo = await biller('NetCo', 'INTERNET');
  await ds.query(
    `INSERT INTO promotions (biller_id, start_date, end_date) VALUES ($1, '2026-12-01', '2026-12-07')`,
    [aquaCo],
  );
});

afterAll(async () => {
  await db.stop();
});

const quote = async (billerId: string, amount: string, at: Date) => {
  const q = await fees.quote({ billerId, amount: m(amount), createdAt: at });
  return { fee: q.fee.toString(), total: q.total.toString() };
};
const noon = cairo('2026-12-10T12:00');

describe('configuration from the seed migration (CLAUDE.md, A2)', () => {
  it('has one fee rule per bill category with the current values', async () => {
    const rows: Record<string, string | null>[] = await ds.query(
      `SELECT category, rule_type, fee, rate, minimum_fee, threshold, fee_up_to_threshold, fee_above_threshold
         FROM fee_rules ORDER BY category`,
    );
    expect(rows).toEqual([
      {
        category: 'ELECTRICITY',
        rule_type: 'FIXED',
        fee: '2.50',
        rate: null,
        minimum_fee: null,
        threshold: null,
        fee_up_to_threshold: null,
        fee_above_threshold: null,
      },
      {
        category: 'INTERNET',
        rule_type: 'TIERED',
        fee: null,
        rate: null,
        minimum_fee: null,
        threshold: '200.00',
        fee_up_to_threshold: '2.00',
        fee_above_threshold: '4.00',
      },
      {
        category: 'MOBILE',
        rule_type: 'PERCENTAGE',
        fee: null,
        rate: '0.0150',
        minimum_fee: '1.00',
        threshold: null,
        fee_up_to_threshold: null,
        fee_above_threshold: null,
      },
      {
        category: 'WATER',
        rule_type: 'FIXED',
        fee: '2.50',
        rate: null,
        minimum_fee: null,
        threshold: null,
        fee_up_to_threshold: null,
        fee_above_threshold: null,
      },
    ]);
  });

  it('has the one business settings row with the current values', async () => {
    const rows: Record<string, unknown>[] = await ds.query(
      `SELECT * FROM business_settings`,
    );
    expect(rows).toEqual([
      {
        id: 1,
        min_payment: '5.00',
        max_payment: '10000.00',
        daily_limit_basic: '5000.00',
        daily_limit_verified: '30000.00',
        min_top_up: '5.00',
        max_top_up: '70000.00',
        velocity_max_attempts: 5,
        velocity_window_seconds: 60,
        velocity_block_minutes: 10,
        commission_rate: '0.4000',
        biller_timeout_seconds: 10,
        requery_delays_minutes: [1, 5, 15],
        notification_max_retries: 3,
        notification_retry_delays_seconds: [30, 300, 900],
        callback_timeout_minutes: 30,
      },
    ]);
  });
});

describe('quote: fee and total from the configuration (FEE-01 to FEE-04, FEE-07)', () => {
  it('#1: ElectroCo electricity 350.00 -> fee 2.50, total 352.50', async () => {
    expect(await quote(electroCo, '350.00', noon)).toEqual({
      fee: '2.50',
      total: '352.50',
    });
  });

  it('#5: TopUpNet mobile 67.00 -> fee 1.01, total 68.01', async () => {
    expect(await quote(topUpNet, '67.00', noon)).toEqual({
      fee: '1.01',
      total: '68.01',
    });
  });

  it('#18: mobile 123.45 -> fee 1.85, total 125.30', async () => {
    expect(await quote(topUpNet, '123.45', noon)).toEqual({
      fee: '1.85',
      total: '125.30',
    });
  });

  it('#7 / #8: NetCo internet 200.00 -> 2.00, 200.01 -> 4.00', async () => {
    expect((await quote(netCo, '200.00', noon)).fee).toBe('2.00');
    expect((await quote(netCo, '200.01', noon)).fee).toBe('4.00');
  });

  it('an unknown biller -> BILLER_NOT_FOUND', async () => {
    await expect(
      fees.quote({
        billerId: '00000000-0000-4000-8000-000000000000',
        amount: m('10.00'),
        createdAt: noon,
      }),
    ).rejects.toThrow('BILLER_NOT_FOUND');
  });
});

describe('promotion (FEE-05) and the creation time (FEE-06)', () => {
  it('#9: AquaCo water 120.00 at 2026-12-01 00:00 Cairo -> fee 0.00, total 120.00', async () => {
    expect(await quote(aquaCo, '120.00', cairo('2026-12-01T00:00'))).toEqual({
      fee: '0.00',
      total: '120.00',
    });
  });

  it('#10: one minute before -> 2.50', async () => {
    expect((await quote(aquaCo, '120.00', cairo('2026-11-30T23:59'))).fee).toBe(
      '2.50',
    );
  });

  it('#11: 2026-12-07 23:59 Cairo, last minute -> 0.00', async () => {
    expect((await quote(aquaCo, '120.00', cairo('2026-12-07T23:59'))).fee).toBe(
      '0.00',
    );
  });

  it('#12: 2026-12-08 00:00 Cairo, one minute after -> 2.50', async () => {
    expect((await quote(aquaCo, '120.00', cairo('2026-12-08T00:00'))).fee).toBe(
      '2.50',
    );
  });

  it('#13: ElectroCo during the AquaCo promotion -> 2.50', async () => {
    expect(
      (await quote(electroCo, '350.00', cairo('2026-12-03T12:00'))).fee,
    ).toBe('2.50');
  });

  it('#14: created 2026-12-07 23:58 Cairo -> 0.00, whenever it completes', async () => {
    // The fee depends only on the creation time passed in; Payments stores
    // this quote when the payment is created and never asks again.
    expect((await quote(aquaCo, '120.00', cairo('2026-12-07T23:58'))).fee).toBe(
      '0.00',
    );
  });

  it('#15: created 2026-12-08 00:00 Cairo -> 2.50', async () => {
    expect((await quote(aquaCo, '120.00', cairo('2026-12-08T00:00'))).fee).toBe(
      '2.50',
    );
  });
});

describe('admin changes a fee (FEE-06, US-45)', () => {
  it('#16 / #17: a quote taken before the change keeps 2.50; the next quote uses 3.00, no restart', async () => {
    const before = await fees.quote({
      billerId: electroCo,
      amount: m('350.00'),
      createdAt: cairo('2026-12-10T10:00'),
    });
    await ds.query(
      `UPDATE fee_rules SET fee = 3.00 WHERE category = 'ELECTRICITY'`,
    );
    try {
      const after = await quote(electroCo, '350.00', cairo('2026-12-10T10:05'));
      expect(before.fee.toString()).toBe('2.50');
      expect(after).toEqual({ fee: '3.00', total: '353.00' });
    } finally {
      await ds.query(
        `UPDATE fee_rules SET fee = 2.50 WHERE category = 'ELECTRICITY'`,
      );
    }
  });
});

describe('agent commission (PAY-03, FEE-04)', () => {
  it('40% of a 2.50 fee -> 1.00', async () => {
    expect((await fees.commissionFor(m('2.50'))).toString()).toBe('1.00');
  });

  it('40% of a 1.86 fee = 0.744 -> 0.74 (half up, FEE-04 open question 1)', async () => {
    expect((await fees.commissionFor(m('1.86'))).toString()).toBe('0.74');
  });

  it('no fee during a promotion -> no commission', async () => {
    expect((await fees.commissionFor(m('0.00'))).toString()).toBe('0.00');
  });
});
