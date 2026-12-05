import { Test, TestingModule } from '@nestjs/testing';

import { LoggerProviderService } from '@/core/providers';

import { GoalInterestService } from '../goal-interest.service';

const mockLogger = { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

const day = (iso: string) => new Date(`${iso}T00:00:00`);

const makeManager = (opts: {
  goal?: Record<string, unknown> | null;
  contributions?: number;
  interest?: number;
}) => {
  const goal =
    opts.goal === undefined
      ? {
          id: 'goal-1',
          userId: 'user-1',
          name: 'Fondo',
          accountId: 'acc-1',
          lastInterestDate: '2026-06-01',
          createdAt: day('2026-01-01'),
        }
      : opts.goal;
  return {
    findOne: jest.fn().mockResolvedValue(goal),
    query: jest
      .fn()
      .mockResolvedValueOnce([{ total: String(opts.contributions ?? 1_000_000) }])
      .mockResolvedValueOnce([{ total: String(opts.interest ?? 0) }]),
    save: jest.fn().mockImplementation((_entity, data) => Promise.resolve({ id: 'tx-1', ...data })),
    update: jest.fn().mockResolvedValue({}),
  };
};

const input = (overrides = {}) => ({
  goalId: 'goal-1',
  annualRatePct: 12,
  frequency: 'monthly' as const,
  budgetId: 'budget-1',
  categoryId: 'cat-1',
  today: day('2026-07-01'),
  ...overrides,
});

describe('GoalInterestService', () => {
  let service: GoalInterestService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GoalInterestService, { provide: LoggerProviderService, useValue: mockLogger }],
    }).compile();
    service = module.get(GoalInterestService);
    jest.clearAllMocks();
  });

  it('con 0 % nunca crea movimiento ni toca la meta', async () => {
    const manager = makeManager({});
    const result = await service.accrue(manager as never, input({ annualRatePct: 0 }));
    expect(result).toBeNull();
    expect(manager.findOne).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('12 % E.A. mensual sobre 1.000.000 abona 9.488,79 (≈ 9.489) y deja el mes cerrado', async () => {
    const manager = makeManager({});
    const result = await service.accrue(manager as never, input());
    expect(result).not.toBeNull();
    expect(manager.save).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        amount: 9488.79,
        type: 'interest',
        budgetId: 'budget-1',
        savingGoalId: 'goal-1',
      }),
    );
    const [, , patch] = manager.update.mock.calls[0];
    expect(patch.lastInterestDate.getMonth()).toBe(6);
    expect(patch.lastInterestDate.getDate()).toBe(1);
  });

  it('un mes de 31 días abona lo mismo que uno de 30', async () => {
    const manager = makeManager({
      goal: {
        id: 'goal-1',
        userId: 'user-1',
        name: 'Fondo',
        accountId: 'acc-1',
        lastInterestDate: '2026-07-01',
      },
    });
    await service.accrue(manager as never, input({ today: day('2026-08-01') }));
    expect(manager.save).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amount: 9488.79 }),
    );
  });

  it('10 % E.A. diario abona el día siguiente sobre el saldo con rendimientos previos', async () => {
    const manager = makeManager({
      goal: {
        id: 'goal-1',
        userId: 'user-1',
        name: 'Fondo',
        accountId: 'acc-1',
        lastInterestDate: '2026-06-30',
      },
      contributions: 1_000_000,
      interest: 7_000,
    });
    await service.accrue(
      manager as never,
      input({ annualRatePct: 10, frequency: 'daily', today: day('2026-07-01') }),
    );
    const [, saved] = manager.save.mock.calls[0];
    // 1.007.000 * ((1,10)^(1/365) - 1) ≈ 263
    expect(saved.amount).toBeGreaterThan(260);
    expect(saved.amount).toBeLessThan(266);
  });

  it('no abona si todavía no toca (idempotente por período)', async () => {
    const manager = makeManager({
      goal: {
        id: 'goal-1',
        userId: 'user-1',
        name: 'Fondo',
        accountId: 'acc-1',
        lastInterestDate: '2026-07-01',
      },
    });
    const result = await service.accrue(manager as never, input());
    expect(result).toBeNull();
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('sin saldo al inicio del período lo da por cerrado sin crear movimiento', async () => {
    const manager = makeManager({ contributions: 0 });
    const result = await service.accrue(manager as never, input());
    expect(result).toBeNull();
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.update).toHaveBeenCalledTimes(1);
  });

  it('por debajo del monto mínimo no crea movimiento ni cierra el período', async () => {
    const manager = makeManager({ contributions: 0.5 });
    const result = await service.accrue(manager as never, input({ annualRatePct: 1 }));
    expect(result).toBeNull();
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('si la meta no existe no hace nada', async () => {
    const manager = makeManager({ goal: null });
    const result = await service.accrue(manager as never, input());
    expect(result).toBeNull();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('un cambio de tasa aplica solo al período por abonar, sin reescribir lo anterior', async () => {
    const manager = makeManager({ interest: 9_489 });
    await service.accrue(manager as never, input({ annualRatePct: 6 }));
    const [, saved] = manager.save.mock.calls[0];
    // 1.009.489 * ((1,06)^(1/12) - 1) ≈ 4.917
    expect(saved.amount).toBeGreaterThan(4_900);
    expect(saved.amount).toBeLessThan(4_930);
    expect(manager.update).toHaveBeenCalledTimes(1);
  });
});
