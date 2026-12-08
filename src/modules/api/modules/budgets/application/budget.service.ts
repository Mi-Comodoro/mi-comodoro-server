import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { toZonedTime } from 'date-fns-tz';
import { DataSource, EntityManager, IsNull } from 'typeorm';

import { roundMoney } from '@/common/helpers/money.helpers';
import { SystemConfigService } from '@/core/modules/system-config/system-config.service';
import { LoggerProviderService } from '@/core/providers';
import { CategoryType } from '@/modules/api/modules/categories/domain/category';
import { CategoryEntity } from '@/modules/api/modules/categories/infrastructure/database/category.entity';
import { GoalsRepository } from '@/modules/api/modules/savings/domain/repositories/goals.repository';
import { PlannedSavingStatus } from '@/modules/api/modules/savings/domain/savings-planned';
import { PlannedSavingEntity } from '@/modules/api/modules/savings/infrastructure/database/entities/saving-planned.entity';
import {
  BudgetCarry,
  getBudgetCarry,
} from '@/modules/api/modules/transactions/infrastructure/budget-carry';
import { lockBudgetRow } from '@/modules/api/modules/transactions/infrastructure/budget-lock';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';
import { UserRepository } from '@/modules/api/modules/users/domain/user.repository';

import { AccountRepository } from '../../accounts/domain/repositories/account.respository';
import { PlannedExpenseStatus } from '../../expenses/domain/expenses';
import { PlannedExpenseRepository } from '../../expenses/domain/repositories/expense-planned.repository';
import { FinancesRepository } from '../../finances/domain/repositories/finances.repository';
import { PlannedIncomeRepository } from '../../incomes/domain/repositories/incomes-planned.repository';
import { SavingAllocationRepository } from '../../savings/domain/repositories/allocation.repository';
import { Budget, BudgetStatus, CustomBucketItem } from '../domain/budget';
import {
  BUDGET_MONTH_NAMES,
  budgetMonthNumber,
  DEFAULT_BUDGET_TIMEZONE,
  isBudgetExpired,
} from '../domain/budget-guards';
import {
  BudgetHistoricalSummary,
  BudgetRepository,
} from '../domain/repositories/budget.repository';
import { CloseBudgetDto } from '../infrastructure/dto/close-budget.dto';
import { TransferBalanceDto } from '../infrastructure/dto/transfer-balance.dto';

type CreateBudgetInput = {
  userId: string;
  month: string | number;
  year: string | number;
  mode: 'empty' | 'clone';
  sourceBudgetId?: string;
  name?: string;
  /** Solo mode=empty; si faltan, BALANCED con 50/30 y el ahorro por defecto. */
  strategy?: 'BALANCED' | 'CUSTOM';
  needsLimit?: number;
  wantsLimit?: number;
  savingsLimit?: number;
  customBuckets?: CustomBucketItem[];
  /** Al duplicar a petición de la persona: el destino solo puede ser el mes siguiente al del origen. */
  requireNextMonth?: boolean;
};

@Injectable()
export class BudgetService {
  private readonly context: string = BudgetService.name;
  private readonly monthNames = BUDGET_MONTH_NAMES;

  constructor(
    private readonly logger: LoggerProviderService,
    @Inject('BudgetRepository') private readonly budgetRepository: BudgetRepository,
    @Inject('FinancesRepository') private readonly financesRepository: FinancesRepository,
    @Inject('PlannedIncomeRepository')
    private readonly plannedIncomeRepository: PlannedIncomeRepository,
    @Inject('SavingAllocationRepository')
    private readonly allocationRepository: SavingAllocationRepository,
    @Inject('PlannedExpenseRepository')
    private readonly plannedExpenseRepository: PlannedExpenseRepository,
    @Inject('GoalsRepository') private readonly goalsRepository: GoalsRepository,
    @Inject('AccountRepository') private readonly accountRepository: AccountRepository,
    @Inject('UserRepository') private readonly userRepository: UserRepository,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly systemConfigService: SystemConfigService,
  ) {}

