import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { findUserMoneyStrategy } from '@/common/money/user-money.strategy';
import { LoggerProviderService } from '@/core/providers';
import { AccountRepository } from '@/modules/api/modules/accounts/domain/repositories/account.respository';
import { Budget } from '@/modules/api/modules/budgets/domain/budget';
import { assertBudgetEditableForUser } from '@/modules/api/modules/budgets/domain/budget-guards';
import { BudgetRepository } from '@/modules/api/modules/budgets/domain/repositories/budget.repository';
import { CategoryType } from '@/modules/api/modules/categories/domain/category';
import { CategoryRepository } from '@/modules/api/modules/categories/domain/repositories/category.repository';
import { PlannedIncomeEntity } from '@/modules/api/modules/incomes/infrstructure/database/entities/incomes-planned.entity';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';
import { UserRepository } from '@/modules/api/modules/users/domain/user.repository';

import { InterestFrequency } from '../../domain/goal-interest';
import { SavingAllocationRepository } from '../../domain/repositories/allocation.repository';
import { GoalHistoryRepository } from '../../domain/repositories/goal-history.repository';
import { GoalsRepository } from '../../domain/repositories/goals.repository';
import { PlannedSavingRepository } from '../../domain/repositories/planned.repository';
import {
  FulfillmentSummary,
  getSavingFulfillment,
  SavingFulfillment,
  summarizeFulfillment,
} from '../../domain/saving-fulfillment';
import { GoalStatus } from '../../domain/savings-goals';
import { PlannedSaving, PlannedSavingStatus } from '../../domain/savings-planned';
import { PlannedSavingEntity } from '../../infrastructure/database/entities/saving-planned.entity';
import { CreatePlannedSavingDto } from '../../infrastructure/dto/create-planned-saving.dto';
import { GoalInterestService } from './goal-interest.service';

const PLAN_COMPLETE_MESSAGE = 'Este plan ya está completo.';

@Injectable()
export class PlannedSavingService {
  private readonly context: string = PlannedSavingService.name;

  constructor(
    @Inject('PlannedSavingRepository')
    private readonly plannedSavingRepository: PlannedSavingRepository,
    @Inject('GoalsRepository') private readonly goalsRepository: GoalsRepository,
    @Inject('GoalHistoryRepository')
    private readonly goalHistoryRepository: GoalHistoryRepository,
    @Inject('BudgetRepository') private readonly budgetRepository: BudgetRepository,
    @Inject('CategoryRepository') private readonly categoryRepository: CategoryRepository,
    @Inject('AccountRepository') private readonly accountRepository: AccountRepository,
    @Inject('SavingAllocationRepository')
    private readonly allocationRepository: SavingAllocationRepository,
    @Inject('UserRepository') private readonly userRepository: UserRepository,
    private readonly goalInterestService: GoalInterestService,
    private readonly dataSource: DataSource,
    private readonly logger: LoggerProviderService,
  ) {}

  async findByBudget(budgetId: string, userId: string): Promise<PlannedSaving[]> {
    const budget = await this.budgetRepository.findById(budgetId);
    if (!budget || budget.ownerId !== userId) {
      throw new NotFoundException('Budget not found');
    }

    return await this.plannedSavingRepository.findByBudget(budgetId);
  }

  /**
   * Cumplimiento del ahorro separado de un presupuesto, calculado al consultar: cada plan sale
   * a_tiempo / tarde / pendiente / omitido y el resumen trae el % aportado dentro del mes.
   */
  async getFulfillment(
    budgetId: string,
    userId: string,
  ): Promise<{
    summary: FulfillmentSummary;
    savings: (PlannedSaving & { fulfillment: SavingFulfillment })[];
  }> {
    const budget = await this.budgetRepository.findById(budgetId);
    if (!budget || budget.ownerId !== userId) {
      throw new NotFoundException('Budget not found');
    }

    const timezone = (await this.userRepository.findTimezoneById(userId)) ?? undefined;
    const savings = await this.plannedSavingRepository.findByBudget(budgetId);

    return {
      summary: summarizeFulfillment(savings, budget, timezone),
      savings: savings.map((saving) => ({
        ...saving,
        fulfillment: getSavingFulfillment(saving, budget, timezone),
      })),
    };
  }

