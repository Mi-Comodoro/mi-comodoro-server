import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { parseDateOnly } from '@/common/helpers/date.helpers';
import { LoggerProviderService } from '@/core/providers';
import { AccountRepository } from '@/modules/api/modules/accounts/domain/repositories/account.respository';
import { assertBudgetEditableForUser } from '@/modules/api/modules/budgets/domain/budget-guards';
import { BudgetRepository } from '@/modules/api/modules/budgets/domain/repositories/budget.repository';
import { CategoryType } from '@/modules/api/modules/categories/domain/category';
import { CategoryRepository } from '@/modules/api/modules/categories/domain/repositories/category.repository';
import { FinancesRepository } from '@/modules/api/modules/finances/domain/repositories/finances.repository';
import { assertSufficientBalance } from '@/modules/api/modules/transactions/domain/budget-balance';
import { TransactionRepository } from '@/modules/api/modules/transactions/domain/repositories/transaction.repository';
import { GoalSummary } from '@/modules/api/modules/transactions/domain/repositories/transaction.repository';
import { lockBudgetRow } from '@/modules/api/modules/transactions/infrastructure/budget-lock';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';
import { UserRepository } from '@/modules/api/modules/users/domain/user.repository';

import { GoalHistory } from '../../domain/goal-history';
import { GoalHistoryRepository } from '../../domain/repositories/goal-history.repository';
import { GoalsRepository } from '../../domain/repositories/goals.repository';
import { PlannedSavingRepository } from '../../domain/repositories/planned.repository';
import { GoalStatus, SavingGoal } from '../../domain/savings-goals';
import { PlannedSaving, PlannedSavingStatus } from '../../domain/savings-planned';
import { GoalHistoryEntity } from '../../infrastructure/database/entities/goal-history.entity';
import { SavingGoalEntity } from '../../infrastructure/database/entities/saving-goals.entity';
import { PlannedSavingEntity } from '../../infrastructure/database/entities/saving-planned.entity';
import { CreateContributionDto } from '../../infrastructure/dto/create-contribution.dto';
import { UpdateGoalDto } from '../../infrastructure/dto/update-goal.dto';
import { UpdateGoalStatusDto } from '../../infrastructure/dto/update-goal-status.dto';
import { PlannedSavingMapper } from '../../infrastructure/mapper/planned.mapper';

@Injectable()
export class GoalsService {
  private readonly context: string = GoalsService.name;
  constructor(
    @Inject('GoalsRepository') private goalsRepository: GoalsRepository,
    @Inject('GoalHistoryRepository') private historyRepository: GoalHistoryRepository,
    @Inject('PlannedSavingRepository') private plannedSavingRepository: PlannedSavingRepository,
    @Inject('AccountRepository') private accountRepository: AccountRepository,
    @Inject('BudgetRepository') private budgetRepository: BudgetRepository,
    @Inject('FinancesRepository') private financesRepository: FinancesRepository,
    @Inject('TransactionRepository') private transactionRepository: TransactionRepository,
    @Inject('CategoryRepository') private categoryRepository: CategoryRepository,
    @Inject('UserRepository') private readonly userRepository: UserRepository,
    private readonly logger: LoggerProviderService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}
  async create(data: SavingGoal): Promise<SavingGoal> {
    this.logger.info(this.context, 'Creating saving goals');
    if (data.accountId) {
      const account =
        data.userId && (await this.accountRepository.findByIdAndUser(data.accountId, data.userId));
      if (!account) {
        throw new BadRequestException(`Account ${data.accountId} not found or not yours`);
      }
    }
    return await this.goalsRepository.create(data);
  }

  async find(userId: string): Promise<(SavingGoal & { totalSaved: number })[]> {
    this.logger.info(this.context, `getting saving goals by userId: ${userId}`);
    const goals = await this.goalsRepository.find(userId);
    if (!goals.length) return [];

    const goalIds = goals.map((g) => g.id!).filter(Boolean);
    const totals = await this.plannedSavingRepository.sumCompletedByGoalIds(goalIds);
    const totalsMap = new Map(totals.map((t) => [t.goalId, t.total]));

    return goals.map((g) => ({ ...g, totalSaved: totalsMap.get(g.id!) ?? 0 }));
  }

  async findById(id: string, userId: string) {
    this.logger.info(this.context, `getting saving goal by id: ${id}`);
    const goal = await this.goalsRepository.findByIdAndUser(id, userId);
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }

