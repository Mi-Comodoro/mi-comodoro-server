/**
 * Día del mes de una fecha que llega del cliente. Un texto YYYY-MM-DD es una fecha pura: se lee el día tal cual.
 * `new Date('2026-12-05')` es medianoche UTC y en un proceso al oeste de UTC (Colombia) `getDate()` daría 4.
 */
const dayOf = (value: string): number => {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value);
  if (match) return Number(value.slice(8, 10));
  return new Date(value).getDate();
};

export const extractDay = (date: string | [string, string] | null): number[] => {
  if (!date) return [new Date().getDate()];
  if (Array.isArray(date)) return date.map((d) => dayOf(d.toString()));
  return [dayOf(date.toString())];
};
