import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';
import { TransactionEntity } from '@/modules/api/modules/transactions/infrastructure/database/entities/transaction.entity';

import { GoalHistoryEntity } from '../../../infrastructure/database/entities/goal-history.entity';
import { PlannedSavingEntity } from '../../../infrastructure/database/entities/saving-planned.entity';
import { GoalWithdrawalService } from '../goal-withdrawal.service';

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const mockGoalsRepo = { findByIdAndUser: jest.fn() };
const mockBudgetRepo = { findById: jest.fn() };
const mockCategoryRepo = { findByType: jest.fn() };
const mockTransactionRepo = { getGoalSummary: jest.fn(), sumEmergencyWithdrawals: jest.fn() };
const mockManager = { query: jest.fn(), save: jest.fn() };
const mockDataSource = {
  transaction: jest.fn((fn: (manager: typeof mockManager) => unknown) => fn(mockManager)),
};

const goal = (overrides: object = {}) => ({
  id: 'g1',
  name: 'Fondo',
  reason: 'emergency',
  isActive: true,
  accountId: 'a1',
  ...overrides,
});

const params = (overrides: object = {}) => ({
  userId: 'u1',
  goalId: 'g1',
  budgetId: 'b1',
  amount: 300_000,
  reason: 'No alcanza para el arriendo',
  monthlyCap: 500_000,
  ...overrides,
});

const mockUserRepo = { findTimezoneById: jest.fn().mockResolvedValue('America/Bogota') };

describe('GoalWithdrawalService', () => {
  let service: GoalWithdrawalService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GoalWithdrawalService,
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: getDataSourceToken(), useValue: mockDataSource },
        { provide: 'GoalsRepository', useValue: mockGoalsRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'CategoryRepository', useValue: mockCategoryRepo },
        { provide: 'TransactionRepository', useValue: mockTransactionRepo },
        { provide: 'UserRepository', useValue: mockUserRepo },
      ],
    }).compile();
    service = module.get(GoalWithdrawalService);

    mockGoalsRepo.findByIdAndUser.mockResolvedValue(goal());
    mockBudgetRepo.findById.mockResolvedValue({ id: 'b1', ownerId: 'u1', status: 'ACTIVE' });
    mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-savings' });
    mockTransactionRepo.getGoalSummary.mockResolvedValue({
      totalSavings: 900_000,
      totalInterest: 100_000,
    });
    mockTransactionRepo.sumEmergencyWithdrawals.mockResolvedValue(0);
    mockManager.save.mockResolvedValue({});
  });

  it.each([
    ['the goal is not yours or does not exist', null, NotFoundException],
    ['the goal is not an emergency fund', goal({ reason: 'home' }), BadRequestException],
    ['the goal is not active', goal({ isActive: false }), BadRequestException],
  ])('refuses when %s', async (_label, found, error) => {
    mockGoalsRepo.findByIdAndUser.mockResolvedValue(found);

    await expect(service.withdrawFromEmergencyGoal(params())).rejects.toThrow(error);
    expect(mockDataSource.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['the budget does not exist', null, NotFoundException],
    [
      'the budget is someone else’s',
      { id: 'b1', ownerId: 'x', status: 'ACTIVE' },
      NotFoundException,
    ],
    [
      'the budget is not active',
      { id: 'b1', ownerId: 'u1', status: 'CLOSED' },
      BadRequestException,
    ],
    [
      'the budget is from a past month',
      { id: 'b1', ownerId: 'u1', status: 'ACTIVE', month: 'Enero', year: 2020 },
      BadRequestException,
    ],
  ])('refuses when %s', async (_label, budget, error) => {
    mockBudgetRepo.findById.mockResolvedValue(budget);

    await expect(service.withdrawFromEmergencyGoal(params())).rejects.toThrow(error);
    expect(mockDataSource.transaction).not.toHaveBeenCalled();
  });

  it.each([0, -50, Number.NaN])('refuses the amount %p', async (amount) => {
    await expect(service.withdrawFromEmergencyGoal(params({ amount }))).rejects.toThrow(
      BadRequestException,
    );
    expect(mockDataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses more than the fund balance, counting the interest', async () => {
    await expect(
      service.withdrawFromEmergencyGoal(params({ amount: 1_000_001, monthlyCap: 5_000_000 })),
    ).rejects.toThrow(/solo tiene/);
    expect(mockManager.save).not.toHaveBeenCalled();
  });

  it('refuses more than the monthly shortfall and says how much is left', async () => {
    await expect(service.withdrawFromEmergencyGoal(params({ amount: 500_001 }))).rejects.toThrow(
      /hasta \$500\.000,00 este mes/,
    );
    expect(mockManager.save).not.toHaveBeenCalled();
  });

  it('subtracts what was already withdrawn this month from the cap', async () => {
    mockTransactionRepo.sumEmergencyWithdrawals.mockResolvedValue(400_000);

    await expect(service.withdrawFromEmergencyGoal(params({ amount: 150_000 }))).rejects.toThrow(
      /hasta \$100\.000,00 este mes/,
    );
  });

  it('says so when the whole monthly shortfall was already withdrawn', async () => {
    mockTransactionRepo.sumEmergencyWithdrawals.mockResolvedValue(500_000);

    await expect(service.withdrawFromEmergencyGoal(params({ amount: 1 }))).rejects.toThrow(
      /Ya retiraste este mes/,
    );
  });

  it('locks the budget first and then the goal, and reads the summary with the same manager', async () => {
    await service.withdrawFromEmergencyGoal(params());

    expect(mockManager.query.mock.calls[0][0]).toContain('FROM budgets');
    expect(mockManager.query.mock.calls[1][0]).toContain('FROM saving_goals');
    expect(mockTransactionRepo.getGoalSummary).toHaveBeenCalledWith(
      'g1',
      'u1',
      'a1',
      'Fondo',
      mockManager,
    );
    expect(mockTransactionRepo.sumEmergencyWithdrawals).toHaveBeenCalledWith('b1', mockManager);
  });

  it('records a negative saving transaction, a negative completed plan and the history', async () => {
    const result = await service.withdrawFromEmergencyGoal(params());

    const plan = mockManager.save.mock.calls.find((c) => c[0] instanceof PlannedSavingEntity);
    expect(plan?.[0]).toMatchObject({ amount: -300_000, status: 'completed' });

    const transaction = mockManager.save.mock.calls.find((c) => c[0] === TransactionEntity);
    expect(transaction?.[1]).toMatchObject({
      type: 'savings',
      amount: -300_000,
      source: 'Retiro del fondo de emergencia: Fondo',
      description: 'No alcanza para el arriendo',
      savingGoalId: 'g1',
      budgetId: 'b1',
      fromAccountId: 'a1',
    });

    const history = mockManager.save.mock.calls.find((c) => c[0] === GoalHistoryEntity);
    expect(history?.[1]).toMatchObject({ oldValue: '1000000', newValue: '700000' });

    expect(result).toEqual({
      withdrawn: 300_000,
      balanceAfter: 700_000,
      remainingThisMonth: 200_000,
    });
  });

  it('rounds the amount to cents', async () => {
    const result = await service.withdrawFromEmergencyGoal(params({ amount: 100.005 }));
    expect(result.withdrawn).toBe(100.01);
  });
});
