import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Configuración global versionada: tipo por variable e historial append-only de cambios.
 * - system_config.type: 'string' por defecto, así lo existente sigue igual; las variables numéricas conocidas
 *   se marcan como number solo si su valor actual lo es.
 * - Se siembran trial_duration_days y savings_default_pct (con el mismo valor por defecto que usa el código)
 *   para que se puedan editar desde el panel; ON CONFLICT respeta lo que ya exista.
 * - system_config_history: sin FK a system_config para que el historial sobreviva al borrado; un trigger
 *   impide UPDATE y DELETE (solo se inserta).
 */
export class SystemConfigTypesAndHistory20260610000013 implements MigrationInterface {
  name = 'SystemConfigTypesAndHistory20260610000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE system_config ADD COLUMN IF NOT EXISTS type VARCHAR(16) NOT NULL DEFAULT 'string'`,
    );
    await queryRunner.query(`
      INSERT INTO system_config (key, value, description) VALUES
        ('trial_duration_days', '14', 'Días de prueba para nuevos usuarios'),
        ('savings_default_pct', '20', 'Porcentaje de ahorro por defecto de un presupuesto nuevo')
      ON CONFLICT (key) DO NOTHING
    `);
    await queryRunner.query(`
      UPDATE system_config SET type = 'number'
      WHERE key IN ('trial_duration_days', 'savings_default_pct', 'beta_max_users', 'beta_invite_days')
        AND value ~ '^-?[0-9]+(\\.[0-9]+)?$'
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS system_config_history (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        key         VARCHAR     NOT NULL,
        change_type VARCHAR(16) NOT NULL,
        old_value   TEXT,
        new_value   TEXT,
        old_type    VARCHAR(16),
        new_type    VARCHAR(16),
        changed_by  VARCHAR,
        changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_system_config_history_key ON system_config_history (key, changed_at DESC)`,
    );
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION system_config_history_append_only() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'system_config_history es de solo inserción';
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS trg_system_config_history_append_only ON system_config_history`,
    );
    await queryRunner.query(`
      CREATE TRIGGER trg_system_config_history_append_only
      BEFORE UPDATE OR DELETE ON system_config_history
      FOR EACH ROW EXECUTE FUNCTION system_config_history_append_only()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS system_config_history`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS system_config_history_append_only()`);
    await queryRunner.query(`ALTER TABLE system_config DROP COLUMN IF EXISTS type`);
  }
}
