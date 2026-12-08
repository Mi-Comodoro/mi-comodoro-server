import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsUUID, Max, Min, ValidateIf } from 'class-validator';

export class ExpensesByCategoryQueryDto {
  @ApiProperty({ description: 'Presupuesto del usuario autenticado' })
  @IsUUID()
  budgetId: string;

  @ApiPropertyOptional({
    example: 2026,
    description: 'Año de las transacciones. Obligatorio si se envía el mes',
  })
  @ValidateIf((o: ExpensesByCategoryQueryDto) => o.year !== undefined || o.month !== undefined)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ example: 11, description: 'Mes (1 a 12). Sin él, todo el año' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;
}

class ExpenseNodeDto {
  @ApiProperty({ example: 250000.5, description: 'Total gastado, 2 decimales' })
  total: number;

  @ApiProperty({ example: 41.67, description: 'Porcentaje del total de gastos, 2 decimales' })
  percentage: number;

  @ApiProperty({ example: 4, description: 'Cantidad de gastos' })
  count: number;
}

class ExpenseSubcategoryDto extends ExpenseNodeDto {
  @ApiProperty({ format: 'uuid' })
  categoryId: string;

  @ApiProperty({ example: 'Mercado' })
  name: string;
}

class ExpenseParentCategoryDto extends ExpenseSubcategoryDto {
  @ApiProperty({
    type: [ExpenseSubcategoryDto],
    description: 'Vacío si la categoría no tiene hijos con gastos',
  })
  subcategories: ExpenseSubcategoryDto[];
}

class ExpenseBucketDto extends ExpenseNodeDto {
  @ApiProperty({ enum: ['needs', 'wants', 'other'], description: 'other: categoría sin bucket' })
  bucket: 'needs' | 'wants' | 'other';

  @ApiProperty({ type: [ExpenseParentCategoryDto] })
  categories: ExpenseParentCategoryDto[];
}

export class ExpensesByCategoryDto {
  @ApiProperty({ format: 'uuid' })
  budgetId: string;

  @ApiProperty({ example: 2026, nullable: true })
  year: number | null;

  @ApiProperty({ example: 11, nullable: true })
  month: number | null;

  @ApiProperty({ example: 600000, description: 'Total de gastos reales del periodo' })
  total: number;

  @ApiProperty({ example: 9 })
  count: number;

  @ApiProperty({ type: [ExpenseBucketDto] })
  buckets: ExpenseBucketDto[];

  @ApiProperty({
    type: ExpenseNodeDto,
    nullable: true,
    description: 'Gastos sin categoría; null si no hay',
  })
  uncategorized: ExpenseNodeDto | null;
}
