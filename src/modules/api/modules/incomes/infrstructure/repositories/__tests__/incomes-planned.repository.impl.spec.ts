import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';

import { IncomesEntity } from '../../database/entities/incomes.entity';
import { PlannedIncomeEntity } from '../../database/entities/incomes-planned.entity';
import { PlannedIncomeRepositoryImpl } from '../incomes-planned.repository.impl';

const mockQueryBuilder = {
  leftJoinAndSelect: jest.fn().mockReturnThis(),
  innerJoin: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  getMany: jest.fn(),
};

const mockRepo = {
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
};

const mockSourcesRepo = { find: jest.fn() };

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

const makePlannedEntity = (overrides = {}) => ({
  id: 'pi-1',
  budgetId: 'budget-1',
  incomeSourceId: 'src-1',
  source: 'Salario',
  amount: 15000,
  date: new Date('2026-01-01'),
  status: 'PENDING',
  incomeSource: { id: 'src-1', source: 'Salario' },
  updatedAt: new Date('2026-01-01'),
  createdAt: new Date('2026-01-01'),
  ...overrides,
});

describe('PlannedIncomeRepositoryImpl', () => {
  let repository: PlannedIncomeRepositoryImpl;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlannedIncomeRepositoryImpl,
        { provide: getRepositoryToken(PlannedIncomeEntity), useValue: mockRepo },
        { provide: getRepositoryToken(IncomesEntity), useValue: mockSourcesRepo },
        { provide: LoggerProviderService, useValue: mockLogger },
      ],
    }).compile();

    repository = module.get<PlannedIncomeRepositoryImpl>(PlannedIncomeRepositoryImpl);
    jest.clearAllMocks();
    mockRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);
    Object.values(mockQueryBuilder).forEach((fn) => {
      if (typeof fn === 'function') (fn as jest.Mock).mockReturnThis?.();
    });
  });

  describe('generateFromActiveSources', () => {
    it('genera los ingresos del mes con las fuentes activas del usuario', async () => {
      mockSourcesRepo.find.mockResolvedValue([
        { id: 's-1', source: 'Salario', amount: 3000, frequency: 'monthly', paymentDays: [5] },
      ]);
      mockRepo.create.mockImplementation((row: object) => row);

      await repository.generateFromActiveSources('b-1', 'u-1', 2026, 5);

      expect(mockSourcesRepo.find).toHaveBeenCalledWith({
        where: { userId: 'u-1', isActive: true },
      });
      expect(mockRepo.save).toHaveBeenCalledWith([
        expect.objectContaining({
          budgetId: 'b-1',
          incomeSourceId: 's-1',
          amount: 3000,
          status: 'PENDING',
          date: new Date(2026, 5, 5),
        }),
      ]);
    });

    it('sin fuentes activas no guarda nada', async () => {
      mockSourcesRepo.find.mockResolvedValue([]);

      await repository.generateFromActiveSources('b-1', 'u-1', 2026, 5);

      expect(mockRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('saves entity, fetches with relations and returns domain', async () => {
      const entity = makePlannedEntity();
      mockRepo.create.mockReturnValue(entity);
      mockRepo.save.mockResolvedValue(entity);
      mockRepo.findOne.mockResolvedValue(entity);

      const result = await repository.create({
        budgetId: 'budget-1',
        incomeSourceId: 'src-1',
        source: 'Salario',
        amount: 15000,
        date: new Date('2026-01-01'),
      });

      expect(result).toMatchObject({ budgetId: 'budget-1' });
    });

    it('uses saved entity when findOne returns null after save', async () => {
      const entity = makePlannedEntity();
      mockRepo.create.mockReturnValue(entity);
      mockRepo.save.mockResolvedValue(entity);
      mockRepo.findOne.mockResolvedValue(null);

      const result = await repository.create({ budgetId: 'budget-1', amount: 15000 });
      expect(result).toMatchObject({ budgetId: 'budget-1' });
    });
  });

  describe('generateIncomesPlannedForBudget', () => {
    it('creates monthly planned incomes', async () => {
      mockRepo.create.mockReturnValue({});
      mockRepo.save.mockResolvedValue([]);
      await repository.generateIncomesPlannedForBudget(
        'budget-1',
        [
          {
            id: 'src-1',
            source: 'Salario',
            amount: 15000,
            frequency: 'monthly',
            paymentDays: [1],
          } as never,
        ],
        2026,
        1,
      );
      expect(mockRepo.save).toHaveBeenCalledTimes(1);
    });

    it('creates biweekly planned incomes (one per payment day)', async () => {
      mockRepo.create.mockReturnValue({});
      mockRepo.save.mockResolvedValue([]);
      await repository.generateIncomesPlannedForBudget(
        'budget-1',
        [
          {
            id: 'src-1',
            source: 'Salario',
            amount: 10000,
            frequency: 'biweekly',
            paymentDays: [1, 15],
          } as never,
        ],
        2026,
        1,
      );
      expect(mockRepo.create).toHaveBeenCalledTimes(2);
    });

    describe.each([
      ['enero', 0],
      ['noviembre', 10],
      ['diciembre', 11],
    ])('fechas en %s (mes base 0 = %i)', (_name, monthIndex) => {
      beforeEach(() => {
        mockRepo.create.mockImplementation((v: unknown) => v);
        mockRepo.save.mockResolvedValue([]);
      });

      it('genera la fecha mensual dentro del mes del presupuesto', async () => {
        await repository.generateIncomesPlannedForBudget(
          'budget-1',
          [
            {
              id: 's',
              source: 'Salario',
              amount: 100,
              frequency: 'monthly',
              paymentDays: [16],
            } as never,
          ],
          2026,
          monthIndex,
        );
        const [planned] = mockRepo.save.mock.calls.at(-1)![0] as { date: Date }[];
        expect(planned.date.getFullYear()).toBe(2026);
        expect(planned.date.getMonth()).toBe(monthIndex);
        expect(planned.date.getDate()).toBe(16);
      });

      it('genera dos fechas quincenales dentro del mes del presupuesto', async () => {
        await repository.generateIncomesPlannedForBudget(
          'budget-1',
          [
            {
              id: 's',
              source: 'Salario',
              amount: 100,
              frequency: 'biweekly',
              paymentDays: [1, 15],
            } as never,
          ],
          2026,
          monthIndex,
        );
        const planned = mockRepo.save.mock.calls.at(-1)![0] as { date: Date }[];
        expect(planned).toHaveLength(2);
        expect(planned.map((p) => p.date.getMonth())).toEqual([monthIndex, monthIndex]);
        expect(planned.map((p) => p.date.getDate())).toEqual([1, 15]);
      });
    });
  });

  describe('findByBudgetId', () => {
    it('returns planned incomes for budget', async () => {
      mockRepo.find.mockResolvedValue([makePlannedEntity()]);
      const result = await repository.findByBudgetId('budget-1');
      expect(result).toHaveLength(1);
    });
  });

  describe('findByBudgetAndUser', () => {
    it('returns planned incomes via query builder', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([makePlannedEntity()]);
      const result = await repository.findByBudgetAndUser('budget-1', 'user-1');
      expect(result).toHaveLength(1);
    });
  });

  describe('findById', () => {
    it('returns planned income when found', async () => {
      mockRepo.findOne.mockResolvedValue(makePlannedEntity());
      const result = await repository.findById('pi-1');
      expect(result).not.toBeNull();
    });

    it('returns null when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await repository.findById('unknown');
      expect(result).toBeNull();
    });
  });

  describe('findAllPlanedIncomes', () => {
    it('returns all planned incomes', async () => {
      mockRepo.find.mockResolvedValue([makePlannedEntity(), makePlannedEntity({ id: 'pi-2' })]);
      const result = await repository.findAllPlanedIncomes();
      expect(result).toHaveLength(2);
    });
  });

  describe('markAsReceive', () => {
    it('marks planned income as RECEIVED and returns domain', async () => {
      const entity = makePlannedEntity({ status: 'PENDING' });
      mockRepo.findOne.mockResolvedValue(entity);
      mockRepo.update.mockResolvedValue(undefined);
      const result = await repository.markAsReceive('pi-1');
      expect(result).toMatchObject({ status: 'RECEIVED' });
    });

    it('returns undefined when already RECEIVED', async () => {
      mockRepo.findOne.mockResolvedValue(makePlannedEntity({ status: 'RECEIVED' }));
      const result = await repository.markAsReceive('pi-1');
      expect(result).toBeUndefined();
    });

    it('returns null when not found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const result = await repository.markAsReceive('unknown');
      expect(result).toBeNull();
    });
  });

  describe('delete', () => {
    it('deletes planned income by id', async () => {
      mockRepo.delete.mockResolvedValue(undefined);
      await repository.delete('pi-1');
      expect(mockRepo.delete).toHaveBeenCalledWith({ id: 'pi-1' });
    });
  });
});
