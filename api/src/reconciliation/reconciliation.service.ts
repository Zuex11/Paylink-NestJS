import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { BillerGatewayFactory } from '../billers/biller-gateway.factory';
import { SettlementLine } from '../billers/biller-gateway';
import { BillerEntity } from '../catalog/entities/biller.entity';
import { PaymentProcessor } from '../payments/payment-processor';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import {
  DIFFERENCE_TYPES,
  ReconciliationDifferenceEntity,
} from './entities/reconciliation-difference.entity';
import { SettlementFileEntity } from './entities/settlement-file.entity';
import { SettlementLineEntity } from './entities/settlement-line.entity';

type DifferenceType = (typeof DIFFERENCE_TYPES)[number];

interface DayPayment {
  id: string;
  reference: string;
  state: string;
  amount: string;
}

export interface ReconciliationReport {
  billerId: string;
  businessDate: string;
  matched: number;
  resolved: { reference: string; result: 'Completed' | 'Refunded' }[];
  differences: {
    type: DifferenceType;
    reference: string;
    paylink: { state: string; amount: string } | null;
    file: { amount: string } | null;
  }[];
}

/**
 * Reconciliation (REC-01 to REC-07, hard case 7). Compares one biller's
 * settlement file for one Cairo day with PayLink's payments to that biller
 * that were SENT that day. Every payment and line ends as matched,
 * resolved or one difference:
 * - Unknown: in the file -> Completed, not in it -> Failed -> Refunded
 *   (REC-03, the only automatic changes); SentToBiller listed -> Completed
 *   (REC-06).
 * - every other mismatch is only flagged for support (REC-04).
 * Resolutions are recorded with this file's name in the payment history,
 * so running the same file again changes nothing and gives the same
 * report (REC-07).
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly processor: PaymentProcessor,
    private readonly gateways: BillerGatewayFactory,
  ) {}

  /** Fetches the biller's file through its gateway (Adapter) and processes it. */
  async importFromBiller(
    billerId: string,
    date: string,
  ): Promise<ReconciliationReport> {
    const biller = await this.dataSource.manager.findOneBy(BillerEntity, {
      id: billerId,
    });
    if (!biller) {
      throw new Error('BILLER_NOT_FOUND');
    }
    const settings = await this.dataSource.manager.findOneByOrFail(
      BusinessSettingsEntity,
      { id: 1 },
    );
    const lines = await this.gateways
      .create(biller.integrationType, settings.billerTimeoutSeconds * 1000)
      .settlement(date);
    await this.processFile(billerId, date, lines);
    return this.report(billerId, date);
  }

  async processFile(
    billerId: string,
    date: string,
    lines: SettlementLine[],
  ): Promise<void> {
    const why = resolvedBy(date);
    const payments = await this.sentOn(billerId, date);
    const alreadyResolved = new Set(
      (await this.resolutions(billerId, date)).map((r) => r.reference),
    );
    const first = new Map<string, SettlementLine>();
    const duplicates: SettlementLine[] = [];
    for (const line of lines) {
      if (first.has(line.reference)) {
        duplicates.push(line);
      } else {
        first.set(line.reference, line);
      }
    }

    let matched = 0;
    const differences: {
      type: DifferenceType;
      paymentId: string | null;
      line: SettlementLine | null;
    }[] = [];
    for (const p of payments) {
      const line = first.get(p.reference) ?? null;
      if (alreadyResolved.has(p.reference)) {
        continue; // resolved by an earlier run of this same file
      }
      switch (p.state) {
        case 'Completed':
          if (!line)
            differences.push({
              type: 'COMPLETED_MISSING',
              paymentId: p.id,
              line,
            });
          else if (line.amount.toString() === p.amount) matched += 1;
          else
            differences.push({
              type: 'AMOUNT_MISMATCH',
              paymentId: p.id,
              line,
            });
          break;
        case 'Unknown':
          if (line) await this.processor.complete(p.id, why);
          else
            await this.processor.failAndRefund(
              p.id,
              'NOT_IN_SETTLEMENT_FILE',
              'The biller did not receive the payment.',
              why,
            );
          break;
        case 'SentToBiller':
          if (line) await this.processor.complete(p.id, why);
          break;
        case 'Failed':
        case 'Refunded':
          if (line)
            differences.push({
              type: 'FAILED_BUT_RECEIVED',
              paymentId: p.id,
              line,
            });
          break;
      }
    }
    const known = new Set(payments.map((p) => p.reference));
    for (const line of first.values()) {
      if (!known.has(line.reference))
        differences.push({ type: 'UNKNOWN_REFERENCE', paymentId: null, line });
    }
    for (const line of duplicates) {
      differences.push({
        type: 'DUPLICATE_LINE',
        paymentId:
          payments.find((p) => p.reference === line.reference)?.id ?? null,
        line,
      });
    }

    // REC-07: one file and one report per biller and day, replaced on a re-run.
    await this.dataSource.transaction(async (em) => {
      let file = await em.findOneBy(SettlementFileEntity, {
        billerId,
        businessDate: date,
      });
      if (file) {
        await em.delete(ReconciliationDifferenceEntity, {
          settlementFileId: file.id,
        });
        await em.delete(SettlementLineEntity, { settlementFileId: file.id });
        file.receivedAt = new Date();
        file.matchedCount = matched;
        await em.save(file);
      } else {
        file = await em.save(SettlementFileEntity, {
          billerId,
          businessDate: date,
          receivedAt: new Date(),
          matchedCount: matched,
        });
      }
      const saved = new Map<SettlementLine, string>();
      for (const line of lines) {
        const row = await em.save(SettlementLineEntity, {
          settlementFileId: file.id,
          reference: line.reference,
          amount: line.amount,
          currency: 'EGP',
          date,
        });
        saved.set(line, row.id);
      }
      for (const d of differences) {
        await em.insert(ReconciliationDifferenceEntity, {
          settlementFileId: file.id,
          paymentId: d.paymentId,
          settlementLineId: d.line ? (saved.get(d.line) ?? null) : null,
          type: d.type,
        });
      }
    });
  }

  /** REC-05: matched, resolved and every difference for one biller and day. */
  async report(billerId: string, date: string): Promise<ReconciliationReport> {
    const file = await this.dataSource.manager.findOneBy(SettlementFileEntity, {
      billerId,
      businessDate: date,
    });
    if (!file) {
      throw new Error(
        'REPORT_NOT_FOUND: No settlement file was processed for this biller and day.',
      );
    }
    const rows: {
      type: DifferenceType;
      p_ref: string | null;
      p_state: string | null;
      p_amount: string | null;
      l_ref: string | null;
      l_amount: string | null;
    }[] = await this.dataSource.query(
      `SELECT d.type, p.reference AS p_ref, p.state AS p_state, p.amount::text AS p_amount,
                l.reference AS l_ref, l.amount::text AS l_amount
           FROM reconciliation_differences d
           LEFT JOIN payments p ON p.id = d.payment_id
           LEFT JOIN settlement_lines l ON l.id = d.settlement_line_id
          WHERE d.settlement_file_id = $1
             OR (d.settlement_file_id IS NULL AND d.type = 'CONFLICTING_CALLBACK'
                 AND d.payment_id IN (${sentOn('$2', '$3')}))
          ORDER BY d.type, COALESCE(p.reference, l.reference)`,
      [file.id, billerId, date],
    );
    return {
      billerId,
      businessDate: date,
      matched: file.matchedCount,
      resolved: await this.resolutions(billerId, date),
      differences: rows.map((r) => ({
        type: r.type,
        reference: r.p_ref ?? r.l_ref ?? '',
        paylink: r.p_ref ? { state: r.p_state!, amount: r.p_amount! } : null,
        file: r.l_ref ? { amount: r.l_amount! } : null,
      })),
    };
  }

  /** REC-01: the biller's payments sent to it on that Cairo day. */
  private sentOn(billerId: string, date: string): Promise<DayPayment[]> {
    return this.dataSource.query(
      `SELECT p.id, p.reference, p.state, p.amount::text AS amount
         FROM payments p WHERE p.id IN (${sentOn('$1', '$2')})
        ORDER BY p.reference`,
      [billerId, date],
    );
  }

  private async resolutions(
    billerId: string,
    date: string,
  ): Promise<ReconciliationReport['resolved']> {
    const rows: { reference: string; to_state: string }[] =
      await this.dataSource.query(
        `SELECT p.reference, c.to_state FROM payment_state_changes c
         JOIN payments p ON p.id = c.payment_id
        WHERE c.reason = $3 AND c.to_state IN ('Completed', 'Failed')
          AND p.id IN (${sentOn('$1', '$2')})
        ORDER BY p.reference`,
        [billerId, date, resolvedBy(date)],
      );
    return rows.map((r) => ({
      reference: r.reference,
      result: r.to_state === 'Failed' ? 'Refunded' : 'Completed',
    }));
  }
}

/**
 * SQL for the ids of the payments sent to a biller on a Cairo day (REC-01),
 * from the time of their SentToBiller change. The arguments are the
 * placeholders that hold the biller id and the date in the calling query.
 */
function sentOn(biller: string, day: string): string {
  return `SELECT sp.id FROM payments sp
            JOIN biller_services ss ON ss.id = sp.biller_service_id
           WHERE ss.biller_id = ${biller}::uuid
             AND EXISTS (SELECT 1 FROM payment_state_changes sc
                          WHERE sc.payment_id = sp.id AND sc.to_state = 'SentToBiller'
                            AND (sc.at AT TIME ZONE 'Africa/Cairo')::date = ${day}::date)`;
}

function resolvedBy(date: string): string {
  return `settlement file ${date}`;
}
