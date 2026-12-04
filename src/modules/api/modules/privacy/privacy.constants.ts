/** Usuario «Persona eliminada»: recibe los registros compartidos de las cuentas eliminadas. */
export const DELETED_USER_ID = '00000000-0000-4000-8000-000000000000';

/** Frase que la persona debe escribir para confirmar que entiende lo que pide. */
export const DELETION_CONFIRMATION_PHRASE = 'ELIMINAR MI CUENTA';

/** Días máximos que la cuenta (deshabilitada) permanece en el sistema antes del borrado permanente. */
export const MAX_RETENTION_DAYS = 30;

/** Plazo por defecto: igual al máximo. */
export const DEFAULT_RETENTION_DAYS = MAX_RETENTION_DAYS;

/**
 * Plazo configurado (1 a 30 días). La validación de la configuración rechaza al arrancar un valor
 * fuera de rango; si aun así llegara uno, se usa el plazo por defecto (nunca uno mayor al máximo).
 */
export const getRetentionDays = (env: Record<string, string | undefined> = process.env): number => {
  const parsed = Number.parseInt(env.ACCOUNT_DELETION_RETENTION_DAYS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= MAX_RETENTION_DAYS
    ? parsed
    : DEFAULT_RETENTION_DAYS;
};