  async create(userId: string, dto: CreatePlannedSavingDto): Promise<PlannedSaving[]> {
    const budget = await this.budgetRepository.findById(dto.budgetId);
    if (!budget) throw new NotFoundException('Budget not found');
    if (budget.ownerId !== userId) throw new NotFoundException('Budget not found');
    await assertBudgetEditableForUser(this.userRepository, userId, budget);

    let savingDate = new Date();
    if (dto.plannedIncomeId) {
      const income = await this.dataSource
        .getRepository(PlannedIncomeEntity)
        .findOne({ where: { id: dto.plannedIncomeId, budgetId: dto.budgetId } });
      if (!income) throw new NotFoundException('Planned income not found in this budget');
      savingDate = income.date;
    }

    // Goal explicitly provided: create single saving linked to that goal
    if (dto.savingGoalId) {
      const goal = await this.goalsRepository.findByIdAndUser(dto.savingGoalId, userId);
      if (!goal) throw new NotFoundException('Saving goal not found');
      if (!goal.accountId) throw new BadRequestException('Goal has no account assigned');

      const saved = await this.plannedSavingRepository.save({
        amount: dto.amount,
        budgetId: dto.budgetId,
        plannedIncomeId: dto.plannedIncomeId,
        savingGoalId: dto.savingGoalId,
        accountId: goal.accountId,
        status: PlannedSavingStatus.PENDING,
        date: savingDate,
        isAutoGenerated: !dto.plannedIncomeId,
      });

      return [saved];
    }

    // No goal: distribute using budget allocations (same logic as markAsReceive)
    const allocations = await this.allocationRepository.find(dto.budgetId);
    const validAllocations = allocations.filter((a) => a.goal?.accountId);

    if (!validAllocations.length) {
      // No allocations configured: create single unlinked saving as fallback
      const saved = await this.plannedSavingRepository.save({
        amount: dto.amount,
        budgetId: dto.budgetId,
        plannedIncomeId: dto.plannedIncomeId,
        status: PlannedSavingStatus.PENDING,
        date: savingDate,
        isAutoGenerated: true,
      });
      return [saved];
    }

    const strategy = await findUserMoneyStrategy(this.dataSource, userId);
    // Solo las metas con cuenta reciben ahorro: se reparte la parte del monto que les corresponde
    const weights = validAllocations.map((a) => Number(a.percentage));
    const covered = weights.reduce((sum, w) => sum + w, 0);
    const amounts = strategy.allocate((dto.amount * covered) / 100, weights);

    const savingsToCreate = validAllocations.map((a, index) => ({
      amount: amounts[index],
      budgetId: dto.budgetId,
      plannedIncomeId: dto.plannedIncomeId,
      savingGoalId: a.goalId,
      accountId: a.goal!.accountId,
      status: PlannedSavingStatus.PENDING,
      date: savingDate,
      isAutoGenerated: true,
    }));

    return await this.plannedSavingRepository.saveMany(savingsToCreate);
  }

  async assignGoal(id: string, savingGoalId: string, userId: string): Promise<PlannedSaving> {
    const saving = await this.plannedSavingRepository.findById(id);
    if (!saving) throw new NotFoundException('Ahorro planificado no encontrado');
    if (saving.status !== PlannedSavingStatus.PENDING) {
      throw new BadRequestException('Solo se puede asignar una meta a ahorros pendientes');
    }

    const budget = await this.budgetRepository.findById(saving.budgetId);
    if (!budget || budget.ownerId !== userId) {
      throw new NotFoundException('Ahorro planificado no encontrado');
    }
    await assertBudgetEditableForUser(this.userRepository, userId, budget);

    const goal = await this.goalsRepository.findByIdAndUser(savingGoalId, userId);
    if (!goal) throw new NotFoundException('Meta de ahorro no encontrada');
    if (!goal.accountId) throw new BadRequestException('La meta no tiene cuenta asignada');

    const updated = await this.plannedSavingRepository.update(id, {
      savingGoalId,
      accountId: goal.accountId,
    });

    if (!updated) throw new NotFoundException('No se pudo actualizar el ahorro planificado');

    this.logger.info(this.context, `Meta ${savingGoalId} asignada al ahorro planificado ${id}`);
    return updated;
  }

  async markAsDone(
    id: string,
    userId: string,
  ): Promise<{
    savingPlanned: PlannedSaving;
    interestTransaction: TransactionEntity | null;
  }> {
    // Pre-fetch — reads, outside transaction
    const savingPlanned = await this.plannedSavingRepository.findById(id);
    if (!savingPlanned) throw new NotFoundException('Planned Savings not found');
    if (savingPlanned.status === PlannedSavingStatus.COMPLETED) {
      throw new BadRequestException('Este ahorro ya fue ejecutado');
    }

    const budget = await this.budgetRepository.findById(savingPlanned.budgetId);
    if (!budget) throw new NotFoundException('Budget not found');
    if (budget.ownerId !== userId) throw new NotFoundException('Planned Savings not found');
    await assertBudgetEditableForUser(this.userRepository, userId, budget);

    const { interestTransaction } = await this.registerContribution(savingPlanned, budget, {});

    const updated = await this.plannedSavingRepository.findById(id);
    return { savingPlanned: updated!, interestTransaction };
  }

