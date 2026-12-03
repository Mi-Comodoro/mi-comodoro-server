import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Plan de recuperación: con la carga de deuda crítica, la persona puede pausar el ahorro de un presupuesto.
 * savings_paused_at guarda desde cuándo; nulo es el ahorro normal. El porcentaje de ahorro del presupuesto no
 * se toca, así que reactivar no pierde nada.
 */
export class BudgetSavingsPause20260610000012 implements MigrationInterface {
  name = 'BudgetSavingsPause20260610000012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE budgets ADD COLUMN IF NOT EXISTS savings_paused_at TIMESTAMPTZ
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE budgets DROP COLUMN IF EXISTS savings_paused_at`);
  }
}
