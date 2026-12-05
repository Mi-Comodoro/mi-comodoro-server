import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { getMoneyStrategy } from '@/common/money/money.strategy';
import { LoggerProviderService } from '@/core/providers';

import { PlannedIncome } from '../../domain/income-planned';
import { IncomeSource } from '../../domain/incomes';
import { PlannedIncomeRepository } from '../../domain/repositories/incomes-planned.repository';
import { IncomesEntity } from '../database/entities/incomes.entity';
import { PlannedIncomeEntity } from '../database/entities/incomes-planned.entity';
import { PlannedIncomeMapper } from '../mapper/planned-income.mapper';

@Injectable()
export class PlannedIncomeRepositoryImpl implements PlannedIncomeRepository {
  private readonly context: string = PlannedIncomeRepositoryImpl.name;
  constructor(
    @InjectRepository(PlannedIncomeEntity)
    private readonly plannedIncomesRepository: Repository<PlannedIncomeEntity>,
    @InjectRepository(IncomesEntity)
    private readonly incomeSourcesRepository: Repository<IncomesEntity>,
    private readonly logger: LoggerProviderService,
  ) {}

  async create(domain: Partial<PlannedIncome>): Promise<Partial<PlannedIncome>> {
    const entity = this.plannedIncomesRepository.create({
      budgetId: domain.budgetId,
      incomeSourceId: domain.incomeSourceId,
      source: domain.source,
      amount: domain.amount,
      date: domain.date,
      status: domain.status ?? 'PENDING',
    });

    const saved = await this.plannedIncomesRepository.save(entity);
    const complete = await this.plannedIncomesRepository.findOne({
      where: { id: saved.id },
      relations: { incomeSource: true },
    });

    return PlannedIncomeMapper.toDomain(complete ?? saved);
  }

  async generateFromActiveSources(
    budgetId: string,
    userId: string,
    year: number,
    month: number,
    currency?: string,
  ): Promise<void> {
    const sources = await this.incomeSourcesRepository.find({ where: { userId, isActive: true } });
    if (!sources.length) return;
    await this.generateIncomesPlannedForBudget(budgetId, sources, year, month, currency);
  }

  /** `month` en base 0 (enero = 0, diciembre = 11), igual que Date#getMonth. */
  async generateIncomesPlannedForBudget(
    budgetId: string,
    incomes: IncomeSource[],
    year: number,
    month: number,
    currency?: string,
  ): Promise<void> {
    this.logger.info(this.context, 'Frecuencia' + ' ' + incomes);
    const plannedIncomes: PlannedIncomeEntity[] = [];
    for (const source of incomes) {
      const { amount, frequency, paymentDays } = source;

      if (frequency === 'monthly') {
        const date = new Date(year, month, paymentDays[0]);

        plannedIncomes.push(
          this.plannedIncomesRepository.create({
            budgetId,
            incomeSourceId: source.id,
            source: source.source,
            incomeSource: source,
            amount,
            date,
            status: 'PENDING',
          }),
        );
      }
      if (frequency === 'biweekly') {
        const splitAmounts = getMoneyStrategy(currency).allocate(
          Number(amount),
          paymentDays.map(() => 1),
        );

        for (const [index, day] of paymentDays.entries()) {
          const date = new Date(year, month, day);

          plannedIncomes.push(
            this.plannedIncomesRepository.create({
              budgetId,
              incomeSourceId: source.id,
              source: source.source,
              incomeSource: source,
              amount: splitAmounts[index],
              date,
              status: 'PENDING',
            }),
          );
        }
      }
    }
    await this.plannedIncomesRepository.save(plannedIncomes);
  }

  async findByBudgetId(budgetId: string): Promise<Partial<PlannedIncome & { source: string }>[]> {
    const budgetPlannedIncomes = await this.plannedIncomesRepository.find({
      where: { budgetId },
      relations: { incomeSource: true },
    });

    return budgetPlannedIncomes.map((item) => PlannedIncomeMapper.toDomain(item));
  }

  async findByBudgetAndUser(
    budgetId: string,
    userId: string,
  ): Promise<Partial<PlannedIncome & { source: string }>[]> {
    const results = await this.plannedIncomesRepository
      .createQueryBuilder('pi')
      .leftJoinAndSelect('pi.incomeSource', 'incomeSource')
      .innerJoin('pi.budget', 'budget')
      .where('pi.budget_id = :budgetId', { budgetId })
      .andWhere('budget.owner_id = :userId', { userId })
      .getMany();

    return results.map((item) => PlannedIncomeMapper.toDomain(item));
  }

  async findById(id: string): Promise<Partial<PlannedIncome & { source: string }> | null> {
    const plannedIncome = await this.plannedIncomesRepository.findOne({
      where: { id },
      relations: { incomeSource: true },
    });

    return plannedIncome ? PlannedIncomeMapper.toDomain(plannedIncome) : null;
  }

  async findAllPlanedIncomes(): Promise<Partial<PlannedIncome & { source: string }>[]> {
    const budgetPlannedIncomes = await this.plannedIncomesRepository.find({
      where: {},
      relations: { incomeSource: true },
    });

    return budgetPlannedIncomes.map((item) => PlannedIncomeMapper.toDomain(item));
  }

  async markAsReceive(
    id: string,
  ): Promise<Partial<PlannedIncome & { source: string }> | null | undefined> {
    try {
      const plannedIncome = await this.plannedIncomesRepository.findOne({
        where: { id },
        relations: { incomeSource: true },
      });
      if (!plannedIncome) {
        return null;
      }
      if (plannedIncome.status === 'RECEIVED') return;

      plannedIncome.status = 'RECEIVED';

      await this.plannedIncomesRepository.update({ id }, { ...plannedIncome });
      return PlannedIncomeMapper.toDomain(plannedIncome);
    } catch (error) {
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await this.plannedIncomesRepository.delete({ id });
  }
}