  /**
   * Aporte tardío: completa el ahorro separado de un presupuesto ya cerrado. La transacción se registra en
   * el presupuesto ACTIVO del mes, con la fecha real, y no baja su Disponible (el dinero ya estaba separado
   * en el mes de origen). El plan pasa a COMPLETED con la fecha del aporte, sin reabrir el presupuesto
   * cerrado. Siempre es el plan entero: cada plan es la parte de una meta.
   */
  async contributeLate(
    id: string,
    userId: string,
  ): Promise<{ savingPlanned: PlannedSaving; interestTransaction: TransactionEntity | null }> {
    const savingPlanned = await this.plannedSavingRepository.findById(id);
    if (!savingPlanned) throw new NotFoundException('Planned Savings not found');

    const origin = await this.budgetRepository.findById(savingPlanned.budgetId);
    if (!origin || origin.ownerId !== userId)
      throw new NotFoundException('Planned Savings not found');

    if (savingPlanned.status === PlannedSavingStatus.COMPLETED) {
      throw new BadRequestException(PLAN_COMPLETE_MESSAGE);
    }
    if (savingPlanned.status !== PlannedSavingStatus.PENDING) {
      throw new BadRequestException('Este ahorro no tiene aportes pendientes.');
    }
    if (origin.status !== 'CLOSED') {
      throw new BadRequestException(
        'Este ahorro es de un mes abierto: aporta desde el presupuesto de ese mes.',
      );
    }

    const target = await this.budgetRepository.findDefaultActiveByOwnerId(userId);
    if (!target) {
      throw new BadRequestException(
        'No tienes un presupuesto activo este mes. Crea o activa uno para registrar el aporte.',
      );
    }
    await assertBudgetEditableForUser(this.userRepository, userId, target);

    const { interestTransaction } = await this.registerContribution(savingPlanned, target, {
      carriedFromBudgetId: origin.id as string,
      requirePending: true,
    });

    const updated = await this.plannedSavingRepository.findById(id);
    return { savingPlanned: updated!, interestTransaction };
  }

  /**
   * Registra el aporte de un ahorro planificado: marca el plan como completado, guarda la transacción de
   * ahorro en `txBudget` y abona el rendimiento de la meta si toca. Lo comparten «Marcar como hecho» y el
   * aporte tardío (`carriedFromBudgetId` + `requirePending`).
   */
  private async registerContribution(
    savingPlanned: PlannedSaving,
    txBudget: Budget,
    opts: { carriedFromBudgetId?: string; requirePending?: boolean },
  ): Promise<{ interestTransaction: TransactionEntity | null }> {
    const category = await this.categoryRepository.findByType(CategoryType.SAVINGS);
    if (!category) throw new NotFoundException('Categoría de ahorro no encontrada');

    const goal = savingPlanned.savingGoalId
      ? await this.goalsRepository.findById(savingPlanned.savingGoalId)
      : null;
    const primaryAccount = await this.accountRepository.findPrimaryByUserId(
      txBudget.ownerId as string,
    );

    // Rendimiento de la cuenta de la meta: se abona al completar el aporte si ya toca según la
    // frecuencia de la cuenta (mismo cálculo y mismo cierre idempotente que el cron)
    let annualRate = 0;
    let frequency: InterestFrequency = 'monthly';
    const today = new Date();

    if (goal) {
      const account = await this.accountRepository.findByIdAndUser(
        goal.accountId,
        goal.userId as string,
      );
      annualRate = Number(account?.interestRate ?? 0);
      frequency = account?.compoundingFrequency ?? 'monthly';
    }

    // Atomic section: saving update + savings tx + optional interest tx + date update
    const result = await this.dataSource.transaction(async (manager) => {
      // Aporte tardío: el cambio es condicional, así dos envíos a la vez no crean dos transacciones
      const marked = await manager.update(
        PlannedSavingEntity,
        opts.requirePending
          ? { id: savingPlanned.id, status: PlannedSavingStatus.PENDING }
          : { id: savingPlanned.id },
        {
          status: PlannedSavingStatus.COMPLETED,
          completedAt: today,
        },
      );
      if (opts.requirePending && !marked.affected) {
        throw new BadRequestException(PLAN_COMPLETE_MESSAGE);
      }

      await manager.save(TransactionEntity, {
        amount: savingPlanned.amount,
        type: 'savings' as const,
        source: goal?.name ?? 'Ahorro',
        userId: txBudget.ownerId,
        budgetId: txBudget.id as string,
        categoryId: category.id,
        carriedFromBudgetId: opts.carriedFromBudgetId,
        accountId: savingPlanned.accountId,
        fromAccountId: primaryAccount?.id,
        toAccountId: savingPlanned.accountId,
        transactionDate: today,
        savingGoalId: savingPlanned.savingGoalId ?? undefined,
        plannedSavingId: savingPlanned.id,
      });

      let interestTx: TransactionEntity | null = null;
      if (goal && annualRate > 0) {
        interestTx = await this.goalInterestService.accrue(manager, {
          goalId: goal.id as string,
          annualRatePct: annualRate,
          frequency,
          budgetId: txBudget.id as string,
          categoryId: category.id as string,
          today,
        });
      }

      return interestTx;
    });

    // Secondary: goal status SCHEDULED → IN_PROGRESS (non-critical)
    if (goal && goal.status === GoalStatus.SCHEDULED) {
      await this.goalsRepository.update(savingPlanned.savingGoalId!, goal.userId as string, {
        status: GoalStatus.IN_PROGRESS,
      });
      await this.goalHistoryRepository.add({
        goalId: savingPlanned.savingGoalId!,
        userId: goal.userId as string,
        field: 'status',
        oldValue: GoalStatus.SCHEDULED,
        newValue: GoalStatus.IN_PROGRESS,
      });
    }

    return { interestTransaction: result };
  }
}
