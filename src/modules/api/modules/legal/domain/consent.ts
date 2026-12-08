import type { AppEnvironment, ConsentMoment, ConsentType } from '../consents.constants';

/** Una aceptación concreta de un documento. Nunca se edita: si cambia la versión se agrega otra fila. */
export interface Consent {
  id: string;
  userId: string;
  consentType: ConsentType;
  version: string;
  moment: ConsentMoment;
  /** Fecha UTC que pone el servidor (la base de datos); el cliente no puede enviarla */
  acceptedAt: Date;
  ip: string | null;
  userAgent: string | null;
  /** Entorno de la aceptación. NULL en las filas previas a la columna (se identifican por created_at) */
  environment: AppEnvironment | null;
}

export type NewConsent = Omit<Consent, 'id' | 'acceptedAt'>;

/** Lo que envía el cliente al registrarse: qué casillas marcó y qué versión de cada texto vio. */
export interface SignupConsentInput {
  acceptedDataProcessing?: boolean;
  dataProcessingVersion?: string;
  acceptedAdultAndTerms?: boolean;
  adultAndTermsVersion?: string;
}