  async createMonthlyBudget(input: CreateBudgetInput): Promise<Budget> {
    const currentDate = new Date();
    const month = this.resolveMonth(String(input.month), currentDate);
    const year = this.resolveYear(input.year, currentDate);
    const finances = await this.financesRepository.findByUserId(input.userId);

    if (!finances?.id) {
      throw new NotFoundException('Finances not found for user');
    }

    const duplicate = await this.budgetRepository.findByFinancesIdAndMonth(
      finances.id,
      month,
      year,
    );
    if (duplicate) {
      throw new ConflictException('Budget already exists for the selected month and year');
    }

    const overrides = this.resolveEmptyBudgetOverrides(input);

    const sourceBudget =
      input.mode === 'clone'
        ? await this.resolveSourceBudget(finances.id, month, year, input.sourceBudgetId)
        : null;

    if (input.requireNextMonth && sourceBudget) {
      this.assertNextMonthOf(sourceBudget, month, year);
    }

    const budgetToCreate = sourceBudget
      ? this.buildBudgetFromSource(sourceBudget, input.userId, finances.id, month, year, input.name)
      : await this.buildEmptyBudget(input.userId, finances.id, month, year, input.name, overrides);

    // La moneda es la del perfil de la persona, también al clonar un presupuesto anterior
    const createdBudget = await this.budgetRepository.save({
      ...budgetToCreate,
      currency: finances.currency,
    });

    if (sourceBudget) {
      await this.cloneMonthlyConfiguration(
        sourceBudget.id as string,
        createdBudget.id as string,
        month,
        year,
      );
    } else {
      await this.seedPlannedIncomesFromSources(createdBudget, input.userId, month, year);
    }

    return createdBudget;
  }

  /**
   * Un presupuesto vacío nace con los ingresos esperados de las fuentes activas que el usuario
   * definió en el onboarding. Si no hay fuentes queda sin ingresos; un fallo no impide crearlo.
   */
  private async seedPlannedIncomesFromSources(
    budget: Budget,
    userId: string,
    month: string,
    year: number,
  ): Promise<void> {
    const monthIndex = this.monthNames.findIndex(
      (name) => name.toLowerCase() === month.toLowerCase(),
    );
    try {
      await this.plannedIncomeRepository.generateFromActiveSources(
        budget.id as string,
        userId,
        year,
        monthIndex,
        budget.currency,
      );
    } catch (err) {
      this.logger.error(
        this.context,
        `No se pudieron generar los ingresos esperados del presupuesto ${budget.id}: ${(err as Error).message}`,
      );
    }
  }

  async getCurrentBudgetByFinancesId(
    financesId: string,
    month?: string,
    year?: string | number,
    userId?: string,
  ): Promise<Budget | null> {
    if (userId) {
      await this.assertFinancesOwner(financesId, userId);
    }

    const currentDate = new Date();
    const resolvedMonth = this.resolveMonth(month, currentDate);
    const resolvedYear = this.resolveYear(year, currentDate);

    this.logger.info(
      this.context,
      `Getting current budget for financesId: ${financesId}, month: ${resolvedMonth}, year: ${resolvedYear}`,
    );

    return await this.budgetRepository.findByFinancesIdAndMonth(
      financesId,
      resolvedMonth,
      resolvedYear,
    );
  }

  async getAllBudgetsByFinancesId(
    financesId: string,
    year?: number,
    userId?: string,
  ): Promise<Budget[]> {
    if (userId) {
      await this.assertFinancesOwner(financesId, userId);
    }

    this.logger.info(
      this.context,
      `Getting all budgets for financesId: ${financesId}${year ? `, year: ${year}` : ''}`,
    );
    return await this.budgetRepository.findAllByFinancesId(financesId, year);
  }

  async getAllBudgetsByUserId(userId: string, year?: number): Promise<Budget[]> {
    this.logger.info(
      this.context,
      `Getting all budgets for userId: ${userId}${year ? `, year: ${year}` : ''}`,
    );

    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id) {
      throw new NotFoundException('Finances not found for user');
    }

