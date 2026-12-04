/**
 * Aceptaciones que se exigen al crear la cuenta (por correo o con Google) y se guardan, una fila por
 * aceptación, en la tabla `consents`.
 *
 * Las versiones vigentes viven aquí, en el código: el cliente envía la que vio y el servidor comprueba que
 * coincide. Al publicar una versión nueva de la política o de los términos se cambia la constante y se
 * despliega junto con el texto publicado.
 */
export const CONSENT_TYPE_DATA_PROCESSING = 'data_processing' as const;
export const CONSENT_TYPE_ADULT_AND_TERMS = 'adult_and_terms' as const;

export type ConsentType = typeof CONSENT_TYPE_DATA_PROCESSING | typeof CONSENT_TYPE_ADULT_AND_TERMS;

/** Dónde se dio la aceptación. `reaceptacion` queda reservado para cuando cambie una versión. */
export type ConsentMoment = 'signup_email' | 'signup_google' | 'reaceptacion';

/** Autorización de tratamiento de datos según la política de privacidad vigente. */
export const DATA_PROCESSING_VERSION = '2.0';

/** Mayoría de edad y términos de la prueba cerrada vigentes. */
export const ADULT_AND_TERMS_VERSION = '1.0';

export const CURRENT_CONSENT_VERSIONS: Record<ConsentType, string> = {
  [CONSENT_TYPE_DATA_PROCESSING]: DATA_PROCESSING_VERSION,
  [CONSENT_TYPE_ADULT_AND_TERMS]: ADULT_AND_TERMS_VERSION,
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
