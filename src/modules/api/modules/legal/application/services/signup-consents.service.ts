import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { LoggerProviderService } from '@/core/providers';

import {
  CONSENT_MESSAGES,
  CONSENT_TYPE_ADULT_AND_TERMS,
  CONSENT_TYPE_DATA_PROCESSING,
  ConsentMoment,
  getAppEnvironment,
  getCurrentConsentVersions,
  getDraftConsentVersions,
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
export class SignupConsentsService implements OnModuleInit {
  private readonly context = SignupConsentsService.name;

  constructor(
    @Inject('ConsentRepository') private readonly repository: ConsentRepository,
    private readonly logger: LoggerProviderService,
  ) {}

  /** En dev con versiones de borrador solo se avisa (en producción la configuración ni arranca). */
  onModuleInit(): void {
    if (getAppEnvironment() === 'dev' && getDraftConsentVersions().length) {
      this.logger.warn(
        this.context,
        'Las versiones de consentimiento configuradas son de borrador: solo para pruebas (entorno dev)',
      );
    }
  }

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
    const versions = getCurrentConsentVersions();
    const missing: string[] = [];
    if (input.acceptedDataProcessing !== true)
      missing.push(CONSENT_MESSAGES.dataProcessingRequired);
    if (input.acceptedAdultAndTerms !== true) missing.push(CONSENT_MESSAGES.adultAndTermsRequired);
    if (missing.length) throw new ConsentsRequiredException(missing.join(' '));

    const outdated: string[] = [];
    if (clean(input.dataProcessingVersion) !== versions[CONSENT_TYPE_DATA_PROCESSING]) {
      outdated.push(CONSENT_MESSAGES.dataProcessingOutdated);
    }
    if (clean(input.adultAndTermsVersion) !== versions[CONSENT_TYPE_ADULT_AND_TERMS]) {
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
    manager?: EntityManager,
  ): Promise<Consent[]> {
    const versions = getCurrentConsentVersions();
    const common = {
      userId,
      environment: getAppEnvironment(),
      moment,
      ip: clip(context.ip, 64),
      userAgent: clip(context.userAgent, 255),
    };
    const saved = await this.repository.saveMany(
      [
        {
          ...common,
          consentType: CONSENT_TYPE_DATA_PROCESSING,
          version: versions[CONSENT_TYPE_DATA_PROCESSING],
        },
        {
          ...common,
          consentType: CONSENT_TYPE_ADULT_AND_TERMS,
          version: versions[CONSENT_TYPE_ADULT_AND_TERMS],
        },
      ],
      manager,
    );
    this.logger.info(
      this.context,
      `Aceptaciones del registro (${moment}) guardadas para ${userId}`,
    );
    return saved;
  }
}
