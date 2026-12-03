import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsPositive, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class EmergencyWithdrawalDto {
  @ApiProperty({ description: 'Presupuesto activo al que entra el dinero' })
  @IsUUID()
  budgetId: string;

  @ApiProperty({ description: 'Meta de fondo de emergencia de la que se retira' })
  @IsUUID()
  goalId: string;

  @ApiProperty({ example: 300000, description: 'Monto a retirar, con a lo sumo 2 decimales' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @ApiProperty({
    example: 'No alcanza para el arriendo de este mes',
    description: 'Por qué es una emergencia. Queda en el movimiento',
  })
  @IsString()
  @MinLength(10)
  @MaxLength(200)
  reason: string;
}
