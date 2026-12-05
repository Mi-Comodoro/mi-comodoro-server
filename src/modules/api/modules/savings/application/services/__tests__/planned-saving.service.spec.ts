import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';

import { PlannedSavingStatus } from '../../../domain/savings-planned';
import { GoalInterestService } from '../goal-interest.service';
import { PlannedSavingService } from '../planned-saving.service';

const mockPlannedSavingRepo = {
  findByBudget: jest.fn(),
  findById: jest.fn(),
  save: jest.fn(),
  saveMany: jest.fn(),
  update: jest.fn(),
  findByGoalId: jest.fn(),
};
const mockGoalsRepo = { findByIdAndUser: jest.fn(), findById: jest.fn(), update: jest.fn() };
const mockGoalHistoryRepo = { add: jest.fn() };
const mockBudgetRepo = { findById: jest.fn(), findDefaultActiveByOwnerId: jest.fn() };
const mockCategoryRepo = { findByType: jest.fn() };
const mockAccountRepo = { findPrimaryByUserId: jest.fn(), findByIdAndUser: jest.fn() };
const mockAllocationRepo = { find: jest.fn() };
const mockGoalInterest = { accrue: jest.fn() };
const mockManager = { update: jest.fn(), save: jest.fn() };
const mockDataSource = {
  transaction: jest.fn(),
  getRepository: jest.fn(),
  query: jest.fn().mockResolvedValue([{ currency: 'COP' }]),
};
const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

const makeBudget = (overrides = {}) => ({
  id: 'budget-1',
  ownerId: 'user-1',
  status: 'ACTIVE',
  ...overrides,
});

const makeSaving = (overrides = {}) => ({
  id: 'ps-1',
  budgetId: 'budget-1',
  amount: 500,
  status: PlannedSavingStatus.PENDING,
  savingGoalId: 'goal-1',
  accountId: 'acc-1',
  ...overrides,
});

const mockUserRepo = { findTimezoneById: jest.fn().mockResolvedValue('America/Bogota') };

