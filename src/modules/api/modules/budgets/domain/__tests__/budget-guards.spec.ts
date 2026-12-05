import { BadRequestException, NotFoundException } from '@nestjs/common';

import { Budget } from '../budget';
import {
  assertBudgetEditable,
  assertBudgetEditableForUser,
  budgetMonthNumber,
  isBudgetExpired,
} from '../budget-guards';

const makeBudget = (overrides: Partial<Budget> = {}): Budget =>
  ({ id: 'b-1', status: 'ACTIVE', month: 'Junio', year: 2026, ...overrides }) as Budget;

const JUNE_15 = new Date('2026-06-15T15:00:00Z');

describe('budget-guards', () => {
  it('traduce el nombre del mes sin importar mayúsculas', () => {
    expect(budgetMonthNumber('Enero')).toBe(1);
    expect(budgetMonthNumber('diciembre')).toBe(12);
    expect(budgetMonthNumber('nada')).toBe(0);
  });

  describe('assertBudgetEditable', () => {
    it('ACTIVE del mes actual: permite', () => {
      expect(() => assertBudgetEditable(makeBudget(), 'America/Bogota', JUNE_15)).not.toThrow();
    });

    it('ACTIVE de un mes futuro: permite', () => {
      expect(() =>
        assertBudgetEditable(makeBudget({ month: 'Julio' }), 'America/Bogota', JUNE_15),
      ).not.toThrow();
    });

    it('ACTIVE de un mes pasado: 400', () => {
      expect(() =>
        assertBudgetEditable(makeBudget({ month: 'Mayo' }), 'America/Bogota', JUNE_15),
      ).toThrow(new BadRequestException('Budget is not active'));
    });

    it('ACTIVE del mismo mes pero de un año pasado: 400', () => {
      expect(() =>
        assertBudgetEditable(makeBudget({ year: 2025 }), 'America/Bogota', JUNE_15),
      ).toThrow(BadRequestException);
    });

    it.each(['PLANNED', 'CLOSED'] as const)('%s del mes actual: 400', (status) => {
      expect(() => assertBudgetEditable(makeBudget({ status }), 'America/Bogota', JUNE_15)).toThrow(
        new BadRequestException('Budget is not active'),
      );
    });

    it('sin presupuesto: 404', () => {
      expect(() => assertBudgetEditable(null)).toThrow(new NotFoundException('Budget not found'));
    });

    it('si el mes no se reconoce solo cuenta el estado', () => {
      expect(() =>
        assertBudgetEditable(makeBudget({ month: '???' }), 'America/Bogota', JUNE_15),
      ).not.toThrow();
    });
  });

  describe('cambio de mes según la zona horaria', () => {
    // 1 de julio 03:00 UTC: en Bogotá (UTC-5) aún es 30 de junio; en Tokio (UTC+9) ya es julio
    const edge = new Date('2026-07-01T03:00:00Z');

    it('en Bogotá el presupuesto de junio sigue vigente', () => {
      expect(isBudgetExpired(makeBudget(), 'America/Bogota', edge)).toBe(false);
    });

    it('en Tokio el presupuesto de junio ya venció', () => {
      expect(isBudgetExpired(makeBudget(), 'Asia/Tokyo', edge)).toBe(true);
      expect(() => assertBudgetEditable(makeBudget(), 'Asia/Tokyo', edge)).toThrow(
        BadRequestException,
      );
    });

    it('una zona inválida usa la de por defecto en vez de fallar', () => {
      expect(isBudgetExpired(makeBudget(), 'No/Existe', edge)).toBe(false);
    });
  });

  describe('assertBudgetEditableForUser', () => {
    it('usa la zona guardada del usuario', async () => {
      const users = { findTimezoneById: jest.fn().mockResolvedValue('Asia/Tokyo') };
      await expect(
        assertBudgetEditableForUser(users, 'u-1', makeBudget(), new Date('2026-07-01T03:00:00Z')),
      ).rejects.toThrow(BadRequestException);
      expect(users.findTimezoneById).toHaveBeenCalledWith('u-1');
    });

    it('sin zona guardada usa la de por defecto', async () => {
      const users = { findTimezoneById: jest.fn().mockResolvedValue(null) };
      await expect(
        assertBudgetEditableForUser(users, 'u-1', makeBudget(), new Date('2026-07-01T03:00:00Z')),
      ).resolves.toBeUndefined();
    });

    it('sin presupuesto: 404 sin consultar al usuario', async () => {
      const users = { findTimezoneById: jest.fn() };
      await expect(assertBudgetEditableForUser(users, 'u-1', null)).rejects.toThrow(
        NotFoundException,
      );
      expect(users.findTimezoneById).not.toHaveBeenCalled();
    });
  });
});
