import { DEFAULT_PORT } from '../../common/constants';

/**
 * Valores por defecto de las variables de entorno no sensibles. Los secretos y credenciales
 * (JWT_SECRET, DB_*, FB_*, RESEND_API_KEY) NO tienen defecto: siguen siendo obligatorios.
 * Cada variable que usa su defecto se anota y se avisa en el arranque (ver `buildEnvDefaultsNotice`).
 */
export const DEFAULT_APP_NAME = 'mi-comodoro-server';
export const DEFAULT_JWT_EXPIRES_IN = '15m';
export const DEFAULT_FRONTEND_URL = 'http://localhost:3000';
/** Duración válida (formato de `ms`): número + unidad, o solo dígitos */
export const JWT_EXPIRES_IN_PATTERN = /^\d+\s?(ms|s|m|h|d|w|y)?$/i;

// Joi convierte algunos valores (p. ej. APP_PORT pasa a número) antes de llegar aquí
type Env = Record<string, unknown>;

const usedDefaults = new Set<string>();

const isMissing = (value: unknown): boolean =>
  value === undefined || value === null || String(value).trim() === '';

/**
 * Devuelve una copia de `env` con los defectos aplicados a las variables ausentes o vacías
 * y registra cuáles se usaron. FRONTEND_URL solo tiene defecto fuera de producción.
 */
export function applyEnvDefaults(env: Env): Env {
  const result: Env = { ...env };
  const use = (name: string, value: string): void => {
    result[name] = value;
    usedDefaults.add(name);
  };

  if (isMissing(result.APP_NAME)) use('APP_NAME', DEFAULT_APP_NAME);
  // APP_PORT es obligatoria (se valida antes); el respaldo solo evita un `undefined` en la URL
  const port = isMissing(result.APP_PORT) ? DEFAULT_PORT : result.APP_PORT;
  if (isMissing(result.APP_URL)) use('APP_URL', `http://localhost:${port}`);
  if (isMissing(result.SWAGGER_URL)) use('SWAGGER_URL', `${result.APP_URL}/api-docs`);
  if (isMissing(result.JWT_EXPIRES_IN)) use('JWT_EXPIRES_IN', DEFAULT_JWT_EXPIRES_IN);
  if (isMissing(result.FRONTEND_URL) && result.NODE_ENV !== 'production') {
    use('FRONTEND_URL', DEFAULT_FRONTEND_URL);
  }
  return result;
}

/** Duración de los tokens de acceso: JWT_EXPIRES_IN si es válida; si no, 15m (nunca más larga). */
export function getJwtExpiresIn(env: Env = process.env): string {
  const value = isMissing(env.JWT_EXPIRES_IN) ? undefined : String(env.JWT_EXPIRES_IN).trim();
  return value && JWT_EXPIRES_IN_PATTERN.test(value) ? value : DEFAULT_JWT_EXPIRES_IN;
}

export function getUsedEnvDefaults(): string[] {
  return [...usedDefaults];
}

export function resetUsedEnvDefaults(): void {
  usedDefaults.clear();
}

/** Mensaje único para el arranque (sin valores); null si no se usó ningún defecto. */
export function buildEnvDefaultsNotice(names: string[] = getUsedEnvDefaults()): string | null {
  if (names.length === 0) return null;
  return `Variables de entorno sin definir; se usa su valor por defecto: ${names.join(', ')}. Defínelas en el .env del entorno.`;
}
