import { Body, Controller, Get, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { AllowPendingDeletion } from '@/common/decorators/allow-pending-deletion.decorator';
import { ApiErrorResponse } from '@/common/decorators/api-error.response';
import { CurrentUser } from '@/common/decorators/current-user.request';
import { usePassword } from '@/common/utils';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';
import { LoggerProviderService } from '@/core/providers';

import { AuthService } from '../../application/auth.service';
import {
  GoogleSignInDto,
  GoogleSignInResponseDto,
  LogoutResponseDto,
  RefreshDto,
  RefreshResponseDto,
  SignInDto,
  SignInResponseDto,
  SignUpDto,
  SignUpResponseDto,
} from '../dto/';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly context: string = AuthController.name;
  constructor(
    private readonly authService: AuthService,
    private readonly logger: LoggerProviderService,
  ) {}

  @Post('/signup')
  // Se cuenta por IP (aún no hay usuario): el BFF atiende a todos, así que el cupo no puede ser mínimo
  @Throttle({ short: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Registrar un nuevo usuario local' })
  @ApiCreatedResponse({ type: SignUpResponseDto })
  @ApiErrorResponse(
    400,
    'Datos inválidos, falta alguna de las dos aceptaciones (error ConsentsRequired) o la versión que vio la persona ya no es la vigente (error ConsentVersionOutdated)',
  )
  @ApiErrorResponse(409, 'User already exists')
  async signup(
    @Body() body: SignUpDto,
    @Req() req: Request,
    @Headers('user-agent') userAgent?: string,
  ) {
    this.logger.info(this.context, 'creating user user-profile');
    const { passwordHash } = usePassword();
    const hash = await passwordHash(body.password);

    const data = {
      email: body.email,
      name: body.name,
      displayName: body.displayName,
      gender: body.gender,
      country: body.country,
      usageType: body.usageType,
      financialProfile: body.financialProfile,
      plan: body.plan,
      phone: body.phone,
      handle: body.handle,
      passwordHash: hash,
      acceptedPolicyVersion: body.acceptedPolicyVersion,
      acceptedDataProcessing: body.acceptedDataProcessing,
      dataProcessingVersion: body.dataProcessingVersion,
      acceptedAdultAndTerms: body.acceptedAdultAndTerms,
      adultAndTermsVersion: body.adultAndTermsVersion,
      inviteToken: body.inviteToken,
    };
    return await this.authService.signup(data, userAgent, { ip: req.ip });
  }

  @Post('/signin')
  // Se cuenta por correo: 5 intentos por minuto y por cuenta, sin bloquear a los demás usuarios
  @Throttle({ short: { ttl: 60_000, limit: 5 } })
  @HttpCode(200)
  @ApiOperation({ summary: 'Iniciar sesion con email y contrasena' })
  @ApiOkResponse({ type: SignInResponseDto })
  @ApiErrorResponse(400, 'Invalid request data')
  @ApiErrorResponse(401, 'Wrong email or password')
  async signin(@Body() body: SignInDto, @Headers('user-agent') userAgent?: string) {
    this.logger.info(this.context, 'Logging into the user user-profile');
    return await this.authService.signin(body, userAgent);
  }

  @Post('/google')
  @Throttle({ short: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  @ApiOperation({ summary: 'Iniciar sesion con Google usando un Firebase ID token' })
  @ApiOkResponse({ type: GoogleSignInResponseDto })
  @ApiErrorResponse(
    400,
    'Datos inválidos o, SOLO al crear la cuenta, falta alguna de las dos aceptaciones (ConsentsRequired) o su versión no es la vigente (ConsentVersionOutdated)',
  )
  async loginWithGoogle(
    @Body() body: GoogleSignInDto,
    @Req() req: Request,
    @Headers('user-agent') userAgent?: string,
  ) {
    return await this.authService.loginWithGoogle(body.data, userAgent, { ip: req.ip });
  }

  @Post('/refresh')
  @Throttle({ short: { ttl: 60_000, limit: 20 } })
  @HttpCode(200)
  @ApiOperation({ summary: 'Renovar la sesion usando un refresh token opaco' })
  @ApiOkResponse({ type: RefreshResponseDto })
  @ApiErrorResponse(401, 'Refresh token inválido o expirado')
  async refresh(@Body() body: RefreshDto, @Headers('user-agent') userAgent?: string) {
    this.logger.info(this.context, 'Refreshing authenticated session');
    return await this.authService.refresh(body.refreshToken, userAgent);
  }

  @Get('/ws-token')
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ short: { ttl: 60_000, limit: 30 } })
  @ApiBearerAuth('bearerAuth')
  @ApiOperation({
    summary: 'Obtener un token de vida corta (60 s) para conectar el WebSocket de notificaciones',
  })
  @ApiOkResponse({ description: 'Token de WebSocket', schema: { example: { token: 'eyJ...' } } })
  @ApiErrorResponse(401, 'Unauthorized')
  wsToken(@CurrentUser() user: JwtPayload) {
    return this.authService.issueWsToken(user);
  }

  @Post('/logout')
  @UseGuards(AuthGuard('jwt'))
  @AllowPendingDeletion()
  @HttpCode(200)
  @ApiBearerAuth('bearerAuth')
  @ApiOperation({ summary: 'Cerrar sesion e invalidar los tokens activos del usuario' })
  @ApiOkResponse({ type: LogoutResponseDto })
  @ApiErrorResponse(401, 'Unauthorized')
  @ApiErrorResponse(404, 'User not found')
  async logout(@CurrentUser() user: JwtPayload) {
    this.logger.info(this.context, `Closing session for user ${user.userId}`);
    return await this.authService.logout(user);
  }
}
