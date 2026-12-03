// domain/repositories/transaction.repository.ts
import { EntityManager } from 'typeorm';

import { BudgetTotals } from '../budget-balance';
import { Transaction, TransactionFilters, TransactionPagination } from '../transaction';

export interface GoalSummary {
  totalSavings: number;
  totalInterest: number;
}

export interface TransactionRepository {
  save(domain: Partial<Transaction>): Promise<Transaction>;
  findByBudget(
    budgetId: string,
    filters: TransactionFilters,
  ): Promise<{
    data: Transaction[];
    pagination: TransactionPagination;
  }>;
  getBudgetTotals(budgetId: string, manager?: EntityManager): Promise<BudgetTotals>;
  findById(id: string): Promise<Transaction | null>;
  update(id: string, data: Partial<Transaction>): Promise<Transaction | null>;
  softDelete(id: string): Promise<boolean>;
  findByGoalId(goalId: string): Promise<Transaction[]>;
  getGoalSummary(
    goalId: string,
    userId: string,
    accountId: string,
    goalName: string,
    manager?: EntityManager,
  ): Promise<GoalSummary>;
  /** Total retirado del fondo de emergencia en el presupuesto, como número positivo */
  sumEmergencyWithdrawals(budgetId: string, manager?: EntityManager): Promise<number>;
}
