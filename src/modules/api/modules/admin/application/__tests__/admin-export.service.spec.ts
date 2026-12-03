import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { LoggerProviderService } from '@/core/providers';
import { UserEntity } from '@/modules/api/modules/users/infrastructure/database/user.entity';

import { AdminExportService, MAX_EXPORT_ROWS } from '../admin-export.service';
import { AdminMetricsService } from '../admin-metrics.service';

const qb = {
  leftJoinAndSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  take: jest.fn().mockReturnThis(),
  getCount: jest.fn(),
  getMany: jest.fn(),
};
const mockUserRepo = { createQueryBuilder: jest.fn(() => qb) };
const mockMetrics = { getSummary: jest.fn(), getUserGrowth: jest.fn() };
const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

const collect = async (stream: AsyncGenerator<string>) => {
  let out = '';
  for await (const chunk of stream) out += chunk;
  return out;
};

describe('AdminExportService', () => {
  let service: AdminExportService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminExportService,
        { provide: getRepositoryToken(UserEntity), useValue: mockUserRepo },
        { provide: AdminMetricsService, useValue: mockMetrics },
        { provide: LoggerProviderService, useValue: mockLogger },
      ],
    }).compile();
    service = module.get(AdminExportService);
  });

  describe('exportUsers', () => {
    it('emite BOM, cabeceras y filas sin contraseña ni tokens', async () => {
      qb.getCount.mockResolvedValue(1);
      qb.getMany.mockResolvedValue([
        {
          id: 'u1',
          email: 'ana@test.co',
          handle: 'ana',
          role: 'user',
          password: 'hash-secreto',
          createdAt: new Date('2026-01-02T03:04:05.000Z'),
          userProfile: { displayName: '=cmd|x', name: 'Ana', accountType: 'PRO', isActive: true },
        },
      ]);

      const { rowCount, stream } = await service.exportUsers({});
      const csv = await collect(stream);

      expect(rowCount).toBe(1);
      expect(csv.startsWith('﻿ID,Nombre,Usuario,Correo,Rol,Plan,Estado,Fecha de alta\r\n')).toBe(
        true,
      );
      expect(csv).toContain(
        "u1,'=cmd|x,ana,ana@test.co,Usuario,PRO,Activo,2026-01-02T03:04:05.000Z",
      );
      expect(csv).not.toContain('hash-secreto');
    });

    it('con cero usuarios devuelve solo BOM y cabeceras', async () => {
      qb.getCount.mockResolvedValue(0);
      const { stream } = await service.exportUsers({});
      expect(await collect(stream)).toBe(
        '﻿ID,Nombre,Usuario,Correo,Rol,Plan,Estado,Fecha de alta\r\n',
      );
      expect(qb.getMany).not.toHaveBeenCalled();
    });

    it('rechaza la exportación por encima del tope', async () => {
      qb.getCount.mockResolvedValue(MAX_EXPORT_ROWS + 1);
      await expect(service.exportUsers({})).rejects.toBeInstanceOf(BadRequestException);
    });

    it('aplica los filtros de búsqueda, rol y estado', async () => {
      qb.getCount.mockResolvedValue(0);
      await service.exportUsers({ search: '50%_x', role: 'admin' as never, status: 'inactive' });
      const calls = qb.andWhere.mock.calls.map((c) => c[0] as string);
      expect(calls.some((c) => c.includes('ILIKE'))).toBe(true);
      expect(qb.andWhere).toHaveBeenCalledWith('u.role = :role', { role: 'admin' });
      expect(qb.andWhere).toHaveBeenCalledWith('(p.isActive = false OR p.id IS NULL)');
      expect(qb.andWhere).toHaveBeenCalledWith(expect.any(String), { like: '%50\\%\\_x%' });
    });
  });

  describe('exportMetrics', () => {
    it('genera el CSV con resumen y crecimiento', async () => {
      mockMetrics.getSummary.mockResolvedValue({
        totalUsers: 10,
        activeThisMonth: 4,
        trialUsers: 6,
        payingUsers: 4,
        conversionRate: 40,
        activeBudgets: 7,
        deltas: { totalUsers: 2, activeThisMonth: -1, trialUsers: 2, payingUsers: 1 },
      });
      mockMetrics.getUserGrowth.mockResolvedValue({
        period: '30d',
        data: [{ date: '2026-05-01T00:00:00.000Z', newUsers: 3, cumulative: 13 }],
        summary: { total: 3, growthRate: 12.5 },
      });

      const csv = await service.exportMetrics('30d');

      expect(csv.startsWith('﻿Sección,Métrica,Período,Valor,Variación vs mes anterior\r\n')).toBe(
        true,
      );
      expect(csv).toContain('Resumen,Usuarios totales,Actual,10,2');
      expect(csv).toContain('Resumen,Usuarios activos este mes,Actual,4,-1');
      expect(csv).toContain('Crecimiento (30d),Nuevos usuarios,2026-05-01,3,');
    });
  });
});