    return await this.budgetRepository.findAllByFinancesId(finances.id, year);
  }

  async getHistoricalSummary(
    userId: string,
    year?: number,
  ): Promise<
    Array<
      BudgetHistoricalSummary & {
        status: BudgetStatus;
        savingsRate: number;
      }
    >
  > {
    const resolvedYear = year ?? new Date().getFullYear();

    this.logger.info(
      this.context,
      `Getting historical summary for userId: ${userId}, year: ${resolvedYear}`,
    );

    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id) {
      throw new NotFoundException('Finances not found for user');
    }

    const summary = await this.budgetRepository.findHistoricalSummaryByFinancesId(
      finances.id,
      resolvedYear,
    );

    return summary.map((item) => ({
      ...item,
      status: item.status as BudgetStatus,
      savingsRate:
        item.receivedIncome > 0 ? roundMoney((item.totalSavings / item.receivedIncome) * 100) : 0,
    }));
  }
  async getBudgetById(budgetId: string, userId?: string): Promise<Budget> {
    this.logger.info(this.context, `Getting budget by ID: ${budgetId}`);
    return userId
      ? await this.assertBudgetOwner(budgetId, userId)
      : await this.getBudgetOrThrow(budgetId);
  }

  async updateBudget(
    budgetId: string,
    data: Partial<Pick<Budget, 'name' | 'strategy' | 'needsLimit' | 'wantsLimit' | 'savingsLimit'>>,
    userId?: string,
  ): Promise<Budget> {
    this.logger.info(this.context, `Updating budget ${budgetId}`);
    if (userId) {
      await this.assertBudgetOwner(budgetId, userId);
    }
    const updated = await this.budgetRepository.update(budgetId, data);
    if (!updated) {
      throw new NotFoundException(`Budget with ID: ${budgetId} not found`);
    }
    return updated;
  }

  async deleteBudget(budgetId: string, userId?: string): Promise<void> {
    this.logger.info(this.context, `Soft deleting budget ${budgetId}`);
    const budget = userId
      ? await this.assertBudgetOwner(budgetId, userId)
      : await this.getBudgetOrThrow(budgetId);

    // Solo se elimina un presupuesto sin activar y sin movimientos: lo demás es historial
    const [movements] = await this.dataSource.query<{ total: string }[]>(
      `SELECT COUNT(*) AS total FROM transactions WHERE budget_id = $1 AND nulled_at IS NULL`,
      [budgetId],
    );
    if (Number(movements?.total ?? 0) > 0) {
      throw new BadRequestException(
        'Este presupuesto ya tiene movimientos y no se puede eliminar.',
      );
    }
    if (budget.status !== 'PLANNED') {
      throw new BadRequestException('No puedes eliminar este presupuesto porque ya lo activaste.');
    }

    await this.budgetRepository.softDelete(budgetId);
  }

  async active(budgetId: string, userId?: string) {
    this.logger.info(this.context, `Getting budget by ID: ${budgetId}`);
    if (userId) {
      const budget = await this.assertBudgetOwner(budgetId, userId);
      // Un mes pasado no se activa (PLANNED y CLOSED sí pueden); misma regla de mes que assertBudgetEditable
      const timezone =
        (await this.userRepository.findTimezoneById(userId)) ?? DEFAULT_BUDGET_TIMEZONE;
      if (isBudgetExpired(budget, timezone)) {
        throw new BadRequestException('Cannot activate a budget from a past month');
      }
      // Solo el endpoint de usuario exige el checklist; las activaciones internas no pasan userId
      await this.assertCanActivate(budgetId, userId);
    } else {
      await this.getBudgetOrThrow(budgetId);
    }

    return await this.budgetRepository.active(budgetId);
  }
  async close(budgetId: string, dto: CloseBudgetDto = {}, userId?: string): Promise<Budget> {
    this.logger.info(this.context, `Closing budget by ID: ${budgetId}`);
    const budget = userId
      ? await this.assertBudgetOwner(budgetId, userId)
      : await this.getBudgetOrThrow(budgetId);

    const surplus = await this.calculateSurplus(budgetId);

    // No surplus or no action requested: close directly without extra steps
    if (surplus <= 0 || !dto.surplusAction || dto.surplusAction === 'ignore') {
      const closed = await this.budgetRepository.close(budgetId);
      return closed!;
    }

    // Surplus with action: use QueryRunner for atomicity so the budget stays active on failure
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      if (dto.surplusAction === 'transfer_to_goal' && dto.targetGoalId) {
        await this.transferSurplusToGoal(
          budgetId,
          dto.targetGoalId,
          surplus,
          budget.ownerId,
          queryRunner.manager,
        );
      }

      const updates: Record<string, unknown> = { status: 'CLOSED' };
      if (dto.surplusAction === 'carry_forward') {
        // Nombre de la propiedad, no de la columna: con el de la columna TypeORM responde 500
        updates['carryForwardAmount'] = surplus;
      }

      await queryRunner.manager
        .createQueryBuilder()
        .update('budgets')
        .set(updates)
        .where('id = :id', { id: budgetId })
        .execute();

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        this.context,
        `Error closing budget ${budgetId}: ${(err as Error).message}`,
      );
      throw err;
    } finally {
      await queryRunner.release();
    }

    return (await this.budgetRepository.findById(budgetId))!;
  }

  @Cron('0 * * * *')
  async processMonthlyClosures(): Promise<void> {
    this.logger.info(this.context, 'Verificando cierres de presupuesto mensuales por zona horaria');
    // Solo se cargan los usuarios de las zonas horarias que están ahora en el primer día del mes
    const timezones = await this.userRepository.findDistinctTimezones();
    for (const timezone of timezones) {
      const local = toZonedTime(new Date(), timezone);
      const isStartOfDay = local.getHours() === 0 && local.getMinutes() < 5;
      const isFirstOfMonth = local.getDate() === 1;
      if (!isStartOfDay || !isFirstOfMonth) continue;
      const userIds = await this.userRepository.findIdsByTimezone(timezone);
      for (const userId of userIds) {
        try {
          await this.autoClose(userId, timezone);
        } catch (err) {
          this.logger.error(
            this.context,
            `Error en cierre automático para usuario ${userId}: ${(err as Error).message}`,
          );
        }
      }
    }
  }

  async autoClose(userId: string, timezone: string): Promise<void> {
    const local = toZonedTime(new Date(), timezone);
    const currentYear = local.getFullYear();
    const currentMonth = local.getMonth() + 1;

    this.logger.info(
      this.context,
      `Ejecutando cierre automático de presupuestos para usuario ${userId}: ${currentYear}-${currentMonth}`,
    );

    const userExpired = await this.budgetRepository.findActiveExpired(
      currentYear,
      currentMonth,
      userId,
    );

    this.logger.info(
      this.context,
      `Presupuestos expirados encontrados para usuario ${userId}: ${userExpired.length}`,
    );

    const closedBudgets: Budget[] = [];
    for (const budget of userExpired) {
      try {
        await this.budgetRepository.close(budget.id as string);
        closedBudgets.push(budget);
        this.logger.info(
          this.context,
          `Presupuesto ${budget.id} cerrado automáticamente para usuario ${userId}`,
        );
      } catch (err) {
        this.logger.error(
          this.context,
          `Error cerrando presupuesto ${budget.id}: ${(err as Error).message}`,
        );
      }
    }

    await this.createNextBudgetAfterClose(userId, closedBudgets, currentMonth, currentYear);
  }

  /**
   * Tras el cierre automático deja listo el presupuesto del mes en curso: PLANNED y clonado del
   * más reciente de los cerrados. Nunca lo activa y nunca propaga errores al cierre.
   */
  private async createNextBudgetAfterClose(
    userId: string,
    closedBudgets: Budget[],
    currentMonth: number,
    currentYear: number,
  ): Promise<void> {
    // findActiveExpired ya filtra por dueño (y devuelve filas crudas en snake_case: no hay ownerId)
    // y aquí solo llegan los que de verdad se cerraron en esta ejecución
    if (!closedBudgets.length) return;

    const monthIndex = (budget: Budget) =>
      this.monthNames.findIndex((name) => name.toLowerCase() === budget.month.toLowerCase());
    const latest = [...closedBudgets].sort(
      (left, right) => right.year - left.year || monthIndex(right) - monthIndex(left),
    )[0];

    try {
      const created = await this.createMonthlyBudget({
        userId,
        month: currentMonth,
        year: currentYear,
        mode: 'clone',
        sourceBudgetId: latest.id,
      });
      this.logger.info(
        this.context,
        `Presupuesto ${created.id} (${currentYear}-${currentMonth}) creado como PLANNED a partir del ${latest.id} para usuario ${userId}`,
      );
    } catch (err) {
      if (err instanceof ConflictException) {
        this.logger.info(
          this.context,
          `Ya existe presupuesto de ${currentYear}-${currentMonth} para usuario ${userId}; no se crea otro`,
        );
        return;
      }
      this.logger.error(
        this.context,
        `Error creando el presupuesto de ${currentYear}-${currentMonth} para usuario ${userId} tras el cierre de ${latest.id}: ${(err as Error).message}`,
      );
    }
  }

  async findClosed(userId: string): Promise<Budget[]> {
    this.logger.info(this.context, `Finding closed budgets for userId: ${userId}`);

    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id) {
      throw new NotFoundException('Finances not found for user');
    }

    return this.budgetRepository.findClosedByFinancesId(finances.id);
  }

  async transferBalance(budgetId: string, userId: string, dto: TransferBalanceDto): Promise<void> {
    if (!dto.targetBudgetId && !dto.goalId) {
      throw new BadRequestException('Se requiere targetBudgetId o goalId');
    }

    const budget = await this.assertBudgetOwner(budgetId, userId);
    if (budget.status !== 'CLOSED') {
      throw new BadRequestException('Solo se puede transferir desde presupuestos cerrados');
    }

    if (dto.targetBudgetId) {
      await this.assertBudgetOwner(dto.targetBudgetId, userId);
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Con la fila bloqueada, una segunda transferencia ve el saldo ya entregado
      await lockBudgetRow(queryRunner.manager, budgetId);
      const surplus = await this.calculateSurplus(budgetId, queryRunner.manager);
      if (dto.amount > surplus) {
        throw new BadRequestException(`El monto supera el saldo libre (${surplus})`);
      }

      // Se anota en el origen; el siguiente presupuesto lo suma al consultar
      if (dto.targetBudgetId) {
        await queryRunner.manager
          .createQueryBuilder()
          .update('budgets')
          .set({ carryForwardAmount: () => `COALESCE(carry_forward_amount, 0) + ${dto.amount}` })
          .where('id = :id', { id: budgetId })
          .execute();
      }

      if (dto.goalId) {
        await this.transferSurplusToGoal(
          budgetId,
          dto.goalId,
          dto.amount,
          userId,
          queryRunner.manager,
        );
      }

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        this.context,
        `Error en transferencia desde presupuesto ${budgetId}: ${(err as Error).message}`,
      );
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async getCarry(budgetId: string, userId: string): Promise<BudgetCarry> {
    await this.assertBudgetOwner(budgetId, userId);
    return getBudgetCarry(this.dataSource, budgetId);
  }

  async setDefaultBudget(budgetId: string, userId: string): Promise<Budget> {
    this.logger.info(this.context, `Estableciendo presupuesto ${budgetId} como predeterminado`);
    const budget = await this.assertBudgetOwner(budgetId, userId);
    if (budget.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Solo se puede establecer como predeterminado un presupuesto activo',
      );
    }
    return this.budgetRepository.setDefault(budgetId, userId);
  }

  async getDefaultBudget(userId: string): Promise<Budget | null> {
    return this.budgetRepository.findDefaultActiveByOwnerId(userId);
  }

  /**
   * Requisitos para activar: al menos 1 cuenta, al menos 3 metas activas y el 100% del
   * ahorro del presupuesto distribuido entre metas activas.
   */
  private async assertCanActivate(budgetId: string, userId: string): Promise<void> {
    const [accounts, goals, allocations] = await Promise.all([
      this.accountRepository.get(userId),
      this.goalsRepository.find(userId),
      this.allocationRepository.find(budgetId),
    ]);

    const activeGoalIds = new Set(goals.filter((goal) => goal.isActive).map((goal) => goal.id));
    const distributed = allocations
      .filter((allocation) => activeGoalIds.has(allocation.goalId))
      .reduce((acc, allocation) => acc + Number(allocation.percentage ?? 0), 0);

    const missing: string[] = [];
    if (accounts.length < 1) missing.push('crea al menos 1 cuenta');
    if (activeGoalIds.size < 3) missing.push('crea al menos 3 metas de ahorro activas');
    if (Math.round(distributed * 100) !== 10000) {
      missing.push(`distribuye el 100% de tu ahorro entre tus metas (llevas ${distributed}%)`);
    }

    if (missing.length > 0) {
      throw new BadRequestException(`Para activar el presupuesto ${missing.join(', ')}.`);
    }
  }

  private async calculateSurplus(
    budgetId: string,
    db: Pick<EntityManager, 'query'> = this.dataSource,
  ): Promise<number> {
    const rows = await db.query<{ type: string; total: string }[]>(
      `SELECT type, COALESCE(SUM(amount), 0) AS total
       FROM transactions
       WHERE budget_id = $1 AND nulled_at IS NULL AND carried_from_budget_id IS NULL
       GROUP BY type`,
      [budgetId],
    );

    // El ahorro separado y sin aportar no es excedente: sigue pendiente de aportar a su meta
    const [reservedRow] = await db.query<{ total: string }[]>(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM planned_savings
       WHERE budget_id = $1 AND status = 'pending'`,
      [budgetId],
    );

    const sum = (type: string) => Number(rows.find((r) => r.type === type)?.total ?? 0);

    const { carriedIn, carriedOut } = await getBudgetCarry(db, budgetId);
    const reserved = Number(reservedRow?.total ?? 0);

    return sum('income') + carriedIn - carriedOut - sum('savings') - reserved - sum('expense');
  }

  private async transferSurplusToGoal(
    budgetId: string,
    goalId: string,
    amount: number,
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    this.logger.info(
      this.context,
      `Transfiriendo excedente de $${amount} a meta ${goalId} para usuario ${userId}`,
    );
    const goal = await this.goalsRepository.findById(goalId);
    if (!goal) {
      throw new NotFoundException(`Goal with ID: ${goalId} not found`);
    }
    if (goal.userId !== userId) {
      throw new NotFoundException(`Goal with ID: ${goalId} not found`);
    }

    const category = await manager.findOne(CategoryEntity, {
      where: { type: CategoryType.SAVINGS, nulledAt: IsNull() },
    });
    if (!category) {
      throw new NotFoundException('Categoría de ahorro no encontrada');
    }

    await manager.save(PlannedSavingEntity, {
      savingGoal: { id: goalId },
      account: { id: goal.accountId },
      budget: { id: budgetId },
      amount,
      date: new Date(),
      status: PlannedSavingStatus.COMPLETED,
      completedAt: new Date(),
    });

    await manager.save(TransactionEntity, {
      type: 'savings' as const,
      amount,
      source: goal.name,
      userId,
      budgetId,
      categoryId: category.id,
      accountId: goal.accountId,
      toAccountId: goal.accountId,
      transactionDate: new Date(),
      savingGoalId: goalId,
    });
  }
  /**
   * «Mes siguiente al origen»: mes del origen + 1; tras diciembre, enero del año siguiente.
   * Solo aplica al duplicado pedido por la persona: el cierre automático clona al mes en curso
   * y no pasa por aquí.
   */
  private assertNextMonthOf(source: Budget, month: string, year: number): void {
    const sourceMonth = budgetMonthNumber(source.month);
    const targetMonth = budgetMonthNumber(month);
    if (!sourceMonth || !targetMonth) return;
    if (year * 12 + targetMonth !== source.year * 12 + sourceMonth + 1) {
      throw new BadRequestException(
        'A budget can only be duplicated to the month after the source budget',
      );
    }
  }

  private async resolveSourceBudget(
    financesId: string,
    month: string,
    year: number,
    sourceBudgetId?: string,
  ): Promise<Budget | null> {
    if (sourceBudgetId) {
      const sourceBudget = await this.budgetRepository.findById(sourceBudgetId);

      // Inexistente y ajeno responden igual: no se revela si el presupuesto existe.
      if (!sourceBudget || sourceBudget.financesId !== financesId) {
        throw new NotFoundException('Budget not found');
      }

      return sourceBudget;
    }

    return await this.budgetRepository.findPreviousByFinancesId(financesId, month, year);
  }

  private async getBudgetOrThrow(budgetId: string): Promise<Budget> {
    const budget = await this.budgetRepository.findById(budgetId);
    if (!budget) {
      throw new NotFoundException(`Budget with ID: ${budgetId} not found`);
    }
    return budget;
  }

  private async assertBudgetOwner(budgetId: string, userId: string): Promise<Budget> {
    const budget = await this.getBudgetOrThrow(budgetId);
    if (budget.ownerId !== userId) {
      throw new NotFoundException(`Budget with ID: ${budgetId} not found`);
    }
    return budget;
  }

  private async assertFinancesOwner(financesId: string, userId: string): Promise<void> {
    const finances = await this.financesRepository.findByUserId(userId);
    if (!finances?.id || finances.id !== financesId) {
      throw new NotFoundException('Finances not found for user');
    }
  }

  /**
   * Estrategia, límites y buckets pedidos al crear. Solo valen con mode=empty (al duplicar se
   * rechazan) y deben ser coherentes: los límites (más los buckets en CUSTOM) suman 100 y los
   * buckets solo existen con la estrategia CUSTOM.
   */
  private resolveEmptyBudgetOverrides(input: CreateBudgetInput): Partial<Budget> {
    const { strategy, needsLimit, wantsLimit, savingsLimit, customBuckets } = input;
    const provided = [needsLimit, wantsLimit, savingsLimit].filter(
      (value) => value !== undefined,
    ).length;
    const buckets = customBuckets ?? [];
    if (strategy === undefined && provided === 0 && buckets.length === 0) return {};

    if (input.mode !== 'empty') {
      throw new BadRequestException(
        'Strategy, limits and custom buckets can only be set when creating an empty budget',
      );
    }

    const resolvedStrategy = strategy ?? 'BALANCED';
    if (resolvedStrategy === 'BALANCED' && buckets.length > 0) {
      throw new BadRequestException('Custom buckets require the CUSTOM strategy');
    }
    if (provided > 0 && provided < 3) {
      throw new BadRequestException('Budget limits must add up to 100');
    }
    if (provided === 3) {
      const total =
        (needsLimit as number) +
        (wantsLimit as number) +
        (savingsLimit as number) +
        buckets.reduce((sum, bucket) => sum + bucket.percentage, 0);
      if (Math.round(total * 100) !== 10000) {
        throw new BadRequestException('Budget limits must add up to 100');
      }
    }

    return {
      strategy: resolvedStrategy,
      ...(provided === 3 ? { needsLimit, wantsLimit, savingsLimit } : {}),
      ...(resolvedStrategy === 'CUSTOM' ? { customBuckets: buckets } : {}),
    };
  }

  private async buildEmptyBudget(
    userId: string,
    financesId: string,
    month: string,
    year: number,
    name?: string,
    overrides: Partial<Budget> = {},
  ): Promise<Partial<Budget>> {
    const savingsLimit = await this.systemConfigService.getNumber('savings_default_pct', 20);
    return {
      name: this.resolveBudgetName(month, year, name),
      month,
      year,
      isShared: false,
      needsLimit: 50,
      wantsLimit: 30,
      savingsLimit,
      financesId,
      ownerId: userId,
      strategy: 'BALANCED',
      frequency: 'monthly',
      status: 'PLANNED',
      ...overrides,
    };
  }

  private buildBudgetFromSource(
    sourceBudget: Budget,
    userId: string,
    financesId: string,
    month: string,
    year: number,
    name?: string,
  ): Partial<Budget> {
    return {
      name: this.resolveBudgetName(month, year, name),
      month,
      year,
      isShared: sourceBudget.isShared,
      needsLimit: sourceBudget.needsLimit,
      wantsLimit: sourceBudget.wantsLimit,
      savingsLimit: sourceBudget.savingsLimit,
      financesId,
      ownerId: userId,
      partnerId: sourceBudget.partnerId,
      updatedBy: sourceBudget.updatedBy,
      strategy: sourceBudget.strategy,
      frequency: sourceBudget.frequency,
      status: 'PLANNED',
    };
  }

  private async cloneMonthlyConfiguration(
    sourceBudgetId: string,
    targetBudgetId: string,
    targetMonth: string,
    targetYear: number,
  ) {
    await this.clonePlannedIncomes(sourceBudgetId, targetBudgetId, targetMonth, targetYear);
    await this.cloneSavingAllocations(sourceBudgetId, targetBudgetId);
    await this.clonePlannedExpenses(sourceBudgetId, targetBudgetId, targetMonth, targetYear);
  }

  private async clonePlannedIncomes(
    sourceBudgetId: string,
    targetBudgetId: string,
    targetMonth: string,
    targetYear: number,
  ) {
    const plannedIncomes = await this.plannedIncomeRepository.findByBudgetId(sourceBudgetId);

    for (const income of plannedIncomes) {
      await this.plannedIncomeRepository.create({
        budgetId: targetBudgetId,
        incomeSourceId: income.incomeSourceId || undefined,
        source: income.source,
        amount: income.amount,
        date: this.adjustDateToTargetMonth(income.date as Date, targetMonth, targetYear),
        status: 'PENDING',
      });
    }
  }

  private async cloneSavingAllocations(sourceBudgetId: string, targetBudgetId: string) {
    const allocations = await this.allocationRepository.find(sourceBudgetId);

    for (const allocation of allocations) {
      await this.allocationRepository.create({
        goalId: allocation.goalId,
        percentage: Number(allocation.percentage),
        budgetId: targetBudgetId,
      });
    }
  }

  private async clonePlannedExpenses(
    sourceBudgetId: string,
    targetBudgetId: string,
    targetMonth: string,
    targetYear: number,
  ) {
    const plannedExpenses = await this.plannedExpenseRepository.findByBudget(sourceBudgetId);

    for (const expense of plannedExpenses) {
      await this.plannedExpenseRepository.add({
        budgetId: targetBudgetId,
        categoryId: expense.categoryId,
        name: expense.name,
        expectedAmount: expense.expectedAmount,
        dueDate: this.adjustDateToTargetMonth(expense.dueDate, targetMonth, targetYear),
        status: PlannedExpenseStatus.PLANNED,
        isEssential: expense.isEssential,
        notes: expense.notes,
        billsId: expense.billsId,
      });
    }
  }

  private adjustDateToTargetMonth(date: Date, targetMonth: string, targetYear: number): Date {
    const sourceDate = new Date(date);
    const targetMonthIndex = this.monthNames.findIndex(
      (item) => item.toLowerCase() === targetMonth.toLowerCase(),
    );

    if (targetMonthIndex === -1) {
      throw new BadRequestException('Invalid month value');
    }

    const maxDay = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
    const targetDay = Math.min(sourceDate.getDate(), maxDay);

    return new Date(targetYear, targetMonthIndex, targetDay);
  }

  private resolveBudgetName(month: string, year: number, customName?: string): string {
    const trimmed = customName?.trim();
    if (trimmed) {
      return trimmed;
    }

    return `Presupuesto_${month}_de_${year}`;
  }

  private resolveMonth(month: string | undefined, currentDate: Date): string {
    if (!month) {
      return currentDate
        .toLocaleString('es-ES', { month: 'long' })
        .replace(/^./, (str) => str.toUpperCase());
    }

    const trimmedMonth = month.trim();
    const monthAsNumber = Number(trimmedMonth);

    if (!Number.isNaN(monthAsNumber)) {
      if (monthAsNumber < 1 || monthAsNumber > 12) {
        throw new BadRequestException('Month must be between 1 and 12');
      }

      return this.monthNames[monthAsNumber - 1];
    }

    const normalizedMonth = trimmedMonth.toLowerCase();
    const match = this.monthNames.find((item) => item.toLowerCase() === normalizedMonth);

    if (!match) {
      throw new BadRequestException('Invalid month value');
    }

    return match;
  }

  private resolveYear(year: string | number | undefined, currentDate: Date): number {
    if (year === undefined) {
      return currentDate.getFullYear();
    }

    const parsedYear = Number(year);

    if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 3000) {
      throw new BadRequestException('Invalid year value');
    }

    return parsedYear;
  }

  async deleteCustomBucket(budgetId: string, bucketId: string, userId: string): Promise<Budget> {
    const budget = await this.assertBudgetOwner(budgetId, userId);

    const bucket = (budget.customBuckets ?? []).find((b) => b.id === bucketId);
    if (!bucket) {
      throw new NotFoundException(`Bucket ${bucketId} no encontrado en el presupuesto`);
    }

    const updatedBuckets = (budget.customBuckets ?? []).filter((b) => b.id !== bucketId);
    return (await this.budgetRepository.update(budgetId, { customBuckets: updatedBuckets }))!;
  }
}
