import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { ApiErrorResponse } from '@/common/decorators/api-error.response';
import { CurrentUser } from '@/common/decorators/current-user.request';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';
import { LoggerProviderService } from '@/core/providers';

import { BudgetService } from '../../application/budget.service';
import {
  BudgetHistoricalSummaryResponseDto,
  BudgetListResponseDto,
  BudgetResponseDto,
  CreateBudgetDto,
} from '../dto/budget.dto';
import { CloseBudgetDto } from '../dto/close-budget.dto';
import { TransferBalanceDto } from '../dto/transfer-balance.dto';
import { UpdateBudgetDto } from '../dto/update-budget.dto';

@ApiTags('budgets')
@Controller('budgets')
export class BudgetController {
  private readonly context: string = BudgetController.name;

  constructor(
    private readonly logger: LoggerProviderService,
    private readonly budgetService: BudgetService,
  ) {}

  @Post('/')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Crear un presupuesto mensual fuera del onboarding',
    description:
      'Soporta modo empty para crear desde cero y mode clone para clonar la configuracion mensual de un presupuesto previo.',
  })
  @ApiCreatedResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.CONFLICT, 'Budget already exists for the selected month and year')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Finances not found for user')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Invalid month value')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Budget limits must add up to 100')
  @ApiErrorResponse(
    HttpStatus.BAD_REQUEST,
    'Strategy, limits and custom buckets can only be set when creating an empty budget',
  )
  @ApiErrorResponse(
    HttpStatus.BAD_REQUEST,
    'A budget can only be duplicated to the month after the source budget',
  )
  async create(@CurrentUser() user: JwtPayload, @Body() body: CreateBudgetDto) {
    this.logger.info(
      this.context,
      `Creating monthly budget for user ${user.userId}, month: ${body.month}, year: ${body.year}, mode: ${body.mode}`,
    );
    return await this.budgetService.createMonthlyBudget({
      userId: user.userId,
      month: body.month,
      year: body.year,
      mode: body.mode,
      sourceBudgetId: body.sourceBudgetId,
      name: body.name,
      strategy: body.strategy,
      needsLimit: body.needsLimit,
      wantsLimit: body.wantsLimit,
      savingsLimit: body.savingsLimit,
      customBuckets: body.customBuckets,
      requireNextMonth: true,
    });
  }

  @Get('/')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Listar todos los presupuestos del usuario autenticado',
    description: 'Retorna todos los presupuestos del usuario, opcionalmente filtrados por año',
  })
  @ApiOkResponse({ type: BudgetListResponseDto })
  @ApiQuery({
    name: 'year',
    required: false,
    type: Number,
    example: 2026,
    description: 'Año para filtrar presupuestos (por defecto: año actual)',
  })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Finances not found for user')
  async getAllBudgets(@CurrentUser() user: JwtPayload, @Query('year') year?: string) {
    const currentYear = new Date().getFullYear();
    const parsedYear = year ? parseInt(year, 10) : currentYear;

    this.logger.info(
      this.context,
      `Getting all budgets for user ${user.userId}, year: ${parsedYear}`,
    );

    return await this.budgetService.getAllBudgetsByUserId(user.userId, parsedYear);
  }

  @Get('/summary/historical')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Obtener resumen historico de presupuestos del usuario autenticado',
    description:
      'Retorna el resumen mensual de ingresos esperados, ingresos recibidos, gastos, ahorro y tasa de ahorro para un a�o determinado.',
  })
  @ApiOkResponse({ type: BudgetHistoricalSummaryResponseDto })
  @ApiQuery({
    name: 'year',
    required: false,
    type: Number,
    example: 2026,
    description: 'A�o a consultar (por defecto: a�o actual)',
  })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Finances not found for user')
  async getHistoricalSummary(@CurrentUser() user: JwtPayload, @Query('year') year?: string) {
    const currentYear = new Date().getFullYear();
    const parsedYear = year ? parseInt(year, 10) : currentYear;

    this.logger.info(
      this.context,
      `Getting historical budget summary for user ${user.userId}, year: ${parsedYear}`,
    );

    return await this.budgetService.getHistoricalSummary(user.userId, parsedYear);
  }

  @Get('/current/:financeId/')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Obtener el presupuesto actual o de un periodo especifico por query',
    description: 'Si month y year no se envian, el backend usa el mes y ano actuales del servidor.',
  })
  @ApiParam({
    name: 'financeId',
    type: String,
    description: 'UUID de las finanzas del usuario',
    example: 'b2e070e1-0371-5f73-bec6-9b726c06f930',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiQuery({ name: 'month', required: false, type: String, example: '4' })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Invalid month value')
  async getCurrentBudget(
    @CurrentUser() user: JwtPayload,
    @Param('financeId') financeId: string,
    @Query('month') month?: string,
    @Query('year') year?: string,
  ) {
    this.logger.info(
      this.context,
      `Getting current budget for financeId: ${financeId}${month ? `, month: ${month}` : ''}${year ? `, year: ${year}` : ''}`,
    );
    const budget = await this.budgetService.getCurrentBudgetByFinancesId(
      financeId,
      month,
      year,
      user.userId,
    );
    if (!budget) {
      throw new NotFoundException('Budget not found');
    }
    this.logger.info(this.context, `Budget found: ${budget?.id}`);
    return budget;
  }

  @Get('/current/:financeId/:year/:month')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Obtener un presupuesto por periodo usando parametros de ruta',
  })
  @ApiParam({
    name: 'financeId',
    type: String,
    description: 'UUID de las finanzas del usuario',
    example: 'b2e070e1-0371-5f73-bec6-9b726c06f930',
  })
  @ApiParam({ name: 'year', type: String, example: '2026', description: 'Ano objetivo' })
  @ApiParam({
    name: 'month',
    type: String,
    example: 'Abril',
    description: 'Mes objetivo en numero 1-12 o nombre en espanol',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Invalid month value')
  async getCurrentBudgetByParams(
    @CurrentUser() user: JwtPayload,
    @Param('financeId') financeId: string,
    @Param('year') year: string,
    @Param('month') month: string,
  ) {
    this.logger.info(
      this.context,
      `Getting current budget for financeId: ${financeId}, month: ${month}, year: ${year}`,
    );
    const budget = await this.budgetService.getCurrentBudgetByFinancesId(
      financeId,
      month,
      year,
      user.userId,
    );
    if (!budget) {
      throw new NotFoundException('Budget not found');
    }
    this.logger.info(this.context, `Budget found: ${budget?.id}`);
    return budget;
  }

  @Get('/finances/:financeId')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Listar presupuestos por finanzas, opcionalmente filtrados por ano' })
  @ApiParam({
    name: 'financeId',
    type: String,
    description: 'UUID de las finanzas del usuario',
    example: 'b2e070e1-0371-5f73-bec6-9b726c06f930',
  })
  @ApiOkResponse({ type: BudgetListResponseDto })
  @ApiQuery({ name: 'year', required: false, type: Number, example: 2026 })
  async getAllBudgetsByFinanceId(
    @CurrentUser() user: JwtPayload,
    @Param('financeId') financeId: string,
    @Query('year') year?: string,
  ) {
    const parsedYear = year ? parseInt(year, 10) : undefined;
    this.logger.info(
      this.context,
      `Getting all budgets for financeId: ${financeId}${parsedYear ? `, year: ${parsedYear}` : ''}`,
    );
    return await this.budgetService.getAllBudgetsByFinancesId(financeId, parsedYear, user.userId);
  }

  @Get('/closed')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Listar presupuestos cerrados del usuario autenticado' })
  @ApiOkResponse({ type: BudgetListResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Finances not found for user')
  async getClosed(@CurrentUser() user: JwtPayload) {
    this.logger.info(this.context, `Getting closed budgets for user ${user.userId}`);
    return this.budgetService.findClosed(user.userId);
  }

  @Get('/:budgetId/carry')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Saldo traído del presupuesto anterior y entregado al siguiente' })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiOkResponse({ description: '{ carriedIn, carriedOut }' })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async getCarry(
    @CurrentUser() user: JwtPayload,
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
  ) {
    return this.budgetService.getCarry(budgetId, user.userId);
  }

  @Get('/:budgetId')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Obtener un presupuesto por su ID' })
  @ApiParam({
    name: 'budgetId',
    type: String,
    description: 'UUID del presupuesto',
    example: 'a1d959d0-9260-4e62-adb5-8a615b95e819',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async getBudgetById(@CurrentUser() user: JwtPayload, @Param('budgetId') budgetId: string) {
    this.logger.info(this.context, `Getting budget by ID: ${budgetId}`);
    return await this.budgetService.getBudgetById(budgetId, user.userId);
  }

  @Patch('/:budgetId')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Actualizar nombre o límites de un presupuesto' })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async updateBudget(
    @CurrentUser() user: JwtPayload,
    @Param('budgetId') budgetId: string,
    @Body() dto: UpdateBudgetDto,
  ) {
    this.logger.info(this.context, `Updating budget ${budgetId}`);
    return await this.budgetService.updateBudget(budgetId, dto, user.userId);
  }

  @Delete('/:budgetId')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft delete de un presupuesto planificado sin movimientos (nulledAt)',
  })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiErrorResponse(
    HttpStatus.BAD_REQUEST,
    'El presupuesto tiene movimientos o ya fue activado: no se puede eliminar',
  )
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async deleteBudget(@CurrentUser() user: JwtPayload, @Param('budgetId') budgetId: string) {
    this.logger.info(this.context, `Soft deleting budget ${budgetId}`);
    await this.budgetService.deleteBudget(budgetId, user.userId);
  }

  @Delete('/:budgetId/buckets/:bucketId')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Eliminar un custom bucket de un presupuesto' })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiParam({ name: 'bucketId', type: String, description: 'ID del bucket a eliminar' })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(
    HttpStatus.BAD_REQUEST,
    'No puedes eliminar este bucket: tiene gastos asignados',
  )
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async deleteCustomBucket(
    @CurrentUser() user: JwtPayload,
    @Param('budgetId') budgetId: string,
    @Param('bucketId') bucketId: string,
  ) {
    this.logger.info(this.context, `Eliminando bucket ${bucketId} del presupuesto ${budgetId}`);
    return await this.budgetService.deleteCustomBucket(budgetId, bucketId, user.userId);
  }

  @Patch('/:budgetId/active')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Activar un presupuesto por su ID' })
  @ApiParam({
    name: 'budgetId',
    type: String,
    description: 'UUID del presupuesto a activar',
    example: 'a1d959d0-9260-4e62-adb5-8a615b95e819',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async active(@CurrentUser() user: JwtPayload, @Param('budgetId') budgetId: string) {
    this.logger.info(this.context, `Getting budget by ID: ${budgetId}`);
    return await this.budgetService.active(budgetId, user.userId);
  }

  @Patch('/:budgetId/close')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Cerrar un presupuesto por su ID' })
  @ApiParam({
    name: 'budgetId',
    type: String,
    description: 'UUID del presupuesto a cerrar',
    example: 'a1d959d0-9260-4e62-adb5-8a615b95e819',
  })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  async close(
    @CurrentUser() user: JwtPayload,
    @Param('budgetId') budgetId: string,
    @Body() dto: CloseBudgetDto,
  ) {
    this.logger.info(this.context, `Closing budget by ID: ${budgetId}`);
    return await this.budgetService.close(budgetId, dto, user.userId);
  }

  @Post('/:budgetId/transfer-balance')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Transferir saldo libre de un presupuesto cerrado a meta o presupuesto',
  })
  @ApiParam({
    name: 'budgetId',
    type: String,
    description: 'UUID del presupuesto cerrado origen',
    example: 'a1d959d0-9260-4e62-adb5-8a615b95e819',
  })
  @ApiOkResponse({ description: 'Transferencia realizada correctamente' })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Presupuesto no encontrado')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Solo se puede transferir desde presupuestos cerrados')
  async transferBalance(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: TransferBalanceDto,
  ) {
    this.logger.info(
      this.context,
      `Transferring balance from budget ${budgetId} for user ${user.userId}`,
    );
    await this.budgetService.transferBalance(budgetId, user.userId, dto);
    return { message: 'Transferencia realizada correctamente' };
  }

  @Patch('/:budgetId/set-default')
  @ApiBearerAuth('bearerAuth')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({
    summary: 'Establecer un presupuesto activo como predeterminado',
    description:
      'Solo puede haber un presupuesto predeterminado activo por usuario. El anterior pierde el flag automáticamente.',
  })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiOkResponse({ type: BudgetResponseDto })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Budget not found')
  @ApiErrorResponse(
    HttpStatus.BAD_REQUEST,
    'El presupuesto debe estar activo para ser predeterminado',
  )
  async setDefault(@CurrentUser() user: JwtPayload, @Param('budgetId') budgetId: string) {
    this.logger.info(this.context, `Estableciendo presupuesto ${budgetId} como predeterminado`);
    return await this.budgetService.setDefaultBudget(budgetId, user.userId);
  }
}
