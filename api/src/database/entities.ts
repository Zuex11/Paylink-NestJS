import { UserAccountEntity } from '../accounts/entities/user-account.entity';
import { VerificationRequestEntity } from '../accounts/entities/verification-request.entity';
import { AuditRecordEntity } from '../audit/entities/audit-record.entity';
import { BillerServiceEntity } from '../catalog/entities/biller-service.entity';
import { BillerEntity } from '../catalog/entities/biller.entity';
import { InputFieldEntity } from '../catalog/entities/input-field.entity';
import { FeeRuleEntity } from '../fees/entities/fee-rule.entity';
import { PromotionEntity } from '../fees/entities/promotion.entity';
import { MessageTemplateEntity } from '../notifications/entities/message-template.entity';
import { NotificationEntity } from '../notifications/entities/notification.entity';
import { PaymentStateChangeEntity } from '../payments/entities/payment-state-change.entity';
import { PaymentEntity } from '../payments/entities/payment.entity';
import { RefundRequestEntity } from '../payments/entities/refund-request.entity';
import { ReconciliationDifferenceEntity } from '../reconciliation/entities/reconciliation-difference.entity';
import { SettlementFileEntity } from '../reconciliation/entities/settlement-file.entity';
import { SettlementLineEntity } from '../reconciliation/entities/settlement-line.entity';
import { BusinessSettingsEntity } from '../settings/entities/business-settings.entity';
import { OutboxEventEntity } from '../shared/events/entities/outbox-event.entity';
import { LedgerEntryEntity } from '../wallet/entities/ledger-entry.entity';
import { TopUpEntity } from '../wallet/entities/top-up.entity';
import { WalletEntity } from '../wallet/entities/wallet.entity';

/** Every table of docs/design/er-diagram.puml, one entity each. */
export const ALL_ENTITIES = [
  UserAccountEntity,
  VerificationRequestEntity,
  WalletEntity,
  LedgerEntryEntity,
  TopUpEntity,
  BillerEntity,
  BillerServiceEntity,
  InputFieldEntity,
  PaymentEntity,
  PaymentStateChangeEntity,
  RefundRequestEntity,
  FeeRuleEntity,
  PromotionEntity,
  BusinessSettingsEntity,
  NotificationEntity,
  MessageTemplateEntity,
  SettlementFileEntity,
  SettlementLineEntity,
  ReconciliationDifferenceEntity,
  AuditRecordEntity,
  OutboxEventEntity,
];
