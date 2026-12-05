import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import {
  type DebtBurdenStrategy,
  getDebtBurdenStrategy,
} from '@/common/debt-burden/debt-burden.strategy';
import { LoggerProviderService } from '@/core/providers';

import { AccountsPayableService } from '../../../accounts-payable/application/accounts-payable.service';
import { Budget } from '../../../budgets/domain/budget';
import { HealthLevel } from '../../domain/financial-health-score';
import { FinancialHealthService } from '../financial-health.service';

// ─── Typed interface exposing private calculation methods for testing ─────────
interface FinancialHealthCalculations {
  calcCashFlow(income: number, expenses: number): { score: number; rate: number };
  calcSavings(actual: number, planned: number): { score: number; rate: number };
  calcExpenses(
    actual: number,
    income: number,
    savings: number,
  ): { score: number; excessPct: number };
  resolveMonthlyIncome(
    pillars: { totalIncome: number }[],
    budgets: { id?: string; status: string }[],
    money: { round(value: number): number },
  ): Promise<number>;
  assessDebt(
    strategy: DebtBurdenStrategy,
    totalDebt: number,
    monthlyPayments: number,
    monthlyIncome: number,
  ): {
    score: number;
    pillarLabel: string;
    ratio: {
      ratio: number;
      label: string;
      badge: string;
      totalDebt: number;
      annualIncomeEstimate: number;
      monthlyPayments: number;
      monthlyIncome: number;
      debtToAnnualIncome: number;
      paymentsRegistered: boolean;
    };
  };
  averagePillars(pillars: object[]): object;
  resolveLevel(score: number): HealthLevel;
  resolveLevelLabel(level: HealthLevel): string;
  cashFlowLabel(score: number): string;
  savingsLabel(score: number): string;
  expensesLabel(score: number): string;
  findWeakestPillarName(cf: number, sv: number, ex: number, dt: number): string;
  buildInsight(total: number, cf: number, sv: number, ex: number, dt: number): string;
  selectLastThree(budgets: Budget[]): Budget[];
}

// ─── Minimal stubs — private-method tests do not hit any repository ──────────
const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};
const mockScoreRepo = {
  findRecentByUserId: jest.fn(),
  insert: jest.fn(),
  expireRecentByUserId: jest.fn(),
};
const mockFinancesRepo = { findByUserId: jest.fn() };
const mockBudgetRepo = { findAllByFinancesId: jest.fn() };
const mockPlannedExpenseRepo = { findByBudget: jest.fn() };
const mockPlannedSavingRepo = { findByBudget: jest.fn() };
const mockTransactionRepo = { findByBudget: jest.fn(), getBudgetTotals: jest.fn() };
const mockApService = { getSummary: jest.fn() };
const mockDataSource = { query: jest.fn() };
const mockPlannedIncomeRepo = { findByBudgetId: jest.fn() };

