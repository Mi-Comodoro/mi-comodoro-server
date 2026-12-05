import type { EntityManager } from 'typeorm';

import type { Consent, NewConsent } from '../consent';

export interface ConsentRepository {
  /** Inserta todas las filas juntas: o se guardan todas o ninguna */
  saveMany(data: NewConsent[], manager?: EntityManager): Promise<Consent[]>;
}
