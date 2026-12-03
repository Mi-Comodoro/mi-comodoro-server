import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsUUID } from 'class-validator';

export class SavingsPauseDto {
  @ApiProperty({ description: 'Presupuesto cuyo ahorro se pausa o se reactiva' })
  @IsUUID()
  budgetId: string;

  @ApiProperty({ description: 'true pausa el ahorro; false lo reactiva' })
  // Lee el valor crudo: la conversión implícita del pipe global convertiría «false» o 1 en true
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  paused: boolean;
}
