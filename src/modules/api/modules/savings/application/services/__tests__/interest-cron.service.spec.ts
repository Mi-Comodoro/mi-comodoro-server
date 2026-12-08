import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';

import { GoalInterestService } from '../goal-interest.service';
import { InterestCronService } from '../interest-cron.service';

const mockGoalsRepo = { findActiveWithInterest: jest.fn() };
const mockBudgetRepo = { findByFinancesIdAndMonth: jest.fn() };
const mockFinancesRepo = { findByUserId: jest.fn() };
const mockCategoryRepo = { findByType: jest.fn() };
const mockGoalInterest = { accrue: jest.fn() };
const mockTxManager = {};
const mockDataSource = {
  transaction: jest.fn(),
};
const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

const daysAgo = (days: number): Date => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date;
};

const makeGoal = (overrides = {}) => ({
  id: 'goal-1',
  userId: 'user-1',
  name: 'Fondo de emergencia',
  status: 'IN_PROGRESS',
  lastInterestDate: daysAgo(40),
  createdAt: new Date('2024-01-01'),
  accountId: 'account-1',
  account: { interestRate: 12, compoundingFrequency: 'monthly' },
  ...overrides,
});

describe('InterestCronService', () => {
  let service: InterestCronService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InterestCronService,
        { provide: 'GoalsRepository', useValue: mockGoalsRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'FinancesRepository', useValue: mockFinancesRepo },
        { provide: 'CategoryRepository', useValue: mockCategoryRepo },
        { provide: GoalInterestService, useValue: mockGoalInterest },
        { provide: DataSource, useValue: mockDataSource },
        { provide: LoggerProviderService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<InterestCronService>(InterestCronService);
    jest.clearAllMocks();
    mockDataSource.transaction.mockImplementation((cb: (m: typeof mockTxManager) => unknown) =>
      cb(mockTxManager),
    );
    mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finance-1' });
    mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue({ id: 'budget-1' });
    mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-1' });
    mockGoalInterest.accrue.mockResolvedValue({ id: 'tx-1' });
  });

  describe('registerDailyInterest', () => {
    it('no hace nada cuando no hay metas activas', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([]);
      await service.registerDailyInterest();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('una cuenta con 0 % nunca genera movimiento', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([
        makeGoal({ account: { interestRate: 0, compoundingFrequency: 'daily' } }),
      ]);
      await service.registerDailyInterest();
      expect(mockFinancesRepo.findByUserId).not.toHaveBeenCalled();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('una cuenta mensual no abona antes de completar el mes', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([
        makeGoal({ lastInterestDate: daysAgo(10) }),
      ]);
      await service.registerDailyInterest();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('una cuenta diaria no abona dos veces el mismo día', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([
        makeGoal({
          lastInterestDate: daysAgo(0),
          account: { interestRate: 10, compoundingFrequency: 'daily' },
        }),
      ]);
      await service.registerDailyInterest();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('una cuenta diaria abona al día siguiente con su frecuencia y su tasa', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([
        makeGoal({
          lastInterestDate: daysAgo(1),
          account: { interestRate: 10, compoundingFrequency: 'daily' },
        }),
      ]);
      await service.registerDailyInterest();
      expect(mockGoalInterest.accrue).toHaveBeenCalledTimes(1);
      expect(mockGoalInterest.accrue).toHaveBeenCalledWith(
        mockTxManager,
        expect.objectContaining({
          goalId: 'goal-1',
          annualRatePct: 10,
          frequency: 'daily',
          budgetId: 'budget-1',
          categoryId: 'cat-1',
        }),
      );
    });

    it('una cuenta mensual abona al completar el mes', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([makeGoal()]);
      await service.registerDailyInterest();
      expect(mockGoalInterest.accrue).toHaveBeenCalledWith(
        mockTxManager,
        expect.objectContaining({ annualRatePct: 12, frequency: 'monthly' }),
      );
    });

    it('sin frecuencia en la cuenta usa la mensual', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([
        makeGoal({ account: { interestRate: 12 } }),
      ]);
      await service.registerDailyInterest();
      expect(mockGoalInterest.accrue).toHaveBeenCalledWith(
        mockTxManager,
        expect.objectContaining({ frequency: 'monthly' }),
      );
    });

    it('omite la meta si no hay finanzas del usuario', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([makeGoal()]);
      mockFinancesRepo.findByUserId.mockResolvedValue(null);
      await service.registerDailyInterest();
      expect(mockBudgetRepo.findByFinancesIdAndMonth).not.toHaveBeenCalled();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('si falta el presupuesto del mes difiere el período a la siguiente corrida', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([makeGoal()]);
      mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(null);
      await service.registerDailyInterest();
      expect(mockCategoryRepo.findByType).not.toHaveBeenCalled();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('omite la meta si no existe la categoría de ahorro', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([makeGoal()]);
      mockCategoryRepo.findByType.mockResolvedValue(null);
      await service.registerDailyInterest();
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('un error en una meta no frena a las demás', async () => {
      mockGoalsRepo.findActiveWithInterest.mockResolvedValue([
        makeGoal({ id: 'fail-goal' }),
        makeGoal({ id: 'ok-goal' }),
      ]);
      mockGoalInterest.accrue
        .mockRejectedValueOnce(new Error('DB error'))
        .mockResolvedValueOnce({ id: 'tx-2' });

      await expect(service.registerDailyInterest()).resolves.not.toThrow();
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
      expect(mockGoalInterest.accrue).toHaveBeenCalledTimes(2);
    });
  });
});
