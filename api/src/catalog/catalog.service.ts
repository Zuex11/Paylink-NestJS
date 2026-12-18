import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, Not } from 'typeorm';
import { AuditRecordEntity } from '../audit/entities/audit-record.entity';
import { Money } from '../shared/money/money';
import { BillerDto } from './dto/catalog.dto';
import { BillerServiceEntity } from './entities/biller-service.entity';
import { BillerEntity } from './entities/biller.entity';
import { InputFieldEntity } from './entities/input-field.entity';

type CatalogStatus = 'ACTIVE' | 'DISABLED' | 'DELETED';

/**
 * Biller Catalog (US-14 to US-18, B1, B2): billers, their services and
 * the input fields each service needs. Admin changes are audited (US-46).
 * Disabling stops new payments only; deleting is a soft delete, so past
 * payments keep their biller (B2).
 */
@Injectable()
export class CatalogService {
  constructor(private readonly dataSource: DataSource) {}

  /** US-14 */
  async createBiller(adminId: string, dto: BillerDto) {
    return this.dataSource.transaction(async (em) => {
      const exists = await em.existsBy(BillerEntity, {
        name: dto.name,
        status: Not('DELETED'),
      });
      if (exists) {
        throw new Error(
          `BILLER_ALREADY_EXISTS: A biller named ${dto.name} already exists.`,
        );
      }
      for (const s of dto.services) {
        checkRange(Money.of(s.minAmount), Money.of(s.maxAmount));
        if (s.inputFields.length === 0) {
          throw new Error(
            'SERVICE_NEEDS_INPUT_FIELD: A service needs at least one input field.',
          );
        }
        s.inputFields.forEach((f) => checkRule(f.validationRule));
      }
      const biller = await em.save(BillerEntity, {
        name: dto.name,
        category: dto.category,
        integrationType: dto.integrationType,
        status: 'ACTIVE',
      });
      for (const s of dto.services) {
        const service = await em.save(BillerServiceEntity, {
          billerId: biller.id,
          name: s.name,
          minAmount: Money.of(s.minAmount),
          maxAmount: Money.of(s.maxAmount),
          allowsPartialPayment: s.allowsPartialPayment,
          amountSource: s.amountSource,
          status: 'ACTIVE',
        });
        await em.insert(
          InputFieldEntity,
          s.inputFields.map((f) => ({ billerServiceId: service.id, ...f })),
        );
      }
      await audit(
        em,
        adminId,
        'BILLER_CREATED',
        'biller',
        biller.id,
        null,
        JSON.stringify(dto),
        'created',
      );
      return this.billerView(em, biller.id);
    });
  }

  /** US-15: payments already created keep their own copy of the values. */
  async editService(
    adminId: string,
    serviceId: string,
    changes: {
      name?: string;
      minAmount?: string;
      maxAmount?: string;
      allowsPartialPayment?: boolean;
    },
    reason: string,
  ) {
    return this.dataSource.transaction(async (em) => {
      const service = await em.findOneBy(BillerServiceEntity, {
        id: serviceId,
        status: Not('DELETED'),
      });
      if (!service) {
        throw new Error('SERVICE_NOT_FOUND');
      }
      const before = JSON.stringify(serviceValues(service));
      if (changes.name !== undefined) service.name = changes.name;
      if (changes.minAmount !== undefined)
        service.minAmount = Money.of(changes.minAmount);
      if (changes.maxAmount !== undefined)
        service.maxAmount = Money.of(changes.maxAmount);
      if (changes.allowsPartialPayment !== undefined)
        service.allowsPartialPayment = changes.allowsPartialPayment;
      checkRange(service.minAmount, service.maxAmount);
      await em.save(service);
      await audit(
        em,
        adminId,
        'SERVICE_EDITED',
        'biller_service',
        service.id,
        before,
        JSON.stringify(serviceValues(service)),
        reason,
      );
      return { id: service.id, ...serviceValues(service) };
    });
  }

  /** US-16 (disable / enable) and US-17 (soft delete). */
  async setBillerStatus(
    adminId: string,
    billerId: string,
    status: CatalogStatus,
    reason: string,
  ) {
    return this.dataSource.transaction(async (em) => {
      const biller = await em.findOneBy(BillerEntity, {
        id: billerId,
        status: Not('DELETED'),
      });
      if (!biller) {
        throw new Error('BILLER_NOT_FOUND');
      }
      await em.update(BillerEntity, biller.id, { status });
      if (status === 'DELETED') {
        await em.update(
          BillerServiceEntity,
          { billerId: biller.id },
          { status: 'DELETED' },
        );
      }
      const action = {
        ACTIVE: 'BILLER_ENABLED',
        DISABLED: 'BILLER_DISABLED',
        DELETED: 'BILLER_DELETED',
      }[status];
      await audit(
        em,
        adminId,
        action,
        'biller',
        biller.id,
        biller.status,
        status,
        reason,
      );
      return { id: biller.id, status };
    });
  }

