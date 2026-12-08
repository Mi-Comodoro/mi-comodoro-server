import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNumber, IsPositive, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class EmergencyWithdrawalDto {
  @ApiProperty({ description: 'Presupuesto activo al que entra el dinero' })
  @IsUUID()
  budgetId: string;

  @ApiProperty({ description: 'Meta de fondo de emergencia de la que se retira' })
  @IsUUID()
  goalId: string;

  @ApiProperty({ example: 300000, description: 'Monto a retirar, con a lo sumo 2 decimales' })
  // Valor crudo: sin conversión implícita, un texto no se acepta como monto
  @Transform(({ obj, key }) => obj[key])
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @ApiProperty({
    example: 'No alcanza para el arriendo de este mes',
    description: 'Por qué es una emergencia. Queda en el movimiento',
  })
  // Valor crudo y recortado: diez espacios no son un motivo
  @Transform(({ obj, key }) => (typeof obj[key] === 'string' ? obj[key].trim() : obj[key]))
  @IsString()
  @MinLength(10)
  @MaxLength(200)
  reason: string;
}
