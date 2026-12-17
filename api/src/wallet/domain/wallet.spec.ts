import { Money } from '../../shared/money/money';
import { LedgerEntry, Wallet } from './wallet';

// Tests for the Wallet domain rules. Expected values come from
// docs/spec/wallet-concurrency-spec.md (WAL-xx, "#n" = its chosen-values
// row) and docs/spec/payment-states-spec.md (PAY-xx), never from the code.
// Simultaneous requests (#9, #11, #15, #17, #18, #21) need the database
// lock, so they are tested later in the wallet's integration tests.

const m = (raw: string) => Money.of(raw);

/** Sara's starting state in the SPEC: 1,000.00 available, 0.00 held. */
function saraWith(available = '1000.00'): Wallet {
  return Wallet.open('CUSTOMER').apply(
    Wallet.open('CUSTOMER').topUp(m(available), 'SEED', 'starting balance'),
  );
}

function agentFloatWith(available = '1000.00'): Wallet {
  return Wallet.open('AGENT_FLOAT').apply(
    Wallet.open('AGENT_FLOAT').topUp(m(available), 'SEED', 'starting float'),
  );
}

function balances(w: Wallet) {
  return {
    available: w.available().toString(),
    held: w.held().toString(),
    owed: w.owed().toString(),
  };
}

