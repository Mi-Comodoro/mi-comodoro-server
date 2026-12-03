import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

import {
  CONFIG_KEY_REGEX,
  MAX_CONFIG_VALUE_LENGTH,
  SYSTEM_CONFIG_TYPES,
} from '@/core/modules/system-config/system-config.types';

export class CreateSystemConfigDto {
  @ApiProperty({
    example: 'maintenance_banner',
    description: 'Clave única: 3 a 64 caracteres con minúsculas, números, _ . -',
  })
  @IsString({ message: 'La clave debe ser texto.' })
  @Matches(CONFIG_KEY_REGEX, {
    message:
      'La clave debe tener de 3 a 64 caracteres y solo puede usar minúsculas, números, guion bajo, punto y guion.',
  })
  key: string;

  @ApiProperty({ enum: SYSTEM_CONFIG_TYPES, example: 'boolean' })
  @IsIn(SYSTEM_CONFIG_TYPES, {
    message: `El tipo debe ser uno de: ${SYSTEM_CONFIG_TYPES.join(', ')}.`,
  })
  type: (typeof SYSTEM_CONFIG_TYPES)[number];

  @ApiProperty({ example: 'false', description: 'Valor como texto; se valida contra el tipo' })
  @IsString({ message: 'El valor debe enviarse como texto.' })
  @IsNotEmpty({ message: 'El valor es obligatorio.' })
  @MaxLength(MAX_CONFIG_VALUE_LENGTH)
  value: string;

  @ApiPropertyOptional({ example: 'Muestra el aviso de mantenimiento', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string | null;
}

export class UpdateSystemConfigDto {
  @ApiProperty({ example: '14', description: 'Nuevo valor como texto; se valida contra el tipo' })
  @IsString({ message: 'El valor debe enviarse como texto.' })
  @IsNotEmpty({ message: 'El valor es obligatorio.' })
  @MaxLength(MAX_CONFIG_VALUE_LENGTH)
  value: string;

  @ApiPropertyOptional({
    enum: SYSTEM_CONFIG_TYPES,
    description: 'Nuevo tipo (no permitido en variables del sistema)',
  })
  @IsOptional()
  @IsIn(SYSTEM_CONFIG_TYPES, {
    message: `El tipo debe ser uno de: ${SYSTEM_CONFIG_TYPES.join(', ')}.`,
  })
  type?: (typeof SYSTEM_CONFIG_TYPES)[number];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string | null;
}

export class SystemConfigHistoryQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, description: 'Máximo 100' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}

export class SystemConfigItemDto {
  @ApiProperty({ example: 'trial_duration_days' })
  key: string;

  @ApiProperty({ example: '14', description: 'Valor guardado como texto' })
  value: string;

  @ApiProperty({ enum: SYSTEM_CONFIG_TYPES, example: 'number' })
  type: string;

  @ApiProperty({
    example: 14,
    description: 'Valor interpretado según el tipo (null si no se puede)',
  })
  typedValue: string | number | boolean | object | null;

  @ApiProperty({
    example: true,
    description: 'Variable del sistema: no se borra ni cambia de tipo',
  })
  protected: boolean;

  @ApiProperty({ example: 'Días de prueba para nuevos usuarios', nullable: true })
  description: string | null;

  @ApiProperty({ example: '2026-05-30T00:00:00.000Z' })
  updatedAt: Date;

  @ApiProperty({ nullable: true })
  updatedBy: string | null;
}

export class SystemConfigHistoryItemDto {
  @ApiProperty() id: string;
  @ApiProperty() key: string;
  @ApiProperty({ enum: ['created', 'updated', 'deleted'] }) changeType: string;
  @ApiProperty({ nullable: true }) oldValue: string | null;
  @ApiProperty({ nullable: true }) newValue: string | null;
  @ApiProperty({ nullable: true }) oldType: string | null;
  @ApiProperty({ nullable: true }) newType: string | null;
  @ApiProperty({ nullable: true, description: 'Id del administrador' }) changedBy: string | null;
  @ApiProperty() changedAt: Date;
}

export class SystemConfigHistoryPageDto {
  @ApiProperty({ type: [SystemConfigHistoryItemDto] }) data: SystemConfigHistoryItemDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
}
