import { Inject, Injectable } from '@nestjs/common';

import { roundMoney } from '@/common/helpers/money.helpers';
import { LoggerProviderService } from '@/core/providers';

import { Budget } from '../../budgets/domain/budget';
import { BudgetRepository } from '../../budgets/domain/repositories/budget.repository';
import { PlannedExpenseStatus } from '../../expenses/domain/expenses';
import { PlannedExpenseRepository } from '../../expenses/domain/repositories/expense-planned.repository';
import { FinancesRepository } from '../../finances/domain/repositories/finances.repository';
import { GoalsRepository } from '../../savings/domain/repositories/goals.repository';
import { TransactionRepository } from '../../transactions/domain/repositories/transaction.repository';
import { FinancialHealthService, type HealthScoreFullResponse } from './financial-health.service';

/** Cuántos gastos recortables se listan: los de mayor monto */
const MAX_CUTTABLE_EXPENSES = 10;

export type RecoveryPlanLevel = HealthScoreFullResponse['debtRatio']['level'];

export interface RecoveryPlanResponse {
  level: RecoveryPlanLevel;
  /** Alto riesgo o crítico: se muestra el plan */
  eligible: boolean;
  /** Solo crítico: habilitará pausar el ahorro y usar el fondo de emergencia (fases siguientes) */
  actionsEnabled: boolean;
  budgetId: string | null;
  /** Ingreso mensual promedio con el que se mide la carga */
  monthlyIncome: number;
  /** Cuotas mensuales de las deudas registradas */
  debtPayments: number;
  /** Gastos planificados marcados como esenciales (pendientes y pagados) */
  essentialExpenses: number;
  /** Mínimo de supervivencia del mes: gastos esenciales más cuotas de deuda */
  survivalMinimum: number;
  /** Ingreso menos el mínimo; negativo es lo que falta para cubrirlo */
  incomeAfterMinimum: number;
  /** Gastos planificados pendientes que no son esenciales: lo que se puede recortar */
  nonEssentialExpenses: number;
  cuttableExpenses: { id: string; name: string; amount: number; dueDate: Date | null }[];
  emergencyFund: {
    balance: number;
    /** Meses del mínimo que cubre el fondo; nulo si no hay mínimo calculado */
    coverageMonths: number | null;
    /** Meses del faltante que cubre el fondo; nulo si el ingreso ya alcanza para el mínimo */
    shortfallMonths: number | null;
    goals: { id: string; name: string; balance: number }[];
  };
}

const EMPTY_FUND = { balance: 0, coverageMonths: null, shortfallMonths: null, goals: [] };

/**
 * Plan de recuperación (fase 1, solo lectura): cuando la carga de deuda es alta o crítica, reúne lo que
 * hace falta para decidir qué recortar. No mueve dinero ni cambia ningún dato.
 */
@Injectable()
export class RecoveryPlanService {
  private readonly context = RecoveryPlanService.name;

  constructor(
    private readonly logger: LoggerProviderService,
    private readonly financialHealthService: FinancialHealthService,
    @Inject('FinancesRepository') private readonly financesRepository: FinancesRepository,
    @Inject('BudgetRepository') private readonly budgetRepository: BudgetRepository,
    @Inject('PlannedExpenseRepository')
    private readonly plannedExpenseRepository: PlannedExpenseRepository,
    @Inject('GoalsRepository') private readonly goalsRepository: GoalsRepository,
    @Inject('TransactionRepository') private readonly transactionRepository: TransactionRepository,
  ) {}