  /** US-18: deleted billers are not listed; disabled ones are unavailable. */
  async listBillers() {
    const billers = await this.dataSource.manager.find(BillerEntity, {
      where: { status: Not('DELETED') },
      order: { name: 'ASC' },
    });
    const services = await this.dataSource.manager.find(BillerServiceEntity, {
      where: { status: Not('DELETED') },
    });
    return billers.map((b) => ({
      id: b.id,
      name: b.name,
      category: b.category,
      available: b.status === 'ACTIVE',
      services: services
        .filter((s) => s.billerId === b.id)
        .map((s) => ({
          id: s.id,
          name: s.name,
          available: b.status === 'ACTIVE' && s.status === 'ACTIVE',
        })),
    }));
  }

  /** US-18: a service with the input fields the customer must fill in. */
  async getService(serviceId: string) {
    const { service, biller, fields } = await this.load(
      this.dataSource.manager,
      serviceId,
    );
    return {
      id: service.id,
      name: service.name,
      billerId: biller.id,
      billerName: biller.name,
      available: biller.status === 'ACTIVE' && service.status === 'ACTIVE',
      minAmount: service.minAmount,
      maxAmount: service.maxAmount,
      allowsPartialPayment: service.allowsPartialPayment,
      amountSource: service.amountSource,
      inputFields: fields.map((f) => ({
        name: f.name,
        type: f.type,
        required: f.required,
        validationRule: f.validationRule,
      })),
    };
  }

  /**
   * For Payments: the service if it can take a new payment (US-16,
   * US-17), after checking the input values against its fields (US-18).
   */
  async serviceForPayment(
    em: EntityManager,
    serviceId: string,
    values: Record<string, string>,
  ) {
    const { service, biller, fields } = await this.load(em, serviceId);
    if (biller.status !== 'ACTIVE' || service.status !== 'ACTIVE') {
      throw new Error(
        `BILLER_UNAVAILABLE: ${biller.name} is unavailable right now.`,
      );
    }
    for (const f of fields) {
      const value = values[f.name];
      if (value === undefined || value === '') {
        if (f.required) {
          throw new Error(`INVALID_INPUT: ${f.name} is required`);
        }
      } else if (!new RegExp(f.validationRule).test(value)) {
        throw new Error(`INVALID_INPUT: ${f.name} is not valid`);
      }
    }
    return { service, biller };
  }

  private async load(em: EntityManager, serviceId: string) {
    // find, not findOne: with a relation, findOne runs two queries.
    const [service] = await em.find(BillerServiceEntity, {
      where: { id: serviceId },
      relations: { biller: true },
    });
    if (
      !service?.biller ||
      service.status === 'DELETED' ||
      service.biller.status === 'DELETED'
    ) {
      throw new Error('BILLER_NOT_FOUND');
    }
    const fields = await em.find(InputFieldEntity, {
      where: { billerServiceId: service.id },
      order: { name: 'ASC' },
    });
    return { service, biller: service.biller, fields };
  }

  private async billerView(em: EntityManager, billerId: string) {
    const biller = await em.findOneByOrFail(BillerEntity, { id: billerId });
    const services = await em.findBy(BillerServiceEntity, { billerId });
    return {
      id: biller.id,
      name: biller.name,
      category: biller.category,
      integrationType: biller.integrationType,
      status: biller.status,
      services: services.map((s) => ({
        id: s.id,
        ...serviceValues(s),
      })),
    };
  }
}

function checkRange(min: Money, max: Money): void {
  if (min.greaterThan(max)) {
    throw new Error(
      'INVALID_AMOUNT_RANGE: The minimum amount is above the maximum.',
    );
  }
}

function checkRule(rule: string): void {
  try {
    new RegExp(rule);
  } catch {
    throw new Error(`INVALID_INPUT: ${rule} is not a valid rule`);
  }
}

function serviceValues(s: BillerServiceEntity) {
  return {
    name: s.name,
    minAmount: s.minAmount.toString(),
    maxAmount: s.maxAmount.toString(),
    allowsPartialPayment: s.allowsPartialPayment,
    amountSource: s.amountSource,
    status: s.status,
  };
}

async function audit(
  em: EntityManager,
  actor: string,
  action: string,
  entityType: string,
  entityId: string,
  oldValue: string | null,
  newValue: string,
  reason: string,
): Promise<void> {
  await em.insert(AuditRecordEntity, {
    actor,
    action,
    entityType,
    entityId,
    oldValue,
    newValue,
    reason,
  });
}
