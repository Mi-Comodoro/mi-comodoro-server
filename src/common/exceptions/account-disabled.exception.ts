import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * La cuenta está desactivada porque su titular pidió eliminarla. El nombre de la clase (sin
 * «Exception») es el código estable que ve el cliente en `error`: «AccountDisabled».
 */
export class AccountDisabledException extends HttpException {
  constructor(
    readonly deletionScheduledAt: Date | null,
    message: string,
  ) {
    super(message, HttpStatus.FORBIDDEN);
  }
}

/** «Tu cuenta está desactivada porque pediste eliminarla. Puedes reactivarla hasta el 5 de enero de 2027.» */
export const accountDisabledMessage = (
  scheduledAt: Date | null,
  timezone = 'America/Bogota',
): string => {
  const base = 'Tu cuenta está desactivada porque pediste eliminarla.';
  if (!scheduledAt) return `${base} Puedes reactivarla cancelando la eliminación.`;
  const date = new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: timezone,
  }).format(new Date(scheduledAt));
  return `${base} Puedes reactivarla hasta el ${date}.`;
};
