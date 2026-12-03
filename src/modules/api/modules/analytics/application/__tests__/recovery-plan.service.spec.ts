import { Test, TestingModule } from '@nestjs/testing';

import { LoggerProviderService } from '@/core/providers';

import { PlannedExpenseStatus } from '../../../expenses/domain/expenses';
import { FinancialHealthService } from '../financial-health.service';
import { RecoveryPlanService } from '../recovery-plan.service';

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const mockHealth = { getOrCalculateScore: jest.fn() };
const mockFinancesRepo = { findByUserId: jest.fn() };
const mockBudgetRepo = { findDefaultActiveByOwnerId: jest.fn(), findAllByFinancesId: jest.fn() };
const mockExpenseRepo = { findByBudget: jest.fn() };
const mockGoalsRepo = { find: jest.fn() };
const mockTransactionRepo = { getGoalSummary: jest.fn() };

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
        { provide: 'FinancesRepository', useValue: mockFinancesRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'PlannedExpenseRepository', useValue: mockExpenseRepo },
        { provide: 'GoalsRepository', useValue: mockGoalsRepo },
        { provide: 'TransactionRepository', useValue: mockTransactionRepo },
      ],
    }).compile();
    service = module.get(RecoveryPlanService);

    mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio() });
    mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue({ id: 'b1' });
    mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'f1' });
    mockBudgetRepo.findAllByFinancesId.mockResolvedValue([]);
    mockExpenseRepo.findByBudget.mockResolvedValue([]);
    mockGoalsRepo.find.mockResolvedValue([]);
  });

  it.each(['none', 'unknown', 'low', 'manageable', 'moderate'])(
    'does not open the plan at level %s and does not read anything else',
    async (level) => {
      mockHealth.getOrCalculateScore.mockResolvedValue({ debtRatio: debtRatio({ level }) });

      const plan = await service.getPlan('u1');

      expect(plan.eligible).toBe(false);
      expect(plan.actionsEnabled).toBe(false);
      expect(mockBudgetRepo.findDefaultActiveByOwnerId).not.toHaveBeenCalled();
      expect(mockExpenseRepo.findByBudget).not.toHaveBeenCalled();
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
    expect(plan.emergencyFund.goals).toEqual([{ id: 'g1', name: 'Fondo', balance: 6_000_000 }]);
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
});
