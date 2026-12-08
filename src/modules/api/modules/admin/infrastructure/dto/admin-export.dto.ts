import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { UserRole } from '@/modules/api/modules/users/domain/user-role.enum';

export class ExportUsersQueryDto {
  @ApiPropertyOptional({ description: 'Texto a buscar en nombre, usuario o correo' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: UserRole, description: 'Filtrar por rol' })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({ enum: ['active', 'inactive'], description: 'Filtrar por estado' })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';
}

export class ExportMetricsQueryDto {
  @ApiPropertyOptional({
    enum: ['30d', '90d', '12m'],
    default: '30d',
    description: 'Período de la serie de crecimiento',
  })
  @IsOptional()
  @IsIn(['30d', '90d', '12m'])
  period?: '30d' | '90d' | '12m';
}
