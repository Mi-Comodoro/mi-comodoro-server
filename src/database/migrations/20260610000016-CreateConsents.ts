import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Evidencia de las dos aceptaciones del registro (autorización de tratamiento de datos y mayoría de edad
 * con términos de la prueba cerrada): UNA fila por aceptación, con versión del documento, momento, IP y
 * agente de usuario. La fecha la pone la base de datos, nunca el cliente.
 *
 * user_id NO tiene llave foránea a propósito: al eliminar la cuenta estas filas se conservan. Si deben
 * borrarse, anonimizarse o conservarse por un plazo lo decide el abogado; hasta entonces el borrado de
 * cuenta no las toca.
 */
export class CreateConsents20260610000016 implements MigrationInterface {
  name = 'CreateConsents20260610000016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS consents (
        id            UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id       UUID         NOT NULL,
        consent_type  VARCHAR(40)  NOT NULL,
        version       VARCHAR(20)  NOT NULL,
        moment        VARCHAR(20)  NOT NULL,
        accepted_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
        ip            VARCHAR(64),
        user_agent    VARCHAR(255),
        created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_consents_moment"
          CHECK (moment IN ('signup_email', 'signup_google', 'reaceptacion'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_consents_user_type
      ON consents (user_id, consent_type, accepted_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_consents_user_type`);
    await queryRunner.query(`DROP TABLE IF EXISTS consents`);
  }
}
