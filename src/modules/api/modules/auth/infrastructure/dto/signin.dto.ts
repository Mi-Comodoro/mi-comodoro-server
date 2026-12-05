import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsNotEmptyObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { PASSWORD_REGEX } from '@/common/constants';

export class SignInDto {
  @ApiProperty({
    example: 'user@email.com',
    description: 'Email unico del usuario',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'StrongPassword123!',
    description: 'Contrasena del usuario (sin hash)',
    minLength: 8,
  })
  @IsString()
  @MinLength(8)
  @Matches(PASSWORD_REGEX, {
    message:
      'La contrasena debe tener minimo 8 caracteres, no contener espacios y tener al menos un caracter especial',
  })
  password: string;
}

export class GoogleSignInBodyDataDto {
  @ApiProperty({
    example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6IjE2ZjY2ZmQ4Z...firebase-id-token',
    description: 'Firebase ID token emitido por Google/Firebase Auth',
  })
  @IsString()
  @IsNotEmpty()
  idToken: string;

  @ApiPropertyOptional({
    example: '2.0',
    description:
      'Versión de la Política de Tratamiento de Datos que la persona aceptó (obligatoria al crear la cuenta cuando LEGAL_CONSENT_REQUIRED está activo)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  acceptedPolicyVersion?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'Casilla 1: autoriza el tratamiento de sus datos personales. Obligatoria (true) SOLO si la cuenta se va a crear; un usuario de Google que ya existe no la envía.',
  })
  @IsOptional()
  @Transform(({ obj }) => obj.acceptedDataProcessing)
  @IsBoolean({ message: 'Debes indicar si autorizas el tratamiento de tus datos personales.' })
  acceptedDataProcessing?: boolean;

  @ApiPropertyOptional({
    example: '2.0',
    description:
      'Versión de la política de privacidad que la persona vio. Obligatoria al crear la cuenta; debe ser la vigente.',
  })
  @IsOptional()
  @IsString({ message: 'La versión de la política de privacidad debe ser un texto.' })
  @MaxLength(20)
  dataProcessingVersion?: string;

  @ApiPropertyOptional({
    example: true,
    description:
      'Casilla 2: mayoría de edad y términos de la prueba cerrada. Obligatoria (true) SOLO si la cuenta se va a crear.',
  })
  @IsOptional()
  @Transform(({ obj }) => obj.acceptedAdultAndTerms)
  @IsBoolean({ message: 'Debes indicar si confirmas tu mayoría de edad y aceptas los términos.' })
  acceptedAdultAndTerms?: boolean;

  @ApiPropertyOptional({
    example: '1.0',
    description:
      'Versión de los términos que la persona vio. Obligatoria al crear la cuenta; debe ser la vigente.',
  })
  @IsOptional()
  @IsString({ message: 'La versión de los términos debe ser un texto.' })
  @MaxLength(20)
  adultAndTermsVersion?: string;

  @ApiPropertyOptional({
    description:
      'Token de la invitación a la beta cerrada (obligatorio al crear la cuenta cuando BETA_INVITE_REQUIRED está activo)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  inviteToken?: string;

  @ApiProperty({
    example: 'Miguel Alvarez',
    description: 'Nombre visible del usuario autenticado con Google',
  })
  @IsString()
  @IsNotEmpty()
  name: string;
}

export class GoogleSignInDto {
  @ApiProperty({
    type: GoogleSignInBodyDataDto,
    description: 'Payload esperado para autenticacion con Google',
  })
  @IsNotEmptyObject()
  @ValidateNested()
  @Type(() => GoogleSignInBodyDataDto)
  data: GoogleSignInBodyDataDto;
}

export class SignInResponseDataDto {
  @ApiProperty({ description: 'Access token JWT (15 min)' })
  token: string;

  @ApiProperty({ description: 'Refresh token opaco (7 dias)' })
  refreshToken: string;

  @ApiProperty({ example: 'TRIAL', description: 'Tipo de cuenta del usuario' })
  accountType: string;

  @ApiProperty({
    example: 1775097600,
    description: 'Fecha de expiracion del access token en unix timestamp (segundos)',
  })
  expiresAt: number;
}

export class GoogleSignInResponseDataDto extends SignInResponseDataDto {
  @ApiProperty({
    example: 'PENDING',
    description: 'Estado actual del onboarding del usuario autenticado con Google',
  })
  onboarding: string;
}

export class SignInResponseDto {
  @ApiProperty({ example: true, description: 'Indica si la operacion fue exitosa' })
  success: boolean;

  @ApiProperty({ type: SignInResponseDataDto, description: 'Datos de la sesion del usuario' })
  data: SignInResponseDataDto;
}

export class GoogleSignInResponseDto {
  @ApiProperty({ example: true, description: 'Indica si la operacion fue exitosa' })
  success: boolean;

  @ApiProperty({
    type: GoogleSignInResponseDataDto,
    description: 'Datos de la sesion del usuario autenticado con Google',
  })
  data: GoogleSignInResponseDataDto;
}

export class LogoutResponseDataDto {
  @ApiProperty({ example: 'Logout successful', description: 'Resultado del cierre de sesion' })
  message: string;
}

export class RefreshDto {
  @ApiProperty({ description: 'Refresh token opaco para renovar la sesion' })
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}

export class RefreshResponseDataDto {
  @ApiProperty({ description: 'Nuevo access token JWT (15 min)' })
  token: string;

  @ApiProperty({ description: 'Nuevo refresh token opaco (7 dias)' })
  refreshToken: string;

  @ApiProperty({
    example: 1775097600,
    description: 'Fecha de expiracion del access token en unix timestamp (segundos)',
  })
  expiresAt: number;
}

export class LogoutResponseDto {
  @ApiProperty({ example: true, description: 'Indica si la operacion fue exitosa' })
  success: boolean;

  @ApiProperty({ type: LogoutResponseDataDto, description: 'Resultado del cierre de sesion' })
  data: LogoutResponseDataDto;
}

export class RefreshResponseDto {
  @ApiProperty({ example: true, description: 'Indica si la operacion fue exitosa' })
  success: boolean;

  @ApiProperty({ type: RefreshResponseDataDto, description: 'Datos de renovacion de sesion' })
  data: RefreshResponseDataDto;
}
