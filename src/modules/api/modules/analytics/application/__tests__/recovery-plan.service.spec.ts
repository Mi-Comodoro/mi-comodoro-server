import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';

import { PlannedExpenseStatus } from '../../../expenses/domain/expenses';
import { GoalWithdrawalService } from '../../../savings/application/services/goal-withdrawal.service';
import { FinancialHealthService } from '../financial-health.service';
import { RecoveryPlanService } from '../recovery-plan.service';

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const mockHealth = { getOrCalculateScore: jest.fn(), invalidateCache: jest.fn() };
const mockFinancesRepo = { findByUserId: jest.fn() };
const mockBudgetRepo = {
  findDefaultActiveByOwnerId: jest.fn(),
  findAllByFinancesId: jest.fn(),
  findById: jest.fn(),
};
const mockExpenseRepo = { findByBudget: jest.fn() };
const mockGoalsRepo = { find: jest.fn() };
const mockManager = {
  query: jest.fn(),
  update: jest.fn(),
};
const mockDataSource = {
  manager: mockManager,
  transaction: jest.fn((fn: (manager: typeof mockManager) => unknown) => fn(mockManager)),
};
const mockTransactionRepo = { getGoalSummary: jest.fn(), sumEmergencyWithdrawals: jest.fn() };
const mockWithdrawal = { withdrawFromEmergencyGoal: jest.fn() };

const debtRatio = (overrides: object = {}) => ({
  ratio: 55,
  label: 'Crítico',
  badge: 'danger',
  level: 'critical',
  totalDebt: 20_000_000,
  annualIncomeEstimate: 36_000_000,
  monthlyPayments: 1_500_000,
  monthlyIncome: 3_000_000,
  debtToAnnualIncome: 55.56,
  paymentsRegistered: true,
  ...overrides,
});

const expense = (overrides: object = {}) => ({
  id: 'e1',
  budgetId: 'b1',
  categoryId: 'c1',
  name: 'Arriendo',
  expectedAmount: 1_000_000,
  dueDate: new Date('2026-12-05'),
  status: PlannedExpenseStatus.PLANNED,
  isEssential: true,
  ...overrides,
});