    const plannedSavings = await this.plannedSavingRepository.findByGoalId(id);

    return { ...goal, plannedSavings };
  }

  async update(id: string, userId: string, dto: UpdateGoalDto): Promise<SavingGoal> {
    this.logger.info(this.context, `updating saving goal ${id} for user ${userId}`);

    const existing = await this.goalsRepository.findByIdAndUser(id, userId);
    if (!existing) {
      throw new NotFoundException(`Goal ${id} not found`);
    }

    // Si cambia accountId, validar que la cuenta existe y es del usuario
    if (dto.accountId && dto.accountId !== existing.accountId) {
      const accounts = await this.accountRepository.get(userId);
      const accountExists = accounts.some((acc) => acc.id === dto.accountId);
      if (!accountExists) {
        throw new BadRequestException(`Account ${dto.accountId} not found or not yours`);
      }
    }

    // Mapear DTO a Partial<SavingGoal> convirtiendo null a undefined
    const updateData: Partial<SavingGoal> = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.reason !== undefined) updateData.reason = dto.reason;
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;
    if (dto.accountId !== undefined) updateData.accountId = dto.accountId;
    if (dto.status !== undefined) updateData.status = dto.status;
    if (dto.targetAmount !== undefined) {
      updateData.targetAmount = dto.targetAmount === null ? undefined : dto.targetAmount;
    }
    if (dto.targetDate !== undefined) {
      updateData.targetDate = dto.targetDate === null ? undefined : dto.targetDate;
    }

    // Registrar cambios en el historial
    await this.trackChanges(id, userId, existing, updateData);

    const updated = await this.goalsRepository.update(id, userId, updateData);
    if (!updated) {
      throw new NotFoundException(`Failed to update goal ${id}`);
    }

    return updated;
  }

  async deleteGoal(id: string, userId: string): Promise<{ success: boolean }> {
    this.logger.info(this.context, `deleting saving goal ${id} for user ${userId}`);

    const goal = await this.goalsRepository.findById(id);
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    if (goal.userId !== userId) {
      throw new UnauthorizedException();
    }

    await this.goalsRepository.delete(id);
    return { success: true };
  }

  async updateStatus(id: string, userId: string, dto: UpdateGoalStatusDto): Promise<SavingGoal> {
    this.logger.info(
      this.context,
      `updating status of saving goal ${id} for user ${userId} to ${dto.status}`,
    );

    const existing = await this.goalsRepository.findByIdAndUser(id, userId);
    if (!existing) {
      throw new NotFoundException(`Goal ${id} not found`);
    }

    // Validar transiciones de estado
    const validTransitions: Record<GoalStatus, GoalStatus[]> = {
      [GoalStatus.SCHEDULED]: [GoalStatus.IN_PROGRESS, GoalStatus.PAUSED],
      [GoalStatus.IN_PROGRESS]: [GoalStatus.COMPLETED, GoalStatus.PAUSED],
      [GoalStatus.PAUSED]: [GoalStatus.IN_PROGRESS, GoalStatus.SCHEDULED],
      [GoalStatus.COMPLETED]: [],
    };

    const currentStatus = existing.status ?? GoalStatus.SCHEDULED;
    const allowedStatuses = validTransitions[currentStatus];
    if (!allowedStatuses.includes(dto.status)) {
      throw new BadRequestException(
        `Invalid status transition from ${currentStatus} to ${dto.status}`,
      );
    }

    // Registrar cambio de estado en el historial
    await this.trackChanges(id, userId, existing, { status: dto.status });

    const updated = await this.goalsRepository.update(id, userId, { status: dto.status });
    if (!updated) {
      throw new NotFoundException(`Failed to update goal ${id}`);
    }

    return updated;
  }

  async getHistory(goalId: string, userId: string): Promise<GoalHistory[]> {
    this.logger.info(this.context, `getting history for goal ${goalId}`);

    // Verificar que el goal pertenece al usuario
    const goal = await this.goalsRepository.findById(goalId);
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    if (goal.userId !== userId) {
      throw new UnauthorizedException();
    }

    return await this.historyRepository.findByGoalId(goalId);
  }

  async createContribution(
    goalId: string,
    userId: string,
    dto: CreateContributionDto,
  ): Promise<PlannedSaving> {
    this.logger.info(this.context, `creating contribution for goal ${goalId}`);

    // 1. Validar que el goal existe y pertenece al usuario
    const goal = await this.goalsRepository.findByIdAndUser(goalId, userId);
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }

    // 2. El aporte sale del Disponible del presupuesto. La cuenta de origen es la indicada o,
    //    si el cliente no la envía, la cuenta de la propia meta; debe ser del usuario.
    //    El dinero inesperado entra como un ingreso normal y luego se aporta desde el Disponible.
    const originAccountId = dto.accountId ?? goal.accountId ?? undefined;
    if (!originAccountId) {
      throw new BadRequestException('accountId is required for contributions');
    }
    const accounts = await this.accountRepository.get(userId);
    const accountExists = accounts.some((acc) => acc.id === originAccountId);
    if (!accountExists) {
      throw new BadRequestException(`Account ${originAccountId} not found or not yours`);
    }

    // 3. Obtener el budget activo del mes/año actual
    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id) {
      throw new NotFoundException('Finances not found for user');
    }

    const MONTH_NAMES = [
      'Enero',
      'Febrero',
      'Marzo',
      'Abril',
      'Mayo',
      'Junio',
      'Julio',
      'Agosto',
      'Septiembre',
      'Octubre',
      'Noviembre',
      'Diciembre',
    ];
    // El presupuesto es el del mes de la fecha del aporte (YYYY-MM-DD), no el del mes en curso
    const [budgetYear, budgetMonthNumber] = dto.date.slice(0, 10).split('-').map(Number);
    const budgetMonth = MONTH_NAMES[budgetMonthNumber - 1];

    const budget = await this.budgetRepository.findByFinancesIdAndMonth(
      finances.id,
      budgetMonth,
      budgetYear,
    );
    if (!budget) {
      throw new NotFoundException(`No budget found for ${budgetMonth}/${budgetYear}`);
    }
    await assertBudgetEditableForUser(this.userRepository, userId, budget);

    // La categoría se resuelve antes de bloquear nada: sin ella el aporte no restaría del Disponible
    const savingsCategory = await this.categoryRepository.findByType(CategoryType.SAVINGS);
    if (!savingsCategory) {
      throw new NotFoundException('Savings category not found');
    }

    const budgetId = budget.id as string;

    // 4. Todo el aporte es atómico: o se guardan juntos la transacción de ahorro, el plan y la
    //    meta, o no se guarda nada. Se bloquea la fila del presupuesto para que dos aportes
    //    simultáneos no lean el mismo saldo (el segundo espera y ve el saldo ya descontado).
    return await this.dataSource.transaction(async (manager) => {
      await lockBudgetRow(manager, budgetId);

      // 4.1 Ahorro planificado pendiente más antiguo de esta meta en el mes:
      //     - si el aporte lo cubre (monto >= plan), ese plan se completa (no se duplica el ahorro)
      //     - si es parcial, se crea la fila completada y el plan queda pendiente solo por el resto,
      //       así el objetivo del mes no se infla
      const [pendingPlan] = await manager.find(PlannedSavingEntity, {
        where: { budgetId, savingGoalId: goalId, status: PlannedSavingStatus.PENDING },
        order: { date: 'ASC' },
        take: 1,
      });
      const pendingPlanAmount = Number(pendingPlan?.amount ?? 0);

      // 4.2 El aporte no puede superar el saldo disponible del presupuesto. La parte que cubre el
      //     plan pendiente ya está separada (fuera del Disponible): solo el exceso debe caber.
      //     Los intereses (tipo 'interest') no suman ni restan al saldo.
      const totals = await this.transactionRepository.getBudgetTotals(budgetId, manager);
      assertSufficientBalance(totals, dto.amount, Math.min(dto.amount, pendingPlanAmount));

      const coveredPlan = pendingPlan && dto.amount >= pendingPlanAmount ? pendingPlan : undefined;
      const partialPlan = pendingPlan && !coveredPlan ? pendingPlan : undefined;

      // 4.3 Completar el plan cubierto (queda con lo realmente aportado: los avances de las metas
      //     suman los planes completados) o crear el PlannedSaving con status COMPLETED
      const savedPlan = await manager.save(
        PlannedSavingMapper.toEntity({
          id: coveredPlan?.id,
          savingGoalId: goalId,
          budgetId,
          accountId: originAccountId,
          amount: dto.amount,
          date: parseDateOnly(dto.date),
          status: PlannedSavingStatus.COMPLETED,
          completedAt: new Date(),
        }),
      );

      if (partialPlan) {
        const remaining = Math.round((pendingPlanAmount - dto.amount) * 100) / 100;
        await manager.update(PlannedSavingEntity, partialPlan.id, { amount: remaining });
      }

      // 4.4 Transacción de ahorro: es la que descuenta el aporte del Disponible
      await manager.save(TransactionEntity, {
        type: 'savings' as const,
        amount: dto.amount,
        source: goal.name,
        userId,
        budgetId,
        categoryId: savingsCategory.id,
        accountId: goal.accountId ?? undefined,
        toAccountId: goal.accountId ?? undefined,
        transactionDate: parseDateOnly(dto.date),
        savingGoalId: goalId,
      });

      // 4.5 El primer aporte activa la meta: SCHEDULED → IN_PROGRESS
      if (goal.status === GoalStatus.SCHEDULED) {
        await manager.update(
          SavingGoalEntity,
          { id: goalId, userId },
          { status: GoalStatus.IN_PROGRESS },
        );
        await manager.save(GoalHistoryEntity, {
          goalId,
          userId,
          field: 'status',
          oldValue: GoalStatus.SCHEDULED,
          newValue: GoalStatus.IN_PROGRESS,
        });
      }

      return PlannedSavingMapper.toDomain(savedPlan);
    });
  }

  async registerGoalInterest(
    goalId: string,
    userId: string,
    amount: number,
    date: string,
  ): Promise<void> {
    this.logger.info(this.context, `registering interest for goal ${goalId}`);

    const goal = await this.goalsRepository.findByIdAndUser(goalId, userId);
    if (!goal) throw new NotFoundException('Goal not found');

    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id) throw new NotFoundException('Finances not found for user');

    const MONTH_NAMES = [
      'Enero',
      'Febrero',
      'Marzo',
      'Abril',
      'Mayo',
      'Junio',
      'Julio',
      'Agosto',
      'Septiembre',
      'Octubre',
      'Noviembre',
      'Diciembre',
    ];
    const now = new Date();
    const budget = await this.budgetRepository.findByFinancesIdAndMonth(
      finances.id,
      MONTH_NAMES[now.getMonth()],
      now.getFullYear(),
    );
    if (!budget) throw new NotFoundException('No budget found for current month');

    const category = await this.categoryRepository.findByType(CategoryType.SAVINGS);
    if (!category) throw new NotFoundException('Savings category not found');

    await this.transactionRepository.save({
      type: 'interest' as const,
      amount,
      source: `Interés - ${goal.name}`,
      userId,
      budgetId: budget.id,
      categoryId: category.id,
      accountId: goal.accountId ?? undefined,
      transactionDate: parseDateOnly(date),
      savingGoalId: goalId,
    });

    await this.goalsRepository.update(goalId, userId, { lastInterestDate: new Date() });
  }

  async getGoalContributions(goalId: string, userId: string) {
    this.logger.info(this.context, `getting contributions for goal ${goalId}`);

    const goal = await this.goalsRepository.findById(goalId);
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    if (goal.userId !== userId) {
      throw new UnauthorizedException();
    }

    return await this.transactionRepository.findByGoalId(goalId);
  }

  async getGoalSummary(goalId: string, userId: string): Promise<GoalSummary> {
    this.logger.info(this.context, `getting summary for goal ${goalId}`);

    const goal = await this.goalsRepository.findById(goalId);
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    if (goal.userId !== userId) {
      throw new UnauthorizedException();
    }

    return await this.transactionRepository.getGoalSummary(
      goalId,
      userId,
      goal.accountId,
      goal.name,
    );
  }

  private async trackChanges(
    goalId: string,
    userId: string,
    current: SavingGoal,
    updates: Partial<SavingGoal>,
  ): Promise<void> {
    const fieldsToTrack: (keyof SavingGoal)[] = [
      'name',
      'reason',
      'targetAmount',
      'targetDate',
      'isActive',
      'status',
    ];

    for (const field of fieldsToTrack) {
      if (updates[field] === undefined) continue;

      const oldVal = String(current[field] ?? '');
      const newVal = String(updates[field] ?? '');

      if (oldVal !== newVal) {
        await this.historyRepository.add({
          goalId,
          userId,
          field,
          oldValue: oldVal || null,
          newValue: newVal,
        });
      }
    }
  }
}
