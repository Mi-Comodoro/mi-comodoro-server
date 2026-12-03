import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * El pilar de deuda pasó de medir saldo sobre ingreso anual a medir cuotas sobre ingreso mensual. El puntaje
 * guardado necesita el saldo y las cuotas para reconstruir la respuesta. Los puntajes anteriores quedan con
 * monthly_debt_payments nulo y se recalculan la próxima vez que se pidan.
 */
export class HealthScoreDebtInputs20260610000011 implements MigrationInterface {
  name = 'HealthScoreDebtInputs20260610000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE financial_health_scores
        ADD COLUMN IF NOT EXISTS total_debt NUMERIC(14,2),
        ADD COLUMN IF NOT EXISTS monthly_debt_payments NUMERIC(14,2)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE financial_health_scores
        DROP COLUMN IF EXISTS monthly_debt_payments,
        DROP COLUMN IF EXISTS total_debt
    `);
  }
}
