import { toZonedTime } from 'date-fns-tz';

import {
  budgetMonthNumber,
  DEFAULT_BUDGET_TIMEZONE,
  isBudgetExpired,
} from '@/modules/api/modules/budgets/domain/budget-guards';

import { PlannedSaving, PlannedSavingStatus } from './savings-planned';

/**
 * Cumplimiento de un ahorro separado, calculado al consultar (no se guarda):
 * - on_time: se aportó dentro del mes del presupuesto (o antes).
 * - late: se aportó después de cerrar el mes (aporte tardío).
 * - pending: sigue sin aportar.
 * - skipped: no se separó (ahorro en pausa).
 */
export type SavingFulfillment = 'on_time' | 'late' | 'pending' | 'skipped';

export interface FulfillmentSummary {
  /** Total separado en el mes (sin contar lo omitido por la pausa). */
  separated: number;
  onTime: number;
  late: number;
  pending: number;
  /** % del separado que se aportó dentro del mes; null si todavía no hay nada que medir. */
  percentOnTime: number | null;
}

type BudgetMonth = { month: string; year: number; status: string };

const localYearMonth = (date: Date, timezone: string): number => {
  let local: Date;
  try {
    local = toZonedTime(date, timezone);
  } catch {
    local = toZonedTime(date, DEFAULT_BUDGET_TIMEZONE);
  }
  return local.getFullYear() * 12 + (local.getMonth() + 1);
};

export const getSavingFulfillment = (
  saving: Pick<PlannedSaving, 'status' | 'completedAt'>,
  budget: Pick<BudgetMonth, 'month' | 'year'>,
  timezone: string = DEFAULT_BUDGET_TIMEZONE,
): SavingFulfillment => {
  if (saving.status === PlannedSavingStatus.SKIPPED) return 'skipped';
  if (saving.status !== PlannedSavingStatus.COMPLETED) return 'pending';

  const month = budgetMonthNumber(budget.month);
  if (!saving.completedAt || !month) return 'on_time';
  return localYearMonth(new Date(saving.completedAt), timezone) <= budget.year * 12 + month
    ? 'on_time'
    : 'late';
};

export const summarizeFulfillment = (
  savings: Pick<PlannedSaving, 'status' | 'completedAt' | 'amount'>[],
  budget: BudgetMonth,
  timezone: string = DEFAULT_BUDGET_TIMEZONE,
  now: Date = new Date(),
): FulfillmentSummary => {
  const total = { on_time: 0, late: 0, pending: 0, skipped: 0 };
  for (const saving of savings) {
    total[getSavingFulfillment(saving, budget, timezone)] += Number(saving.amount);
  }
  const separated = total.on_time + total.late + total.pending;

  // Mientras el mes sigue abierto lo pendiente aún puede llegar a tiempo: no cuenta como retraso
  const open = budget.status === 'ACTIVE' && !isBudgetExpired(budget, timezone, now);
  const measured = open ? total.on_time + total.late : separated;

  return {
    separated: Math.round(separated * 100) / 100,
    onTime: Math.round(total.on_time * 100) / 100,
    late: Math.round(total.late * 100) / 100,
    pending: Math.round(total.pending * 100) / 100,
    percentOnTime: measured > 0 ? Math.round((total.on_time / measured) * 100) : null,
  };
};