describe('RecoveryPlanService', () => {
  let service: RecoveryPlanService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecoveryPlanService,
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: FinancialHealthService, useValue: mockHealth },
        { provide: DataSource, useValue: mockDataSource },
        { provide: GoalWithdrawalService, useValue: mockWithdrawal },
        { provide: 'FinancesRepository', useValue: mockFinancesRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'PlannedExpenseRepository', useValue: mockExpenseRepo },
        { provide: 'GoalsRepository', useValue: mockGoalsRepo },
        { provide: 'TransactionRepository', useValue: mockTransactionRepo },
      ],
    }).compile();
    service = module.get(RecoveryPlanService);

    mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio() });
    mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue({
      id: 'b1',
      savingsPausedAt: null,
    });
    mockManager.update.mockResolvedValue({ affected: 0 });
    mockTransactionRepo.sumEmergencyWithdrawals.mockResolvedValue(0);
    mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'f1' });
    mockBudgetRepo.findAllByFinancesId.mockResolvedValue([]);
    mockExpenseRepo.findByBudget.mockResolvedValue([]);
    mockGoalsRepo.find.mockResolvedValue([]);
  });

  it.each(['none', 'unknown', 'low', 'manageable', 'moderate'])(
    'does not open the plan at level %s and reads no expenses or goals',
    async (level) => {
      mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio({ level }) });

      const plan = await service.getPlan('u1');

      expect(plan.eligible).toBe(false);
      expect(plan.actionsEnabled).toBe(false);
      expect(mockExpenseRepo.findByBudget).not.toHaveBeenCalled();
      expect(mockGoalsRepo.find).not.toHaveBeenCalled();
    },
  );

  it('opens the plan at high but only enables actions at critical', async () => {
    mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio({ level: 'high' }) });
    expect(await service.getPlan('u1')).toMatchObject({ eligible: true, actionsEnabled: false });

    mockHealth.getOrCalculateScore.mockResolvedValue({
      debtRatio: debtRatio({ level: 'critical' }),
    });
    expect(await service.getPlan('u1')).toMatchObject({ eligible: true, actionsEnabled: true });
  });

  it('adds essential expenses and debt payments into the survival minimum', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue([
      expense({ id: 'e1', name: 'Arriendo', expectedAmount: 1_000_000 }),
      expense({
        id: 'e2',
        name: 'Mercado',
        expectedAmount: 400_000,
        status: PlannedExpenseStatus.PAID,
      }),
    ]);

    const plan = await service.getPlan('u1');

    expect(plan.essentialExpenses).toBe(1_400_000);
    expect(plan.debtPayments).toBe(1_500_000);
    expect(plan.survivalMinimum).toBe(2_900_000);
    expect(plan.incomeAfterMinimum).toBe(100_000);
    expect(plan.budgetId).toBe('b1');
  });

  it('shows what is missing when the minimum exceeds the income', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);

    const plan = await service.getPlan('u1');

    expect(plan.survivalMinimum).toBe(3_500_000);
    expect(plan.incomeAfterMinimum).toBe(-500_000);
  });

  it('ignores canceled and skipped expenses', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue([
      expense({ id: 'e1', expectedAmount: 800_000 }),
      expense({ id: 'e2', expectedAmount: 300_000, status: PlannedExpenseStatus.CANCELED }),
      expense({ id: 'e3', expectedAmount: 200_000, status: PlannedExpenseStatus.SKIPPED }),
      expense({
        id: 'e4',
        expectedAmount: 150_000,
        isEssential: false,
        status: PlannedExpenseStatus.CANCELED,
      }),
    ]);

    const plan = await service.getPlan('u1');

    expect(plan.essentialExpenses).toBe(800_000);
    expect(plan.cuttableExpenses).toEqual([]);
  });

  it('lists pending non-essential expenses, biggest first, as what can be cut', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue([
      expense({ id: 'a', name: 'Streaming', expectedAmount: 40_000, isEssential: false }),
      expense({ id: 'b', name: 'Salidas', expectedAmount: 300_000, isEssential: false }),
      expense({ id: 'c', name: 'Gimnasio', expectedAmount: 120_000, isEssential: false }),
      expense({
        id: 'd',
        name: 'Pagado',
        expectedAmount: 90_000,
        isEssential: false,
        status: PlannedExpenseStatus.PAID,
      }),
    ]);

    const plan = await service.getPlan('u1');

    expect(plan.cuttableExpenses.map((e) => e.name)).toEqual(['Salidas', 'Gimnasio', 'Streaming']);
    expect(plan.nonEssentialExpenses).toBe(460_000);
  });

  it('caps the list of cuttable expenses', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue(
      Array.from({ length: 14 }, (_, i) =>
        expense({ id: `x${i}`, name: `Gasto ${i}`, expectedAmount: 1_000 + i, isEssential: false }),
      ),
    );

    const plan = await service.getPlan('u1');

    expect(plan.cuttableExpenses).toHaveLength(10);
    expect(plan.nonEssentialExpenses).toBe(14_091);
  });

  it('sums the emergency goals with their interest and covers months of the minimum', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 1_500_000 })]);
    mockGoalsRepo.find.mockResolvedValue([
      { id: 'g1', name: 'Fondo', reason: 'emergency', isActive: true, accountId: 'a1' },
      { id: 'g2', name: 'Viaje', reason: 'flight', isActive: true, accountId: 'a1' },
      { id: 'g3', name: 'Fondo viejo', reason: 'emergency', isActive: false, accountId: 'a1' },
    ]);
    mockTransactionRepo.getGoalSummary.mockResolvedValue({
      totalSavings: 5_900_000,
      totalInterest: 100_000,
    });

    const plan = await service.getPlan('u1');

    expect(mockTransactionRepo.getGoalSummary).toHaveBeenCalledTimes(1);
    expect(mockTransactionRepo.getGoalSummary).toHaveBeenCalledWith('g1', 'u1', 'a1', 'Fondo');
    expect(plan.emergencyFund.balance).toBe(6_000_000);
    // mínimo = 1.500.000 de gastos + 1.500.000 de cuotas = 3.000.000 → 2 meses
    expect(plan.emergencyFund.coverageMonths).toBe(2);
    // ingreso 3 M frente a un mínimo de 3 M: no hay faltante
    expect(plan.emergencyFund.shortfallMonths).toBeNull();
    expect(plan.emergencyFund.goals).toEqual([
      { id: 'g1', name: 'Fondo', balance: 6_000_000, maxWithdrawal: 0 },
    ]);
  });

  it('says how many months of the shortfall the fund covers', async () => {
    mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);
    mockGoalsRepo.find.mockResolvedValue([
      { id: 'g1', name: 'Fondo', reason: 'emergency', isActive: true, accountId: 'a1' },
    ]);
    mockTransactionRepo.getGoalSummary.mockResolvedValue({
      totalSavings: 1_000_000,
      totalInterest: 0,
    });

    const plan = await service.getPlan('u1');

    // faltan 500.000 al mes; 1.000.000 en el fondo cubren 2 meses
    expect(plan.incomeAfterMinimum).toBe(-500_000);
    expect(plan.emergencyFund.shortfallMonths).toBe(2);
  });

  it('reports no fund when there is no active emergency goal', async () => {
    const plan = await service.getPlan('u1');
    expect(plan.emergencyFund).toEqual({
      balance: 0,
      coverageMonths: null,
      shortfallMonths: null,
      withdrawnThisMonth: 0,
      maxWithdrawal: 0,
      goals: [],
    });
  });

  it('falls back to the most recent active budget when none is the default', async () => {
    mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue(null);
    mockBudgetRepo.findAllByFinancesId.mockResolvedValue([
      { id: 'old', status: 'ACTIVE', createdAt: new Date('2026-10-01') },
      { id: 'closed', status: 'CLOSED', createdAt: new Date('2026-12-01') },
      { id: 'new', status: 'ACTIVE', createdAt: new Date('2026-11-01') },
    ]);

    const plan = await service.getPlan('u1');

    expect(plan.budgetId).toBe('new');
    expect(mockExpenseRepo.findByBudget).toHaveBeenCalledWith('new');
  });

  it('still returns the debt part when there is no active budget', async () => {
    mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue(null);

    const plan = await service.getPlan('u1');

    expect(plan.budgetId).toBeNull();
    expect(plan.essentialExpenses).toBe(0);
    expect(plan.survivalMinimum).toBe(1_500_000);
    expect(mockExpenseRepo.findByBudget).not.toHaveBeenCalled();
  });

  describe('savings pause state in the plan', () => {
    it('reports the pause even when the debt load is no longer high, so it can be reactivated', async () => {
      const pausedAt = new Date('2026-12-02T10:00:00Z');
      mockHealth.getOrCalculateScore.mockResolvedValue({
        debtRatio: debtRatio({ level: 'moderate' }),
      });
      mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue({
        id: 'b1',
        savingsPausedAt: pausedAt,
      });

      const plan = await service.getPlan('u1');

      expect(plan.eligible).toBe(false);
      expect(plan.savingsPaused).toBe(true);
      expect(plan.savingsPausedAt).toEqual(pausedAt);
      expect(plan.budgetId).toBe('b1');
    });

    it('is not paused by default', async () => {
      expect((await service.getPlan('u1')).savingsPaused).toBe(false);
    });
  });

  describe('setSavingsPaused', () => {
    const activeBudget = (overrides: object = {}) => ({
      id: 'b1',
      ownerId: 'u1',
      status: 'ACTIVE',
      savingsPausedAt: null,
      ...overrides,
    });

    beforeEach(() => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget());
    });

    it.each([
      ['does not exist', null],
      ['belongs to someone else', activeBudget({ ownerId: 'other' })],
    ])('answers not found when the budget %s', async (_label, budget) => {
      mockBudgetRepo.findById.mockResolvedValue(budget);
      await expect(service.setSavingsPaused('u1', 'b1', true)).rejects.toThrow(NotFoundException);
      expect(mockManager.update).not.toHaveBeenCalled();
    });

    it('rejects an inactive budget', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget({ status: 'CLOSED' }));
      await expect(service.setSavingsPaused('u1', 'b1', true)).rejects.toThrow(BadRequestException);
    });

    it.each(['none', 'unknown', 'low', 'manageable', 'moderate', 'high'])(
      'refuses to pause at level %s: only critical allows it',
      async (level) => {
        mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio({ level }) });

        await expect(service.setSavingsPaused('u1', 'b1', true)).rejects.toThrow(
          ForbiddenException,
        );
        expect(mockManager.update).not.toHaveBeenCalled();
      },
    );

    it('pauses at critical: marks the budget, locks it and skips the pending savings', async () => {
      mockManager.update.mockImplementation((entity: { name: string }) =>
        Promise.resolve({ affected: entity.name === 'PlannedSavingEntity' ? 3 : 1 }),
      );

      const result = await service.setSavingsPaused('u1', 'b1', true);

      expect(mockManager.query).toHaveBeenCalledWith(expect.stringContaining('FOR NO KEY UPDATE'), [
        'b1',
      ]);
      expect(mockManager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'b1' },
        { savingsPausedAt: expect.any(Date) },
      );
      expect(mockManager.update).toHaveBeenCalledWith(
        expect.anything(),
        { budgetId: 'b1', status: 'pending' },
        { status: 'skipped' },
      );
      expect(mockHealth.invalidateCache).toHaveBeenCalledWith('u1');
      expect(result).toMatchObject({ savingsPaused: true, skippedSavings: 3 });
      expect(result.savingsPausedAt).toBeInstanceOf(Date);
    });

    it('does nothing when it is already paused', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget({ savingsPausedAt: new Date() }));

      const result = await service.setSavingsPaused('u1', 'b1', true);

      expect(result).toMatchObject({ savingsPaused: true, skippedSavings: 0 });
      expect(mockManager.update).not.toHaveBeenCalled();
      expect(mockHealth.getOrCalculateScore).not.toHaveBeenCalled();
      expect(mockHealth.invalidateCache).not.toHaveBeenCalled();
    });

    it('reactivates at any level without restoring what was skipped', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget({ savingsPausedAt: new Date() }));
      mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio({ level: 'low' }) });

      const result = await service.setSavingsPaused('u1', 'b1', false);

      expect(mockHealth.invalidateCache).toHaveBeenCalledWith('u1');
      expect(result).toEqual({ savingsPaused: false, savingsPausedAt: null, skippedSavings: 0 });
      expect(mockManager.update).toHaveBeenCalledTimes(1);
      expect(mockManager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'b1' },
        { savingsPausedAt: null },
      );
    });

    it('does not fail when asked to reactivate what is not paused', async () => {
      const result = await service.setSavingsPaused('u1', 'b1', false);
      expect(result).toMatchObject({ savingsPaused: false, skippedSavings: 0 });
      expect(mockManager.update).not.toHaveBeenCalled();
    });
  });

  describe('what can be withdrawn from the emergency fund', () => {
    const fund = (balance: number) => {
      mockGoalsRepo.find.mockResolvedValue([
        { id: 'g1', name: 'Fondo', reason: 'emergency', isActive: true, accountId: 'a1' },
      ]);
      mockTransactionRepo.getGoalSummary.mockResolvedValue({
        totalSavings: balance,
        totalInterest: 0,
      });
    };

    it('limits it to the monthly shortfall when the fund has more', async () => {
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);
      fund(5_000_000);

      const plan = await service.getPlan('u1');

      expect(plan.incomeAfterMinimum).toBe(-500_000);
      expect(plan.emergencyFund.maxWithdrawal).toBe(500_000);
      expect(plan.emergencyFund.goals[0].maxWithdrawal).toBe(500_000);
    });

    it('limits it to the fund balance when the shortfall is bigger', async () => {
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);
      fund(200_000);

      expect((await service.getPlan('u1')).emergencyFund.maxWithdrawal).toBe(200_000);
    });

    it('subtracts what was already withdrawn this month', async () => {
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);
      fund(5_000_000);
      mockTransactionRepo.sumEmergencyWithdrawals.mockResolvedValue(300_000);

      const { emergencyFund } = await service.getPlan('u1');

      expect(emergencyFund.withdrawnThisMonth).toBe(300_000);
      expect(emergencyFund.maxWithdrawal).toBe(200_000);
    });

    it('is zero when the income already covers the minimum', async () => {
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 100_000 })]);
      fund(5_000_000);

      expect((await service.getPlan('u1')).emergencyFund.maxWithdrawal).toBe(0);
    });

    it('is zero when the load is high but not critical', async () => {
      mockHealth.getOrCalculateScore.mockResolvedValue({
        debtRatio: debtRatio({ level: 'high' }),
      });
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);
      fund(5_000_000);

      expect((await service.getPlan('u1')).emergencyFund.maxWithdrawal).toBe(0);
    });
  });

  describe('withdrawFromEmergencyFund', () => {
    const params = {
      budgetId: 'b1',
      goalId: 'g1',
      amount: 300_000,
      reason: 'No alcanza para el arriendo',
    };

    beforeEach(() => {
      // mínimo 3,5 M frente a un ingreso de 3 M: faltan 500.000
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 2_000_000 })]);
      mockWithdrawal.withdrawFromEmergencyGoal.mockResolvedValue({
        withdrawn: 300_000,
        balanceAfter: 700_000,
        remainingThisMonth: 200_000,
      });
    });

    it.each(['none', 'unknown', 'low', 'manageable', 'moderate', 'high'])(
      'refuses at level %s: only critical allows it',
      async (level) => {
        mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio({ level }) });

        await expect(service.withdrawFromEmergencyFund('u1', params)).rejects.toThrow(
          ForbiddenException,
        );
        expect(mockWithdrawal.withdrawFromEmergencyGoal).not.toHaveBeenCalled();
      },
    );

    it('only works on the active budget', async () => {
      await expect(
        service.withdrawFromEmergencyFund('u1', { ...params, budgetId: 'other' }),
      ).rejects.toThrow(BadRequestException);
      expect(mockWithdrawal.withdrawFromEmergencyGoal).not.toHaveBeenCalled();
    });

    it('refuses when the income already covers the minimum', async () => {
      mockExpenseRepo.findByBudget.mockResolvedValue([expense({ expectedAmount: 100_000 })]);

      await expect(service.withdrawFromEmergencyFund('u1', params)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockWithdrawal.withdrawFromEmergencyGoal).not.toHaveBeenCalled();
    });

    it('delegates with the shortfall as the monthly cap and a trimmed reason', async () => {
      const result = await service.withdrawFromEmergencyFund('u1', {
        ...params,
        reason: '  No alcanza para el arriendo  ',
      });

      expect(mockWithdrawal.withdrawFromEmergencyGoal).toHaveBeenCalledWith({
        userId: 'u1',
        goalId: 'g1',
        budgetId: 'b1',
        amount: 300_000,
        reason: 'No alcanza para el arriendo',
        monthlyCap: 500_000,
      });
      expect(result.withdrawn).toBe(300_000);
      expect(mockHealth.invalidateCache).toHaveBeenCalledWith('u1');
    });
  });
});
