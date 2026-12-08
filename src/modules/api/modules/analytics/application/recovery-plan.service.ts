import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { roundMoney } from '@/common/helpers/money.helpers';
import { LoggerProviderService } from '@/core/providers';

import { Budget } from '../../budgets/domain/budget';
import { BudgetRepository } from '../../budgets/domain/repositories/budget.repository';
import { BudgetEntity } from '../../budgets/infrastructure/database/entities/budget.entity';
import { PlannedExpenseStatus } from '../../expenses/domain/expenses';
import { PlannedExpenseRepository } from '../../expenses/domain/repositories/expense-planned.repository';
import { FinancesRepository } from '../../finances/domain/repositories/finances.repository';
import {
  type EmergencyWithdrawalResult,
  GoalWithdrawalService,
} from '../../savings/application/services/goal-withdrawal.service';
import { EMERGENCY_GOAL_REASON } from '../../savings/domain/goal-reasons';
import { GoalsRepository } from '../../savings/domain/repositories/goals.repository';
import { PlannedSavingStatus } from '../../savings/domain/savings-planned';
import { PlannedSavingEntity } from '../../savings/infrastructure/database/entities/saving-planned.entity';
import { TransactionRepository } from '../../transactions/domain/repositories/transaction.repository';
import { lockBudgetRow } from '../../transactions/infrastructure/budget-lock';
import { FinancialHealthService, type HealthScoreFullResponse } from './financial-health.service';

/** Cuántos gastos recortables se listan: los de mayor monto */
const MAX_CUTTABLE_EXPENSES = 10;

export type RecoveryPlanLevel = HealthScoreFullResponse['debtRatio']['level'];

export interface RecoveryPlanResponse {
  level: RecoveryPlanLevel;
  /** Alto riesgo o crítico: se muestra el plan */
  eligible: boolean;
  /** Solo crítico: permite pausar el ahorro (y, más adelante, usar el fondo de emergencia) */
  actionsEnabled: boolean;
  budgetId: string | null;
  /** El ahorro del presupuesto está pausado; la tarjeta se muestra aunque la carga ya no sea alta */
  savingsPaused: boolean;
  savingsPausedAt: Date | null;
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
    /** Ya retirado del fondo este mes en este presupuesto */
    withdrawnThisMonth: number;
    /** Lo máximo que se puede retirar ahora: 0 si no está habilitado o no hay faltante */
    maxWithdrawal: number;
    goals: { id: string; name: string; balance: number; maxWithdrawal: number }[];
  };
}

const EMPTY_FUND = {
  balance: 0,
  coverageMonths: null,
  shortfallMonths: null,
  withdrawnThisMonth: 0,
  maxWithdrawal: 0,
  goals: [],
};

