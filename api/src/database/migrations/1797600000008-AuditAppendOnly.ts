import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * US-46: nobody can change or delete an audit record. The database refuses
 * it, like it does for ledger entries (WAL-02), whatever code tries it.
 */
export class AuditAppendOnly1797600000008 implements MigrationInterface {
  name = 'AuditAppendOnly1797600000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE FUNCTION audit_records_append_only() RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'AUDIT_RECORDS_ARE_APPEND_ONLY';
            END;
        $$ LANGUAGE plpgsql`);
    await queryRunner.query(`CREATE TRIGGER audit_records_no_update_or_delete
            BEFORE UPDATE OR DELETE ON "audit_records"
            FOR EACH ROW EXECUTE FUNCTION audit_records_append_only()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER audit_records_no_update_or_delete ON "audit_records"`,
    );
    await queryRunner.query(`DROP FUNCTION audit_records_append_only()`);
  }
}