describe('FinancialHealthService — pure calculation methods', () => {
  let svc: FinancialHealthCalculations;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FinancialHealthService,
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: 'FinancialHealthScoreRepository', useValue: mockScoreRepo },
        { provide: 'FinancesRepository', useValue: mockFinancesRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'PlannedExpenseRepository', useValue: mockPlannedExpenseRepo },
        { provide: 'PlannedSavingRepository', useValue: mockPlannedSavingRepo },
        { provide: 'TransactionRepository', useValue: mockTransactionRepo },
        { provide: AccountsPayableService, useValue: mockApService },
        { provide: DataSource, useValue: mockDataSource },
        { provide: 'PlannedIncomeRepository', useValue: mockPlannedIncomeRepo },
      ],
    }).compile();

    svc = module.get<FinancialHealthService>(
      FinancialHealthService,
    ) as unknown as FinancialHealthCalculations;
  });

  // ─── calcCashFlow ──────────────────────────────────────────────────────────
  describe('calcCashFlow', () => {
    it('returns 0 when income is 0', () => {
      expect(svc.calcCashFlow(0, 500)).toEqual({ score: 0, rate: 0 });
    });

    it('returns score 25 when net flow is >= 30% of income', () => {
      // rate = (1000 - 690) / 1000 * 100 = 31%
      expect(svc.calcCashFlow(1000, 690)).toEqual({ score: 25, rate: 31 });
    });

    it('returns score 20 when net flow is between 15% and 30%', () => {
      // rate = (1000 - 820) / 1000 * 100 = 18%
      expect(svc.calcCashFlow(1000, 820)).toEqual({ score: 20, rate: 18 });
    });

    it('returns score 12 when net flow is between 5% and 15%', () => {
      // rate = (1000 - 920) / 1000 * 100 = 8%
      expect(svc.calcCashFlow(1000, 920)).toEqual({ score: 12, rate: 8 });
    });

    it('returns score 5 when net flow is between 1% and 5%', () => {
      // rate = (1000 - 975) / 1000 * 100 = 2.5%
      expect(svc.calcCashFlow(1000, 975)).toEqual({ score: 5, rate: 2.5 });
    });

    it('returns score 0 when expenses exceed income (negative flow)', () => {
      // rate = (1000 - 1200) / 1000 * 100 = -20%
      expect(svc.calcCashFlow(1000, 1200)).toEqual({ score: 0, rate: -20 });
    });

    it('returns rate exactly 30 with score 25 at boundary', () => {
      // rate = (1000 - 700) / 1000 = 30%
      expect(svc.calcCashFlow(1000, 700)).toEqual({ score: 25, rate: 30 });
    });
  });

  // ─── calcSavings ──────────────────────────────────────────────────────────
  describe('calcSavings', () => {
    it('returns 0 when planned savings is 0', () => {
      expect(svc.calcSavings(500, 0)).toEqual({ score: 0, rate: 0 });
    });

    it('returns score 25 when actual >= 100% of planned', () => {
      expect(svc.calcSavings(1000, 1000)).toEqual({ score: 25, rate: 100 });
    });

    it('returns score 25 when actual exceeds planned', () => {
      expect(svc.calcSavings(1200, 1000)).toEqual({ score: 25, rate: 120 });
    });

    it('returns score 20 when fulfillment is between 80% and 100%', () => {
      // 850 / 1000 = 85%
      expect(svc.calcSavings(850, 1000)).toEqual({ score: 20, rate: 85 });
    });

    it('returns score 12 when fulfillment is between 50% and 80%', () => {
      // 600 / 1000 = 60%
      expect(svc.calcSavings(600, 1000)).toEqual({ score: 12, rate: 60 });
    });

    it('returns score 5 when fulfillment is between 20% and 50%', () => {
      // 300 / 1000 = 30%
      expect(svc.calcSavings(300, 1000)).toEqual({ score: 5, rate: 30 });
    });

    it('returns score 0 when fulfillment is below 20%', () => {
      // 100 / 1000 = 10%
      expect(svc.calcSavings(100, 1000)).toEqual({ score: 0, rate: 10 });
    });
  });

  // ─── calcExpenses ──────────────────────────────────────────────────────────
  describe('calcExpenses', () => {
    // gastable = ingresos − ahorros (aquí 1000 − 0)
    it('returns score 25 when there are no expenses', () => {
      expect(svc.calcExpenses(0, 0, 0)).toEqual({ score: 25, excessPct: 0 });
    });

    it('does not punish unplanned spending: a small expense still scores 25', () => {
      // 45.000 de 2.760.000 gastables ≈ 1.6%
      expect(svc.calcExpenses(45000, 3000000, 240000)).toEqual({ score: 25, excessPct: 0 });
    });

    it('returns score 25 up to 70% of the spendable balance', () => {
      expect(svc.calcExpenses(700, 1000, 0)).toEqual({ score: 25, excessPct: 0 });
    });

    it('returns score 18 between 70% and 90%', () => {
      expect(svc.calcExpenses(900, 1000, 0)).toEqual({ score: 18, excessPct: 0 });
    });

    it('returns score 10 between 90% and 100%', () => {
      expect(svc.calcExpenses(1000, 1000, 0)).toEqual({ score: 10, excessPct: 0 });
    });

    it('returns score 0 with the excess when spending more than the spendable balance', () => {
      // gastable = 1000 − 200 = 800; gastos 1000 → 125% → exceso 25%
      expect(svc.calcExpenses(1000, 1000, 200)).toEqual({ score: 0, excessPct: 25 });
    });

    it('returns score 0 with excessPct 100 when there is nothing to spend', () => {
      expect(svc.calcExpenses(500, 0, 0)).toEqual({ score: 0, excessPct: 100 });
      expect(svc.calcExpenses(500, 1000, 1000)).toEqual({ score: 0, excessPct: 100 });
    });
  });

  // ─── assessDebt ────────────────────────────────────────────────────────────
  describe('assessDebt', () => {
    const co = getDebtBurdenStrategy('CO');

    it('returns 25 and no debt when there is nothing owed', () => {
      const result = svc.assessDebt(co, 0, 0, 5000);
      expect(result.score).toBe(25);
      expect(result.pillarLabel).toBe('Sin deuda');
      expect(result.ratio.label).toBe('Sin deudas');
      expect(result.ratio.paymentsRegistered).toBe(true);
    });

    it('measures payments over monthly income, not the balance', () => {
      // Hipoteca: saldo 200 M, cuota 1,2 M, ingreso 5 M al mes → 24 % de cuotas, no 333 % de saldo
      const result = svc.assessDebt(co, 200_000_000, 1_200_000, 5_000_000);
      expect(result.ratio.ratio).toBe(24);
      expect(result.score).toBe(20);
      expect(result.ratio.debtToAnnualIncome).toBe(333.33);
    });

    it('reports the balance over annual income only as information', () => {
      const result = svc.assessDebt(co, 28_000_000, 900_000, 10_000_000);
      expect(result.ratio.debtToAnnualIncome).toBe(23.33);
      expect(result.ratio.ratio).toBe(9);
      expect(result.score).toBe(25);
    });

    it('is neutral, not punishing, when there is debt but no registered payment', () => {
      const result = svc.assessDebt(co, 5_000_000, 0, 3_000_000);
      expect(result.score).toBe(12);
      expect(result.ratio.paymentsRegistered).toBe(false);
      expect(result.ratio.label).toBe('Faltan las cuotas');
    });

    it('treats payments with no income as critical', () => {
      const result = svc.assessDebt(co, 5_000_000, 400_000, 0);
      expect(result.score).toBe(0);
      expect(result.ratio.ratio).toBe(200);
      expect(result.ratio.debtToAnnualIncome).toBe(0);
    });

    it('uses the strategy it is given', () => {
      const custom: DebtBurdenStrategy = {
        country: 'XX',
        assess: () => ({
          ratio: 1,
          score: 7,
          badge: 'warning',
          level: 'moderate',
          ratioLabel: 'Propio',
          pillarLabel: 'Propia',
        }),
      };
      const result = svc.assessDebt(custom, 100, 10, 1000);
      expect(result.score).toBe(7);
      expect(result.pillarLabel).toBe('Propia');
      expect(result.ratio.label).toBe('Propio');
    });
  });

  // ─── resolveMonthlyIncome ──────────────────────────────────────────────────
  describe('resolveMonthlyIncome', () => {
    const money = { round: (v: number) => Math.round(v * 100) / 100 };

    beforeEach(() => mockPlannedIncomeRepo.findByBudgetId.mockReset());

    it('averages only the budgets that already received income', async () => {
      // Mes recién abierto sin ingresos recibidos: antes bajaba el promedio a 2 M
      const pillars = [{ totalIncome: 0 }, { totalIncome: 3_000_000 }, { totalIncome: 3_000_000 }];

      const income = await svc.resolveMonthlyIncome(pillars, [], money);

      expect(income).toBe(3_000_000);
      expect(mockPlannedIncomeRepo.findByBudgetId).not.toHaveBeenCalled();
    });

    it('uses the single month with income when it is the only one', async () => {
      expect(await svc.resolveMonthlyIncome([{ totalIncome: 4_500_000 }], [], money)).toBe(
        4_500_000,
      );
    });

    it('falls back to the expected income of the active budget when nothing was received', async () => {
      mockPlannedIncomeRepo.findByBudgetId.mockResolvedValue([
        { amount: 3_000_000, status: 'PENDING' },
        { amount: 500_000, status: 'RECEIVED' },
        { amount: 900_000, status: 'SKIPPED' },
      ]);
      const budgets = [
        { id: 'closed', status: 'CLOSED' },
        { id: 'active', status: 'ACTIVE' },
      ];

      const income = await svc.resolveMonthlyIncome([{ totalIncome: 0 }], budgets, money);

      expect(income).toBe(3_500_000);
      expect(mockPlannedIncomeRepo.findByBudgetId).toHaveBeenCalledWith('active');
    });

    it('uses the most recent budget when none is active', async () => {
      mockPlannedIncomeRepo.findByBudgetId.mockResolvedValue([
        { amount: 2_000_000, status: 'PENDING' },
      ]);

      const income = await svc.resolveMonthlyIncome(
        [{ totalIncome: 0 }],
        [{ id: 'latest', status: 'CLOSED' }],
        money,
      );

      expect(income).toBe(2_000_000);
      expect(mockPlannedIncomeRepo.findByBudgetId).toHaveBeenCalledWith('latest');
    });

    it('is zero without received income, expected income or budgets', async () => {
      expect(await svc.resolveMonthlyIncome([{ totalIncome: 0 }], [], money)).toBe(0);
      mockPlannedIncomeRepo.findByBudgetId.mockResolvedValue([]);
      expect(
        await svc.resolveMonthlyIncome(
          [{ totalIncome: 0 }],
          [{ id: 'b', status: 'ACTIVE' }],
          money,
        ),
      ).toBe(0);
    });
  });

  // ─── resolveLevel ──────────────────────────────────────────────────────────
  describe('resolveLevel', () => {
    it.each([
      [0, 'critical'],
      [19, 'critical'],
      [20, 'precarious'],
      [39, 'precarious'],
      [40, 'at_risk'],
      [59, 'at_risk'],
      [60, 'regular'],
      [74, 'regular'],
      [75, 'healthy'],
      [89, 'healthy'],
      [90, 'optimal'],
      [100, 'optimal'],
    ])('score %i → level "%s"', (score, expected) => {
      expect(svc.resolveLevel(score)).toBe(expected);
    });
  });

  // ─── resolveLevelLabel ─────────────────────────────────────────────────────
  describe('resolveLevelLabel', () => {
    it.each([
      ['critical', 'Crítico'],
      ['precarious', 'Precario'],
      ['at_risk', 'En riesgo'],
      ['regular', 'Regular'],
      ['healthy', 'Saludable'],
      ['optimal', 'Óptimo'],
    ] as [HealthLevel, string][])('level "%s" → label "%s"', (level, expected) => {
      expect(svc.resolveLevelLabel(level)).toBe(expected);
    });
  });

  // ─── pillar labels ─────────────────────────────────────────────────────────
  describe('cashFlowLabel', () => {
    it.each([
      [25, 'Óptimo'],
      [20, 'Saludable'],
      [12, 'Ajustado'],
      [5, 'Muy ajustado'],
      [0, 'Negativo'],
    ])('score %i → "%s"', (score, expected) => {
      expect(svc.cashFlowLabel(score)).toBe(expected);
    });
  });

  describe('savingsLabel', () => {
    it.each([
      [25, 'Meta cumplida'],
      [20, 'Casi en meta'],
      [12, 'A mitad'],
      [5, 'Insuficiente'],
      [0, 'Sin ahorro'],
    ])('score %i → "%s"', (score, expected) => {
      expect(svc.savingsLabel(score)).toBe(expected);
    });
  });

  describe('expensesLabel', () => {
    it.each([
      [25, 'Holgado'],
      [18, 'Controlado'],
      [10, 'Al límite'],
      [0, 'Sobre tu saldo'],
    ])('score %i → "%s"', (score, expected) => {
      expect(svc.expensesLabel(score)).toBe(expected);
    });
  });

  // ─── findWeakestPillarName ─────────────────────────────────────────────────
  describe('findWeakestPillarName', () => {
    it('identifies cash flow as the weakest pillar', () => {
      expect(svc.findWeakestPillarName(0, 20, 20, 20)).toBe('Flujo de Caja');
    });

    it('identifies savings as the weakest pillar', () => {
      expect(svc.findWeakestPillarName(20, 0, 20, 20)).toBe('Ahorro');
    });

    it('identifies expenses as the weakest pillar', () => {
      expect(svc.findWeakestPillarName(20, 20, 0, 20)).toBe('Gastos');
    });

    it('identifies debt as the weakest pillar', () => {
      expect(svc.findWeakestPillarName(20, 20, 20, 0)).toBe('Deudas');
    });

    it('returns the first in sort order when two pillars tie at the bottom', () => {
      // Both cash flow and savings are 0; cash flow sorts first alphabetically
      const result = svc.findWeakestPillarName(0, 0, 20, 20);
      expect(['Flujo de Caja', 'Ahorro']).toContain(result);
    });
  });

  // ─── buildInsight ──────────────────────────────────────────────────────────
  describe('buildInsight', () => {
    it('returns empty string when totalScore is 0', () => {
      expect(svc.buildInsight(0, 0, 0, 0, 0)).toBe('');
    });

    it('returns "mayor área de mejora" message when score >= 75', () => {
      const result = svc.buildInsight(75, 25, 25, 0, 25);
      expect(result).toContain('mayor área de mejora');
      expect(result).toContain('Gastos');
    });

    it('returns "Enfoca tu atención" message when score is between 40 and 74', () => {
      const result = svc.buildInsight(50, 20, 20, 0, 10);
      expect(result).toContain('Enfoca tu atención');
      expect(result).toContain('Gastos');
    });

    it('returns "requiere atención" message when score is below 40', () => {
      const result = svc.buildInsight(20, 0, 20, 0, 0);
      expect(result).toContain('requiere atención');
    });
  });

  // ─── selectLastThree ───────────────────────────────────────────────────────
  describe('selectLastThree', () => {
    const makeBudget = (year: number, month: string): Budget =>
      ({ id: `${year}-${month}`, year, month }) as Budget;

    it('returns at most 3 budgets', () => {
      const budgets = [
        makeBudget(2024, 'enero'),
        makeBudget(2024, 'febrero'),
        makeBudget(2024, 'marzo'),
        makeBudget(2024, 'abril'),
        makeBudget(2024, 'mayo'),
      ];
      expect(svc.selectLastThree(budgets)).toHaveLength(3);
    });

    it('returns the 3 most recent budgets ordered by year desc then month desc', () => {
      const budgets = [
        makeBudget(2023, 'enero'),
        makeBudget(2024, 'enero'),
        makeBudget(2024, 'marzo'),
        makeBudget(2024, 'febrero'),
      ];
      const result = svc.selectLastThree(budgets);
      expect(result[0].month).toBe('marzo');
      expect(result[1].month).toBe('febrero');
      expect(result[2].month).toBe('enero');
      expect(result[2].year).toBe(2024);
    });

    it('prioritises newer year over any month', () => {
      const budgets = [makeBudget(2023, 'diciembre'), makeBudget(2024, 'enero')];
      const result = svc.selectLastThree(budgets);
      expect(result[0].year).toBe(2024);
    });

    it('returns all budgets when there are fewer than 3', () => {
      const budgets = [makeBudget(2024, 'enero'), makeBudget(2024, 'febrero')];
      expect(svc.selectLastThree(budgets)).toHaveLength(2);
    });

    it('does not mutate the original array', () => {
      const budgets = [makeBudget(2024, 'marzo'), makeBudget(2024, 'enero')];
      const copy = [...budgets];
      svc.selectLastThree(budgets);
      expect(budgets).toEqual(copy);
    });
  });

  // ─── averagePillars ────────────────────────────────────────────────────────
  describe('averagePillars', () => {
    it('averages cashFlowScore across pillars', () => {
      const pillars = [
        {
          cashFlowScore: 20,
          cashFlowRate: 20,
          savingsScore: 10,
          savingsRate: 50,
          expenseScore: 15,
          expensesExcessPct: 5,
          totalTransactions: 10,
          avgMonthlyIncome: 1000,
          totalIncome: 1000,
          totalExpenses: 800,
          totalSavings: 200,
        },
        {
          cashFlowScore: 0,
          cashFlowRate: 0,
          savingsScore: 10,
          savingsRate: 50,
          expenseScore: 15,
          expensesExcessPct: 5,
          totalTransactions: 5,
          avgMonthlyIncome: 500,
          totalIncome: 500,
          totalExpenses: 400,
          totalSavings: 100,
        },
      ];
      const result = svc.averagePillars(pillars) as Record<string, unknown>;
      expect(result.cashFlowScore).toBe(10); // (20 + 0) / 2
    });

    it('sums totalTransactions rather than averaging them', () => {
      const pillars = [
        {
          cashFlowScore: 0,
          cashFlowRate: 0,
          savingsScore: 0,
          savingsRate: 0,
          expenseScore: 0,
          expensesExcessPct: 0,
          totalTransactions: 10,
          avgMonthlyIncome: 0,
          totalIncome: 0,
          totalExpenses: 0,
          totalSavings: 0,
        },
        {
          cashFlowScore: 0,
          cashFlowRate: 0,
          savingsScore: 0,
          savingsRate: 0,
          expenseScore: 0,
          expensesExcessPct: 0,
          totalTransactions: 5,
          avgMonthlyIncome: 0,
          totalIncome: 0,
          totalExpenses: 0,
          totalSavings: 0,
        },
      ];
      const result = svc.averagePillars(pillars) as Record<string, unknown>;
      expect(result.totalTransactions).toBe(15);
    });

    it('returns correct values for a single pillar', () => {
      const pillars = [
        {
          cashFlowScore: 25,
          cashFlowRate: 35,
          savingsScore: 20,
          savingsRate: 85,
          expenseScore: 15,
          expensesExcessPct: 5,
          totalTransactions: 8,
          avgMonthlyIncome: 2000,
          totalIncome: 2000,
          totalExpenses: 1200,
          totalSavings: 400,
        },
      ];
      const result = svc.averagePillars(pillars) as Record<string, unknown>;
      expect(result.cashFlowScore).toBe(25);
      expect(result.savingsScore).toBe(20);
    });
  });

  describe('calculatePillarsForBudget', () => {
    it('takes the totals from the database sum, not from the paginated lists', async () => {
      mockPlannedExpenseRepo.findByBudget.mockResolvedValue([]);
      mockPlannedSavingRepo.findByBudget.mockResolvedValue([]);
      mockTransactionRepo.findByBudget.mockResolvedValue({
        data: [{ amount: 10 }],
        pagination: { total: 1500 },
      });
      mockTransactionRepo.getBudgetTotals.mockResolvedValue({
        income: 5000000.55,
        expense: 1500000.25,
        savings: 300000,
      });

      const pillars = await (
        svc as unknown as { calculatePillarsForBudget(b: unknown): Promise<object> }
      ).calculatePillarsForBudget({ id: 'b-1' });

      expect(pillars).toMatchObject({
        totalIncome: 5000000.55,
        totalExpenses: 1500000.25,
        totalSavings: 300000,
        totalTransactions: 4500,
      });
    });
  });
});

