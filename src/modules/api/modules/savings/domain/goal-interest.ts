/**
 * Cálculo de rendimientos de las metas de ahorro.
 *
 * La tasa de la cuenta es efectiva anual (E.A.). La frecuencia de la cuenta decide CUÁNDO se abona:
 * - daily: cada día, con la tasa del período (1 + E.A.)^(días / 365) − 1 (días exactos).
 * - monthly: por cada mes completo, con (1 + E.A.)^(1 / 12) − 1 (igual en meses de 30 y 31 días).
 * - annually: por cada año completo, con E.A.
 * La base es el saldo de la meta (aportes completados + rendimientos ya registrados), así el
 * rendimiento se compone.
 */
export type InterestFrequency = 'daily' | 'monthly' | 'annually';

/** Monto mínimo de un rendimiento: por debajo no se registra y se acumula para el siguiente abono. */
export const MIN_INTEREST_AMOUNT = 0.01;

const DAYS_PER_YEAR = 365;

interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

const lastDayOfMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Día de calendario de una fecha: la columna `date` llega como 'YYYY-MM-DD' o como Date local. */
export const toCalendarDay = (value: Date | string): CalendarDay => {
  if (typeof value === 'string') {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return { year, month, day };
  }
  return { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate() };
};

export const fromCalendarDay = ({ year, month, day }: CalendarDay): Date =>
  new Date(year, month - 1, day);

const dayNumber = ({ year, month, day }: CalendarDay): number =>
  Date.UTC(year, month - 1, day) / 86_400_000;

const addMonths = (base: CalendarDay, months: number): CalendarDay => {
  const total = base.year * 12 + (base.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return { year, month, day: Math.min(base.day, lastDayOfMonth(year, month)) };
};

/** Meses completos entre dos días; el último día de un mes corto cuenta como mes completo. */
const wholeMonthsBetween = (from: CalendarDay, to: CalendarDay): number => {
  let months = (to.year - from.year) * 12 + (to.month - from.month);
  const reachesDay = to.day >= from.day || to.day === lastDayOfMonth(to.year, to.month);
  if (!reachesDay) months -= 1;
  return Math.max(months, 0);
};

export interface DueInterestPeriod {
  /** Fracción de año que se abona (para la tasa del período) */
  yearFraction: number;
  /** Día hasta el que queda abonado: nuevo `lastInterestDate` */
  accruedThrough: Date;
}

/** Período por abonar entre el último abono y hoy; null si todavía no toca según la frecuencia. */
export const resolveDueInterestPeriod = (
  frequency: InterestFrequency,
  lastAccrual: Date | string,
  today: Date | string,
): DueInterestPeriod | null => {
  const from = toCalendarDay(lastAccrual);
  const to = toCalendarDay(today);

  if (frequency === 'daily') {
    const days = dayNumber(to) - dayNumber(from);
    if (days <= 0) return null;
    return { yearFraction: days / DAYS_PER_YEAR, accruedThrough: fromCalendarDay(to) };
  }

  const months = wholeMonthsBetween(from, to);
  if (frequency === 'monthly') {
    if (months < 1) return null;
    return { yearFraction: months / 12, accruedThrough: fromCalendarDay(addMonths(from, months)) };
  }

  const years = Math.floor(months / 12);
  if (years < 1) return null;
  return { yearFraction: years, accruedThrough: fromCalendarDay(addMonths(from, years * 12)) };
};

/** Rendimiento de un saldo para una fracción de año con tasa E.A. (en porcentaje). */
export const calculateInterest = (
  balance: number,
  annualRatePct: number,
  yearFraction: number,
  round: (value: number) => number,
): number => round(balance * (Math.pow(1 + annualRatePct / 100, yearFraction) - 1));