describe('PlannedSavingService', () => {
  let service: PlannedSavingService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlannedSavingService,
        { provide: 'PlannedSavingRepository', useValue: mockPlannedSavingRepo },
        { provide: 'GoalsRepository', useValue: mockGoalsRepo },
        { provide: 'GoalHistoryRepository', useValue: mockGoalHistoryRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'CategoryRepository', useValue: mockCategoryRepo },
        { provide: 'AccountRepository', useValue: mockAccountRepo },
        { provide: 'UserRepository', useValue: mockUserRepo },
        { provide: 'SavingAllocationRepository', useValue: mockAllocationRepo },
        { provide: GoalInterestService, useValue: mockGoalInterest },
        { provide: DataSource, useValue: mockDataSource },
        { provide: LoggerProviderService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<PlannedSavingService>(PlannedSavingService);
    jest.clearAllMocks();
    mockDataSource.transaction.mockImplementation((cb: (m: typeof mockManager) => unknown) =>
      cb(mockManager),
    );
    mockManager.update.mockResolvedValue(undefined);
    mockManager.save.mockResolvedValue({ id: 'tx-1' });
    mockGoalInterest.accrue.mockResolvedValue(null);
  });

  // ─── findByBudget ──────────────────────────────────────────────────────────
  describe('findByBudget', () => {
    it('throws NotFoundException when budget not found', async () => {
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.findByBudget('budget-1', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when user is not the owner', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'other-user' }));
      await expect(service.findByBudget('budget-1', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('returns planned savings for owned budget', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockPlannedSavingRepo.findByBudget.mockResolvedValue([makeSaving()]);
      const result = await service.findByBudget('budget-1', 'user-1');
      expect(result).toHaveLength(1);
    });
  });

  // ─── create ────────────────────────────────────────────────────────────────
  describe('create', () => {
    const baseDto = { budgetId: 'budget-1', amount: 500 };

    it('throws NotFoundException when budget not found', async () => {
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.create('user-1', baseDto as never)).rejects.toThrow(NotFoundException);
    });

    it('responde igual (404 «Budget not found») si el presupuesto no existe o es ajeno', async () => {
      mockBudgetRepo.findById.mockResolvedValueOnce(null);
      const missing = await service.create('user-1', baseDto as never).catch((e: unknown) => e);
      mockBudgetRepo.findById.mockResolvedValueOnce(makeBudget({ ownerId: 'other-user' }));
      const foreign = await service.create('user-1', baseDto as never).catch((e: unknown) => e);
      expect(missing).toBeInstanceOf(NotFoundException);
      expect(foreign).toBeInstanceOf(NotFoundException);
      expect((foreign as Error).message).toBe('Budget not found');
      expect((foreign as Error).message).toBe((missing as Error).message);
    });

    it('throws BadRequestException when budget is not active', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ status: 'CLOSED' }));
      await expect(service.create('user-1', baseDto as never)).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when plannedIncomeId not found in budget', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockDataSource.getRepository.mockReturnValue({ findOne: jest.fn().mockResolvedValue(null) });
      await expect(
        service.create('user-1', { ...baseDto, plannedIncomeId: 'income-1' } as never),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when savingGoalId goal not found', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue(null);
      await expect(
        service.create('user-1', { ...baseDto, savingGoalId: 'goal-1' } as never),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when goal has no accountId', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue({ id: 'goal-1', accountId: null });
      await expect(
        service.create('user-1', { ...baseDto, savingGoalId: 'goal-1' } as never),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates single saving linked to goal when savingGoalId provided', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue({ id: 'goal-1', accountId: 'acc-1' });
      mockPlannedSavingRepo.save.mockResolvedValue(makeSaving());
      const result = await service.create('user-1', {
        ...baseDto,
        savingGoalId: 'goal-1',
      } as never);
      expect(mockPlannedSavingRepo.save).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
    });

    it('creates single unlinked saving when no valid allocations exist', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockAllocationRepo.find.mockResolvedValue([]);
      mockPlannedSavingRepo.save.mockResolvedValue(makeSaving({ savingGoalId: undefined }));
      const result = await service.create('user-1', baseDto as never);
      expect(mockPlannedSavingRepo.save).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
    });

    it('distributes savings across allocations when they exist', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockAllocationRepo.find.mockResolvedValue([
        { goalId: 'goal-1', percentage: 60, goal: { accountId: 'acc-1' } },
        { goalId: 'goal-2', percentage: 40, goal: { accountId: 'acc-2' } },
      ]);
      mockPlannedSavingRepo.saveMany.mockResolvedValue([makeSaving(), makeSaving({ id: 'ps-2' })]);
      const result = await service.create('user-1', baseDto as never);
      expect(mockPlannedSavingRepo.saveMany).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(2);
    });

    it('allocates correct amounts based on percentage', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockAllocationRepo.find.mockResolvedValue([
        { goalId: 'goal-1', percentage: 60, goal: { accountId: 'acc-1' } },
        { goalId: 'goal-2', percentage: 40, goal: { accountId: 'acc-2' } },
      ]);
      mockPlannedSavingRepo.saveMany.mockImplementation((items: Array<{ amount: number }>) =>
        Promise.resolve(items),
      );
      await service.create('user-1', baseDto as never);
      expect(mockPlannedSavingRepo.saveMany).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ amount: 300 }),
          expect.objectContaining({ amount: 200 }),
        ]),
      );
    });
  });

  // ─── assignGoal ────────────────────────────────────────────────────────────
  describe('assignGoal', () => {
    it('throws NotFoundException when saving not found', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(null);
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws BadRequestException when saving is not PENDING', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(
        makeSaving({ status: PlannedSavingStatus.COMPLETED }),
      );
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws NotFoundException when budget not found', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException when user is not the budget owner', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'other-user' }));
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException when goal not found', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue(null);
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws BadRequestException when goal has no accountId', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue({ id: 'goal-1', accountId: null });
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws NotFoundException when repository update returns null', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue({ id: 'goal-1', accountId: 'acc-1' });
      mockPlannedSavingRepo.update.mockResolvedValue(null);
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('assigns goal and returns updated saving', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockGoalsRepo.findByIdAndUser.mockResolvedValue({ id: 'goal-1', accountId: 'acc-1' });
      mockPlannedSavingRepo.update.mockResolvedValue(makeSaving());
      const result = await service.assignGoal('ps-1', 'goal-1', 'user-1');
      expect(mockPlannedSavingRepo.update).toHaveBeenCalledWith('ps-1', {
        savingGoalId: 'goal-1',
        accountId: 'acc-1',
      });
      expect(result.id).toBe('ps-1');
    });
  });

  // ─── markAsDone ────────────────────────────────────────────────────────────
  describe('markAsDone', () => {
    it('throws NotFoundException when planned saving not found', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(null);
      await expect(service.markAsDone('ps-1', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when saving is already completed', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(
        makeSaving({ status: PlannedSavingStatus.COMPLETED }),
      );
      await expect(service.markAsDone('ps-1', 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when budget not found', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.markAsDone('ps-1', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when user is not the budget owner', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'other-user' }));
      await expect(service.markAsDone('ps-1', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when savings category not found', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockCategoryRepo.findByType.mockResolvedValue(null);
      mockGoalsRepo.findById.mockResolvedValue(null);
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue(null);
      await expect(service.markAsDone('ps-1', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('completes saving without interest when interestRate is 0', async () => {
      mockPlannedSavingRepo.findById
        .mockResolvedValueOnce(makeSaving())
        .mockResolvedValueOnce(makeSaving({ status: PlannedSavingStatus.COMPLETED }));
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-1' });
      mockGoalsRepo.findById.mockResolvedValue({
        id: 'goal-1',
        name: 'Viaje',
        accountId: 'acc-1',
        userId: 'user-1',
        status: 'IN_PROGRESS',
      });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue({ id: 'primary-acc' });
      mockAccountRepo.findByIdAndUser.mockResolvedValue({ interestRate: 0 });

      const result = await service.markAsDone('ps-1', 'user-1');

      expect(mockManager.update).toHaveBeenCalledTimes(1);
      expect(mockManager.save).toHaveBeenCalledTimes(1);
      expect(result.interestTransaction).toBeNull();
      expect(mockGoalInterest.accrue).not.toHaveBeenCalled();
    });

    it('delega el rendimiento al servicio con la tasa y la frecuencia de la cuenta', async () => {
      mockPlannedSavingRepo.findById
        .mockResolvedValueOnce(makeSaving())
        .mockResolvedValueOnce(makeSaving({ status: PlannedSavingStatus.COMPLETED }));
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-1' });
      mockGoalsRepo.findById.mockResolvedValue({
        id: 'goal-1',
        name: 'Viaje',
        accountId: 'acc-1',
        userId: 'user-1',
        status: 'IN_PROGRESS',
      });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue({ id: 'primary-acc' });
      mockAccountRepo.findByIdAndUser.mockResolvedValue({
        interestRate: 12,
        compoundingFrequency: 'daily',
      });
      mockGoalInterest.accrue.mockResolvedValue({ id: 'interest-tx' });

      const result = await service.markAsDone('ps-1', 'user-1');

      expect(mockManager.save).toHaveBeenCalledTimes(1);
      expect(mockGoalInterest.accrue).toHaveBeenCalledWith(
        mockManager,
        expect.objectContaining({
          goalId: 'goal-1',
          annualRatePct: 12,
          frequency: 'daily',
          budgetId: 'budget-1',
          categoryId: 'cat-1',
        }),
      );
      expect(result.interestTransaction).toMatchObject({ id: 'interest-tx' });
    });

    it('updates goal status from SCHEDULED to IN_PROGRESS after completing saving', async () => {
      mockPlannedSavingRepo.findById
        .mockResolvedValueOnce(makeSaving())
        .mockResolvedValueOnce(makeSaving({ status: PlannedSavingStatus.COMPLETED }));
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-1' });
      mockGoalsRepo.findById.mockResolvedValue({
        id: 'goal-1',
        name: 'Viaje',
        accountId: 'acc-1',
        userId: 'user-1',
        status: 'SCHEDULED',
      });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue({ id: 'primary-acc' });
      mockAccountRepo.findByIdAndUser.mockResolvedValue({ interestRate: 0 });
      mockGoalsRepo.update.mockResolvedValue(undefined);
      mockGoalHistoryRepo.add.mockResolvedValue(undefined);

      await service.markAsDone('ps-1', 'user-1');

      expect(mockGoalsRepo.update).toHaveBeenCalledWith(
        'goal-1',
        'user-1',
        expect.objectContaining({ status: 'IN_PROGRESS' }),
      );
    });
  });
  // ─── getFulfillment ────────────────────────────────────────────────────────
  describe('getFulfillment', () => {
    it('devuelve el estado de cada plan y el resumen del mes', async () => {
      mockBudgetRepo.findById.mockResolvedValue(
        makeBudget({ id: 'closed-1', status: 'CLOSED', month: 'Octubre', year: 2026 }),
      );
      mockPlannedSavingRepo.findByBudget.mockResolvedValue([
        makeSaving({
          id: 'a',
          amount: 600000,
          status: PlannedSavingStatus.COMPLETED,
          completedAt: new Date('2026-10-15T15:00:00Z'),
        }),
        makeSaving({
          id: 'b',
          amount: 400000,
          status: PlannedSavingStatus.COMPLETED,
          completedAt: new Date('2026-11-12T15:00:00Z'),
        }),
      ]);

      const result = await service.getFulfillment('closed-1', 'user-1');

      expect(result.savings.map((x) => x.fulfillment)).toEqual(['on_time', 'late']);
      expect(result.summary).toEqual(
        expect.objectContaining({
          separated: 1000000,
          onTime: 600000,
          late: 400000,
          percentOnTime: 60,
        }),
      );
    });

    it('un presupuesto ajeno o inexistente responde 404', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'other-user' }));
      await expect(service.getFulfillment('budget-1', 'user-1')).rejects.toThrow(NotFoundException);
    });
  });

  // ─── contributeLate ────────────────────────────────────────────────────────
  describe('contributeLate', () => {
    // Ingreso 5.000.000, ahorro 20 % = 1.000.000 repartido 60/40 entre dos metas:
    // el plan de 600.000 se aportó a tiempo en octubre y el de 400.000 queda pendiente al cerrar.
    // Las respuestas encoladas con Once de una prueba no deben pasar a la siguiente
    beforeEach(() => {
      mockPlannedSavingRepo.findById.mockReset();
      mockBudgetRepo.findById.mockReset();
      mockBudgetRepo.findDefaultActiveByOwnerId.mockReset();
    });

    const closedBudget = () => makeBudget({ id: 'closed-1', status: 'CLOSED' });
    const activeBudget = () => makeBudget({ id: 'active-1', status: 'ACTIVE' });
    const latePlan = (overrides = {}) =>
      makeSaving({ id: 'ps-2', budgetId: 'closed-1', amount: 400000, ...overrides });

    const arrange = () => {
      mockPlannedSavingRepo.findById
        .mockResolvedValueOnce(latePlan())
        .mockResolvedValueOnce(latePlan({ status: PlannedSavingStatus.COMPLETED }));
      mockBudgetRepo.findById.mockResolvedValue(closedBudget());
      mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue(activeBudget());
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-1' });
      mockGoalsRepo.findById.mockResolvedValue({
        id: 'goal-1',
        name: 'Viaje',
        accountId: 'acc-1',
        userId: 'user-1',
        status: 'IN_PROGRESS',
      });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue({ id: 'primary-acc' });
      mockAccountRepo.findByIdAndUser.mockResolvedValue({ interestRate: 0 });
      mockManager.update.mockResolvedValue({ affected: 1 });
    };

    it('registra el aporte en el presupuesto activo, fuera de su Disponible, y completa el plan', async () => {
      arrange();

      const result = await service.contributeLate('ps-2', 'user-1');

      expect(mockManager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'ps-2', status: PlannedSavingStatus.PENDING },
        expect.objectContaining({ status: PlannedSavingStatus.COMPLETED }),
      );
      expect(mockManager.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: 'savings',
          amount: 400000,
          budgetId: 'active-1',
          carriedFromBudgetId: 'closed-1',
          plannedSavingId: 'ps-2',
          savingGoalId: 'goal-1',
        }),
      );
      expect(result.savingPlanned.status).toBe(PlannedSavingStatus.COMPLETED);
    });

    it('un plan ya completo responde «Este plan ya está completo.»', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(
        latePlan({ status: PlannedSavingStatus.COMPLETED }),
      );
      mockBudgetRepo.findById.mockResolvedValue(closedBudget());

      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(
        'Este plan ya está completo.',
      );
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('si otro envío lo completó entre la lectura y el cambio, no crea otra transacción', async () => {
      arrange();
      mockManager.update.mockResolvedValue({ affected: 0 });

      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(
        'Este plan ya está completo.',
      );
      expect(mockManager.save).not.toHaveBeenCalled();
    });

    it('un plan que no existe o es de otra persona responde 404', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(null);
      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(NotFoundException);

      mockPlannedSavingRepo.findById.mockResolvedValue(latePlan());
      mockBudgetRepo.findById.mockResolvedValue({ ...closedBudget(), ownerId: 'other-user' });
      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(NotFoundException);
    });

    it('si el mes de origen sigue abierto, el aporte va por su presupuesto', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(latePlan());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ id: 'closed-1', status: 'ACTIVE' }));

      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(
        'Este ahorro es de un mes abierto: aporta desde el presupuesto de ese mes.',
      );
    });

    it('sin presupuesto activo responde un error en español', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(latePlan());
      mockBudgetRepo.findById.mockResolvedValue(closedBudget());
      mockBudgetRepo.findDefaultActiveByOwnerId.mockResolvedValue(null);

      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(
        'No tienes un presupuesto activo este mes. Crea o activa uno para registrar el aporte.',
      );
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('un ahorro omitido (pausa) no se puede aportar', async () => {
      mockPlannedSavingRepo.findById.mockResolvedValue(
        latePlan({ status: PlannedSavingStatus.SKIPPED }),
      );
      mockBudgetRepo.findById.mockResolvedValue(closedBudget());

      await expect(service.contributeLate('ps-2', 'user-1')).rejects.toThrow(
        'Este ahorro no tiene aportes pendientes.',
      );
    });
  });

  describe('presupuesto editable', () => {
    // Mes actual en la zona por defecto (America/Bogota, UTC-5), igual que el helper
    const period = (() => {
      const d = new Date(Date.now() - 5 * 3600 * 1000);
      const names = [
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
      return { month: names[d.getUTCMonth()], year: d.getUTCFullYear() };
    })();
    const notEditable = [
      ['CLOSED', { status: 'CLOSED', ...period }],
      ['PLANNED', { status: 'PLANNED', ...period }],
      ['ACTIVE de un mes pasado', { status: 'ACTIVE', month: 'Enero', year: 2020 }],
    ] as const;

    it.each(notEditable)('markAsDone rechaza un presupuesto %s', async (_l, budget) => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget(budget));
      await expect(service.markAsDone('ps-1', 'user-1')).rejects.toThrow(
        new BadRequestException('Budget is not active'),
      );
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it.each(notEditable)('assignGoal rechaza un presupuesto %s', async (_l, budget) => {
      mockPlannedSavingRepo.findById.mockResolvedValue(makeSaving());
      mockBudgetRepo.findById.mockResolvedValue(makeBudget(budget));
      await expect(service.assignGoal('ps-1', 'goal-1', 'user-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPlannedSavingRepo.update).not.toHaveBeenCalled();
    });
  });
});
