import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsUUID } from 'class-validator';

export class SavingsPauseDto {
  @ApiProperty({ description: 'Presupuesto cuyo ahorro se pausa o se reactiva' })
  @IsUUID()
  budgetId: string;

  @ApiProperty({ description: 'true pausa el ahorro; false lo reactiva' })
  @IsBoolean()
  paused: boolean;
}
