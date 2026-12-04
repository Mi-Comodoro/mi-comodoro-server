import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Marca el entorno ('dev' | 'production') en que se dio cada aceptación del registro, para separar la
 * evidencia de pruebas de la real.
 *
 * La columna admite NULL a propósito: las filas anteriores a esta migración no se marcan (no se sabe de
 * qué entorno vienen y poner un valor sería mentir). Se identifican por `created_at` anterior al
 * despliegue de este cambio. Ver docs/LEGAL.md.
 */
export class AddConsentsEnvironment20260610000017 implements MigrationInterface {
  name = 'AddConsentsEnvironment20260610000017';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE consents ADD COLUMN IF NOT EXISTS environment VARCHAR(12)`,
    );
    await queryRunner.query(
      `ALTER TABLE consents DROP CONSTRAINT IF EXISTS "CHK_consents_environment"`,
    );
    await queryRunner.query(`
      ALTER TABLE consents
      ADD CONSTRAINT "CHK_consents_environment"
      CHECK (environment IS NULL OR environment IN ('dev', 'production'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE consents DROP CONSTRAINT IF EXISTS "CHK_consents_environment"`,
    );
    await queryRunner.query(`ALTER TABLE consents DROP COLUMN IF EXISTS environment`);
  }
}
