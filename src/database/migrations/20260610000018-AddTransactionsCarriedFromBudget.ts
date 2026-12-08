import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Aporte tardío: la transacción de ahorro que paga un plan de un presupuesto ya cerrado se guarda en el
 * presupuesto activo y apunta al de origen. Esa transacción no cuenta en el Disponible del activo.
 *
 * La columna admite NULL: lo normal es que una transacción no venga de otro presupuesto.
 */
export class AddTransactionsCarriedFromBudget20260610000018 implements MigrationInterface {
  name = 'AddTransactionsCarriedFromBudget20260610000018';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE transactions ADD COLUMN IF NOT EXISTS carried_from_budget_id uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE transactions DROP CONSTRAINT IF EXISTS "FK_transactions_carried_from_budget"`,
    );
    await queryRunner.query(`
      ALTER TABLE transactions
      ADD CONSTRAINT "FK_transactions_carried_from_budget"
      FOREIGN KEY (carried_from_budget_id) REFERENCES budgets(id) ON DELETE SET NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE transactions DROP CONSTRAINT IF EXISTS "FK_transactions_carried_from_budget"`,
    );
    await queryRunner.query(
      `ALTER TABLE transactions DROP COLUMN IF EXISTS carried_from_budget_id`,
    );
  }
}
