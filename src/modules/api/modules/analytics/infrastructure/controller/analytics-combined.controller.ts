import { Controller, Get, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { ApiErrorResponse } from '@/common/decorators/api-error.response';
import { CurrentUser } from '@/common/decorators/current-user.request';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';
import { LoggerProviderService } from '@/core/providers';

import { AnalyticsCombinedService } from '../../application/analytics-combined.service';
import { CashFlowForecastDto } from '../../application/dto/cash-flow-forecast.dto';
import { DebtProjectionDto } from '../../application/dto/debt-projection.dto';
import {
  ExpensesByCategoryDto,
  ExpensesByCategoryQueryDto,
} from '../../application/dto/expenses-by-category.dto';
import { NetPositionDto } from '../../application/dto/net-position.dto';
import { SavingsTrendDto } from '../../application/dto/savings-trend.dto';
import { ExpensesByCategoryService } from '../../application/expenses-by-category.service';

@ApiTags('analytics')
@Controller('analytics')
@UseGuards(AuthGuard('jwt'))
@ApiBearerAuth('bearerAuth')
export class AnalyticsCombinedController {
  private readonly context = AnalyticsCombinedController.name;

  constructor(
    private readonly logger: LoggerProviderService,
    private readonly analyticsCombinedService: AnalyticsCombinedService,
    private readonly expensesByCategoryService: ExpensesByCategoryService,
  ) {}

  @Get('savings-trend')
  @ApiOperation({ summary: 'Tendencia de ahorro de los últimos 6 meses' })
  @ApiOkResponse({ type: SavingsTrendDto })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  async getSavingsTrend(@CurrentUser() user: JwtPayload) {
    this.logger.info(this.context, `Solicitando tendencia de ahorro para usuario ${user.userId}`);
    return this.analyticsCombinedService.getSavingsTrend(user.userId);
  }

  @Get('net-position')
  @ApiOperation({ summary: 'Posición neta financiera actual' })
  @ApiOkResponse({ type: NetPositionDto })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  async getNetPosition(@CurrentUser() user: JwtPayload) {
    this.logger.info(this.context, `Solicitando posición neta para usuario ${user.userId}`);
    return this.analyticsCombinedService.getNetPosition(user.userId);
  }

  @Get('debt-projection')
  @ApiOperation({ summary: 'Proyección de deuda 6 meses (lineal, simplificada)' })
  @ApiOkResponse({ type: DebtProjectionDto })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  async getDebtProjection(@CurrentUser() user: JwtPayload) {
    this.logger.info(this.context, `Solicitando proyección de deuda para usuario ${user.userId}`);
    return this.analyticsCombinedService.getDebtProjection(user.userId);
  }

  @Get('cash-flow-forecast')
  @ApiOperation({ summary: 'Pronóstico de flujo de caja 3 meses' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiQuery({ name: 'month', required: false, type: Number })
  @ApiOkResponse({ type: CashFlowForecastDto })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  async getCashFlowForecast(
    @CurrentUser() user: JwtPayload,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    this.logger.info(
      this.context,
      `Solicitando pronóstico de flujo de caja para usuario ${user.userId}`,
    );
    return this.analyticsCombinedService.getCashFlowForecast(user.userId, year, month);
  }

  @Get('expenses-by-category')
  @ApiOperation({
    summary: 'Gastos reales agrupados por bucket, categoría y subcategoría',
    description:
      'Suma en SQL los gastos no anulados del presupuesto. Sin year/month devuelve todo el presupuesto; month exige year.',
  })
  @ApiOkResponse({ type: ExpensesByCategoryDto })
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Parámetros inválidos')
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'Token inválido o expirado')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Presupuesto no encontrado')
  async getExpensesByCategory(
    @CurrentUser() user: JwtPayload,
    @Query() params: ExpensesByCategoryQueryDto,
  ) {
    this.logger.info(
      this.context,
      `Solicitando gastos por categoría del presupuesto ${params.budgetId} para usuario ${user.userId}`,
    );
    return this.expensesByCategoryService.getExpensesByCategory(user.userId, params);
  }
}
