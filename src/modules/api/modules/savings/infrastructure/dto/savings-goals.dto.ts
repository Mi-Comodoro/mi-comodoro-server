import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinDate,
  ValidateIf,
} from 'class-validator';

import { transformDateOnly } from '@/common/helpers/date.helpers';

import { GOAL_REASON_INVALID_MESSAGE, GOAL_REASONS } from '../../domain/goal-reasons';
import { GoalStatus, SavingGoal } from '../../domain/savings-goals';

export class SavingsGoalsCreateDto implements SavingGoal {
  @ApiProperty({ example: 'Mi Casa Nueva', description: 'Nombre personalizado de la meta' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    example: 'home',
    enum: GOAL_REASONS,
    description: 'Motivo del ahorro: una de las claves de la lista predefinida',
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(GOAL_REASONS, { message: GOAL_REASON_INVALID_MESSAGE })
  reason: string;

  @ApiProperty({ example: 5000, description: 'Monto total (opcional)', required: false })
  @ValidateIf((o) => o.targetAmount !== undefined && o.targetAmount !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  targetAmount?: number;

  @ApiProperty({ example: '2025-12-31', description: 'Fecha objetivo (opcional)', required: false })
  @ValidateIf((o) => o.targetDate !== undefined && o.targetDate !== null)
  @Transform(transformDateOnly)
  @IsDate()
  // Función: el límite se calcula en cada validación, no una sola vez al cargar el módulo
  @MinDate(() => new Date())
  targetDate?: Date;

  @ApiProperty({ example: true, default: true })
  @IsBoolean()
  isActive: boolean;

  @ApiPropertyOptional({ enum: GoalStatus, default: GoalStatus.SCHEDULED })
  @IsOptional()
  @IsEnum(GoalStatus)
  status?: GoalStatus;

  @ApiProperty({ example: 'uuid-de-la-cuenta' })
  @IsString()
  accountId: string;
}