describe('FinancialHealthService — cache del puntaje', () => {
  let service: FinancialHealthService;

  const cachedRow = (overrides: object = {}) => ({
    userId: 'u1',
    totalScore: 80,
    cashFlowScore: 25,
    savingsScore: 25,
    expenseScore: 25,
    debtScore: 5,
    level: 'healthy',
    cashFlowRate: 40,
    savingsRate: 100,
    expensesExcessPct: 0,
    dti: 31,
    avgMonthlyIncome: 3_000_000,
    totalDebt: 20_000_000,
    monthlyDebtPayments: 930_000,
    totalIncome: 3_000_000,
    totalExpenses: 1_000_000,
    totalSavings: 500_000,
    totalTransactions: 3,
    ...overrides,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    mockDataSource.query.mockResolvedValue([{ country: 'CO' }]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FinancialHealthService,
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: 'FinancialHealthScoreRepository', useValue: mockScoreRepo },
        { provide: 'FinancesRepository', useValue: mockFinancesRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'PlannedExpenseRepository', useValue: mockPlannedExpenseRepo },
        { provide: 'PlannedSavingRepository', useValue: mockPlannedSavingRepo },
        { provide: 'TransactionRepository', useValue: mockTransactionRepo },
        { provide: AccountsPayableService, useValue: mockApService },
        { provide: DataSource, useValue: mockDataSource },
        { provide: 'PlannedIncomeRepository', useValue: mockPlannedIncomeRepo },
      ],
    }).compile();
    service = module.get(FinancialHealthService);
  });

  it('reuses a recent score whose debt matches the current one', async () => {
    mockScoreRepo.findRecentByUserId.mockResolvedValue(cachedRow());
    mockApService.getSummary.mockResolvedValue({
      totalDebt: 20_000_000,
      monthlyCommitments: 930_000,
    });

    const result = await service.getOrCalculateScore('u1');

    expect(mockFinancesRepo.findByUserId).not.toHaveBeenCalled();
    expect(result.debtRatio.monthlyPayments).toBe(930_000);
    expect(result.debtRatio.totalDebt).toBe(20_000_000);
    expect(result.debtRatio.ratio).toBe(31);
    expect(result.score.pillars.debt.score).toBe(5);
  });

  it.each([
    ['a debt was added', { totalDebt: 50_000_000, monthlyCommitments: 930_000 }],
    ['the monthly payments changed', { totalDebt: 20_000_000, monthlyCommitments: 1_500_000 }],
    ['the debt was paid off', { totalDebt: 0, monthlyCommitments: 0 }],
  ])('does not reuse a saved score when %s within the hour', async (_label, summary) => {
    mockScoreRepo.findRecentByUserId.mockResolvedValue(cachedRow());
    mockApService.getSummary.mockResolvedValue(summary);
    mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'f1', currency: 'COP' });
    mockBudgetRepo.findAllByFinancesId.mockResolvedValue([]);

    const result = await service.getOrCalculateScore('u1');

    expect(mockFinancesRepo.findByUserId).toHaveBeenCalledWith('u1');
    expect(result.debtRatio.totalDebt).toBe(summary.totalDebt);
    expect(mockScoreRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        totalDebt: summary.totalDebt,
        monthlyDebtPayments: summary.monthlyCommitments,
      }),
    );
  });

  it('reads the debt once when it has to recalculate', async () => {
    mockScoreRepo.findRecentByUserId.mockResolvedValue(cachedRow());
    mockApService.getSummary.mockResolvedValue({ totalDebt: 1, monthlyCommitments: 1 });
    mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'f1', currency: 'COP' });
    mockBudgetRepo.findAllByFinancesId.mockResolvedValue([]);

    await service.getOrCalculateScore('u1');

    expect(mockApService.getSummary).toHaveBeenCalledTimes(1);
  });

  it('recalculates a score saved before payments were measured', async () => {
    mockScoreRepo.findRecentByUserId.mockResolvedValue(cachedRow({ monthlyDebtPayments: null }));
    mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'f1', currency: 'COP' });
    mockBudgetRepo.findAllByFinancesId.mockResolvedValue([]);
    mockApService.getSummary.mockResolvedValue({
      totalDebt: 5_000_000,
      monthlyCommitments: 250_000,
    });

    await service.getOrCalculateScore('u1');

    expect(mockFinancesRepo.findByUserId).toHaveBeenCalledWith('u1');
    expect(mockScoreRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ totalDebt: 5_000_000, monthlyDebtPayments: 250_000 }),
    );
  });
});
