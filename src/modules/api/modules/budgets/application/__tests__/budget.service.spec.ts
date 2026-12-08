import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';

import { SystemConfigService } from '@/core/modules/system-config/system-config.service';
import { LoggerProviderService } from '@/core/providers';

import { Budget } from '../../domain/budget';
import { BudgetService } from '../budget.service';

// ─── Stubs ────────────────────────────────────────────────────────────────────
const mockBudgetRepo = {
  findByFinancesIdAndMonth: jest.fn(),
  findAllByFinancesId: jest.fn(),
  findById: jest.fn(),
  findPreviousByFinancesId: jest.fn(),
  findHistoricalSummaryByFinancesId: jest.fn(),
  save: jest.fn(),
  update: jest.fn(),
  softDelete: jest.fn(),
  close: jest.fn(),
  findActiveExpired: jest.fn(),
  active: jest.fn(),
};
const mockFinancesRepo = { findByUserId: jest.fn() };
const mockPlannedIncomeRepo = {
  findByBudgetId: jest.fn(),
  save: jest.fn(),
  generateFromActiveSources: jest.fn(),
};
const mockAllocationRepo = { find: jest.fn(), findByBudgetId: jest.fn(), save: jest.fn() };
const mockPlannedExpenseRepo = { findByBudget: jest.fn(), save: jest.fn() };
const mockGoalsRepo = { find: jest.fn(), findById: jest.fn(), update: jest.fn() };
const mockAccountRepo = { get: jest.fn() };
const mockUserRepo = {
  findById: jest.fn(),
  findDistinctTimezones: jest.fn(),
  findIdsByTimezone: jest.fn(),
  findTimezoneById: jest.fn().mockResolvedValue('America/Bogota'),
};
const mockDataSource = { createQueryRunner: jest.fn(), query: jest.fn() };
const mockSystemConfig = { getNumber: jest.fn().mockResolvedValue(20) };
const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

const makeBudget = (overrides: Partial<Budget> = {}): Budget =>
  ({
    id: 'budget-1',
    name: 'Presupuesto_Junio_de_2024',
    month: 'Junio',
    year: 2024,
    ownerId: 'user-1',
    financesId: 'finances-1',
    needsLimit: 50,
    wantsLimit: 30,
    savingsLimit: 20,
    isShared: false,
    strategy: 'BALANCED',
    frequency: 'monthly',
    status: 'PLANNED',
    ...overrides,
  }) as Budget;

// ─── Private-method interface ─────────────────────────────────────────────────
interface BudgetServicePrivate {
  calculateSurplus(budgetId: string): Promise<number>;
  resolveMonth(month: string | undefined, currentDate: Date): string;
  resolveYear(year: string | number | undefined, currentDate: Date): number;
  resolveBudgetName(month: string, year: number, name?: string): string;
  buildBudgetFromSource(
    source: Budget,
    userId: string,
    financesId: string,
    month: string,
    year: number,
    name?: string,
  ): Partial<Budget>;
}

