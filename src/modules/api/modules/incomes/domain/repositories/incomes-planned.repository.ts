import { PlannedIncome } from '../income-planned';
import { IncomeSource } from '../incomes';

export interface PlannedIncomeRepository {
  create(domain: Partial<PlannedIncome>): Promise<Partial<PlannedIncome>>;
  /** `month` en base 0 (enero = 0, diciembre = 11). */
  /** Genera los ingresos esperados del presupuesto desde las fuentes activas del usuario (las del onboarding). `month` en base 0. */
  generateFromActiveSources(
    budgetId: string,
    userId: string,
    year: number,
    month: number,
    currency?: string,
  ): Promise<void>;
  generateIncomesPlannedForBudget(
    budgetId: string,
    incomes: IncomeSource[],
    year: number,
    month: number,
    currency?: string,
  ): Promise<void>;

  findByBudgetId(budgetId: string): Promise<Partial<PlannedIncome & { source: string }>[]>;
  findByBudgetAndUser(
    budgetId: string,
    userId: string,
  ): Promise<Partial<PlannedIncome & { source: string }>[]>;
  findById(id: string): Promise<Partial<PlannedIncome & { source: string }> | null>;
  findAllPlanedIncomes(): Promise<Partial<PlannedIncome & { source: string }>[]>;
  markAsReceive(
    id: string,
  ): Promise<Partial<PlannedIncome & { source: string }> | null | undefined>;
  delete(id: string): Promise<void>;
}
