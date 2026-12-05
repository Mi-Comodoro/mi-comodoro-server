/**
 * Convierte el texto que llega del cliente a un Date para una columna `date` (sin hora).
 *
 * TypeORM escribe un Date en una columna `date` con los componentes locales del proceso. `new Date('2026-12-20')`
 * es medianoche UTC: en un proceso con huso al oeste de UTC (Colombia, por ejemplo) los componentes locales caen
 * en el día anterior y se guardaba el 19. Un texto `YYYY-MM-DD` se construye entonces como medianoche local, y
 * así se guarda el mismo día en cualquier huso. Cualquier otro formato (con hora) conserva su significado.
 */
export const parseDateOnly = (value: string): Date => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return new Date(value);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

/** Para `@Transform` de class-transformer: un texto se convierte con `parseDateOnly`; lo demás (null, Date) pasa igual. */
export const transformDateOnly = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? parseDateOnly(value) : value;
