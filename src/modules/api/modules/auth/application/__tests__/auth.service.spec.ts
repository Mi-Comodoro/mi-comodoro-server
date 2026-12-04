import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { AccountType } from '@/common/enums/account-type.enum';
import { JwtProvider } from '@/core/config/security/jwt/jwt.provider';
import { SystemConfigService } from '@/core/modules/system-config/system-config.service';
import { LoggerProviderService } from '@/core/providers';

import { BetaAccessService } from '../../../beta-access/application/services/beta-access.service';
import { ConsentService } from '../../../legal/application/services/consent.service';
import { SignupConsentsService } from '../../../legal/application/services/signup-consents.service';
import { UserRole } from '../../../users/domain/user-role.enum';
import { AuthService } from '../auth.service';

// ─── firebase-admin mock (prevents real SDK initialization) ──────────────────
jest.mock('firebase-admin/app', () => ({
  getApps: jest.fn().mockReturnValue([]),
  initializeApp: jest.fn(),
  cert: jest.fn().mockReturnValue({}),
}));
jest.mock('firebase-admin/auth', () => ({
  getAuth: jest.fn().mockReturnValue({
    verifyIdToken: jest.fn(),
  }),
}));

// ─── argon2 mock (keeps tests fast) ──────────────────────────────────────────
jest.mock('argon2', () => ({
  hash: jest.fn().mockResolvedValue('$argon2id$mocked'),
  verify: jest.fn().mockResolvedValue(true),
  argon2id: 2,
}));

const mockEventEmitter = { emit: jest.fn() };

// ─── Stubs ────────────────────────────────────────────────────────────────────
const mockUserRepo = {
  findByEmail: jest.fn(),
  findAuthById: jest.fn(),
  save: jest.fn(),
  updatePassword: jest.fn(),
  invalidateTokens: jest.fn(),
};
const mockProfileRepo = { save: jest.fn() };
const mockRefreshTokenRepo = {
  save: jest.fn(),
  findByHash: jest.fn(),
  revokeById: jest.fn(),
  revokeAllForUser: jest.fn(),
};
const mockLogger = {
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};
const mockJwtProvider = {
  generateToken: jest.fn().mockReturnValue('signed-jwt-token'),
  generateWsToken: jest.fn().mockReturnValue('ws-token'),
};
const mockJwtService = { decode: jest.fn().mockReturnValue({ exp: 9999999999 }) };
const mockSystemConfig = { getNumber: jest.fn().mockResolvedValue(14) };
const mockConsentService = {
  assertAcceptedForRegistration: jest.fn(),
  recordAcceptance: jest.fn(),
};
const mockSignupConsents = { assertAccepted: jest.fn(), record: jest.fn() };
const mockBetaAccess = {
  assertCanRegister: jest.fn().mockResolvedValue(undefined),
  markRegistered: jest.fn().mockResolvedValue(undefined),
};

// La transacción real revierte al fallar: aquí se simula con un almacén que se descarta si el trabajo lanza
const txManager = { tx: true };
const committed = { users: [] as unknown[], profiles: [] as unknown[] };
const mockDataSource = {
  transaction: jest.fn(async (work: (manager: unknown) => Promise<unknown>) => {
    const before = { users: [...committed.users], profiles: [...committed.profiles] };
    try {
      return await work(txManager);
    } catch (error) {
      committed.users = before.users;
      committed.profiles = before.profiles;
      throw error;
    }
  }),
};

