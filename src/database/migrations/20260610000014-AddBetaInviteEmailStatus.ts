import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Último intento de enviar la invitación por correo: solo el resultado y la fecha. No guarda el cuerpo
 * del correo ni el token. Filas existentes: quedan en NULL (sin intento registrado).
 */
export class AddBetaInviteEmailStatus20260610000014 implements MigrationInterface {
  name = 'AddBetaInviteEmailStatus20260610000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE beta_access_requests
        ADD COLUMN IF NOT EXISTS invite_email_status VARCHAR(10),
        ADD COLUMN IF NOT EXISTS invite_email_sent_at TIMESTAMPTZ
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'CHK_beta_access_invite_email_status'
        ) THEN
          ALTER TABLE beta_access_requests
            ADD CONSTRAINT "CHK_beta_access_invite_email_status"
            CHECK (invite_email_status IS NULL OR invite_email_status IN ('sent', 'failed', 'skipped'));
        END IF;
      END $$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE beta_access_requests DROP CONSTRAINT IF EXISTS "CHK_beta_access_invite_email_status"`,
    );
    await queryRunner.query(`
      ALTER TABLE beta_access_requests
        DROP COLUMN IF EXISTS invite_email_sent_at,
        DROP COLUMN IF EXISTS invite_email_status
    `);
  }
}
