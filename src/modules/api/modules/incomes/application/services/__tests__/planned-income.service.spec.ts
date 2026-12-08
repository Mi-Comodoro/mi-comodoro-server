import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';

import { PlannedIncomeService } from '../planned-income.service';

const mockPlannedIncomeRepo = {
  findByBudgetId: jest.fn(),
  findAllPlanedIncomes: jest.fn(),
  create: jest.fn(),
  findById: jest.fn(),
  delete: jest.fn(),
};

const mockPlannedSavingRepo = {
  saveMany: jest.fn(),
};

const mockAllocationRepo = {
  find: jest.fn(),
};

const mockBudgetRepo = {
  findById: jest.fn(),
};

const mockTransactionRepo = {
  save: jest.fn(),
};

const mockCategoryRepo = {
  findByType: jest.fn(),
  findById: jest.fn(),
};

const mockAccountRepo = {
  findPrimaryByUserId: jest.fn(),
};

const mockDataSource = {
  transaction: jest.fn(),
  query: jest.fn().mockResolvedValue([{ currency: 'COP' }]),
};

const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

const activeBudget = {
  id: 'b-1',
  ownerId: 'u-1',
  status: 'ACTIVE',
  savingsLimit: 30,
};

const mockUserRepo = { findTimezoneById: jest.fn().mockResolvedValue('America/Bogota') };

