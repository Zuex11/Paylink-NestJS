import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1797525762345 implements MigrationInterface {
  name = 'InitialSchema1797525762345';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "user_accounts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "phone_number" character varying NOT NULL, "password_hash" character varying NOT NULL, "email" character varying, "role" character varying NOT NULL, "status" character varying NOT NULL, "verification_level" character varying, "failed_sign_in_count" integer NOT NULL DEFAULT '0', "sign_in_locked_until" TIMESTAMP WITH TIME ZONE, "payments_blocked_until" TIMESTAMP WITH TIME ZONE, CONSTRAINT "UQ_0a08398e4aea9eff6daaca23b5c" UNIQUE ("phone_number"), CONSTRAINT "CHK_df934fd1fac5dd29e2a5ccf25f" CHECK ("verification_level" IN ('BASIC', 'VERIFIED')), CONSTRAINT "CHK_b778a646eea269096dc1c2c509" CHECK ("status" IN ('PENDING_VERIFICATION', 'ACTIVE', 'BLOCKED')), CONSTRAINT "CHK_9b764f40d85d814db95b9c55c4" CHECK ("role" IN ('CUSTOMER', 'AGENT', 'SUPPORT', 'ADMIN')), CONSTRAINT "PK_125e915cf23ad1cfb43815ce59b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "verification_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_account_id" uuid NOT NULL, "simulated_id_number" character varying NOT NULL, "status" character varying NOT NULL, "reason" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "decided_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_8921ff08b7fff7cb51537c58a6" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')), CONSTRAINT "PK_c5d405ea25e8abd5b0b096a4f6f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "audit_records" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "actor" character varying NOT NULL, "action" character varying NOT NULL, "entity_type" character varying NOT NULL, "entity_id" character varying NOT NULL, "old_value" text, "new_value" text, "reason" text NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_f903ebdf175f062be69747b0f18" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "billers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" character varying NOT NULL, "category" character varying NOT NULL, "integration_type" character varying NOT NULL, "status" character varying NOT NULL, CONSTRAINT "CHK_4f8c83abefcd2a382dfc159cc5" CHECK ("status" IN ('ACTIVE', 'DISABLED', 'DELETED')), CONSTRAINT "CHK_813fe7af767878b347f4f8c25a" CHECK ("integration_type" IN ('REST_JSON', 'SOAP_XML', 'ASYNC_CALLBACK', 'BATCH_CSV')), CONSTRAINT "CHK_c1f911247774f9e49a2f4985dc" CHECK ("category" IN ('ELECTRICITY', 'WATER', 'MOBILE', 'INTERNET')), CONSTRAINT "PK_a2c61be5b839c0667a9693bf57c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "biller_services" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "biller_id" uuid NOT NULL, "name" character varying NOT NULL, "min_amount" numeric(14,2) NOT NULL, "max_amount" numeric(14,2) NOT NULL, "allows_partial_payment" boolean NOT NULL, "amount_source" character varying NOT NULL, "status" character varying NOT NULL, CONSTRAINT "CHK_542d0a2460c18ed5e6b5989a10" CHECK ("status" IN ('ACTIVE', 'DISABLED', 'DELETED')), CONSTRAINT "CHK_728cefd1879ecbfd52c7a1e4c0" CHECK ("amount_source" IN ('BILL_INQUIRY', 'CUSTOMER_ENTERED')), CONSTRAINT "PK_644980b1fd29eb3c435cbaa9c99" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "input_fields" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "biller_service_id" uuid NOT NULL, "name" character varying NOT NULL, "type" character varying NOT NULL, "required" boolean NOT NULL, "validation_rule" character varying NOT NULL, CONSTRAINT "UQ_input_fields_service_name" UNIQUE ("biller_service_id", "name"), CONSTRAINT "PK_4afa8ece363b326370f23045327" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "fee_rules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "category" character varying NOT NULL, "rule_type" character varying NOT NULL, "fee" numeric(14,2), "rate" numeric(7,4), "minimum_fee" numeric(14,2), "threshold" numeric(14,2), "fee_up_to_threshold" numeric(14,2), "fee_above_threshold" numeric(14,2), CONSTRAINT "UQ_93e4268d68e94991d690430eed2" UNIQUE ("category"), CONSTRAINT "CHK_c03a4ee6a0a904cff399ec2b2e" CHECK ("rule_type" IN ('FIXED', 'PERCENTAGE', 'TIERED')), CONSTRAINT "CHK_512271fa18989eaac93cd93930" CHECK ("category" IN ('ELECTRICITY', 'WATER', 'MOBILE', 'INTERNET')), CONSTRAINT "PK_10829781c2028cd90e62c6626c4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "promotions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "biller_id" uuid NOT NULL, "start_date" date NOT NULL, "end_date" date NOT NULL, CONSTRAINT "PK_380cecbbe3ac11f0e5a7c452c34" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "notifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_account_id" uuid NOT NULL, "event" character varying NOT NULL, "channel" character varying NOT NULL, "status" character varying NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "next_retry_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_189db40e86516e8718d7bb3e21" CHECK ("status" IN ('PENDING', 'DELIVERED', 'UNDELIVERED')), CONSTRAINT "CHK_cb69e2258526ba589fdb2eb8cf" CHECK ("channel" IN ('SMS', 'PUSH', 'EMAIL')), CONSTRAINT "CHK_1418e2e99e2eedeac660102e1d" CHECK ("event" IN ('PAYMENT_COMPLETED', 'PAYMENT_FAILED', 'TOP_UP', 'REFUND', 'VERIFICATION_APPROVED')), CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "message_templates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "event" character varying NOT NULL, "channel" character varying NOT NULL, "text" text NOT NULL, CONSTRAINT "UQ_message_templates_event_channel" UNIQUE ("event", "channel"), CONSTRAINT "CHK_f98e35fe68a0c4df531d0e1b72" CHECK ("channel" IN ('SMS', 'PUSH', 'EMAIL')), CONSTRAINT "PK_9ac2bd9635be662d183f314947d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "wallets" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "kind" character varying NOT NULL, "user_account_id" uuid, "biller_id" uuid, CONSTRAINT "UQ_7c72be8ea409c6572e5fea32a7b" UNIQUE ("user_account_id"), CONSTRAINT "UQ_45bf4c6717abeca74a1f5a9656e" UNIQUE ("biller_id"), CONSTRAINT "REL_7c72be8ea409c6572e5fea32a7" UNIQUE ("user_account_id"), CONSTRAINT "REL_45bf4c6717abeca74a1f5a9656" UNIQUE ("biller_id"), CONSTRAINT "CHK_9d4ba8167af5166cd2f2ea0bc9" CHECK ("kind" IN ('CUSTOMER', 'AGENT_FLOAT', 'FEE_INCOME', 'BILLER_PAYABLE')), CONSTRAINT "PK_8402e5df5a30a229380e83e4f7e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "payments" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "reference" character varying NOT NULL, "idempotency_key" character varying NOT NULL, "sender_id" uuid NOT NULL, "customer_id" uuid NOT NULL, "agent_id" uuid, "biller_service_id" uuid NOT NULL, "wallet_id" uuid NOT NULL, "input_values" jsonb NOT NULL, "amount" numeric(14,2) NOT NULL, "fee" numeric(14,2) NOT NULL, "total" numeric(14,2) NOT NULL, "commission" numeric(14,2), "currency" character(3) NOT NULL DEFAULT 'EGP', "state" character varying NOT NULL, "reason" text, "requery_count" integer NOT NULL DEFAULT '0', "next_requery_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_866ddee0e17d9385b4e3b86851d" UNIQUE ("reference"), CONSTRAINT "UQ_payments_sender_key" UNIQUE ("sender_id", "idempotency_key"), CONSTRAINT "CHK_13869c22cdc393e75b1ff94c80" CHECK ("state" IN ('Initiated', 'FundsHeld', 'SentToBiller', 'Completed', 'Rejected', 'Failed', 'Unknown', 'Refunded')), CONSTRAINT "PK_197ab7af18c93fbb0c9b28b4a59" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "payment_state_changes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "payment_id" uuid NOT NULL, "from_state" character varying, "to_state" character varying NOT NULL, "reason" text NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_549a77c4fe947bd298f7a788c7b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "refund_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "payment_id" uuid NOT NULL, "reason" text NOT NULL, "status" character varying NOT NULL, "decision_reason" text, "requested_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "decided_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "UQ_6cffffc4e01e1e212c3538f40e0" UNIQUE ("payment_id"), CONSTRAINT "REL_6cffffc4e01e1e212c3538f40e" UNIQUE ("payment_id"), CONSTRAINT "CHK_dc9966e55ab546301ee92a211d" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')), CONSTRAINT "PK_00c88ecd40a63abe92a3dc69897" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "settlement_files" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "biller_id" uuid NOT NULL, "business_date" date NOT NULL, "received_at" TIMESTAMP WITH TIME ZONE NOT NULL, "matched_count" integer NOT NULL, CONSTRAINT "UQ_settlement_files_biller_date" UNIQUE ("biller_id", "business_date"), CONSTRAINT "PK_0ababdfeb8505f841623030e2d0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "settlement_lines" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "settlement_file_id" uuid NOT NULL, "reference" character varying NOT NULL, "amount" numeric(14,2) NOT NULL, "currency" character(3) NOT NULL DEFAULT 'EGP', "date" date NOT NULL, CONSTRAINT "PK_82a2947e08fa4fbc13b92c8ed31" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "reconciliation_differences" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "settlement_file_id" uuid, "payment_id" uuid, "settlement_line_id" uuid, "type" character varying NOT NULL, CONSTRAINT "CHK_4219a8ca3243e2b4e59453cae8" CHECK ("type" IN ('FAILED_BUT_RECEIVED', 'COMPLETED_MISSING', 'AMOUNT_MISMATCH', 'UNKNOWN_REFERENCE', 'CONFLICTING_CALLBACK', 'DUPLICATE_LINE')), CONSTRAINT "PK_585514bfac78d3d5e2efc067e1c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "business_settings" ("id" integer NOT NULL, "min_payment" numeric(14,2) NOT NULL, "max_payment" numeric(14,2) NOT NULL, "daily_limit_basic" numeric(14,2) NOT NULL, "daily_limit_verified" numeric(14,2) NOT NULL, "min_top_up" numeric(14,2) NOT NULL, "max_top_up" numeric(14,2) NOT NULL, "velocity_max_attempts" integer NOT NULL, "velocity_window_seconds" integer NOT NULL, "velocity_block_minutes" integer NOT NULL, "commission_rate" numeric(7,4) NOT NULL, "biller_timeout_seconds" integer NOT NULL, "requery_delays_minutes" integer array NOT NULL DEFAULT '{1,5,15}', "notification_max_retries" integer NOT NULL DEFAULT '3', "notification_retry_delays_seconds" integer array NOT NULL DEFAULT '{30,300,900}', "callback_timeout_minutes" integer NOT NULL DEFAULT '30', CONSTRAINT "CHK_5f6ef2073de86409c8fca52c57" CHECK ("id" = 1), CONSTRAINT "PK_be550d64549bda4778cf6f9e0df" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "ledger_entries" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "wallet_id" uuid NOT NULL, "transaction_ref" character varying NOT NULL, "bucket" character varying NOT NULL, "amount" numeric(14,2) NOT NULL, "currency" character(3) NOT NULL DEFAULT 'EGP', "type" character varying NOT NULL, "reason" text NOT NULL, "actor" character varying NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_49d7ccd3ef681e08af2f5d470b" CHECK ("type" IN ('TOPUP', 'HOLD', 'RELEASE', 'CHARGE', 'FEE', 'COMMISSION', 'REFUND', 'REVERSAL')), CONSTRAINT "CHK_fa79f0e91136db826e24ff3daf" CHECK ("bucket" IN ('AVAILABLE', 'HELD', 'OWED')), CONSTRAINT "PK_6efcb84411d3f08b08450ae75d5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e07d9ab81529ab77f50cd922cc" ON "ledger_entries" ("wallet_id", "bucket") `,
    );
    await queryRunner.query(
      `CREATE TABLE "top_ups" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "idempotency_key" character varying NOT NULL, "sender_id" uuid NOT NULL, "wallet_id" uuid NOT NULL, "agent_id" uuid, "method" character varying NOT NULL, "amount" numeric(14,2) NOT NULL, "currency" character(3) NOT NULL DEFAULT 'EGP', "card_last4" character(4), "status" character varying NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_top_ups_sender_key" UNIQUE ("sender_id", "idempotency_key"), CONSTRAINT "CHK_399c3237296ad1297bea372445" CHECK ("status" IN ('COMPLETED', 'DECLINED', 'REJECTED')), CONSTRAINT "CHK_342876d69ddc9b874b64d23fbe" CHECK ("method" IN ('CARD', 'AGENT_CASH')), CONSTRAINT "PK_8e4e0bba38282ae0fb06751ea81" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" ADD CONSTRAINT "FK_80e7a294b07e6032db5347664b0" FOREIGN KEY ("user_account_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "biller_services" ADD CONSTRAINT "FK_f9e97eecce28ac00d13b04f698d" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "input_fields" ADD CONSTRAINT "FK_8522b074cf02b5beeb50f65bb0d" FOREIGN KEY ("biller_service_id") REFERENCES "biller_services"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "promotions" ADD CONSTRAINT "FK_eeb6219d5366aee229b4cd0951c" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_244ef7042da9ac5b39d759ba37d" FOREIGN KEY ("user_account_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallets" ADD CONSTRAINT "FK_7c72be8ea409c6572e5fea32a7b" FOREIGN KEY ("user_account_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallets" ADD CONSTRAINT "FK_45bf4c6717abeca74a1f5a9656e" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_4b02836bd57e578c437257dda58" FOREIGN KEY ("sender_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_d0b02233df1c52323107fe7b4d7" FOREIGN KEY ("customer_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_864b1c3747a4375f9f79bcaaf21" FOREIGN KEY ("agent_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_312e21cba95dd7bb6a32f56ead2" FOREIGN KEY ("biller_service_id") REFERENCES "biller_services"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_1bdffa25425538e630d8eb8a8bc" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_state_changes" ADD CONSTRAINT "FK_60a972fa6121a39c2b89287db37" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "refund_requests" ADD CONSTRAINT "FK_6cffffc4e01e1e212c3538f40e0" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "settlement_files" ADD CONSTRAINT "FK_13655aeabd54cd9c3c7d30ab03b" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "settlement_lines" ADD CONSTRAINT "FK_a7d1d7f4e16061242ff2e82f61f" FOREIGN KEY ("settlement_file_id") REFERENCES "settlement_files"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_differences" ADD CONSTRAINT "FK_7e1e600e660368fb8cb2ad72bc1" FOREIGN KEY ("settlement_file_id") REFERENCES "settlement_files"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_differences" ADD CONSTRAINT "FK_b63f462b68995fcde5060aefded" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_differences" ADD CONSTRAINT "FK_b2304ff3857fffb202d38d24f69" FOREIGN KEY ("settlement_line_id") REFERENCES "settlement_lines"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ledger_entries" ADD CONSTRAINT "FK_bb5cd6d7046b98d8faabe9c18fe" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "top_ups" ADD CONSTRAINT "FK_2c50ebbb5968b94dc1c24ecbb48" FOREIGN KEY ("sender_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "top_ups" ADD CONSTRAINT "FK_4c75a819cf34c842c8d6de1b76d" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "top_ups" ADD CONSTRAINT "FK_e95adc2bb6370adce6d671b3d3a" FOREIGN KEY ("agent_id") REFERENCES "user_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );

    // WAL-02: ledger entries are append-only. Any UPDATE or DELETE is
    // refused by the database itself, whatever code tries it; a mistake
    // is fixed with a new reversing entry instead.
    await queryRunner.query(`CREATE FUNCTION ledger_entries_append_only() RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'LEDGER_ENTRIES_ARE_APPEND_ONLY';
            END;
        $$ LANGUAGE plpgsql`);
    await queryRunner.query(`CREATE TRIGGER ledger_entries_no_update_or_delete
            BEFORE UPDATE OR DELETE ON "ledger_entries"
            FOR EACH ROW EXECUTE FUNCTION ledger_entries_append_only()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER ledger_entries_no_update_or_delete ON "ledger_entries"`,
    );
    await queryRunner.query(`DROP FUNCTION ledger_entries_append_only()`);
    await queryRunner.query(
      `ALTER TABLE "top_ups" DROP CONSTRAINT "FK_e95adc2bb6370adce6d671b3d3a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "top_ups" DROP CONSTRAINT "FK_4c75a819cf34c842c8d6de1b76d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "top_ups" DROP CONSTRAINT "FK_2c50ebbb5968b94dc1c24ecbb48"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ledger_entries" DROP CONSTRAINT "FK_bb5cd6d7046b98d8faabe9c18fe"`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_differences" DROP CONSTRAINT "FK_b2304ff3857fffb202d38d24f69"`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_differences" DROP CONSTRAINT "FK_b63f462b68995fcde5060aefded"`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_differences" DROP CONSTRAINT "FK_7e1e600e660368fb8cb2ad72bc1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "settlement_lines" DROP CONSTRAINT "FK_a7d1d7f4e16061242ff2e82f61f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "settlement_files" DROP CONSTRAINT "FK_13655aeabd54cd9c3c7d30ab03b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "refund_requests" DROP CONSTRAINT "FK_6cffffc4e01e1e212c3538f40e0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_state_changes" DROP CONSTRAINT "FK_60a972fa6121a39c2b89287db37"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_1bdffa25425538e630d8eb8a8bc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_312e21cba95dd7bb6a32f56ead2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_864b1c3747a4375f9f79bcaaf21"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_d0b02233df1c52323107fe7b4d7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_4b02836bd57e578c437257dda58"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallets" DROP CONSTRAINT "FK_45bf4c6717abeca74a1f5a9656e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallets" DROP CONSTRAINT "FK_7c72be8ea409c6572e5fea32a7b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_244ef7042da9ac5b39d759ba37d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "promotions" DROP CONSTRAINT "FK_eeb6219d5366aee229b4cd0951c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "input_fields" DROP CONSTRAINT "FK_8522b074cf02b5beeb50f65bb0d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "biller_services" DROP CONSTRAINT "FK_f9e97eecce28ac00d13b04f698d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_requests" DROP CONSTRAINT "FK_80e7a294b07e6032db5347664b0"`,
    );
    await queryRunner.query(`DROP TABLE "top_ups"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e07d9ab81529ab77f50cd922cc"`,
    );
    await queryRunner.query(`DROP TABLE "ledger_entries"`);
    await queryRunner.query(`DROP TABLE "business_settings"`);
    await queryRunner.query(`DROP TABLE "reconciliation_differences"`);
    await queryRunner.query(`DROP TABLE "settlement_lines"`);
    await queryRunner.query(`DROP TABLE "settlement_files"`);
    await queryRunner.query(`DROP TABLE "refund_requests"`);
    await queryRunner.query(`DROP TABLE "payment_state_changes"`);
    await queryRunner.query(`DROP TABLE "payments"`);
    await queryRunner.query(`DROP TABLE "wallets"`);
    await queryRunner.query(`DROP TABLE "message_templates"`);
    await queryRunner.query(`DROP TABLE "notifications"`);
    await queryRunner.query(`DROP TABLE "promotions"`);
    await queryRunner.query(`DROP TABLE "fee_rules"`);
    await queryRunner.query(`DROP TABLE "input_fields"`);
    await queryRunner.query(`DROP TABLE "biller_services"`);
    await queryRunner.query(`DROP TABLE "billers"`);
    await queryRunner.query(`DROP TABLE "audit_records"`);
    await queryRunner.query(`DROP TABLE "verification_requests"`);
    await queryRunner.query(`DROP TABLE "user_accounts"`);
  }
}