export interface SavingsPauseResult {
  savingsPaused: boolean;
  savingsPausedAt: Date | null;
  /** Ahorros pendientes que quedaron omitidos al pausar */
  skippedSavings: number;
}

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
    private readonly dataSource: DataSource,
    private readonly goalWithdrawalService: GoalWithdrawalService,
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
    const budget = await this.findActiveBudget(userId);

    const base: RecoveryPlanResponse = {
      level,
      eligible,
      actionsEnabled: level === 'critical',
      budgetId: budget?.id ?? null,
      savingsPaused: Boolean(budget?.savingsPausedAt),
      savingsPausedAt: budget?.savingsPausedAt ?? null,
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
        budget?.id ?? null,
        survivalMinimum,
        roundMoney(debtRatio.monthlyIncome - survivalMinimum),
        level === 'critical',
      ),
    };
  }

  /**
   * Usa el fondo de emergencia para cubrir lo que falta del mínimo de supervivencia. Solo con la carga de deuda
   * crítica, solo en el presupuesto activo, solo si el ingreso no alcanza para el mínimo y hasta ese faltante
   * (descontando lo ya retirado este mes). El retiro lo registra el servicio de metas, de forma atómica.
   */
  async withdrawFromEmergencyFund(
    userId: string,
    params: { budgetId: string; goalId: string; amount: number; reason: string },
  ): Promise<EmergencyWithdrawalResult> {
    const plan = await this.getPlan(userId);

    if (!plan.actionsEnabled) {
      throw new ForbiddenException(
        'Usar el fondo de emergencia solo está disponible cuando la carga de deuda es crítica.',
      );
    }
    if (plan.budgetId !== params.budgetId) {
      throw new BadRequestException('Solo puedes usar el fondo para tu presupuesto activo.');
    }
    if (plan.incomeAfterMinimum >= 0) {
      throw new BadRequestException(
        'Tu ingreso ya cubre el mínimo de supervivencia: no hace falta usar el fondo de emergencia.',
      );
    }

    const result = await this.goalWithdrawalService.withdrawFromEmergencyGoal({
      userId,
      goalId: params.goalId,
      budgetId: params.budgetId,
      amount: params.amount,
      reason: params.reason.trim(),
      monthlyCap: -plan.incomeAfterMinimum,
    });
    await this.financialHealthService.invalidateCache(userId);
    return result;
  }

  /**
   * Pausa o reactiva el ahorro de un presupuesto. Pausar solo se permite con la carga de deuda crítica y
   * deja omitidos los ahorros pendientes; mientras dure, los ingresos nuevos generan el ahorro como omitido.
   * Reactivar es posible siempre y no restaura lo omitido. El porcentaje de ahorro del presupuesto no se toca.
   */
  async setSavingsPaused(
    userId: string,
    budgetId: string,
    paused: boolean,
  ): Promise<SavingsPauseResult> {
    const budget = await this.budgetRepository.findById(budgetId);
    // Lo ajeno responde igual que lo inexistente: no confirma que el identificador exista
    if (!budget || budget.ownerId !== userId) {
      throw new NotFoundException('Presupuesto no encontrado.');
    }
    if (budget.status !== 'ACTIVE') {
      throw new BadRequestException('El presupuesto no está activo.');
    }

    const alreadyPaused = Boolean(budget.savingsPausedAt);
    if (paused === alreadyPaused) {
      return {
        savingsPaused: paused,
        savingsPausedAt: budget.savingsPausedAt ?? null,
        skippedSavings: 0,
      };
    }

    if (!paused) {
      await this.dataSource.manager.update(
        BudgetEntity,
        { id: budgetId },
        { savingsPausedAt: null },
      );
      await this.financialHealthService.invalidateCache(userId);
      this.logger.info(this.context, `Ahorro reactivado en el presupuesto ${budgetId}`);
      return { savingsPaused: false, savingsPausedAt: null, skippedSavings: 0 };
    }

    const { debtRatio } = await this.financialHealthService.getOrCalculateScore(userId);
    if (debtRatio.level !== 'critical') {
      throw new ForbiddenException(
        'Pausar el ahorro solo está disponible cuando la carga de deuda es crítica.',
      );
    }

    const pausedAt = new Date();
    const skippedSavings = await this.dataSource.transaction(async (manager) => {
      await lockBudgetRow(manager, budgetId);
      await manager.update(BudgetEntity, { id: budgetId }, { savingsPausedAt: pausedAt });
      const result = await manager.update(
        PlannedSavingEntity,
        { budgetId, status: PlannedSavingStatus.PENDING },
        { status: PlannedSavingStatus.SKIPPED },
      );
      return result.affected ?? 0;
    });

    await this.financialHealthService.invalidateCache(userId);
    this.logger.info(
      this.context,
      `Ahorro pausado en el presupuesto ${budgetId}: ${skippedSavings} ahorros pendientes omitidos`,
    );
    return { savingsPaused: true, savingsPausedAt: pausedAt, skippedSavings };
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
    budgetId: string | null,
    survivalMinimum: number,
    incomeAfterMinimum: number,
    actionsEnabled: boolean,
  ): Promise<RecoveryPlanResponse['emergencyFund']> {
    const goals = (await this.goalsRepository.find(userId)).filter(
      (goal) => goal.reason === EMERGENCY_GOAL_REASON && goal.isActive && goal.id,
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

    // Lo que se puede retirar: solo con la carga crítica y hasta el faltante del mes, descontando lo ya retirado
    const withdrawnThisMonth = budgetId
      ? roundMoney(await this.transactionRepository.sumEmergencyWithdrawals(budgetId))
      : 0;
    const remainingShortfall =
      actionsEnabled && budgetId && incomeAfterMinimum < 0
        ? Math.max(0, roundMoney(-incomeAfterMinimum - withdrawnThisMonth))
        : 0;
    const goalsWithMax = withBalance.map((goal) => ({
      ...goal,
      maxWithdrawal: roundMoney(Math.max(0, Math.min(goal.balance, remainingShortfall))),
    }));

    const balance = roundMoney(withBalance.reduce((sum, g) => sum + g.balance, 0));
    return {
      balance,
      coverageMonths:
        survivalMinimum > 0 ? Math.round((balance / survivalMinimum) * 10) / 10 : null,
      shortfallMonths:
        incomeAfterMinimum < 0 ? Math.round((balance / -incomeAfterMinimum) * 10) / 10 : null,
      withdrawnThisMonth,
      maxWithdrawal: Math.max(0, ...goalsWithMax.map((goal) => goal.maxWithdrawal)),
      goals: goalsWithMax,
    };
  }
}
