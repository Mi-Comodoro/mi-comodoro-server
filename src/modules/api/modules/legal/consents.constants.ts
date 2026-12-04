/**
 * Aceptaciones que se exigen al crear la cuenta (por correo o con Google) y se guardan, una fila por
 * aceptación, en la tabla `consents`.
 *
 * Las versiones vigentes se leen de la configuración (CONSENT_DATA_PROCESSING_VERSION y
 * CONSENT_ADULT_TERMS_VERSION; por defecto «2.0» y «1.0»): el cliente envía la que vio y el servidor
 * comprueba que coincide. Al publicar una versión nueva se cambia la variable junto con el texto publicado.
 */
export const CONSENT_TYPE_DATA_PROCESSING = 'data_processing' as const;
export const CONSENT_TYPE_ADULT_AND_TERMS = 'adult_and_terms' as const;

export type ConsentType = typeof CONSENT_TYPE_DATA_PROCESSING | typeof CONSENT_TYPE_ADULT_AND_TERMS;

/** Dónde se dio la aceptación. `reaceptacion` queda reservado para cuando cambie una versión. */
export type ConsentMoment = 'signup_email' | 'signup_google' | 'reaceptacion';

type Env = Record<string, string | undefined>;

/** Valores por defecto: son los vigentes hoy, así que sin variables el comportamiento no cambia. */
export const DEFAULT_DATA_PROCESSING_VERSION = '2.0';
export const DEFAULT_ADULT_AND_TERMS_VERSION = '1.0';

/** Dónde corre la app. Se guarda en cada fila de `consents` para separar la evidencia de pruebas de la real. */
export type AppEnvironment = 'dev' | 'production';
export const APP_ENVIRONMENTS: readonly AppEnvironment[] = ['dev', 'production'];

const readVersion = (value: string | undefined, fallback: string): string =>
  value?.trim() || fallback;

/**
 * Versiones vigentes, leídas de la configuración (CONSENT_DATA_PROCESSING_VERSION y
 * CONSENT_ADULT_TERMS_VERSION). Se leen en cada llamada: cambian con el `.env` y un reinicio, sin tocar el
 * código. Si faltan valen las versiones por defecto.
 */
export const getCurrentConsentVersions = (env: Env = process.env): Record<ConsentType, string> => ({
  [CONSENT_TYPE_DATA_PROCESSING]: readVersion(
    env.CONSENT_DATA_PROCESSING_VERSION,
    DEFAULT_DATA_PROCESSING_VERSION,
  ),
  [CONSENT_TYPE_ADULT_AND_TERMS]: readVersion(
    env.CONSENT_ADULT_TERMS_VERSION,
    DEFAULT_ADULT_AND_TERMS_VERSION,
  ),
});

/**
 * Entorno de la app. APP_ENVIRONMENT manda; si falta (o no es válido) se asume `production` cuando
 * NODE_ENV=production (lo seguro: nada real se marca como de pruebas) y `dev` con cualquier otro NODE_ENV.
 */
export const getAppEnvironment = (env: Env = process.env): AppEnvironment => {
  const declared = env.APP_ENVIRONMENT?.trim().toLowerCase();
  if (declared === 'dev' || declared === 'production') return declared;
  return env.NODE_ENV?.trim().toLowerCase() === 'production' ? 'production' : 'dev';
};

const isDraftVersion = (version: string): boolean =>
  version.trim().toLowerCase().startsWith('borrador');

/** Versiones configuradas que son borradores (empiezan por «borrador», sin importar mayúsculas). */
export const getDraftConsentVersions = (env: Env = process.env): string[] =>
  Object.values(getCurrentConsentVersions(env)).filter(isDraftVersion);

/**
 * Mensaje de error si la configuración no es segura (producción con una versión de borrador) o `null` si es
 * válida. Se usa al arrancar: con error, la app NO arranca.
 */
export const getConsentConfigError = (env: Env = process.env): string | null => {
  if (getAppEnvironment(env) !== 'production') return null;
  const versions = getCurrentConsentVersions(env);
  const drafts: string[] = [];
  if (isDraftVersion(versions[CONSENT_TYPE_DATA_PROCESSING]))
    drafts.push('CONSENT_DATA_PROCESSING_VERSION');
  if (isDraftVersion(versions[CONSENT_TYPE_ADULT_AND_TERMS]))
    drafts.push('CONSENT_ADULT_TERMS_VERSION');
  if (!drafts.length) return null;
  return `No se puede arrancar en producción con versiones de consentimiento de borrador (${drafts.join(', ')}). Configura el número de la versión final o revisa APP_ENVIRONMENT.`;
};

/**
 * Interruptor CONSENTS_REQUIRED. ENCENDIDO por defecto: si la variable falta, está vacía o tiene cualquier
 * valor distinto de «false», las aceptaciones son obligatorias (producción nunca queda sin exigirlas).
 * Solo el texto «false» (sin importar mayúsculas) las vuelve opcionales.
 */
export const isConsentsRequired = (
  env: Record<string, string | undefined> = process.env,
): boolean => (env.CONSENTS_REQUIRED ?? '').trim().toLowerCase() !== 'false';

export const CONSENT_MESSAGES = {
  dataProcessingRequired:
    'Debes autorizar el tratamiento de tus datos personales según la política de privacidad para crear tu cuenta.',
  adultAndTermsRequired:
    'Debes confirmar que eres mayor de edad y aceptar los términos de la prueba cerrada para crear tu cuenta.',
  dataProcessingOutdated:
    'La versión de la política de privacidad que viste ya no es la vigente. Recarga la página para ver la versión actual y vuelve a aceptarla.',
  adultAndTermsOutdated:
    'La versión de los términos de la prueba cerrada que viste ya no es la vigente. Recarga la página para ver la versión actual y vuelve a aceptarla.',
} as const;