describe('Wallet', () => {
  describe('WAL-01: balances come only from the ledger entries', () => {
    it('withBalances: a wallet rebuilt from the sums the database returns', () => {
      const w = Wallet.withBalances('CUSTOMER', {
        available: m('647.50'),
        held: m('352.50'),
        owed: m('0.00'),
      });
      expect(balances(w)).toEqual({
        available: '647.50',
        held: '352.50',
        owed: '0.00',
      });
      expect(() => w.hold(m('647.51'), 'PL-1')).toThrow('INSUFFICIENT_FUNDS');
    });

    it('#1: a new wallet with no entries has 0.00 available and 0.00 held', () => {
      const w = Wallet.open('CUSTOMER');
      expect(balances(w)).toEqual({
        available: '0.00',
        held: '0.00',
        owed: '0.00',
      });
    });

    it('#2: +1,000.00 top-up, hold 352.50, hold 147.50 -> available 500.00, held 500.00', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.hold(m('352.50'), 'PL-1'));
      w = w.apply(w.hold(m('147.50'), 'PL-2'));
      expect(balances(w)).toEqual({
        available: '500.00',
        held: '500.00',
        owed: '0.00',
      });
    });

    it('#2: the balance equals the sum of the entries, read back from them', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.hold(m('352.50'), 'PL-1'));
      const rebuilt = Wallet.fromEntries('CUSTOMER', w.entries());
      expect(balances(rebuilt)).toEqual(balances(w));
    });

    it('never changes a wallet in place: apply returns a new wallet', () => {
      const w = saraWith('1000.00');
      w.apply(w.hold(m('352.50'), 'PL-1'));
      expect(w.available().toString()).toBe('1000.00');
    });

    it('entries handed out cannot be changed by the caller', () => {
      const w = saraWith('1000.00');
      const list = w.entries() as LedgerEntry[];
      expect(() => list.push(list[0])).toThrow();
    });
  });

  describe('WAL-02: every change writes ledger entries', () => {
    it('#3: a card top-up of 500.00 writes one +500.00 TOPUP entry with its reference', () => {
      const w = saraWith('1000.00');
      const entries = w.topUp(m('500.00'), 'TU-1', 'card top-up');
      expect(entries).toEqual([
        {
          bucket: 'AVAILABLE',
          amount: m('500.00'),
          type: 'TOPUP',
          transactionRef: 'TU-1',
          reason: 'card top-up',
        },
      ]);
      expect(w.apply(entries).available().toString()).toBe('1500.00');
    });

    it('refuses a top-up of 0.00 or less', () => {
      const w = saraWith();
      expect(() => w.topUp(m('0.00'), 'TU-1', 'card')).toThrow(
        'INVALID_AMOUNT',
      );
      expect(() => w.topUp(m('-5.00'), 'TU-1', 'card')).toThrow(
        'INVALID_AMOUNT',
      );
    });
  });

  describe('PAY-02 / WAL-03: holding the payment total', () => {
    it('PAY-02: available 1,000.00, hold 352.50 -> available 647.50, held 352.50', () => {
      const w = saraWith('1000.00');
      const after = w.apply(w.hold(m('352.50'), 'PL-1'));
      expect(balances(after)).toEqual({
        available: '647.50',
        held: '352.50',
        owed: '0.00',
      });
    });

    it('PAY-02: the hold is two entries, -total available and +total held', () => {
      const w = saraWith('1000.00');
      expect(w.hold(m('352.50'), 'PL-1')).toEqual([
        {
          bucket: 'AVAILABLE',
          amount: m('-352.50'),
          type: 'HOLD',
          transactionRef: 'PL-1',
          reason: 'payment hold',
        },
        {
          bucket: 'HELD',
          amount: m('352.50'),
          type: 'HOLD',
          transactionRef: 'PL-1',
          reason: 'payment hold',
        },
      ]);
    });

    it('#8: available exactly 352.50 covers a 352.50 total -> available 0.00', () => {
      const w = saraWith('352.50');
      const after = w.apply(w.hold(m('352.50'), 'PL-1'));
      expect(balances(after)).toEqual({
        available: '0.00',
        held: '352.50',
        owed: '0.00',
      });
    });

    it('PAY-02: available 352.49 is one piaster short -> INSUFFICIENT_FUNDS, no entry', () => {
      const w = saraWith('352.49');
      expect(() => w.hold(m('352.50'), 'PL-1')).toThrow('INSUFFICIENT_FUNDS');
      expect(w.entries()).toHaveLength(1); // only the starting top-up
    });

    it('WAL-03: after one 352.50 hold from 400.00, a second 352.50 is refused', () => {
      let w = saraWith('400.00');
      w = w.apply(w.hold(m('352.50'), 'PL-1'));
      expect(() => w.hold(m('352.50'), 'PL-2')).toThrow('INSUFFICIENT_FUNDS');
      expect(balances(w)).toEqual({
        available: '47.50',
        held: '352.50',
        owed: '0.00',
      });
    });

    it('#10 (one after the other): 800.00 covers two 352.50 holds -> available 95.00, held 705.00', () => {
      let w = saraWith('800.00');
      w = w.apply(w.hold(m('352.50'), 'PL-1'));
      w = w.apply(w.hold(m('352.50'), 'PL-2'));
      expect(balances(w)).toEqual({
        available: '95.00',
        held: '705.00',
        owed: '0.00',
      });
    });
  });

  describe('PAY-03 / PAY-04: charging or releasing the hold', () => {
    it('PAY-03: a confirmed 352.50 payment -> held 0.00, available stays 647.50', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.hold(m('352.50'), 'PL-1'));
      w = w.apply(w.charge(m('352.50'), 'PL-1'));
      expect(balances(w)).toEqual({
        available: '647.50',
        held: '0.00',
        owed: '0.00',
      });
    });

    it('PAY-04: a refused 122.50 payment is released -> available 1,000.00, held 0.00', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.hold(m('122.50'), 'PL-1'));
      w = w.apply(w.release(m('122.50'), 'PL-1'));
      expect(balances(w)).toEqual({
        available: '1000.00',
        held: '0.00',
        owed: '0.00',
      });
    });

    it('PAY-04: the release is +total available and -total held', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.hold(m('122.50'), 'PL-1'));
      expect(
        w
          .release(m('122.50'), 'PL-1')
          .map((e) => [e.bucket, e.amount.toString()]),
      ).toEqual([
        ['HELD', '-122.50'],
        ['AVAILABLE', '122.50'],
      ]);
    });

    it('cannot charge or release more than is held', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.hold(m('100.00'), 'PL-1'));
      expect(() => w.charge(m('100.01'), 'PL-1')).toThrow('HELD_TOO_LOW');
      expect(() => w.release(m('100.01'), 'PL-1')).toThrow('HELD_TOO_LOW');
    });

    it('PAY-03: fee income and commission are credits to available', () => {
      let feeIncome = Wallet.open('FEE_INCOME');
      feeIncome = feeIncome.apply(
        feeIncome.credit(m('2.50'), 'FEE', 'PL-1', 'fee for PL-1'),
      );
      let agent = agentFloatWith('647.50');
      agent = agent.apply(
        agent.credit(m('1.00'), 'COMMISSION', 'PL-1', 'commission for PL-1'),
      );
      expect(feeIncome.available().toString()).toBe('2.50');
      expect(agent.available().toString()).toBe('648.50');
    });
  });

  describe('WAL-04: the agent float', () => {
    it('#12: cash top-up of 500.00 -> float 500.00, Sara 1,500.00, one shared reference', () => {
      const float = agentFloatWith('1000.00');
      const sara = saraWith('1000.00');
      const debit = float.debitForCashTopUp(m('500.00'), 'TU-9');
      const credit = sara.topUp(m('500.00'), 'TU-9', 'agent cash top-up');
      expect(float.apply(debit).available().toString()).toBe('500.00');
      expect(sara.apply(credit).available().toString()).toBe('1500.00');
      expect(debit[0].transactionRef).toBe(credit[0].transactionRef);
      expect(debit[0].amount.toString()).toBe('-500.00');
    });

    it('#13: float 500.00, top-up 500.00 passes -> float 0.00', () => {
      const float = agentFloatWith('500.00');
      const after = float.apply(float.debitForCashTopUp(m('500.00'), 'TU-1'));
      expect(after.available().toString()).toBe('0.00');
    });

    it('#14: float 500.00, top-up 500.01 -> INSUFFICIENT_AGENT_FLOAT, no entry', () => {
      const float = agentFloatWith('500.00');
      expect(() => float.debitForCashTopUp(m('500.01'), 'TU-1')).toThrow(
        'INSUFFICIENT_AGENT_FLOAT',
      );
      expect(float.available().toString()).toBe('500.00');
    });

    it('only an agent float can pay out a cash top-up', () => {
      const sara = saraWith('1000.00');
      expect(() => sara.debitForCashTopUp(m('10.00'), 'TU-1')).toThrow(
        'NOT_AN_AGENT_FLOAT',
      );
    });

    it('US-40: an agent paying a bill from the float holds like a customer', () => {
      const float = agentFloatWith('400.00');
      const after = float.apply(float.hold(m('352.50'), 'PL-1'));
      expect(after.available().toString()).toBe('47.50');
    });
  });

  describe('WAL-06: exact decimals', () => {
    it('#19: top-ups of 5.10 and 5.20 -> available 1,010.30 exactly', () => {
      let w = saraWith('1000.00');
      w = w.apply(w.topUp(m('5.10'), 'TU-1', 'card'));
      w = w.apply(w.topUp(m('5.20'), 'TU-2', 'card'));
      expect(w.available().toString()).toBe('1010.30');
    });

    it('#20: 3 payments of 33.33 from 100.00 -> available 0.01', () => {
      let w = saraWith('100.00');
      for (const ref of ['PL-1', 'PL-2', 'PL-3']) {
        w = w.apply(w.hold(m('33.33'), ref));
        w = w.apply(w.charge(m('33.33'), ref));
      }
      expect(w.available().toString()).toBe('0.01');
    });
  });

  describe('WAL-02 / WAL-07: corrections and the amount owed', () => {
    it('#22: reversing 50.00 with a reason -> one -50.00 REVERSAL entry, available 950.00', () => {
      const w = saraWith('1000.00');
      const entries = w.correct(m('50.00'), 'CR-1', 'duplicate top-up');
      expect(entries).toEqual([
        {
          bucket: 'AVAILABLE',
          amount: m('-50.00'),
          type: 'REVERSAL',
          transactionRef: 'CR-1',
          reason: 'duplicate top-up',
        },
      ]);
      expect(w.apply(entries).available().toString()).toBe('950.00');
    });

    it('#24: a correction with no reason -> REASON_REQUIRED, no entry', () => {
      const w = saraWith('1000.00');
      expect(() => w.correct(m('50.00'), 'CR-1', '')).toThrow(
        'REASON_REQUIRED',
      );
      expect(() => w.correct(m('50.00'), 'CR-1', '   ')).toThrow(
        'REASON_REQUIRED',
      );
    });

    it('#25: reversing 500.00 with 100.00 left -> -100.00, owed 400.00, available 0.00', () => {
      const w = saraWith('100.00');
      const entries = w.correct(m('500.00'), 'CR-1', 'credited by mistake');
      expect(entries.map((e) => [e.bucket, e.amount.toString()])).toEqual([
        ['AVAILABLE', '-100.00'],
        ['OWED', '400.00'],
      ]);
      expect(balances(w.apply(entries))).toEqual({
        available: '0.00',
        held: '0.00',
        owed: '400.00',
      });
    });

    function saraOwing400(): Wallet {
      const w = saraWith('100.00');
      return w.apply(w.correct(m('500.00'), 'CR-1', 'credited by mistake'));
    }

    it('#26: owed 400.00, top-up 300.00 -> owed 100.00, available 0.00', () => {
      const w = saraOwing400();
      const after = w.apply(w.topUp(m('300.00'), 'TU-1', 'card'));
      expect(balances(after)).toEqual({
        available: '0.00',
        held: '0.00',
        owed: '100.00',
      });
    });

    it('#27: owed 400.00, top-up 400.00 -> owed 0.00, available 0.00', () => {
      const w = saraOwing400();
      const after = w.apply(w.topUp(m('400.00'), 'TU-1', 'card'));
      expect(balances(after)).toEqual({
        available: '0.00',
        held: '0.00',
        owed: '0.00',
      });
    });

    it('#28: owed 400.00, top-up 400.01 -> owed 0.00, available 0.01', () => {
      const w = saraOwing400();
      const entries = w.topUp(m('400.01'), 'TU-1', 'agent cash top-up');
      expect(entries.map((e) => [e.bucket, e.amount.toString()])).toEqual([
        ['OWED', '-400.00'],
        ['AVAILABLE', '0.01'],
      ]);
      expect(balances(w.apply(entries))).toEqual({
        available: '0.01',
        held: '0.00',
        owed: '0.00',
      });
    });
  });
});
