import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { roundMoney } from '@/common/helpers/money.helpers';
import { LoggerProviderService } from '@/core/providers';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';

import {
  calculateInterest,
  InterestFrequency,
  MIN_INTEREST_AMOUNT,
  resolveDueInterestPeriod,
  toCalendarDay,
} from '../../domain/goal-interest';
import { SavingGoalEntity } from '../../infrastructure/database/entities/saving-goals.entity';

export interface AccrueGoalInterestInput {
  goalId: string;
  annualRatePct: number;
  frequency: InterestFrequency;
  budgetId: string;
  categoryId: string;
  /** Día de la corrida (fecha del movimiento) */
  today: Date;
}

/**
 * Abona el rendimiento de una meta cuando toca según la frecuencia de su cuenta. Lo comparten el
 * cron diario y el cierre de un aporte: ambos usan el mismo cálculo, el mismo monto mínimo y el
 * mismo cierre idempotente (bloqueo de la fila de la meta y `lastInterestDate` como marca).
 */
@Injectable()
export class GoalInterestService {
  private readonly context = GoalInterestService.name;

  constructor(private readonly logger: LoggerProviderService) {}

  async accrue(
    manager: EntityManager,
    input: AccrueGoalInterestInput,
  ): Promise<TransactionEntity | null> {
    if (input.annualRatePct <= 0) return null;

    // Con la fila bloqueada, dos corridas simultáneas no abonan el mismo período dos veces
    const goal = await manager.findOne(SavingGoalEntity, {
      where: { id: input.goalId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!goal) return null;

    const lastAccrual = goal.lastInterestDate ?? goal.createdAt ?? input.today;
    const due = resolveDueInterestPeriod(input.frequency, lastAccrual, input.today);
    if (!due) return null;

    const balance = await this.balanceAt(manager, goal.id, lastAccrual);
    if (balance <= 0) {
      // Sin saldo al inicio del período no hay nada que abonar: el período se da por cerrado
      await manager.update(
        SavingGoalEntity,
        { id: goal.id },
        { lastInterestDate: due.accruedThrough },
      );
      return null;
    }

    const amount = calculateInterest(balance, input.annualRatePct, due.yearFraction, roundMoney);
    // Muy poco para registrarlo: no se cierra el período y se acumula para el siguiente abono
    if (amount < MIN_INTEREST_AMOUNT) return null;

    const interestTx = await manager.save(TransactionEntity, {
      amount,
      type: 'interest' as const,
      source: `Interés: ${goal.name}`,
      userId: goal.userId,
      budgetId: input.budgetId,
      categoryId: input.categoryId,
      accountId: goal.accountId ?? undefined,
      toAccountId: goal.accountId ?? undefined,
      transactionDate: input.today,
      savingGoalId: goal.id,
    });
    await manager.update(
      SavingGoalEntity,
      { id: goal.id },
      { lastInterestDate: due.accruedThrough },
    );

    this.logger.info(
      this.context,
      `Rendimiento de ${amount} abonado a la meta ${goal.id} (${input.frequency})`,
    );
    return interestTx;
  }

  /**
   * Saldo de la meta al cierre del último abono: aportes completados hasta ese día más los
   * rendimientos ya registrados. Un aporte empieza a rendir desde el período siguiente.
   */
  private async balanceAt(
    manager: EntityManager,
    goalId: string,
    lastAccrual: Date | string,
  ): Promise<number> {
    const { year, month, day } = toCalendarDay(lastAccrual);
    const anchor = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const [contributions] = await manager.query<{ total: string }[]>(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM planned_savings
       WHERE saving_goal_id = $1
         AND status = 'completed'
         AND COALESCE(completed_at::date, date::date) <= $2::date`,
      [goalId, anchor],
    );
    const [interest] = await manager.query<{ total: string }[]>(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM transactions
       WHERE saving_goal_id = $1 AND type = 'interest' AND nulled_at IS NULL`,
      [goalId],
    );
    return Number(contributions?.total ?? 0) + Number(interest?.total ?? 0);
  }
}