const makeUser = (overrides = {}) => ({
  id: 'user-1',
  email: 'user@test.com',
  password: '$argon2id$mocked',
  provider: 'LOCAL' as const,
  tokenVersion: 0,
  handle: null,
  role: UserRole.USER,
  userProfile: { id: 'profile-1', accountType: AccountType.TRIAL },
  ...overrides,
});

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: 'UserRepository', useValue: mockUserRepo },
        { provide: 'UserProfileRepository', useValue: mockProfileRepo },
        { provide: 'RefreshTokenRepository', useValue: mockRefreshTokenRepo },
        { provide: LoggerProviderService, useValue: mockLogger },
        { provide: JwtProvider, useValue: mockJwtProvider },
        { provide: JwtService, useValue: mockJwtService },
        { provide: SystemConfigService, useValue: mockSystemConfig },
        { provide: EventEmitter2, useValue: mockEventEmitter },
        { provide: ConsentService, useValue: mockConsentService },
        { provide: SignupConsentsService, useValue: mockSignupConsents },
        { provide: BetaAccessService, useValue: mockBetaAccess },
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    jest.clearAllMocks();
    committed.users = [];
    committed.profiles = [];
    mockUserRepo.save.mockImplementation(async (user: unknown) => {
      committed.users.push(user);
      return { id: 'new-user-id', ...(user as object) };
    });
    mockProfileRepo.save.mockImplementation(async (profile: unknown) => {
      committed.profiles.push(profile);
      return { id: 'p-1', accountType: AccountType.TRIAL, ...(profile as object) };
    });
    mockJwtProvider.generateToken.mockReturnValue('signed-jwt-token');
    mockJwtService.decode.mockReturnValue({ exp: 9999999999 });
    mockRefreshTokenRepo.save.mockResolvedValue({ id: 'rt-1' });
    mockSystemConfig.getNumber.mockResolvedValue(14);
  });

  // ─── loginWithGoogle ───────────────────────────────────────────────────────
  describe('loginWithGoogle', () => {
    it('responde 401 y no busca al usuario cuando el token de Google es inválido o venció', async () => {
      const { getAuth } = await import('firebase-admin/auth');
      const verifyIdToken = getAuth().verifyIdToken as jest.Mock;
      verifyIdToken.mockRejectedValueOnce(
        Object.assign(new Error('Firebase ID token has expired'), {
          code: 'auth/id-token-expired',
        }),
      );

      await expect(service.loginWithGoogle({ idToken: 'caducado', name: 'Ana' })).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mockUserRepo.findByEmail).not.toHaveBeenCalled();
    });

    describe('aceptaciones del registro con Google', () => {
      const googleUser = { email: 'g@test.com', picture: 'https://x/y.png?s=1' };
      const verified = async () => {
        const { getAuth } = await import('firebase-admin/auth');
        (getAuth().verifyIdToken as jest.Mock).mockResolvedValueOnce(googleUser);
      };

      it('las exige y las guarda (signup_google) solo cuando CREA la cuenta', async () => {
        mockSignupConsents.assertAccepted.mockReturnValueOnce(true);
        await verified();
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockUserRepo.save.mockResolvedValue({
          id: 'g-1',
          email: 'g@test.com',
          onboarding: 'PENDING',
        });
        mockProfileRepo.save.mockResolvedValue({ id: 'gp-1', accountType: AccountType.TRIAL });
        const data = {
          idToken: 't',
          name: 'Ana',
          acceptedDataProcessing: true,
          dataProcessingVersion: '2.0',
          acceptedAdultAndTerms: true,
          adultAndTermsVersion: '1.0',
        };

        await service.loginWithGoogle(data, 'Mozilla/5.0', { ip: '203.0.113.9' });

        expect(mockSignupConsents.assertAccepted).toHaveBeenCalledWith(data);
        expect(mockSignupConsents.record).toHaveBeenCalledWith(
          'g-1',
          'signup_google',
          { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' },
          txManager,
        );
      });

      it('si falla el guardado de las aceptaciones no queda cuenta y responde 500 claro', async () => {
        mockSignupConsents.assertAccepted.mockReturnValueOnce(true);
        await verified();
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockSignupConsents.record.mockRejectedValueOnce(new Error('relation "consents" missing'));

        await expect(
          service.loginWithGoogle({
            idToken: 't',
            name: 'Ana',
            acceptedDataProcessing: true,
            dataProcessingVersion: '2.0',
            acceptedAdultAndTerms: true,
            adultAndTermsVersion: '1.0',
          }),
        ).rejects.toThrow(InternalServerErrorException);
        expect(committed.users).toHaveLength(0);
        expect(committed.profiles).toHaveLength(0);
        expect(mockRefreshTokenRepo.save).not.toHaveBeenCalled();
      });

      it('no crea la cuenta si falta alguna aceptación', async () => {
        await verified();
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockSignupConsents.assertAccepted.mockImplementationOnce(() => {
          throw new BadRequestException('Debes autorizar');
        });

        await expect(service.loginWithGoogle({ idToken: 't', name: 'Ana' })).rejects.toThrow(
          BadRequestException,
        );
        expect(mockUserRepo.save).not.toHaveBeenCalled();
      });

      it('a quien ya existe no le exige nada ni guarda nada', async () => {
        await verified();
        mockUserRepo.findByEmail.mockResolvedValue(makeUser({ provider: 'GOOGLE' }));

        const result = await service.loginWithGoogle({ idToken: 't', name: 'Ana' });

        expect(result.token).toBe('signed-jwt-token');
        expect(mockSignupConsents.assertAccepted).not.toHaveBeenCalled();
        expect(mockSignupConsents.record).not.toHaveBeenCalled();
      });
    });

    it('registra solo el código del error, nunca el token ni el mensaje de Firebase', async () => {
      const { getAuth } = await import('firebase-admin/auth');
      (getAuth().verifyIdToken as jest.Mock).mockRejectedValueOnce(
        Object.assign(new Error('Decoding Firebase ID token failed: eyJhbGciOi'), {
          code: 'auth/argument-error',
        }),
      );

      await expect(service.loginWithGoogle({ idToken: 'eyJhbGciOi', name: 'Ana' })).rejects.toThrow(
        UnauthorizedException,
      );

      const logged = mockLogger.warn.mock.calls.map((call) => call.join(' ')).join(' ');
      expect(logged).toContain('auth/argument-error');
      expect(logged).not.toContain('eyJhbGciOi');
    });
  });

  // ─── signup ────────────────────────────────────────────────────────────────
  describe('signup', () => {
    const signupData = {
      email: 'new@test.com',
      name: 'Test User',
      passwordHash: '$argon2id$mocked',
      displayName: 'Tester',
    };

    it('throws ConflictException when email already exists', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(makeUser());
      await expect(service.signup(signupData)).rejects.toThrow(ConflictException);
    });

    it('creates user and profile, returns token pair', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(null);
      mockUserRepo.save.mockResolvedValue(makeUser({ id: 'new-user-id', email: 'new@test.com' }));
      mockProfileRepo.save.mockResolvedValue({
        id: 'new-profile-id',
        accountType: AccountType.TRIAL,
        trialEndsAt: null,
      });

      const result = await service.signup(signupData);

      expect(mockUserRepo.save).toHaveBeenCalledTimes(1);
      expect(mockProfileRepo.save).toHaveBeenCalledTimes(1);
      expect(result.token).toBe('signed-jwt-token');
      expect(result.onboarding).toBe('PENDING');
    });

    describe('autorización de tratamiento de datos', () => {
      const arrange = () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockUserRepo.save.mockResolvedValue(makeUser({ id: 'new-user-id' }));
        mockProfileRepo.save.mockResolvedValue({
          id: 'new-profile-id',
          accountType: AccountType.TRIAL,
          trialEndsAt: null,
        });
      };

      it('valida la autorización antes de crear la cuenta', async () => {
        arrange();
        mockConsentService.assertAcceptedForRegistration.mockImplementationOnce(() => {
          throw new BadRequestException('Debes aceptar la Política');
        });

        await expect(
          service.signup({ ...signupData, acceptedPolicyVersion: undefined }),
        ).rejects.toThrow(BadRequestException);
        expect(mockUserRepo.save).not.toHaveBeenCalled();
        expect(mockProfileRepo.save).not.toHaveBeenCalled();
      });

      it('graba la evidencia con la IP y el dispositivo al crear la cuenta', async () => {
        arrange();

        await service.signup({ ...signupData, acceptedPolicyVersion: '2.0' }, 'Mozilla/5.0', {
          ip: '203.0.113.9',
        });

        expect(mockConsentService.assertAcceptedForRegistration).toHaveBeenCalledWith('2.0');
        expect(mockConsentService.recordAcceptance).toHaveBeenCalledWith(
          'new-user-id',
          '2.0',
          { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' },
          txManager,
        );
      });
    });

    describe('aceptaciones del registro (datos y mayoría de edad con términos)', () => {
      const accepted = {
        acceptedDataProcessing: true,
        dataProcessingVersion: '2.0',
        acceptedAdultAndTerms: true,
        adultAndTermsVersion: '1.0',
      };

      it('las valida antes de crear la cuenta y no crea nada si faltan', async () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockSignupConsents.assertAccepted.mockImplementationOnce(() => {
          throw new BadRequestException('Debes autorizar');
        });

        await expect(service.signup(signupData)).rejects.toThrow(BadRequestException);
        expect(mockUserRepo.save).not.toHaveBeenCalled();
        expect(mockSignupConsents.record).not.toHaveBeenCalled();
      });

      it('con el interruptor apagado y sin campos, crea la cuenta y no guarda nada', async () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockUserRepo.save.mockResolvedValue(makeUser({ id: 'new-user-id' }));
        mockProfileRepo.save.mockResolvedValue({ id: 'p-1', accountType: AccountType.TRIAL });
        mockSignupConsents.assertAccepted.mockReturnValueOnce(false);

        const result = await service.signup(signupData);

        expect(result.token).toBe('signed-jwt-token');
        expect(mockSignupConsents.record).not.toHaveBeenCalled();
      });

      it('guarda las dos aceptaciones con IP, agente y momento signup_email', async () => {
        mockSignupConsents.assertAccepted.mockReturnValueOnce(true);
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockUserRepo.save.mockResolvedValue(makeUser({ id: 'new-user-id' }));
        mockProfileRepo.save.mockResolvedValue({ id: 'p-1', accountType: AccountType.TRIAL });

        await service.signup({ ...signupData, ...accepted }, 'Mozilla/5.0', { ip: '203.0.113.9' });

        expect(mockSignupConsents.assertAccepted).toHaveBeenCalledWith(
          expect.objectContaining(accepted),
        );
        expect(mockSignupConsents.record).toHaveBeenCalledWith(
          'new-user-id',
          'signup_email',
          { ip: '203.0.113.9', userAgent: 'Mozilla/5.0' },
          txManager,
        );
      });

      it('usa la misma transacción para cuenta, perfil y aceptaciones', async () => {
        mockSignupConsents.assertAccepted.mockReturnValueOnce(true);
        mockUserRepo.findByEmail.mockResolvedValue(null);

        await service.signup({ ...signupData, ...accepted });

        expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
        expect(mockUserRepo.save).toHaveBeenCalledWith(expect.anything(), txManager);
        expect(mockProfileRepo.save).toHaveBeenCalledWith(expect.anything(), txManager);
        expect(committed.users).toHaveLength(1);
      });

      it('si falla el guardado de las aceptaciones no queda cuenta y responde 500 claro', async () => {
        mockSignupConsents.assertAccepted.mockReturnValueOnce(true);
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockSignupConsents.record.mockRejectedValueOnce(
          new Error('relation "consents" does not exist'),
        );

        const failure = service.signup({ ...signupData, ...accepted });

        await expect(failure).rejects.toThrow(InternalServerErrorException);
        await expect(failure).rejects.toThrow('No pudimos completar tu registro');
        await expect(failure).rejects.not.toThrow(/consents/);
        expect(committed.users).toHaveLength(0);
        expect(committed.profiles).toHaveLength(0);
        expect(mockRefreshTokenRepo.save).not.toHaveBeenCalled();
        expect(mockBetaAccess.markRegistered).not.toHaveBeenCalled();
        const logged = mockLogger.error.mock.calls.map((call) => call.join(' ')).join(' ');
        expect(logged).not.toContain('relation');
      });

      it('si falla la evidencia de la política tampoco queda cuenta', async () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockConsentService.recordAcceptance.mockRejectedValueOnce(new Error('db down'));

        await expect(service.signup(signupData)).rejects.toThrow(InternalServerErrorException);
        expect(committed.users).toHaveLength(0);
      });

      it('una excepción HTTP dentro de la transacción se deja pasar tal cual', async () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockUserRepo.save.mockRejectedValueOnce(new ConflictException('handle'));

        await expect(service.signup(signupData)).rejects.toThrow(ConflictException);
      });
    });

    describe('beta cerrada', () => {
      it('exige la invitación antes de crear la cuenta', async () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockBetaAccess.assertCanRegister.mockRejectedValueOnce(
          new ForbiddenException('sin invitación'),
        );

        await expect(service.signup({ ...signupData, inviteToken: undefined })).rejects.toThrow(
          ForbiddenException,
        );
        expect(mockBetaAccess.assertCanRegister).toHaveBeenCalledWith(signupData.email, undefined);
        expect(mockUserRepo.save).not.toHaveBeenCalled();
      });

      it('gasta la invitación con el id de la cuenta creada', async () => {
        mockUserRepo.findByEmail.mockResolvedValue(null);
        mockUserRepo.save.mockResolvedValue(makeUser({ id: 'new-user-id' }));
        mockProfileRepo.save.mockResolvedValue({
          id: 'p-1',
          userId: 'new-user-id',
          accountType: AccountType.TRIAL,
          trialEndsAt: null,
        });

        await service.signup({ ...signupData, inviteToken: 'tok' });

        expect(mockBetaAccess.assertCanRegister).toHaveBeenCalledWith(signupData.email, 'tok');
        expect(mockBetaAccess.markRegistered).toHaveBeenCalledWith(
          signupData.email,
          'tok',
          'new-user-id',
        );
      });
    });

    it('uses TRIAL account type by default', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(null);
      mockUserRepo.save.mockResolvedValue(makeUser({ id: 'u-new' }));
      mockProfileRepo.save.mockResolvedValue({
        id: 'p-new',
        accountType: AccountType.TRIAL,
        trialEndsAt: new Date(),
      });

      const result = await service.signup(signupData);
      expect(result.accountType).toBe(AccountType.TRIAL);
    });

    it('creates a refresh token and returns expiresAt', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(null);
      mockUserRepo.save.mockResolvedValue(makeUser({ id: 'u-new' }));
      mockProfileRepo.save.mockResolvedValue({ id: 'p-new', accountType: AccountType.TRIAL });

      const result = await service.signup(signupData);
      expect(mockRefreshTokenRepo.save).toHaveBeenCalledTimes(1);
      expect(result.expiresAt).toBe(9999999999);
    });
  });

  // ─── signin ────────────────────────────────────────────────────────────────
  describe('signin', () => {
    it('responde igual que con contraseña incorrecta cuando el usuario no existe', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(null);
      await expect(service.signin({ email: 'no@test.com', password: 'pass' })).rejects.toThrow(
        new UnauthorizedException('Wrong email or password'),
      );
    });

    it('throws UnauthorizedException when password is invalid', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(makeUser());
      const { verify } = await import('argon2');
      (verify as jest.Mock).mockResolvedValue(false);

      await expect(service.signin({ email: 'user@test.com', password: 'wrong' })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rechaza el acceso de una cuenta eliminada o desactivada', async () => {
      const { verify } = await import('argon2');
      (verify as jest.Mock).mockResolvedValue(true);
      for (const blocked of [{ nulledAt: new Date() }, { userProfile: { isActive: false } }]) {
        mockUserRepo.findByEmail.mockResolvedValue(makeUser(blocked as never));
        await expect(
          service.signin({ email: 'user@test.com', password: 'correct' }),
        ).rejects.toThrow(new UnauthorizedException('Wrong email or password'));
      }
    });

    it('una cuenta con la eliminación pendiente SÍ inicia sesión y la respuesta lo avisa', async () => {
      const scheduled = new Date('2027-01-05T12:00:00.000Z');
      mockUserRepo.findByEmail.mockResolvedValue(
        makeUser({ deletionRequestedAt: new Date(), deletionScheduledAt: scheduled }),
      );
      const { verify } = await import('argon2');
      (verify as jest.Mock).mockResolvedValue(true);

      const result = await service.signin({ email: 'user@test.com', password: 'correct' });

      expect(result.token).toBe('signed-jwt-token');
      expect(result.accountStatus).toBe('DELETION_PENDING');
      expect(result.deletionScheduledAt).toEqual(scheduled);
    });

    it('una cuenta normal responde accountStatus ACTIVE sin fecha', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(makeUser());
      const { verify } = await import('argon2');
      (verify as jest.Mock).mockResolvedValue(true);

      const result = await service.signin({ email: 'user@test.com', password: 'correct' });

      expect(result.accountStatus).toBe('ACTIVE');
      expect(result.deletionScheduledAt).toBeNull();
    });

    it('returns token pair on valid credentials', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(makeUser());
      const { verify } = await import('argon2');
      (verify as jest.Mock).mockResolvedValue(true);

      const result = await service.signin({ email: 'user@test.com', password: 'correct' });
      expect(result.token).toBe('signed-jwt-token');
    });

    it('rehashes the password when legacy (lowercase) match succeeds', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(makeUser());
      const { verify, hash } = await import('argon2');
      // first call (normal) fails, second call (lowercase) succeeds
      (verify as jest.Mock).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      mockUserRepo.updatePassword.mockResolvedValue(undefined);
      (hash as jest.Mock).mockResolvedValue('$argon2id$new');

      await service.signin({ email: 'user@test.com', password: 'Correct' });

      expect(mockUserRepo.updatePassword).toHaveBeenCalledWith('user-1', '$argon2id$new');
    });
  });

  // ─── logout ────────────────────────────────────────────────────────────────
  describe('logout', () => {
    const jwtPayload = {
      userId: 'user-1',
      email: 'user@test.com',
      role: UserRole.USER,
      tokenVersion: 0,
    };

    it('throws NotFoundException when user does not exist', async () => {
      mockUserRepo.findAuthById.mockResolvedValue(null);
      await expect(service.logout(jwtPayload as never)).rejects.toThrow(NotFoundException);
    });

    it('invalidates tokens and revokes all refresh tokens', async () => {
      mockUserRepo.findAuthById.mockResolvedValue(makeUser());
      mockUserRepo.invalidateTokens.mockResolvedValue(undefined);
      mockRefreshTokenRepo.revokeAllForUser.mockResolvedValue(undefined);

      const result = await service.logout(jwtPayload as never);

      expect(mockUserRepo.invalidateTokens).toHaveBeenCalledWith('user-1', 0);
      expect(mockRefreshTokenRepo.revokeAllForUser).toHaveBeenCalledWith('user-1');
      expect(result.message).toBe('Logout successful');
    });

    it('emite el evento de sesión invalidada para cerrar sockets', async () => {
      mockUserRepo.findAuthById.mockResolvedValue(makeUser());
      mockUserRepo.invalidateTokens.mockResolvedValue(undefined);
      mockRefreshTokenRepo.revokeAllForUser.mockResolvedValue(undefined);

      await service.logout(jwtPayload as never);

      expect(mockEventEmitter.emit).toHaveBeenCalledWith('auth.session.invalidated', {
        userId: 'user-1',
      });
    });
  });

  // ─── issueWsToken ──────────────────────────────────────────────────────────
  describe('issueWsToken', () => {
    it('devuelve un token de WebSocket generado a partir del payload', () => {
      const result = service.issueWsToken({ userId: 'user-1', tokenVersion: 2 } as never);

      expect(mockJwtProvider.generateWsToken).toHaveBeenCalledWith({
        userId: 'user-1',
        tokenVersion: 2,
      });
      expect(result).toEqual({ token: 'ws-token' });
    });
  });

  // ─── refresh ───────────────────────────────────────────────────────────────
  describe('refresh', () => {
    it('throws UnauthorizedException when refresh token is not found', async () => {
      mockRefreshTokenRepo.findByHash.mockResolvedValue(null);
      await expect(service.refresh('raw-token')).rejects.toThrow(UnauthorizedException);
    });

    it('throws UnauthorizedException when refresh token is expired', async () => {
      mockRefreshTokenRepo.findByHash.mockResolvedValue({
        id: 'rt-1',
        userId: 'user-1',
        expiresAt: new Date(Date.now() - 1000), // expired
      });
      await expect(service.refresh('raw-token')).rejects.toThrow(UnauthorizedException);
    });

    it('throws UnauthorizedException when user is not found', async () => {
      mockRefreshTokenRepo.findByHash.mockResolvedValue({
        id: 'rt-1',
        userId: 'user-1',
        expiresAt: new Date(Date.now() + 86400000),
      });
      mockRefreshTokenRepo.revokeById.mockResolvedValue(undefined);
      mockUserRepo.findAuthById.mockResolvedValue(null);

      await expect(service.refresh('raw-token')).rejects.toThrow(UnauthorizedException);
    });

    it('returns new token pair on valid refresh token', async () => {
      mockRefreshTokenRepo.findByHash.mockResolvedValue({
        id: 'rt-1',
        userId: 'user-1',
        expiresAt: new Date(Date.now() + 86400000),
      });
      mockRefreshTokenRepo.revokeById.mockResolvedValue(undefined);
      mockUserRepo.findAuthById.mockResolvedValue(makeUser());

      const result = await service.refresh('raw-token');
      expect(result.token).toBe('signed-jwt-token');
      expect(mockRefreshTokenRepo.save).toHaveBeenCalledTimes(1);
    });
  });
});
