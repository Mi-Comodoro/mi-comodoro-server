import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { roundMoney } from '@/common/helpers/money.helpers';
import { LoggerProviderService } from '@/core/providers';
import {
  DEFAULT_BUDGET_TIMEZONE,
  isBudgetExpired,
} from '@/modules/api/modules/budgets/domain/budget-guards';
import { BudgetRepository } from '@/modules/api/modules/budgets/domain/repositories/budget.repository';
import { CategoryType } from '@/modules/api/modules/categories/domain/category';
import { CategoryRepository } from '@/modules/api/modules/categories/domain/repositories/category.repository';
import { formatBalance } from '@/modules/api/modules/transactions/domain/budget-balance';
import { EMERGENCY_WITHDRAWAL_SOURCE } from '@/modules/api/modules/transactions/domain/emergency-withdrawal';
import { TransactionRepository } from '@/modules/api/modules/transactions/domain/repositories/transaction.repository';
import { lockBudgetRow } from '@/modules/api/modules/transactions/infrastructure/budget-lock';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';
import { UserRepository } from '@/modules/api/modules/users/domain/user.repository';

import { EMERGENCY_GOAL_REASON } from '../../domain/goal-reasons';
import { GoalsRepository } from '../../domain/repositories/goals.repository';
import { PlannedSavingStatus } from '../../domain/savings-planned';
import { GoalHistoryEntity } from '../../infrastructure/database/entities/goal-history.entity';
import { PlannedSavingMapper } from '../../infrastructure/mapper/planned.mapper';

export interface EmergencyWithdrawalParams {
  userId: string;
  goalId: string;
  budgetId: string;
  amount: number;
  reason: string;
  /** Tope del mes: lo que falta para cubrir el mínimo de supervivencia. Lo calcula quien orquesta el plan */
  monthlyCap: number;
}

export interface EmergencyWithdrawalResult {
  withdrawn: number;
  /** Saldo de la meta después del retiro */
  balanceAfter: number;
  /** Lo que todavía se puede retirar este mes */
  remainingThisMonth: number;
}

/**
 * Retiro del fondo de emergencia (plan de recuperación, fase 3).
 *
 * Es un aporte negativo: la transacción de ahorro y el ahorro planificado completado llevan el importe con
 * signo menos, así el saldo de la meta, la base de los intereses y el Disponible del presupuesto cambian sin
 * tocar cada consumidor. Las reglas (solo metas de emergencia, tope por saldo y por faltante del mes, todo
 * atómico con el presupuesto y la meta bloqueados) viven aquí; si el nivel de deuda lo permite lo decide
 * quien llama.
 */
@Injectable()
export class GoalWithdrawalService {
  private readonly context = GoalWithdrawalService.name;

  constructor(
    private readonly logger: LoggerProviderService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject('GoalsRepository') private readonly goalsRepository: GoalsRepository,
    @Inject('BudgetRepository') private readonly budgetRepository: BudgetRepository,
    @Inject('CategoryRepository') private readonly categoryRepository: CategoryRepository,
    @Inject('TransactionRepository') private readonly transactionRepository: TransactionRepository,
    @Inject('UserRepository') private readonly userRepository: UserRepository,
  ) {}

  async withdrawFromEmergencyGoal(
    params: EmergencyWithdrawalParams,
  ): Promise<EmergencyWithdrawalResult> {
    const { userId, goalId, budgetId, reason } = params;
    const amount = roundMoney(params.amount);
    if (!(amount > 0)) {
      throw new BadRequestException('El monto a retirar debe ser mayor a cero.');
    }

    // Lo ajeno responde igual que lo inexistente: no confirma que el identificador exista
    const goal = await this.goalsRepository.findByIdAndUser(goalId, userId);
    if (!goal) throw new NotFoundException('Meta no encontrada.');
    if (goal.reason !== EMERGENCY_GOAL_REASON) {
      throw new BadRequestException('Solo se puede retirar de una meta de fondo de emergencia.');
    }
    if (!goal.isActive) {
      throw new BadRequestException('La meta de fondo de emergencia no está activa.');
    }

    const budget = await this.budgetRepository.findById(budgetId);
    if (!budget || budget.ownerId !== userId) {
      throw new NotFoundException('Presupuesto no encontrado.');
    }
    // Misma regla que assertBudgetEditable (ACTIVE y no vencido), conservando el mensaje de este flujo
    const timezone =
      (await this.userRepository.findTimezoneById(userId)) ?? DEFAULT_BUDGET_TIMEZONE;
    if (budget.status !== 'ACTIVE' || isBudgetExpired(budget, timezone)) {
      throw new BadRequestException('El presupuesto no está activo.');
    }

    const savingsCategory = await this.categoryRepository.findByType(CategoryType.SAVINGS);
    if (!savingsCategory) throw new NotFoundException('Savings category not found');

    const result = await this.dataSource.transaction(async (manager) => {
      // Primero el presupuesto y luego la meta, siempre en este orden: dos retiros simultáneos se turnan
      await lockBudgetRow(manager, budgetId);
      await manager.query('SELECT id FROM saving_goals WHERE id = $1 FOR NO KEY UPDATE', [goalId]);

      const summary = await this.transactionRepository.getGoalSummary(
        goalId,
        userId,
        goal.accountId,
        goal.name,
        manager,
      );
      const balance = roundMoney(Number(summary.totalSavings) + Number(summary.totalInterest));
      const alreadyWithdrawn = await this.transactionRepository.sumEmergencyWithdrawals(
        budgetId,
        manager,
      );
      const remainingBefore = Math.max(0, roundMoney(params.monthlyCap - alreadyWithdrawn));

      if (amount > balance) {
        throw new BadRequestException(
          `El fondo de emergencia solo tiene ${formatBalance(Math.max(balance, 0))}.`,
        );
      }
      if (amount > remainingBefore) {
        throw new BadRequestException(
          remainingBefore > 0
            ? `Solo puedes retirar hasta ${formatBalance(remainingBefore)} este mes: es lo que falta para cubrir tu mínimo de supervivencia.`
            : 'Ya retiraste este mes todo lo que falta para cubrir tu mínimo de supervivencia.',
        );
      }

      const now = new Date();
      await manager.save(
        PlannedSavingMapper.toEntity({
          savingGoalId: goalId,
          budgetId,
          accountId: goal.accountId,
          amount: -amount,
          date: now,
          status: PlannedSavingStatus.COMPLETED,
          completedAt: now,
          isAutoGenerated: false,
        }),
      );
      await manager.save(TransactionEntity, {
        type: 'savings' as const,
        amount: -amount,
        source: `${EMERGENCY_WITHDRAWAL_SOURCE}: ${goal.name}`,
        description: reason,
        userId,
        budgetId,
        categoryId: savingsCategory.id,
        accountId: goal.accountId ?? undefined,
        fromAccountId: goal.accountId ?? undefined,
        transactionDate: now,
        savingGoalId: goalId,
      });

      const balanceAfter = roundMoney(balance - amount);
      await manager.save(GoalHistoryEntity, {
        goalId,
        userId,
        field: 'retiro del fondo de emergencia',
        oldValue: String(balance),
        newValue: String(balanceAfter),
      });

      return {
        withdrawn: amount,
        balanceAfter,
        remainingThisMonth: roundMoney(remainingBefore - amount),
      };
    });

    // Solo identificadores y montos: ningún dato personal en el registro
    this.logger.info(
      this.context,
      `Retiro del fondo de emergencia: meta ${goalId}, presupuesto ${budgetId}, monto ${amount}`,
    );
    return result;
  }
}
