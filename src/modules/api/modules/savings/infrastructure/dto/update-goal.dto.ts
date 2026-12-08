import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { transformDateOnly } from '@/common/helpers/date.helpers';

import { GOAL_REASON_INVALID_MESSAGE, GOAL_REASONS } from '../../domain/goal-reasons';
import { GoalStatus } from '../../domain/savings-goals';

export class UpdateGoalDto {
  @ApiProperty({ required: false, example: 'Fondo de emergencia' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiProperty({ required: false, example: 'emergency', enum: GOAL_REASONS })
  @IsOptional()
  @IsString()
  @IsIn(GOAL_REASONS, { message: GOAL_REASON_INVALID_MESSAGE })
  reason?: string;

  @ApiProperty({ required: false, example: 5000 })
  @ValidateIf((o) => o.targetAmount !== undefined && o.targetAmount !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  targetAmount?: number | null;

  @ApiProperty({ required: false, example: '2026-12-31' })
  @ValidateIf((o) => o.targetDate !== undefined && o.targetDate !== null)
  @Transform(transformDateOnly)
  @IsDate()
  targetDate?: Date | null;

  @ApiProperty({ required: false, example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: GoalStatus })
  @IsOptional()
  @IsEnum(GoalStatus)
  status?: GoalStatus;

  @ApiProperty({ required: false, description: 'Cambiar cuenta asociada' })
  @IsOptional()
  @IsString()
  accountId?: string;
}
