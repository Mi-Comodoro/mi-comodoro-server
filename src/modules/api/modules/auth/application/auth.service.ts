import {
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { DecodedIdToken, getAuth } from 'firebase-admin/auth';
import { DataSource, EntityManager } from 'typeorm';

import { AccountType } from '@/common/enums/account-type.enum';
import {
  SESSION_INVALIDATED_EVENT,
  SessionInvalidatedPayload,
} from '@/common/events/session.events';
import { usePassword } from '@/common/utils';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';
import { JwtProvider } from '@/core/config/security/jwt/jwt.provider';
import { SystemConfigService } from '@/core/modules/system-config/system-config.service';
import { LoggerProviderService } from '@/core/providers';

import { BetaAccessService } from '../../beta-access/application/services/beta-access.service';
import { ConsentService } from '../../legal/application/services/consent.service';
import { SignupConsentsService } from '../../legal/application/services/signup-consents.service';
import type { SignupConsentInput } from '../../legal/domain/consent';
import { UserProfile } from '../../user-profile/domain/user-profile.entity';
import { UserProfileRepository } from '../../user-profile/domain/user-profile.repository';
import { isAccountBlocked } from '../../users/domain/account-status';
import { User } from '../../users/domain/user.entity';
import { UserRepository } from '../../users/domain/user.repository';
import { UserRole } from '../../users/domain/user-role.enum';
import { accountStatusFields } from '../../users/infrastructure/mapper/users.mapper';
import type { RefreshTokenRepository } from '../domain/refresh-token.repository';
import { CreateUserProfile, LoginUserProfile } from './interface';

const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

@Injectable()
export class AuthService {
  private readonly context: string = AuthService.name;
  constructor(
    @Inject('UserRepository') private readonly userRepository: UserRepository,
    @Inject('UserProfileRepository') private readonly accountRepository: UserProfileRepository,
    @Inject('RefreshTokenRepository')
    private readonly refreshTokenRepository: RefreshTokenRepository,
    private readonly logger: LoggerProviderService,
    private readonly jwtProvider: JwtProvider,
    private readonly jwtService: JwtService,
    private readonly systemConfigService: SystemConfigService,
    private readonly eventEmitter: EventEmitter2,
    private readonly consentService: ConsentService,
    private readonly signupConsents: SignupConsentsService,
    private readonly betaAccessService: BetaAccessService,
    private readonly dataSource: DataSource,
  ) {
    if (!getApps().length) {
      initializeApp({
        credential: cert({
          projectId: process.env.FB_PROJECT_ID,
          clientEmail: process.env.FB_CLIENT_EMAIL,
          privateKey: process.env.FB_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        }),
      });
    }
  }

  async signup(
    data: CreateUserProfile,
    userAgent?: string | null,
    context: { ip?: string | null } = {},
  ) {
    this.logger.info(this.context, 'Creando usuario y perfil de usuario');
    const existingUser = await this.userRepository.findByEmail(data.email);
    if (existingUser) {
      throw new ConflictException('User already exists');
    } else {
      // La autorización de tratamiento de datos es previa: sin ella no se crea la cuenta
      this.consentService.assertAcceptedForRegistration(data.acceptedPolicyVersion);
      // Las dos aceptaciones del registro (datos y mayoría de edad con términos) son obligatorias siempre
      const consentsGiven = this.signupConsents.assertAccepted(data);
      // Beta cerrada: sin invitación aprobada para este correo no se crea la cuenta
      await this.betaAccessService.assertCanRegister(data.email, data.inviteToken);
      const user: User = {
        id: randomUUID(),
        email: data.email,
        password: data.passwordHash,
        provider: 'LOCAL',
        tokenVersion: 0,
        handle: data.handle ?? null,
      };

      const planMap: Record<string, AccountType> = {
        free: AccountType.FREE,
        plus: AccountType.PLUS,
        pro: AccountType.PRO,
        partner: AccountType.PARTNER,
      };
      const accountType = planMap[data.plan?.toLowerCase() ?? ''] ?? AccountType.TRIAL;
      const trialDays = await this.systemConfigService.getNumber('trial_duration_days', 14);
      const trialEndsAt =
        accountType === AccountType.TRIAL
          ? new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
          : null;

      const newUserProfile: UserProfile = {
        id: randomUUID(),
        userId: user.id as string,
        name: data.name,
        displayName: data.displayName ?? '',
        gender: data.gender || 'prefer_not_to_say',
        country: data.country,
        accountType,
        trialEndsAt,
        phone: data.phone,
        isPhoneVerified: false,
        phoneVerifiedAt: null,
        isActive: true,
      };
      const evidence = { ip: context.ip, userAgent };
      // Cuenta, perfil y aceptaciones en una sola transacción: si algo falla no queda cuenta sin evidencia
      const { userCreated, userProfile } = await this.createAccountAtomically(async (manager) => {
        const created: User = await this.userRepository.save(user, manager);
        const profile: UserProfile = await this.accountRepository.save(newUserProfile, manager);
        await this.consentService.recordAcceptance(
          created.id as string,
          data.acceptedPolicyVersion,
          evidence,
          manager,
        );
        if (consentsGiven) {
          await this.signupConsents.record(created.id as string, 'signup_email', evidence, manager);
        }
        return { userCreated: created, userProfile: profile };
      });
      await this.betaAccessService.markRegistered(
        data.email,
        data.inviteToken,
        userCreated.id as string,
      );
      this.logger.info(this.context, `Registro completado para el usuario ${userCreated.id}`);

      const payload: JwtPayload = {
        userId: userCreated.id,
        email: userCreated.email,
        role: userCreated.role ?? UserRole.USER,
        accountType: userProfile.accountType,
        userProfileId: userProfile.id,
        tokenVersion: userCreated.tokenVersion ?? 0,
      };

      const { token, refreshToken, expiresAt } = await this.generateTokenPair(
        payload,
        accountType,
        userAgent,
      );
      return {
        token,
        refreshToken,
        accountType,
        expiresAt,
        onboarding: 'PENDING',
      };
    }
  }

  async signin(credential: LoginUserProfile, userAgent?: string | null) {
    this.logger.info(this.context, 'Login attempt processed');
    const user = await this.userRepository.findByEmail(credential.email);
    if (!user) {
      // Misma respuesta que con contraseña incorrecta: no revelar qué correos tienen cuenta
      throw new UnauthorizedException('Wrong email or password');
    }
    if (isAccountBlocked(user)) {
      throw new UnauthorizedException('Wrong email or password');
    }
    const { passwordIsValid, passwordHash } = usePassword();

    let validPassword = await passwordIsValid(user.password, credential.password);
    let needsRehash = false;

    if (!validPassword) {
      const legacyValid = await passwordIsValid(user.password, credential.password.toLowerCase());
      if (legacyValid) {
        validPassword = true;
        needsRehash = true;
      }
    }

    if (!validPassword) {
      throw new UnauthorizedException('Wrong email or password');
    }

    if (needsRehash) {
      const newHash = await passwordHash(credential.password);
      await this.userRepository.updatePassword(user.id!, newHash);
    }

    const payload: JwtPayload = {
      userId: user.id,
      email: user.email,
      role: user.role ?? UserRole.USER,
      accountType: user.userProfile?.accountType,
      userProfileId: user.userProfile?.id ?? '',
      tokenVersion: user.tokenVersion ?? 0,
    };

    // Con la eliminación pendiente SÍ inicia sesión (para poder cancelarla): la respuesta lo avisa
    return {
      ...(await this.generateTokenPair(payload, user.userProfile?.accountType, userAgent)),
      ...accountStatusFields(user),
    };
  }

  async loginWithGoogle(
    data: {
      idToken: string;
      name: string;
      acceptedPolicyVersion?: string;
      inviteToken?: string;
    } & SignupConsentInput,
    userAgent?: string | null,
    context: { ip?: string | null } = {},
  ) {
    this.logger.info(this.context, 'Google login attempt processed');
    let payload: JwtPayload;
    const response: {
      token: string;
      refreshToken: string;
      accountType: string;
      onboarding: string;
      expiresAt?: number;
      accountStatus?: 'ACTIVE' | 'DELETION_PENDING';
      deletionScheduledAt?: Date | null;
    } = {
      token: '',
      refreshToken: '',
      accountType: '',
      onboarding: '',
    };
    const { idToken, name } = data;
    let decodedToken: DecodedIdToken;
    try {
      decodedToken = await getAuth().verifyIdToken(idToken);
    } catch (error) {
      // Solo el código del error: el mensaje de Firebase puede traer fragmentos del token
      const code = (error as { code?: string }).code ?? 'sin código';
      this.logger.warn(this.context, `Token de Google rechazado (${code})`);
      throw new UnauthorizedException(
        'La sesión de Google no es válida o venció. Inicia sesión de nuevo.',
      );
    }
    const user = (await this.userRepository.findByEmail(decodedToken.email!)) as User;
    if (!user) {
      // Cuenta nueva con Google: también requiere la autorización previa
      this.consentService.assertAcceptedForRegistration(data.acceptedPolicyVersion);
      // Solo al crear la cuenta: quien ya existe inicia sesión sin que se le exija nada
      const consentsGiven = this.signupConsents.assertAccepted(data);
      await this.betaAccessService.assertCanRegister(decodedToken.email!, data.inviteToken);
      this.logger.info(this.context, 'No user found for email, creating new user-profile');
      const newUserId = randomUUID();
      const newUserProfile: UserProfile = {
        userId: newUserId,
        name: name!,
        displayName: '',
        photo: decodedToken.picture?.split('?')[0],
        gender: 'prefer_not_to_say',
        country: 'CO',
        accountType: AccountType.TRIAL,
        isPhoneVerified: false,
        phoneVerifiedAt: null,
        isActive: true,
      };
      const evidence = { ip: context.ip, userAgent };
      // Cuenta, perfil y aceptaciones en una sola transacción: si algo falla no queda cuenta sin evidencia
      const { userCreated, userProfile } = await this.createAccountAtomically(async (manager) => {
        const created = await this.userRepository.save(
          {
            id: newUserId,
            email: decodedToken.email!,
            password: '',
            provider: 'GOOGLE',
            onboarding: 'PENDING',
            tokenVersion: 0,
          },
          manager,
        );
        const profile: UserProfile = await this.accountRepository.save(newUserProfile, manager);
        await this.consentService.recordAcceptance(
          created.id as string,
          data.acceptedPolicyVersion,
          evidence,
          manager,
        );
        if (consentsGiven) {
          await this.signupConsents.record(
            created.id as string,
            'signup_google',
            evidence,
            manager,
          );
        }
        return { userCreated: created, userProfile: profile };
      });
      await this.betaAccessService.markRegistered(
        decodedToken.email!,
        data.inviteToken,
        userCreated.id as string,
      );
      response.accountType = userProfile.accountType;
      response.onboarding = userCreated.onboarding!;
      this.logger.info(this.context, `Signup completed for user ${userCreated.id}`);
      payload = {
        userId: userCreated.id,
        email: userCreated.email,
        role: userCreated.role ?? UserRole.USER,
        accountType: userProfile.accountType,
        userProfileId: userProfile.id,
        tokenVersion: userCreated.tokenVersion ?? 0,
      };
    } else {
      if (isAccountBlocked(user)) {
        throw new UnauthorizedException('Wrong email or password');
      }
      payload = {
        userId: user.id,
        email: user.email,
        role: user.role ?? UserRole.USER,
        accountType: user.userProfile?.accountType,
        userProfileId: user.userProfile?.id ?? '',
        tokenVersion: user.tokenVersion ?? 0,
      };
      response.accountType = user.userProfile?.accountType as string;
      response.onboarding = user.onboarding as string;
      Object.assign(response, accountStatusFields(user));
    }

    const { token, refreshToken, expiresAt } = await this.generateTokenPair(
      payload,
      undefined,
      userAgent,
    );

    response.token = token;
    response.refreshToken = refreshToken;
    response.expiresAt = expiresAt;
    return response;
  }

  /**
   * Crea la cuenta y sus aceptaciones en una transacción. Si algo falla se revierte todo y la persona
   * recibe un 500 claro, sin detalles técnicos (las excepciones HTTP se dejan pasar).
   */
  private async createAccountAtomically<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.dataSource.transaction(work);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Solo el nombre del error: el mensaje puede traer valores de la fila (correo, IP)
      this.logger.error(
        this.context,
        `No se pudo crear la cuenta; se revirtió el registro (${(error as Error)?.name ?? 'error'})`,
      );
      throw new InternalServerErrorException(
        'No pudimos completar tu registro. Inténtalo de nuevo en unos minutos.',
      );
    }
  }

  async refresh(rawRefreshToken: string, userAgent?: string | null) {
    this.logger.info(this.context, 'Refreshing session via refresh token');

    const tokenHash = createHash('sha256').update(rawRefreshToken).digest('hex');
    const stored = await this.refreshTokenRepository.findByHash(tokenHash);

    if (!stored || stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token inválido o expirado');
    }

    await this.refreshTokenRepository.revokeById(stored.id);

    const user = await this.userRepository.findAuthById(stored.userId);
    if (!user || isAccountBlocked(user)) {
      throw new UnauthorizedException('User not found');
    }

    if (stored.userId !== user.id) {
      throw new UnauthorizedException('Token mismatch');
    }

    const payload: JwtPayload = {
      userId: user.id,
      email: user.email,
      role: user.role ?? UserRole.USER,
      accountType: user.userProfile?.accountType,
      userProfileId: user.userProfile?.id ?? '',
      tokenVersion: user.tokenVersion ?? 0,
    };

    return {
      ...(await this.generateTokenPair(payload, user.userProfile?.accountType, userAgent)),
      ...accountStatusFields(user),
    };
  }

  /** Emite un token de vida corta para conectar el WebSocket sin exponer el access token. */
  issueWsToken(payload: JwtPayload) {
    return { token: this.jwtProvider.generateWsToken(payload) };
  }

  async logout(payload: JwtPayload) {
    this.logger.info(this.context, `Logout requested for user ${payload.userId}`);
    const user = await this.userRepository.findAuthById(payload.userId);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.userRepository.invalidateTokens(user.id, user.tokenVersion ?? 0);
    await this.refreshTokenRepository.revokeAllForUser(user.id!);
    // Cierra los sockets abiertos del usuario (ver NotificationsGateway)
    this.eventEmitter.emit(SESSION_INVALIDATED_EVENT, {
      userId: user.id!,
    } satisfies SessionInvalidatedPayload);

    return {
      message: 'Logout successful',
    };
  }

  private async generateTokenPair(
    payload: JwtPayload,
    accountType?: string,
    userAgent?: string | null,
  ) {
    const token = this.jwtProvider.generateToken(payload);
    const decoded = this.jwtService.decode(token) as { exp: number };

    const rawRefreshToken = randomBytes(64).toString('hex');
    const tokenHash = createHash('sha256').update(rawRefreshToken).digest('hex');

    await this.refreshTokenRepository.save({
      userId: payload.userId!,
      tokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      userAgent: userAgent ?? null,
    });

    return {
      token,
      refreshToken: rawRefreshToken,
      accountType,
      expiresAt: decoded.exp,
    };
  }
}
