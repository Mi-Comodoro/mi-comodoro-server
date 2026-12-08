import { BadRequestException, NotFoundException } from '@nestjs/common';
import { toZonedTime } from 'date-fns-tz';

import { Budget } from './budget';

/** Zona horaria usada cuando el usuario no tiene una guardada (misma que el valor por defecto de `users.timezone`). */
export const DEFAULT_BUDGET_TIMEZONE = 'America/Bogota';

/** Nombres de mes como se guardan en `budgets.month` (índice 0 = enero). */
export const BUDGET_MONTH_NAMES = [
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

/** Mes (1-12) a partir del nombre guardado en el presupuesto; 0 si no se reconoce. */
export const budgetMonthNumber = (month: string | null | undefined): number =>
  typeof month === 'string'
    ? BUDGET_MONTH_NAMES.findIndex((name) => name.toLowerCase() === month.trim().toLowerCase()) + 1
    : 0;

const localYearMonth = (now: Date, timezone: string): { year: number; month: number } => {
  let local: Date;
  try {
    local = toZonedTime(now, timezone);
  } catch {
    local = toZonedTime(now, DEFAULT_BUDGET_TIMEZONE);
  }
  return { year: local.getFullYear(), month: local.getMonth() + 1 };
};

/**
 * Un presupuesto está vencido si su mes/año es anterior al mes actual en la zona horaria del usuario.
 * Si el nombre del mes no se reconoce no se considera vencido (solo cuenta el estado).
 */
export const isBudgetExpired = (
  budget: Pick<Budget, 'month' | 'year'>,
  timezone: string = DEFAULT_BUDGET_TIMEZONE,
  now: Date = new Date(),
): boolean => {
  const month = budgetMonthNumber(budget.month);
  if (!month || typeof budget.year !== 'number') return false;
  const current = localYearMonth(now, timezone);
  return budget.year * 12 + month < current.year * 12 + current.month;
};

/**
 * Criterio de «presupuesto editable»: status === 'ACTIVE' Y su mes/año NO es anterior al mes actual
 * en la zona horaria del usuario (`DEFAULT_BUDGET_TIMEZONE` si no hay una).
 * - Sin presupuesto: 404 `Budget not found`.
 * - PLANNED, CLOSED o ACTIVE de un mes pasado: 400 `Budget is not active`.
 */
export function assertBudgetEditable(
  budget: Budget | null | undefined,
  timezone: string = DEFAULT_BUDGET_TIMEZONE,
  now: Date = new Date(),
): asserts budget is Budget {
  if (!budget) {
    throw new NotFoundException('Budget not found');
  }
  if (budget.status !== 'ACTIVE' || isBudgetExpired(budget, timezone, now)) {
    throw new BadRequestException('Budget is not active');
  }
}

/** Lo mínimo que se necesita del repositorio de usuarios para resolver la zona horaria. */
export interface TimezoneLookup {
  findTimezoneById(userId: string): Promise<string | null>;
}

/** Igual que `assertBudgetEditable`, con la zona horaria guardada del usuario que opera. */
export async function assertBudgetEditableForUser(
  users: TimezoneLookup,
  userId: string,
  budget: Budget | null | undefined,
  now: Date = new Date(),
): Promise<void> {
  if (!budget) {
    throw new NotFoundException('Budget not found');
  }
  const timezone = (await users.findTimezoneById(userId)) ?? DEFAULT_BUDGET_TIMEZONE;
  assertBudgetEditable(budget, timezone, now);
}

/**
 * Para lo que sigue permitido con el presupuesto PLANNED (por ejemplo la distribución de ahorro de la
 * lista de activación): solo rechaza el presupuesto CLOSED con `Budget is not active`.
 */
export function assertBudgetNotClosed(budget: Pick<Budget, 'status'>): void {
  if (budget.status === 'CLOSED') {
    throw new BadRequestException('Budget is not active');
  }
}
