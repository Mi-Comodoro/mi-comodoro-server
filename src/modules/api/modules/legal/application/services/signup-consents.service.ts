import { Inject, Injectable } from '@nestjs/common';

import { LoggerProviderService } from '@/core/providers';

import {
  CONSENT_MESSAGES,
  CONSENT_TYPE_ADULT_AND_TERMS,
  CONSENT_TYPE_DATA_PROCESSING,
  ConsentMoment,
  CURRENT_CONSENT_VERSIONS,
  isConsentsRequired,
} from '../../consents.constants';
import type { Consent, SignupConsentInput } from '../../domain/consent';
import {
  ConsentsRequiredException,
  ConsentVersionOutdatedException,
} from '../../domain/consents-required.exception';
import type { ConsentRepository } from '../../domain/repositories/consent.repository';
import type { ConsentContext } from '../../domain/user-consent';

const clip = (value: string | null | undefined, max: number): string | null =>
  value ? value.slice(0, max) : null;

const clean = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

@Injectable()
export class SignupConsentsService {
  private readonly context = SignupConsentsService.name;

  constructor(
    @Inject('ConsentRepository') private readonly repository: ConsentRepository,
    private readonly logger: LoggerProviderService,
  ) {}

  /**
   * Se llama ANTES de crear la cuenta. Rechaza con 400 si alguna casilla falta o no es `true`, o si la
   * versión que vio la persona no es la vigente en el servidor.
   *
   * Con CONSENTS_REQUIRED apagado los campos son opcionales: si no llega ninguno devuelve `false` (el
   * registro sigue y no se guarda nada); si llega alguno se valida TODO igual que encendido. Devuelve
   * `true` cuando hay aceptaciones válidas que guardar.
   */
  assertAccepted(input: SignupConsentInput): boolean {
    if (!isConsentsRequired() && !this.hasAnyField(input)) return false;
    const missing: string[] = [];
    if (input.acceptedDataProcessing !== true)
      missing.push(CONSENT_MESSAGES.dataProcessingRequired);
    if (input.acceptedAdultAndTerms !== true) missing.push(CONSENT_MESSAGES.adultAndTermsRequired);
    if (missing.length) throw new ConsentsRequiredException(missing.join(' '));

    const outdated: string[] = [];
    if (
      clean(input.dataProcessingVersion) !== CURRENT_CONSENT_VERSIONS[CONSENT_TYPE_DATA_PROCESSING]
    ) {
      outdated.push(CONSENT_MESSAGES.dataProcessingOutdated);
    }
    if (
      clean(input.adultAndTermsVersion) !== CURRENT_CONSENT_VERSIONS[CONSENT_TYPE_ADULT_AND_TERMS]
    ) {
      outdated.push(CONSENT_MESSAGES.adultAndTermsOutdated);
    }
    if (outdated.length) throw new ConsentVersionOutdatedException(outdated.join(' '));
    return true;
  }

  private hasAnyField(input: SignupConsentInput): boolean {
    return [
      input.acceptedDataProcessing,
      input.dataProcessingVersion,
      input.acceptedAdultAndTerms,
      input.adultAndTermsVersion,
    ].some((value) => value !== undefined && value !== null);
  }

  /**
   * Guarda UNA fila por aceptación con la versión vigente (la ya validada). La fecha la pone la base de
   * datos. Nada de esto va a los logs: ni la IP ni el agente de usuario.
   */
  async record(
    userId: string,
    moment: ConsentMoment,
    context: ConsentContext = {},
  ): Promise<Consent[]> {
    const common = {
      userId,
      moment,
      ip: clip(context.ip, 64),
      userAgent: clip(context.userAgent, 255),
    };
    const saved = await this.repository.saveMany([
      {
        ...common,
        consentType: CONSENT_TYPE_DATA_PROCESSING,
        version: CURRENT_CONSENT_VERSIONS[CONSENT_TYPE_DATA_PROCESSING],
      },
      {
        ...common,
        consentType: CONSENT_TYPE_ADULT_AND_TERMS,
        version: CURRENT_CONSENT_VERSIONS[CONSENT_TYPE_ADULT_AND_TERMS],
      },
    ]);
    this.logger.info(
      this.context,
      `Aceptaciones del registro (${moment}) guardadas para ${userId}`,
    );
    return saved;
  }
}
