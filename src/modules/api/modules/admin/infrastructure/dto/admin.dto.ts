import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

import { UserRole } from '@/modules/api/modules/users/domain/user-role.enum';

export class PaginationDto {
  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class UpdateUserAdminDto {
  @ApiPropertyOptional({ enum: UserRole })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AdminStatsDto {
  @ApiProperty({ example: 120 })
  totalUsers: number;

  @ApiProperty({ example: 85 })
  activeUsers: number;

  @ApiProperty({ example: 300 })
  totalBudgets: number;

  @ApiProperty({ example: 1500 })
  totalTransactions: number;

  @ApiProperty({ example: 10 })
  newUsersLast30Days: number;

  @ApiProperty({ example: 3 })
  newUsersLast7Days: number;
}

/** Detalle de usuario para el panel: solo lo que se muestra, sin credenciales ni campos técnicos */
export class AdminUserDetailDto {
  @ApiProperty({ example: '0b7e6f0a-5f43-4d8c-9a63-6f2f8d6a1c11' })
  id: string;

  @ApiProperty({ example: 'ana@example.com' })
  email: string;

  @ApiProperty({ example: 'Ana' })
  displayName: string;

  @ApiProperty({ example: 'Ana Pérez' })
  name: string;

  @ApiProperty({ enum: UserRole })
  role: UserRole;

  @ApiProperty({ example: 'TRIAL' })
  accountType: string;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiPropertyOptional({ example: 'CO', nullable: true })
  country: string | null;

  @ApiPropertyOptional({ example: '+573001234567', nullable: true })
  phone: string | null;

  @ApiProperty()
  createdAt: Date;
}