  async getPlan(userId: string): Promise<RecoveryPlanResponse> {
    const { debtRatio } = await this.financialHealthService.getOrCalculateScore(userId);
    const level = debtRatio.level;
    const eligible = level === 'high' || level === 'critical';

    const base: RecoveryPlanResponse = {
      level,
      eligible,
      actionsEnabled: level === 'critical',
      budgetId: null,
      monthlyIncome: debtRatio.monthlyIncome,
      debtPayments: debtRatio.monthlyPayments,
      essentialExpenses: 0,
      survivalMinimum: 0,
      incomeAfterMinimum: 0,
      nonEssentialExpenses: 0,
      cuttableExpenses: [],
      emergencyFund: EMPTY_FUND,
    };
    if (!eligible) return base;

    this.logger.info(this.context, `Calculando el plan de recuperación del usuario ${userId}`);

    const budget = await this.findActiveBudget(userId);
    const expenses = budget?.id ? await this.plannedExpenseRepository.findByBudget(budget.id) : [];

    const essential = expenses.filter(
      (e) =>
        e.isEssential &&
        (e.status === PlannedExpenseStatus.PLANNED || e.status === PlannedExpenseStatus.PAID),
    );
    const cuttable = expenses
      .filter((e) => !e.isEssential && e.status === PlannedExpenseStatus.PLANNED)
      .sort((a, b) => Number(b.expectedAmount) - Number(a.expectedAmount));

    const essentialExpenses = roundMoney(
      essential.reduce((sum, e) => sum + Number(e.expectedAmount), 0),
    );
    const nonEssentialExpenses = roundMoney(
      cuttable.reduce((sum, e) => sum + Number(e.expectedAmount), 0),
    );
    const survivalMinimum = roundMoney(essentialExpenses + debtRatio.monthlyPayments);

    return {
      ...base,
      budgetId: budget?.id ?? null,
      essentialExpenses,
      survivalMinimum,
      incomeAfterMinimum: roundMoney(debtRatio.monthlyIncome - survivalMinimum),
      nonEssentialExpenses,
      cuttableExpenses: cuttable.slice(0, MAX_CUTTABLE_EXPENSES).map((e) => ({
        id: e.id as string,
        name: e.name,
        amount: roundMoney(Number(e.expectedAmount)),
        dueDate: e.dueDate ?? null,
      })),
      emergencyFund: await this.getEmergencyFund(
        userId,
        survivalMinimum,
        roundMoney(debtRatio.monthlyIncome - survivalMinimum),
      ),
    };
  }

  /** El presupuesto predeterminado si está activo; si no, el activo más reciente */
  private async findActiveBudget(userId: string): Promise<Budget | null> {
    const preferred = await this.budgetRepository.findDefaultActiveByOwnerId(userId);
    if (preferred) return preferred;

    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id) return null;
    const active = (await this.budgetRepository.findAllByFinancesId(finances.id)).filter(
      (budget) => budget.status === 'ACTIVE',
    );
    return active.sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))[0] ?? null;
  }

  /** Saldo de las metas de emergencia activas: aportes más intereses */
  private async getEmergencyFund(
    userId: string,
    survivalMinimum: number,
    incomeAfterMinimum: number,
  ): Promise<RecoveryPlanResponse['emergencyFund']> {
    const goals = (await this.goalsRepository.find(userId)).filter(
      (goal) => goal.reason === 'emergency' && goal.isActive && goal.id,
    );
    if (goals.length === 0) return EMPTY_FUND;

    const withBalance = await Promise.all(
      goals.map(async (goal) => {
        const summary = await this.transactionRepository.getGoalSummary(
          goal.id as string,
          userId,
          goal.accountId,
          goal.name,
        );
        return {
          id: goal.id as string,
          name: goal.name,
          balance: roundMoney(Number(summary.totalSavings) + Number(summary.totalInterest)),
        };
      }),
    );

    const balance = roundMoney(withBalance.reduce((sum, g) => sum + g.balance, 0));
    return {
      balance,
      coverageMonths:
        survivalMinimum > 0 ? Math.round((balance / survivalMinimum) * 10) / 10 : null,
      shortfallMonths:
        incomeAfterMinimum < 0 ? Math.round((balance / -incomeAfterMinimum) * 10) / 10 : null,
      goals: withBalance,
    };
  }
}