describe('PlannedIncomeService', () => {
  let service: PlannedIncomeService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlannedIncomeService,
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: 'PlannedIncomeRepository', useValue: mockPlannedIncomeRepo },
        { provide: 'PlannedSavingRepository', useValue: mockPlannedSavingRepo },
        { provide: 'SavingAllocationRepository', useValue: mockAllocationRepo },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'TransactionRepository', useValue: mockTransactionRepo },
        { provide: 'CategoryRepository', useValue: mockCategoryRepo },
        { provide: 'AccountRepository', useValue: mockAccountRepo },
        { provide: 'UserRepository', useValue: mockUserRepo },
        { provide: getDataSourceToken(), useValue: mockDataSource },
      ],
    }).compile();

    service = module.get<PlannedIncomeService>(PlannedIncomeService);
    jest.clearAllMocks();
  });

  describe('getByBudgetId', () => {
    it('lanza NotFoundException si el budget no existe', async () => {
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.getByBudgetId('b-1', 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('lanza NotFoundException si el budget no pertenece al usuario', async () => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ownerId: 'otro-user' });
      await expect(service.getByBudgetId('b-1', 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('retorna los planned incomes del budget', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockPlannedIncomeRepo.findByBudgetId.mockResolvedValue([{ id: 'pi-1' }]);
      const result = await service.getByBudgetId('b-1', 'u-1');
      expect(result).toHaveLength(1);
      expect(mockPlannedIncomeRepo.findByBudgetId).toHaveBeenCalledWith('b-1');
    });
  });

  describe('findAll', () => {
    it('retorna array vacío si no hay planned incomes', async () => {
      mockPlannedIncomeRepo.findAllPlanedIncomes.mockResolvedValue([]);
      const result = await service.findAll('u-1');
      expect(result).toEqual([]);
    });

    it('retorna solo los planned incomes cuyos budgets pertenecen al usuario', async () => {
      mockPlannedIncomeRepo.findAllPlanedIncomes.mockResolvedValue([
        { id: 'pi-1', budgetId: 'b-1' },
        { id: 'pi-2', budgetId: 'b-2' },
        { id: 'pi-3', budgetId: undefined },
      ]);
      mockBudgetRepo.findById.mockImplementation((id: string) => {
        if (id === 'b-1') return Promise.resolve({ id: 'b-1', ownerId: 'u-1' });
        if (id === 'b-2') return Promise.resolve({ id: 'b-2', ownerId: 'otro-user' });
        return Promise.resolve(null);
      });
      const result = await service.findAll('u-1');
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('pi-1');
    });

    it('ignora planned incomes sin budgetId', async () => {
      mockPlannedIncomeRepo.findAllPlanedIncomes.mockResolvedValue([
        { id: 'pi-1', budgetId: undefined },
      ]);
      const result = await service.findAll('u-1');
      expect(result).toHaveLength(0);
      expect(mockBudgetRepo.findById).not.toHaveBeenCalled();
    });
  });

  describe('createManual', () => {
    const validData = {
      budgetId: 'b-1',
      amount: 1000,
      date: new Date('2026-06-01'),
      source: 'Freelance',
    };

    it('lanza NotFoundException si el budget no existe', async () => {
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.createManual(validData, 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('lanza NotFoundException si el budget no pertenece al usuario', async () => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ownerId: 'otro-user' });
      await expect(service.createManual(validData, 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('lanza BadRequestException si source está vacío', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      await expect(service.createManual({ ...validData, source: '   ' }, 'u-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('lanza BadRequestException si amount es 0', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      await expect(service.createManual({ ...validData, amount: 0 }, 'u-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('lanza BadRequestException si amount es negativo', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      await expect(service.createManual({ ...validData, amount: -100 }, 'u-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('crea el planned income con source recortado', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockPlannedIncomeRepo.create.mockResolvedValue({ id: 'pi-1', ...validData });
      const result = await service.createManual({ ...validData, source: '  Freelance  ' }, 'u-1');
      expect(mockPlannedIncomeRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ source: 'Freelance', status: 'PENDING' }),
      );
      expect(result.id).toBe('pi-1');
    });

    it('crea el planned income correctamente con datos válidos', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockPlannedIncomeRepo.create.mockResolvedValue({ id: 'pi-new', ...validData });
      const result = await service.createManual(validData, 'u-1');
      expect(result.id).toBe('pi-new');
    });
  });

  describe('createUnplannedIncome', () => {
    const validData = {
      userId: 'u-1',
      amount: 500,
      source: 'Bono',
      budgetId: 'b-1',
      date: new Date('2026-06-01'),
    };

    // El ingreso y el plan se guardan en una sola transacción: el manager registra lo que se guarda
    const saves: { entity: unknown; data: unknown }[] = [];
    const manager = {
      save: jest.fn().mockImplementation((entity: unknown, data: unknown) => {
        saves.push({ entity, data });
        return Promise.resolve(
          Array.isArray(data)
            ? data.map((row, index) => ({ id: `ps-${index}`, ...row }))
            : { id: 'tx-1', ...(data as object) },
        );
      }),
    };
    const savedPlans = () =>
      (saves.find((s) => Array.isArray(s.data))?.data ?? []) as {
        status: string;
        amount: number;
      }[];
    const savedIncome = () => saves.find((s) => !Array.isArray(s.data))?.data;

    const arrange = (budget: object = activeBudget, primaryAccount: object | null = null) => {
      mockBudgetRepo.findById.mockResolvedValue(budget);
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-income' });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue(primaryAccount);
      mockTransactionRepo.save.mockResolvedValue({ id: 'tx-1' });
      mockAllocationRepo.find.mockResolvedValue([
        { goalId: 'g-1', percentage: 100, goal: { accountId: 'acc-1' } },
      ]);
    };

    beforeEach(() => {
      saves.length = 0;
      mockDataSource.transaction.mockImplementation((work: (m: typeof manager) => unknown) =>
        work(manager),
      );
    });

    it('lanza NotFoundException si el budget no existe', async () => {
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(NotFoundException);
    });

    it('lanza BadRequestException si el budget no está activo', async () => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, status: 'CLOSED' });
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(BadRequestException);
    });

    it('lanza NotFoundException si el budget no pertenece al usuario', async () => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ownerId: 'otro-user' });
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(NotFoundException);
    });

    it('lanza BadRequestException si source está vacío', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      await expect(service.createUnplannedIncome({ ...validData, source: '' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('lanza BadRequestException si amount es 0 o negativo', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      await expect(service.createUnplannedIncome({ ...validData, amount: 0 })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('lanza NotFoundException si la categoría income no existe', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockCategoryRepo.findByType.mockResolvedValue(null);
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue(null);
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(NotFoundException);
    });

    it('lanza BadRequestException si no hay allocations definidas', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-income' });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue(null);
      mockTransactionRepo.save.mockResolvedValue({ id: 'tx-1' });
      mockAllocationRepo.find.mockResolvedValue([]);
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(BadRequestException);
    });

    it('lanza BadRequestException si las allocations no suman 100%', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-income' });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue(null);
      mockTransactionRepo.save.mockResolvedValue({ id: 'tx-1' });
      mockAllocationRepo.find.mockResolvedValue([
        { goalId: 'g-1', percentage: 60, goal: { accountId: 'acc-1' } },
      ]);
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(BadRequestException);
    });

    it('lanza BadRequestException si un goal de allocation no tiene accountId', async () => {
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockCategoryRepo.findByType.mockResolvedValue({ id: 'cat-income' });
      mockAccountRepo.findPrimaryByUserId.mockResolvedValue(null);
      mockTransactionRepo.save.mockResolvedValue({ id: 'tx-1' });
      mockAllocationRepo.find.mockResolvedValue([
        { goalId: 'g-1', percentage: 100, goal: { accountId: null } },
      ]);
      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(BadRequestException);
    });

    it('crea transacción y planned savings exitosamente', async () => {
      arrange();

      const result = await service.createUnplannedIncome(validData);
      expect(result.transaction).toBeDefined();
      expect(result.plannedSavings).toHaveLength(1);
    });

    it.each([
      ['pendientes', null, 'pending'],
      ['omitidos si el ahorro del presupuesto está pausado', new Date('2026-12-02'), 'skipped'],
    ])('genera los ahorros %s', async (_label, savingsPausedAt, expectedStatus) => {
      arrange({ ...activeBudget, savingsPausedAt });

      await service.createUnplannedIncome(validData);

      expect(savedPlans()).toEqual([expect.objectContaining({ status: expectedStatus })]);
    });

    it('guarda la categoría y la descripción que trae el ingreso', async () => {
      arrange();
      mockCategoryRepo.findById.mockResolvedValue({ id: 'cat-custom' });

      await service.createUnplannedIncome({
        ...validData,
        categoryId: 'cat-custom',
        description: '  Pago de un cliente ',
      });

      expect(mockCategoryRepo.findById).toHaveBeenCalledWith('cat-custom');
      expect(savedIncome()).toEqual(
        expect.objectContaining({ categoryId: 'cat-custom', description: 'Pago de un cliente' }),
      );
    });

    it('sin categoría usa la de ingresos por defecto', async () => {
      arrange();

      await service.createUnplannedIncome(validData);

      expect(mockCategoryRepo.findById).not.toHaveBeenCalled();
      expect(savedIncome()).toEqual(expect.objectContaining({ categoryId: 'cat-income' }));
    });

    it('si la categoría no existe rechaza el ingreso y no guarda nada', async () => {
      arrange();
      mockCategoryRepo.findById.mockResolvedValue(null);

      await expect(
        service.createUnplannedIncome({ ...validData, categoryId: 'cat-missing' }),
      ).rejects.toThrow('Category not found');
      expect(saves).toHaveLength(0);
    });

    it('crea la transacción con los datos correctos', async () => {
      arrange(activeBudget, { id: 'primary-acc' });

      await service.createUnplannedIncome(validData);
      expect(savedIncome()).toEqual(
        expect.objectContaining({
          type: 'income',
          amount: 500,
          source: 'Bono',
          budgetId: 'b-1',
          categoryId: 'cat-income',
          toAccountId: 'primary-acc',
        }),
      );
    });

    it('calcula el monto de savings correctamente según savingsLimit', async () => {
      arrange({ ...activeBudget, savingsLimit: 20 });

      await service.createUnplannedIncome({ ...validData, amount: 500 });
      expect(savedPlans()).toEqual(
        expect.arrayContaining([expect.objectContaining({ amount: 100 })]),
      );
    });

    it('reparte el ahorro entre las metas según su porcentaje', async () => {
      arrange(activeBudget);
      mockAllocationRepo.find.mockResolvedValue([
        { goalId: 'g-1', percentage: 60, goal: { accountId: 'acc-1' } },
        { goalId: 'g-2', percentage: 40, goal: { accountId: 'acc-2' } },
      ]);

      await service.createUnplannedIncome(validData);

      // 30 % de 500 = 150: 90 y 60
      expect(savedPlans().map((p) => p.amount)).toEqual([90, 60]);
    });

    it('con createSavingsPlan en false solo registra el ingreso', async () => {
      arrange();

      const result = await service.createUnplannedIncome({
        ...validData,
        createSavingsPlan: false,
      });

      expect(result.transaction).toBeDefined();
      expect(result.plannedSavings).toEqual([]);
      expect(mockTransactionRepo.save).toHaveBeenCalledTimes(1);
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
      expect(mockAllocationRepo.find).not.toHaveBeenCalled();
    });

    it('con createSavingsPlan en false un presupuesto no activo sigue rechazando el ingreso', async () => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, status: 'PLANNED' });
      await expect(
        service.createUnplannedIncome({ ...validData, createSavingsPlan: false }),
      ).rejects.toThrow('Budget is not active');
      expect(mockTransactionRepo.save).not.toHaveBeenCalled();
    });

    it('si el plan de ahorro no se puede generar, todo va en una sola transacción', async () => {
      arrange();
      mockAllocationRepo.find.mockResolvedValue([]);

      await expect(service.createUnplannedIncome(validData)).rejects.toThrow(BadRequestException);
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('deletePlannedIncome', () => {
    it('lanza NotFoundException si el planned income no existe', async () => {
      mockPlannedIncomeRepo.findById.mockResolvedValue(null);
      await expect(service.deletePlannedIncome('pi-1', 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('lanza NotFoundException si el planned income no tiene budgetId', async () => {
      mockPlannedIncomeRepo.findById.mockResolvedValue({ id: 'pi-1', budgetId: undefined });
      await expect(service.deletePlannedIncome('pi-1', 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('lanza NotFoundException si el budget no pertenece al usuario', async () => {
      mockPlannedIncomeRepo.findById.mockResolvedValue({ id: 'pi-1', budgetId: 'b-1' });
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ownerId: 'otro-user' });
      await expect(service.deletePlannedIncome('pi-1', 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('elimina el planned income correctamente', async () => {
      mockPlannedIncomeRepo.findById.mockResolvedValue({ id: 'pi-1', budgetId: 'b-1' });
      mockBudgetRepo.findById.mockResolvedValue(activeBudget);
      mockPlannedIncomeRepo.delete.mockResolvedValue(undefined);
      await service.deletePlannedIncome('pi-1', 'u-1');
      expect(mockPlannedIncomeRepo.delete).toHaveBeenCalledWith('pi-1');
    });
  });
  describe('markAsReceive: una sola vez', () => {
    const pending = { id: 'pi-1', budgetId: 'b-1', amount: 1000, status: 'PENDING' };

    beforeEach(() => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, year: 2099, month: 'Enero' });
    });

    it('rechaza con 409 un ingreso ya recibido sin transaccionar', async () => {
      mockPlannedIncomeRepo.findById.mockResolvedValue({ ...pending, status: 'RECEIVED' });

      await expect(service.markAsReceive('pi-1', 'u-1')).rejects.toThrow(ConflictException);
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('la segunda llamada simultánea no crea otra transacción', async () => {
      mockPlannedIncomeRepo.findById.mockResolvedValue(pending);
      const manager = { update: jest.fn().mockResolvedValue({ affected: 0 }), save: jest.fn() };
      mockDataSource.transaction.mockImplementation(
        async (work: (m: typeof manager) => Promise<void>) => work(manager),
      );

      await expect(service.markAsReceive('pi-1', 'u-1')).rejects.toThrow(
        'Planned income already received',
      );
      expect(manager.save).not.toHaveBeenCalled();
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
    const data = {
      budgetId: 'b-1',
      amount: 1000,
      date: new Date('2026-06-01'),
      source: 'Freelance',
    };

    it.each(notEditable)('createManual rechaza un presupuesto %s', async (_l, budget) => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ...budget });
      await expect(service.createManual(data, 'u-1')).rejects.toThrow(
        new BadRequestException('Budget is not active'),
      );
      expect(mockPlannedIncomeRepo.create).not.toHaveBeenCalled();
    });

    it.each(notEditable)('deletePlannedIncome rechaza un presupuesto %s', async (_l, budget) => {
      mockPlannedIncomeRepo.findById.mockResolvedValue({ id: 'pi-1', budgetId: 'b-1' });
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ...budget });
      await expect(service.deletePlannedIncome('pi-1', 'u-1')).rejects.toThrow(BadRequestException);
      expect(mockPlannedIncomeRepo.delete).not.toHaveBeenCalled();
    });

    it.each(notEditable)(
      'markAsReceive rechaza un presupuesto %s sin actualizar ni transaccionar',
      async (_l, budget) => {
        mockPlannedIncomeRepo.findById.mockResolvedValue({
          id: 'pi-1',
          budgetId: 'b-1',
          amount: 1000,
        });
        mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ...budget });
        await expect(service.markAsReceive('pi-1', 'u-1')).rejects.toThrow(BadRequestException);
        expect(mockDataSource.transaction).not.toHaveBeenCalled();
      },
    );

    it('createManual acepta un presupuesto ACTIVE del mes actual', async () => {
      mockBudgetRepo.findById.mockResolvedValue({ ...activeBudget, ...period });
      mockPlannedIncomeRepo.create.mockResolvedValue({ id: 'pi-1' });
      await expect(service.createManual(data, 'u-1')).resolves.toBeDefined();
    });
  });
});
