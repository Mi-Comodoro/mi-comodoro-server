import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';
import { BudgetRepository } from '@/modules/api/modules/budgets/domain/repositories/budget.repository';
import { CategoryType } from '@/modules/api/modules/categories/domain/category';
import { CategoryRepository } from '@/modules/api/modules/categories/domain/repositories/category.repository';
import { FinancesRepository } from '@/modules/api/modules/finances/domain/repositories/finances.repository';

import { resolveDueInterestPeriod } from '../../domain/goal-interest';
import { GoalsRepository } from '../../domain/repositories/goals.repository';
import { GoalInterestService } from './goal-interest.service';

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

@Injectable()
export class InterestCronService {
  private readonly context = InterestCronService.name;

  constructor(
    @Inject('GoalsRepository') private readonly goalsRepository: GoalsRepository,
    @Inject('BudgetRepository') private readonly budgetRepository: BudgetRepository,
    @Inject('FinancesRepository') private readonly financesRepository: FinancesRepository,
    @Inject('CategoryRepository') private readonly categoryRepository: CategoryRepository,
    private readonly goalInterestService: GoalInterestService,
    private readonly dataSource: DataSource,
    private readonly logger: LoggerProviderService,
  ) {}

  /**
   * Corre todos los días, pero cada meta solo recibe rendimiento cuando toca según la frecuencia de
   * su cuenta (diaria, mensual o anual). Si falta el presupuesto del mes el período queda pendiente
   * y se abona en la siguiente corrida.
   */
  @Cron('0 10 * * *')
  async registerDailyInterest(): Promise<void> {
    this.logger.info(this.context, 'Iniciando registro automático de rendimientos');

    const goals = await this.goalsRepository.findActiveWithInterest();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let registered = 0;
    let skipped = 0;

    for (const goal of goals) {
      try {
        const annualRate = Number(goal.account?.interestRate ?? 0);
        if (annualRate <= 0) {
          skipped++;
          continue;
        }

        const frequency = goal.account?.compoundingFrequency ?? 'monthly';
        const lastAccrual = goal.lastInterestDate ?? goal.createdAt ?? today;
        if (!resolveDueInterestPeriod(frequency, lastAccrual, today)) {
          skipped++;
          continue;
        }

        const finances = await this.financesRepository.findByUserId(goal.userId!);
        if (!finances?.id) {
          this.logger.warn(
            this.context,
            `Finances not found for user ${goal.userId}, skipping goal ${goal.id}`,
          );
          skipped++;
          continue;
        }

        const now = new Date();
        const budget = await this.budgetRepository.findByFinancesIdAndMonth(
          finances.id,
          MONTH_NAMES[now.getMonth()],
          now.getFullYear(),
        );
        if (!budget) {
          this.logger.warn(this.context, `No budget for current month, skipping goal ${goal.id}`);
          skipped++;
          continue;
        }

        const category = await this.categoryRepository.findByType(CategoryType.SAVINGS);
        if (!category) {
          this.logger.warn(this.context, `Savings category not found, skipping goal ${goal.id}`);
          skipped++;
          continue;
        }

        const interestTx = await this.dataSource.transaction((manager) =>
          this.goalInterestService.accrue(manager, {
            goalId: goal.id!,
            annualRatePct: annualRate,
            frequency,
            budgetId: budget.id as string,
            categoryId: category.id as string,
            today,
          }),
        );

        if (interestTx) {
          this.logger.info(this.context, `Rendimiento registrado para meta ${goal.id}`);
          registered++;
        } else {
          skipped++;
        }
      } catch (err) {
        this.logger.error(
          this.context,
          `Error al registrar rendimiento para meta ${goal.id}: ${(err as Error).message}`,
        );
      }
    }

    this.logger.info(
      this.context,
      `Registro de rendimientos completado — registrados: ${registered}, omitidos: ${skipped}`,
    );
  }
}
