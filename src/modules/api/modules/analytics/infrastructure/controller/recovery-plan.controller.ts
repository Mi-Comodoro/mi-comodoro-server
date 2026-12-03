import { Body, Controller, Get, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApiErrorResponse } from '@/common/decorators/api-error.response';
import { CurrentUser } from '@/common/decorators/current-user.request';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';

import { RecoveryPlanService } from '../../application/recovery-plan.service';
import { SavingsPauseDto } from '../dto/savings-pause.dto';

@ApiTags('analytics')
@Controller('analytics')
export class RecoveryPlanController {
  constructor(private readonly recoveryPlanService: RecoveryPlanService) {}

  @Get('/recovery-plan')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Plan de recuperación cuando la carga de deuda es alta o crítica',
    description:
      'Solo lectura. Devuelve el mínimo de supervivencia del mes (gastos esenciales más cuotas de deuda), ' +
      'lo que queda del ingreso, los gastos planificados no esenciales que se pueden recortar y la cobertura ' +
      'del fondo de emergencia. Con una carga menor a «alto riesgo» devuelve eligible en false y sin datos.',
  })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  async getRecoveryPlan(@CurrentUser() user: JwtPayload) {
    return this.recoveryPlanService.getPlan(user.userId);
  }

  @Post('/recovery-plan/savings-pause')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Pausar o reactivar el ahorro de un presupuesto',
    description:
      'Pausar solo está disponible con la carga de deuda en nivel crítico: deja omitidos los ahorros ' +
      'pendientes del presupuesto y los ingresos nuevos generan el ahorro como omitido. Reactivar siempre ' +
      'es posible y no restaura lo omitido. El porcentaje de ahorro del presupuesto no se modifica.',
  })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  @ApiErrorResponse(HttpStatus.FORBIDDEN, 'La carga de deuda no es crítica')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Presupuesto no encontrado')
  async setSavingsPause(@Body() dto: SavingsPauseDto, @CurrentUser() user: JwtPayload) {
    return this.recoveryPlanService.setSavingsPaused(user.userId, dto.budgetId, dto.paused);
  }
}