describe('BudgetService', () => {
  let service: BudgetService;
  let priv: BudgetServicePrivate;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BudgetService,
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: 'BudgetRepository', useValue: mockBudgetRepo },
        { provide: 'FinancesRepository', useValue: mockFinancesRepo },
        { provide: 'PlannedIncomeRepository', useValue: mockPlannedIncomeRepo },
        { provide: 'SavingAllocationRepository', useValue: mockAllocationRepo },
        { provide: 'PlannedExpenseRepository', useValue: mockPlannedExpenseRepo },
        { provide: 'GoalsRepository', useValue: mockGoalsRepo },
        { provide: 'AccountRepository', useValue: mockAccountRepo },
        { provide: 'UserRepository', useValue: mockUserRepo },
        { provide: getDataSourceToken(), useValue: mockDataSource },
        { provide: SystemConfigService, useValue: mockSystemConfig },
      ],
    }).compile();

    service = module.get<BudgetService>(BudgetService);
    priv = service as unknown as BudgetServicePrivate;
    jest.clearAllMocks();
    mockSystemConfig.getNumber.mockResolvedValue(20);
  });

  // ─── deleteBudget ──────────────────────────────────────────────────────────
  describe('deleteBudget', () => {
    const arrange = (status: string, movements: number) => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ status } as Partial<Budget>));
      mockDataSource.query.mockResolvedValueOnce([{ total: String(movements) }]);
    };

    it('elimina un presupuesto PLANIFICADO sin movimientos', async () => {
      arrange('PLANNED', 0);
      await service.deleteBudget('budget-1', 'user-1');
      expect(mockBudgetRepo.softDelete).toHaveBeenCalledWith('budget-1');
    });

    it('rechaza uno PLANIFICADO que ya tiene movimientos', async () => {
      arrange('PLANNED', 2);
      await expect(service.deleteBudget('budget-1', 'user-1')).rejects.toThrow(
        'Este presupuesto ya tiene movimientos y no se puede eliminar.',
      );
      expect(mockBudgetRepo.softDelete).not.toHaveBeenCalled();
    });

    it.each(['ACTIVE', 'CLOSED'])('rechaza uno %s con movimientos', async (status) => {
      arrange(status, 3);
      await expect(service.deleteBudget('budget-1', 'user-1')).rejects.toThrow(
        'Este presupuesto ya tiene movimientos y no se puede eliminar.',
      );
      expect(mockBudgetRepo.softDelete).not.toHaveBeenCalled();
    });

    it.each(['ACTIVE', 'CLOSED'])('rechaza uno %s sin movimientos', async (status) => {
      arrange(status, 0);
      await expect(service.deleteBudget('budget-1', 'user-1')).rejects.toThrow(
        'No puedes eliminar este presupuesto porque ya lo activaste.',
      );
      expect(mockBudgetRepo.softDelete).not.toHaveBeenCalled();
    });

    it('responde 404 si el presupuesto no es del usuario', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'otro' }));
      await expect(service.deleteBudget('budget-1', 'user-1')).rejects.toThrow(NotFoundException);
      expect(mockBudgetRepo.softDelete).not.toHaveBeenCalled();
    });
  });

  // ─── calculateSurplus ──────────────────────────────────────────────────────
  describe('calculateSurplus', () => {
    const rows = [
      { type: 'income', total: '5000000' },
      { type: 'expense', total: '3000000' },
      { type: 'savings', total: '600000' },
      { type: 'interest', total: '17000' },
    ];

    it('el excedente excluye el ahorro separado sin aportar y el rendimiento', async () => {
      mockDataSource.query.mockResolvedValueOnce(rows).mockResolvedValueOnce([{ total: '400000' }]);

      await expect(priv.calculateSurplus('budget-1')).resolves.toBe(1_000_000);
    });

    it('el excedente no cuenta los aportes tardíos que pagan ahorro de otro mes', async () => {
      mockDataSource.query.mockResolvedValueOnce(rows).mockResolvedValueOnce([{ total: '0' }]);

      await priv.calculateSurplus('budget-1');

      expect(mockDataSource.query.mock.calls[0][0]).toContain('carried_from_budget_id IS NULL');
    });

    it('sin ahorro pendiente el excedente es ingresos − gastos − aportado', async () => {
      mockDataSource.query.mockResolvedValueOnce(rows).mockResolvedValueOnce([{ total: '0' }]);

      await expect(priv.calculateSurplus('budget-1')).resolves.toBe(1_400_000);
    });
  });

  // ─── close ─────────────────────────────────────────────────────────────────
  describe('close', () => {
    it('al llevar el saldo usa la propiedad carryForwardAmount (la columna daba 500)', async () => {
      const qb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn(),
      };
      mockDataSource.createQueryRunner.mockReturnValue({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: { createQueryBuilder: () => qb },
      });
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      mockDataSource.query
        .mockResolvedValueOnce([{ type: 'income', total: '1700000' }])
        .mockResolvedValueOnce([{ total: '0' }]);

      await service.close('budget-1', { surplusAction: 'carry_forward' });

      expect(qb.set).toHaveBeenCalledWith({ status: 'CLOSED', carryForwardAmount: 1_700_000 });
    });
  });

  // ─── transferBalance ───────────────────────────────────────────────────────
  describe('transferBalance', () => {
    it('anota lo entregado en el origen y no deja transferirlo dos veces', async () => {
      let carriedOut = 0;
      const qb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => {
          carriedOut += 300_000;
        }),
      };
      const query = jest.fn(async (sql: string) => {
        if (sql.includes('carried_out')) return [{ carried_in: '0', carried_out: carriedOut }];
        if (sql.includes('FROM transactions')) return [{ type: 'income', total: '300000' }];
        return [{ total: '0' }];
      });
      mockDataSource.createQueryRunner.mockReturnValue({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: { query, createQueryBuilder: () => qb },
      });
      mockBudgetRepo.findById.mockResolvedValue(
        makeBudget({ status: 'CLOSED' } as Partial<Budget>),
      );
      const dto = { targetBudgetId: 'budget-2', amount: 300_000 };

      await service.transferBalance('budget-1', 'user-1', dto);
      expect(qb.where).toHaveBeenCalledWith('id = :id', { id: 'budget-1' });

      await expect(service.transferBalance('budget-1', 'user-1', dto)).rejects.toThrow(
        'El monto supera el saldo libre (0)',
      );
      expect(qb.execute).toHaveBeenCalledTimes(1);
    });
  });

  // ─── resolveMonth ──────────────────────────────────────────────────────────
  describe('resolveMonth', () => {
    it('returns the current month name when month is undefined', () => {
      const date = new Date(2024, 5, 1); // June 2024
      const result = priv.resolveMonth(undefined, date);
      expect(result).toBe('Junio');
    });

    it('converts numeric month string to name', () => {
      const result = priv.resolveMonth('1', new Date());
      expect(result).toBe('Enero');
    });

    it('converts numeric month 12 to Diciembre', () => {
      expect(priv.resolveMonth('12', new Date())).toBe('Diciembre');
    });

    it('accepts a lowercase month name and returns the canonical form', () => {
      expect(priv.resolveMonth('marzo', new Date())).toBe('Marzo');
    });

    it('accepts a properly-cased month name', () => {
      expect(priv.resolveMonth('Agosto', new Date())).toBe('Agosto');
    });

    it('throws BadRequestException for month number < 1', () => {
      expect(() => priv.resolveMonth('0', new Date())).toThrow(BadRequestException);
    });

    it('throws BadRequestException for month number > 12', () => {
      expect(() => priv.resolveMonth('13', new Date())).toThrow(BadRequestException);
    });

    it('throws BadRequestException for an invalid month string', () => {
      expect(() => priv.resolveMonth('mayo_invalid', new Date())).toThrow(BadRequestException);
    });
  });

  // ─── resolveYear ──────────────────────────────────────────────────────────
  describe('resolveYear', () => {
    it('returns the current year when year is undefined', () => {
      const date = new Date(2024, 0, 1);
      expect(priv.resolveYear(undefined, date)).toBe(2024);
    });

    it('parses a numeric string to a year integer', () => {
      expect(priv.resolveYear('2025', new Date())).toBe(2025);
    });

    it('accepts a number directly', () => {
      expect(priv.resolveYear(2023, new Date())).toBe(2023);
    });

    it('throws BadRequestException for year below 1900', () => {
      expect(() => priv.resolveYear(1899, new Date())).toThrow(BadRequestException);
    });

    it('throws BadRequestException for year above 3000', () => {
      expect(() => priv.resolveYear(3001, new Date())).toThrow(BadRequestException);
    });

    it('throws BadRequestException for a non-numeric string', () => {
      expect(() => priv.resolveYear('veinte-veinte', new Date())).toThrow(BadRequestException);
    });
  });

  // ─── resolveBudgetName ─────────────────────────────────────────────────────
  describe('resolveBudgetName', () => {
    it('returns the provided name when given', () => {
      expect(priv.resolveBudgetName('Junio', 2024, 'Mi Presupuesto')).toBe('Mi Presupuesto');
    });

    it('generates the default name when name is not provided', () => {
      expect(priv.resolveBudgetName('Junio', 2024)).toBe('Presupuesto_Junio_de_2024');
    });

    it('generates default name when name is undefined', () => {
      expect(priv.resolveBudgetName('Enero', 2025, undefined)).toBe('Presupuesto_Enero_de_2025');
    });
  });

  // ─── buildBudgetFromSource ─────────────────────────────────────────────────
  describe('buildBudgetFromSource', () => {
    it('clones limits and strategy from the source budget', () => {
      const source = makeBudget({
        needsLimit: 45,
        wantsLimit: 25,
        savingsLimit: 30,
        strategy: 'CUSTOM',
      });
      const result = priv.buildBudgetFromSource(source, 'user-2', 'finances-2', 'Julio', 2024);

      expect(result.needsLimit).toBe(45);
      expect(result.wantsLimit).toBe(25);
      expect(result.savingsLimit).toBe(30);
      expect(result.strategy).toBe('CUSTOM');
    });

    it('always sets status to PLANNED regardless of source status', () => {
      const source = makeBudget({ status: 'CLOSED' });
      const result = priv.buildBudgetFromSource(source, 'user-2', 'finances-2', 'Agosto', 2024);
      expect(result.status).toBe('PLANNED');
    });

    it('uses the provided name when supplied', () => {
      const source = makeBudget();
      const result = priv.buildBudgetFromSource(
        source,
        'user-2',
        'finances-2',
        'Julio',
        2024,
        'Custom',
      );
      expect(result.name).toBe('Custom');
    });

    it('sets the correct ownerId and financesId from inputs, not from source', () => {
      const source = makeBudget({ ownerId: 'source-user', financesId: 'source-finances' });
      const result = priv.buildBudgetFromSource(source, 'new-user', 'new-finances', 'Julio', 2024);
      expect(result.ownerId).toBe('new-user');
      expect(result.financesId).toBe('new-finances');
    });
  });

  // ─── createMonthlyBudget ───────────────────────────────────────────────────
  describe('createMonthlyBudget', () => {
    it('throws NotFoundException when finances not found', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue(null);

      await expect(
        service.createMonthlyBudget({ userId: 'u-1', month: '6', year: '2024', mode: 'empty' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when a budget already exists for that month/year', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1' });
      mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(makeBudget());

      await expect(
        service.createMonthlyBudget({ userId: 'u-1', month: '6', year: '2024', mode: 'empty' }),
      ).rejects.toThrow(ConflictException);
    });

    it('creates an empty budget and returns it', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1', currency: 'USD' });
      mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(null);
      mockBudgetRepo.save.mockResolvedValue(makeBudget());

      const result = await service.createMonthlyBudget({
        userId: 'u-1',
        month: '6',
        year: '2024',
        mode: 'empty',
      });

      expect(mockBudgetRepo.save).toHaveBeenCalledTimes(1);
      expect(mockBudgetRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ currency: 'USD' }),
      );
      expect(result.month).toBe('Junio');
    });

    it('un presupuesto vacío genera sus ingresos esperados desde las fuentes del usuario', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1', currency: 'USD' });
      mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(null);
      mockBudgetRepo.save.mockResolvedValue(makeBudget({ id: 'b-new', currency: 'USD' }));

      await service.createMonthlyBudget({ userId: 'u-1', month: '6', year: '2024', mode: 'empty' });

      // Junio es el mes 5 en base 0
      expect(mockPlannedIncomeRepo.generateFromActiveSources).toHaveBeenCalledWith(
        'b-new',
        'u-1',
        2024,
        5,
        'USD',
      );
    });

    it('si no se pueden generar los ingresos el presupuesto se crea igual', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1', currency: 'USD' });
      mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(null);
      mockBudgetRepo.save.mockResolvedValue(makeBudget({ id: 'b-new' }));
      mockPlannedIncomeRepo.generateFromActiveSources.mockRejectedValueOnce(new Error('boom'));

      const result = await service.createMonthlyBudget({
        userId: 'u-1',
        month: '6',
        year: '2024',
        mode: 'empty',
      });

      expect(result.id).toBe('b-new');
    });

    describe('estrategia y límites al crear vacío', () => {
      const create = (extra: Record<string, unknown>, mode: 'empty' | 'clone' = 'empty') =>
        service.createMonthlyBudget({
          userId: 'u-1',
          month: '6',
          year: '2024',
          mode,
          ...extra,
        } as never);

      beforeEach(() => {
        mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1', currency: 'USD' });
        mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(null);
        mockBudgetRepo.save.mockResolvedValue(makeBudget());
      });

      const saved = () => mockBudgetRepo.save.mock.calls[0][0];

      it('sin campos se crea como hoy: BALANCED, 50/30 y el ahorro por defecto', async () => {
        await create({});

        expect(saved()).toEqual(
          expect.objectContaining({
            strategy: 'BALANCED',
            needsLimit: 50,
            wantsLimit: 30,
            status: 'PLANNED',
          }),
        );
        expect(saved().customBuckets).toBeUndefined();
      });

      it('BALANCED con 50/30/20 y buckets vacíos (lo que manda el formulario)', async () => {
        await create({
          strategy: 'BALANCED',
          needsLimit: 50,
          wantsLimit: 30,
          savingsLimit: 20,
          customBuckets: [],
        });

        expect(saved()).toEqual(
          expect.objectContaining({
            strategy: 'BALANCED',
            needsLimit: 50,
            wantsLimit: 30,
            savingsLimit: 20,
          }),
        );
      });

      it('CUSTOM guarda estrategia, límites y buckets', async () => {
        const customBuckets = [
          { id: 'b1b1b1b1-0000-4000-8000-000000000001', name: 'Mascotas', percentage: 10 },
        ];

        await create({
          strategy: 'CUSTOM',
          needsLimit: 40,
          wantsLimit: 20,
          savingsLimit: 30,
          customBuckets,
        });

        expect(saved()).toEqual(
          expect.objectContaining({
            strategy: 'CUSTOM',
            needsLimit: 40,
            wantsLimit: 20,
            savingsLimit: 30,
            customBuckets,
          }),
        );
      });

      it.each([
        ['los límites no suman 100', { needsLimit: 50, wantsLimit: 30, savingsLimit: 30 }],
        ['falta uno de los tres límites', { needsLimit: 50, wantsLimit: 50 }],
        [
          'CUSTOM con buckets que no completan 100',
          {
            strategy: 'CUSTOM',
            needsLimit: 40,
            wantsLimit: 20,
            savingsLimit: 30,
            customBuckets: [
              { id: 'b1b1b1b1-0000-4000-8000-000000000001', name: 'X', percentage: 5 },
            ],
          },
        ],
      ])('rechaza cuando %s', async (_name, extra) => {
        await expect(create(extra)).rejects.toThrow('Budget limits must add up to 100');
        expect(mockBudgetRepo.save).not.toHaveBeenCalled();
      });

      it('rechaza buckets con la estrategia BALANCED', async () => {
        await expect(
          create({
            strategy: 'BALANCED',
            needsLimit: 40,
            wantsLimit: 20,
            savingsLimit: 30,
            customBuckets: [
              { id: 'b1b1b1b1-0000-4000-8000-000000000001', name: 'X', percentage: 10 },
            ],
          }),
        ).rejects.toThrow('Custom buckets require the CUSTOM strategy');
        expect(mockBudgetRepo.save).not.toHaveBeenCalled();
      });

      it('al duplicar rechaza estrategia y límites con un mensaje claro', async () => {
        await expect(
          create({ strategy: 'CUSTOM', sourceBudgetId: 'mio' }, 'clone'),
        ).rejects.toThrow(
          'Strategy, limits and custom buckets can only be set when creating an empty budget',
        );
        expect(mockBudgetRepo.save).not.toHaveBeenCalled();
      });
    });

    describe('clonar con presupuesto de origen', () => {
      const clone = (sourceBudgetId: string) =>
        service.createMonthlyBudget({
          userId: 'u-1',
          month: '6',
          year: '2024',
          mode: 'clone',
          sourceBudgetId,
        });

      beforeEach(() => {
        mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1', currency: 'USD' });
        mockBudgetRepo.findByFinancesIdAndMonth.mockResolvedValue(null);
      });

      it('origen inexistente y ajeno responden 404 idéntico («Budget not found»)', async () => {
        mockBudgetRepo.findById.mockResolvedValueOnce(null);
        const missing = await clone('no-existe').catch((e: unknown) => e);
        mockBudgetRepo.findById.mockResolvedValueOnce(makeBudget({ financesId: 'otras-finanzas' }));
        const foreign = await clone('ajeno').catch((e: unknown) => e);

        expect(missing).toBeInstanceOf(NotFoundException);
        expect(foreign).toBeInstanceOf(NotFoundException);
        expect((foreign as Error).message).toBe('Budget not found');
        expect((foreign as Error).message).toBe((missing as Error).message);
        expect(mockBudgetRepo.save).not.toHaveBeenCalled();
      });

      it('el dueño sigue pudiendo clonar su propio presupuesto', async () => {
        mockBudgetRepo.findById.mockResolvedValue(
          makeBudget({ id: 'mio', financesId: 'finances-1' }),
        );
        mockBudgetRepo.save.mockResolvedValue(makeBudget({ id: 'nuevo' }));
        jest
          .spyOn(
            service as never as { cloneMonthlyConfiguration: () => Promise<void> },
            'cloneMonthlyConfiguration',
          )
          .mockResolvedValue(undefined);

        const result = await clone('mio');

        expect(mockBudgetRepo.save).toHaveBeenCalledTimes(1);
        expect(result.id).toBe('nuevo');
      });

      describe('mes siguiente al origen (duplicado pedido por la persona)', () => {
        const duplicate = (month: string, year: string) =>
          service.createMonthlyBudget({
            userId: 'u-1',
            month,
            year,
            mode: 'clone',
            sourceBudgetId: 'mio',
            requireNextMonth: true,
          });

        beforeEach(() => {
          jest
            .spyOn(
              service as never as { cloneMonthlyConfiguration: () => Promise<void> },
              'cloneMonthlyConfiguration',
            )
            .mockResolvedValue(undefined);
          mockBudgetRepo.save.mockResolvedValue(makeBudget({ id: 'nuevo' }));
        });

        it.each([
          ['el mismo mes', '12', '2026'],
          ['un mes anterior', '11', '2026'],
          ['dos meses después', '2', '2027'],
          ['el mismo mes del año siguiente', '12', '2027'],
        ])('rechaza %s con 400', async (_name, month, year) => {
          mockBudgetRepo.findById.mockResolvedValue(
            makeBudget({ id: 'mio', financesId: 'finances-1', month: 'Diciembre', year: 2026 }),
          );

          await expect(duplicate(month, year)).rejects.toThrow(BadRequestException);
          expect(mockBudgetRepo.save).not.toHaveBeenCalled();
        });

        it('tras diciembre acepta enero del año siguiente', async () => {
          mockBudgetRepo.findById.mockResolvedValue(
            makeBudget({ id: 'mio', financesId: 'finances-1', month: 'Diciembre', year: 2026 }),
          );

          await duplicate('1', '2027');

          expect(mockBudgetRepo.save).toHaveBeenCalledTimes(1);
        });

        it('acepta el mes siguiente dentro del mismo año', async () => {
          mockBudgetRepo.findById.mockResolvedValue(
            makeBudget({ id: 'mio', financesId: 'finances-1', month: 'Junio', year: 2024 }),
          );

          await duplicate('7', '2024');

          expect(mockBudgetRepo.save).toHaveBeenCalledTimes(1);
        });

        it('sin la opción (cierre automático) no impone el mes siguiente', async () => {
          mockBudgetRepo.findById.mockResolvedValue(
            makeBudget({ id: 'mio', financesId: 'finances-1', month: 'Octubre', year: 2026 }),
          );

          await clone('mio');

          expect(mockBudgetRepo.save).toHaveBeenCalledTimes(1);
        });
      });
    });
  });

  // ─── getAllBudgetsByUserId ──────────────────────────────────────────────────
  describe('getAllBudgetsByUserId', () => {
    it('throws NotFoundException when finances not found', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue(null);
      await expect(service.getAllBudgetsByUserId('u-1')).rejects.toThrow(NotFoundException);
    });

    it('returns all budgets for the user', async () => {
      mockFinancesRepo.findByUserId.mockResolvedValue({ id: 'finances-1' });
      mockBudgetRepo.findAllByFinancesId.mockResolvedValue([makeBudget()]);

      const result = await service.getAllBudgetsByUserId('u-1');
      expect(result).toHaveLength(1);
      expect(mockBudgetRepo.findAllByFinancesId).toHaveBeenCalledWith('finances-1', undefined);
    });
  });

  // ─── getBudgetById ─────────────────────────────────────────────────────────
  describe('getBudgetById', () => {
    it('throws NotFoundException when budget does not exist', async () => {
      mockBudgetRepo.findById.mockResolvedValue(null);
      await expect(service.getBudgetById('b-missing')).rejects.toThrow(NotFoundException);
    });

    it('returns the budget when it exists and no userId provided', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget());
      const result = await service.getBudgetById('budget-1');
      expect(result.id).toBe('budget-1');
    });

    it('throws NotFoundException when userId does not own the budget', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'other-user' }));
      await expect(service.getBudgetById('budget-1', 'u-1')).rejects.toThrow(NotFoundException);
    });

    it('returns the budget when userId matches the owner', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'u-1' }));
      const result = await service.getBudgetById('budget-1', 'u-1');
      expect(result.ownerId).toBe('u-1');
    });
  });

  // ─── updateBudget ──────────────────────────────────────────────────────────
  describe('updateBudget', () => {
    it('throws NotFoundException when repository update returns null', async () => {
      mockBudgetRepo.update.mockResolvedValue(null);
      await expect(service.updateBudget('b-1', { name: 'Nuevo' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns the updated budget', async () => {
      const updated = makeBudget({ name: 'Nuevo Nombre' });
      mockBudgetRepo.update.mockResolvedValue(updated);

      const result = await service.updateBudget('b-1', { name: 'Nuevo Nombre' });
      expect(result.name).toBe('Nuevo Nombre');
    });
  });

  // ─── deleteCustomBucket ────────────────────────────────────────────────────
  describe('deleteCustomBucket', () => {
    it('throws NotFoundException when budget not owned by user', async () => {
      mockBudgetRepo.findById.mockResolvedValue(makeBudget({ ownerId: 'other' }));
      await expect(service.deleteCustomBucket('b-1', 'bk-1', 'u-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException when bucket does not exist in budget', async () => {
      mockBudgetRepo.findById.mockResolvedValue(
        makeBudget({
          ownerId: 'u-1',
          customBuckets: [{ id: 'bk-other', name: 'Otro', percentage: 5 }],
        }),
      );
      await expect(service.deleteCustomBucket('b-1', 'bk-1', 'u-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('removes the bucket and saves the updated budget', async () => {
      const budget = makeBudget({
        ownerId: 'u-1',
        customBuckets: [
          { id: 'bk-1', name: 'Vacaciones', percentage: 10 },
          { id: 'bk-2', name: 'Emergencias', percentage: 5 },
        ],
      });
      mockBudgetRepo.findById.mockResolvedValue(budget);
      mockBudgetRepo.update.mockResolvedValue(
        makeBudget({
          ownerId: 'u-1',
          customBuckets: [{ id: 'bk-2', name: 'Emergencias', percentage: 5 }],
        }),
      );

      const result = await service.deleteCustomBucket('b-1', 'bk-1', 'u-1');

      expect(mockBudgetRepo.update).toHaveBeenCalledWith(
        'b-1',
        expect.objectContaining({
          customBuckets: [{ id: 'bk-2', name: 'Emergencias', percentage: 5 }],
        }),
      );
      expect(result).toBeDefined();
    });
  });

  // ─── active ────────────────────────────────────────────────────────────────
  describe('active', () => {
    const goal = (id: string, isActive = true) => ({ id, isActive });
    const allocation = (goalId: string, percentage: number) => ({ goalId, percentage });

    beforeEach(() => {
      mockBudgetRepo.findById.mockResolvedValue(
        makeBudget({ ownerId: 'u-1', month: 'Diciembre', year: 2999 }),
      );
      mockBudgetRepo.active.mockResolvedValue(makeBudget({ ownerId: 'u-1', status: 'ACTIVE' }));
      mockAccountRepo.get.mockResolvedValue([{ id: 'acc-1' }]);
      mockGoalsRepo.find.mockResolvedValue([goal('g1'), goal('g2'), goal('g3')]);
      mockAllocationRepo.find.mockResolvedValue([
        allocation('g1', 50),
        allocation('g2', 30),
        allocation('g3', 20),
      ]);
    });

    it('rechaza la activación si el usuario no tiene cuentas', async () => {
      mockAccountRepo.get.mockResolvedValue([]);

      await expect(service.active('b-1', 'u-1')).rejects.toThrow(BadRequestException);
      await expect(service.active('b-1', 'u-1')).rejects.toThrow(/al menos 1 cuenta/);
      expect(mockBudgetRepo.active).not.toHaveBeenCalled();
    });

    it('rechaza la activación con solo 2 metas activas', async () => {
      mockGoalsRepo.find.mockResolvedValue([goal('g1'), goal('g2'), goal('g3', false)]);

      await expect(service.active('b-1', 'u-1')).rejects.toThrow(/al menos 3 metas/);
      expect(mockBudgetRepo.active).not.toHaveBeenCalled();
    });

    it('rechaza la activación con 90% distribuido', async () => {
      mockAllocationRepo.find.mockResolvedValue([
        allocation('g1', 50),
        allocation('g2', 30),
        allocation('g3', 10),
      ]);

      await expect(service.active('b-1', 'u-1')).rejects.toThrow(/distribuye el 100%/);
      expect(mockBudgetRepo.active).not.toHaveBeenCalled();
    });

    it('ignora asignaciones de metas inactivas al sumar el porcentaje', async () => {
      mockGoalsRepo.find.mockResolvedValue([goal('g1'), goal('g2'), goal('g3'), goal('g4', false)]);
      mockAllocationRepo.find.mockResolvedValue([
        allocation('g1', 50),
        allocation('g2', 30),
        allocation('g4', 20),
      ]);

      await expect(service.active('b-1', 'u-1')).rejects.toThrow(BadRequestException);
    });

    it('activa el presupuesto cuando se cumplen todos los requisitos', async () => {
      const result = await service.active('b-1', 'u-1');

      expect(mockBudgetRepo.active).toHaveBeenCalledWith('b-1');
      expect(result).toMatchObject({ status: 'ACTIVE' });
    });

    it('rechaza activar un presupuesto de un mes pasado, aunque cumpla los requisitos', async () => {
      mockBudgetRepo.findById.mockResolvedValue(
        makeBudget({ ownerId: 'u-1', status: 'PLANNED', month: 'Enero', year: 2020 }),
      );

      await expect(service.active('b-1', 'u-1')).rejects.toThrow(
        new BadRequestException('Cannot activate a budget from a past month'),
      );
      expect(mockBudgetRepo.active).not.toHaveBeenCalled();
    });

    it.each(['PLANNED', 'CLOSED'] as const)(
      'activa un %s del mes actual o futuro',
      async (status) => {
        mockBudgetRepo.findById.mockResolvedValue(
          makeBudget({ ownerId: 'u-1', status, month: 'Diciembre', year: 2999 }),
        );

        await service.active('b-1', 'u-1');

        expect(mockBudgetRepo.active).toHaveBeenCalledWith('b-1');
      },
    );

    it('un mes pasado se rechaza antes de pedir el checklist', async () => {
      mockBudgetRepo.findById.mockResolvedValue(
        makeBudget({ ownerId: 'u-1', month: 'Enero', year: 2020 }),
      );
      await expect(service.active('b-1', 'u-1')).rejects.toThrow(BadRequestException);
      expect(mockAccountRepo.get).not.toHaveBeenCalled();
    });

    it('no valida el checklist en activaciones internas (sin userId)', async () => {
      mockAccountRepo.get.mockResolvedValue([]);

      await service.active('b-1');

      expect(mockAccountRepo.get).not.toHaveBeenCalled();
      expect(mockBudgetRepo.active).toHaveBeenCalledWith('b-1');
    });
  });

  describe('processMonthlyClosures', () => {
    afterEach(() => jest.useRealTimers());

    it('solo carga y cierra a los usuarios de la zona que está en el día 1 a medianoche', async () => {
      // 2026-12-01 00:02 en Bogotá (UTC-5) = 05:02 UTC; en Madrid ya son las 06:02
      jest.useFakeTimers().setSystemTime(new Date('2026-12-01T05:02:00Z'));
      mockUserRepo.findDistinctTimezones.mockResolvedValue(['America/Bogota', 'Europe/Madrid']);
      mockUserRepo.findIdsByTimezone.mockResolvedValue(['u1', 'u2']);
      const autoClose = jest.spyOn(service, 'autoClose').mockResolvedValue(undefined);

      await service.processMonthlyClosures();

      expect(mockUserRepo.findIdsByTimezone).toHaveBeenCalledTimes(1);
      expect(mockUserRepo.findIdsByTimezone).toHaveBeenCalledWith('America/Bogota');
      expect(autoClose).toHaveBeenCalledWith('u1', 'America/Bogota');
      expect(autoClose).toHaveBeenCalledWith('u2', 'America/Bogota');
    });

    it('no consulta usuarios fuera de ese momento y sigue si un cierre falla', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-15T05:02:00Z'));
      mockUserRepo.findDistinctTimezones.mockResolvedValue(['America/Bogota']);
      await service.processMonthlyClosures();
      expect(mockUserRepo.findIdsByTimezone).not.toHaveBeenCalled();

      jest.setSystemTime(new Date('2026-12-01T05:02:00Z'));
      mockUserRepo.findIdsByTimezone.mockResolvedValue(['u1', 'u2']);
      const autoClose = jest
        .spyOn(service, 'autoClose')
        .mockRejectedValueOnce(new Error('falla'))
        .mockResolvedValue(undefined);
      await service.processMonthlyClosures();
      expect(autoClose).toHaveBeenCalledTimes(2);
    });
  });

  describe('autoClose', () => {
    afterEach(() => jest.useRealTimers());

    it('consulta los vencidos solo del dueño y cierra exactamente esos', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-01T05:02:00Z'));
      mockBudgetRepo.findActiveExpired.mockReset();
      mockBudgetRepo.close.mockReset();
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'b-1', ownerId: 'u1' }),
        makeBudget({ id: 'b-2', ownerId: 'u1' }),
      ]);
      mockBudgetRepo.close.mockResolvedValue(undefined);

      await service.autoClose('u1', 'America/Bogota');

      expect(mockBudgetRepo.findActiveExpired).toHaveBeenCalledTimes(1);
      expect(mockBudgetRepo.findActiveExpired).toHaveBeenCalledWith(2026, 12, 'u1');
      expect(mockBudgetRepo.close.mock.calls).toEqual([['b-1'], ['b-2']]);
    });

    it('si un cierre falla sigue con los demás', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-01T05:02:00Z'));
      mockBudgetRepo.findActiveExpired.mockReset();
      mockBudgetRepo.close.mockReset();
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'b-1' }),
        makeBudget({ id: 'b-2' }),
      ]);
      mockBudgetRepo.close.mockRejectedValueOnce(new Error('falla')).mockResolvedValue(undefined);

      await service.autoClose('u1', 'America/Bogota');

      expect(mockBudgetRepo.close).toHaveBeenCalledTimes(2);
    });
  });

  describe('autoClose: presupuesto del mes en curso', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2027-01-01T05:02:00Z'));
      mockBudgetRepo.findActiveExpired.mockReset();
      mockBudgetRepo.close.mockReset().mockResolvedValue(undefined);
    });
    afterEach(() => jest.useRealTimers());

    it('crea el del mes en curso clonando el cerrado, sin activarlo', async () => {
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'dic', month: 'Diciembre', year: 2026, ownerId: 'u1' }),
      ]);
      const create = jest
        .spyOn(service, 'createMonthlyBudget')
        .mockResolvedValue(makeBudget({ id: 'ene' }));

      await service.autoClose('u1', 'America/Bogota');

      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith({
        userId: 'u1',
        month: 1,
        year: 2027,
        mode: 'clone',
        sourceBudgetId: 'dic',
      });
      expect(mockBudgetRepo.active).not.toHaveBeenCalled();
    });

    it('es idempotente: si ya existe el del mes no falla y lo registra como info', async () => {
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'dic', month: 'Diciembre', year: 2026, ownerId: 'u1' }),
      ]);
      jest.spyOn(service, 'createMonthlyBudget').mockRejectedValue(new ConflictException('dup'));

      await expect(service.autoClose('u1', 'America/Bogota')).resolves.toBeUndefined();

      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('Ya existe presupuesto'),
      );
    });

    it('si la creación falla el cierre queda hecho y solo se registra el error', async () => {
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'dic', month: 'Diciembre', year: 2026, ownerId: 'u1' }),
      ]);
      jest.spyOn(service, 'createMonthlyBudget').mockRejectedValue(new Error('boom'));

      await expect(service.autoClose('u1', 'America/Bogota')).resolves.toBeUndefined();

      expect(mockBudgetRepo.close).toHaveBeenCalledWith('dic');
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('Error creando el presupuesto'),
      );
    });

    it('con varios vencidos crea uno solo, clonando el más reciente', async () => {
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'oct', month: 'Octubre', year: 2026, ownerId: 'u1' }),
        makeBudget({ id: 'dic', month: 'Diciembre', year: 2026, ownerId: 'u1' }),
        makeBudget({ id: 'nov', month: 'Noviembre', year: 2026, ownerId: 'u1' }),
      ]);
      const create = jest
        .spyOn(service, 'createMonthlyBudget')
        .mockResolvedValue(makeBudget({ id: 'ene' }));

      await service.autoClose('u1', 'America/Bogota');

      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceBudgetId: 'dic' }));
    });

    it('no clona si el cierre falló', async () => {
      mockBudgetRepo.findActiveExpired.mockResolvedValue([
        makeBudget({ id: 'dic', month: 'Diciembre', year: 2026 }),
      ]);
      mockBudgetRepo.close.mockRejectedValueOnce(new Error('falla'));
      const create = jest.spyOn(service, 'createMonthlyBudget');

      await service.autoClose('u1', 'America/Bogota');

      expect(create).not.toHaveBeenCalled();
    });

    it('sin vencidos no crea nada', async () => {
      mockBudgetRepo.findActiveExpired.mockResolvedValue([]);
      const create = jest.spyOn(service, 'createMonthlyBudget');

      await service.autoClose('u1', 'America/Bogota');

      expect(create).not.toHaveBeenCalled();
    });
  });
});
