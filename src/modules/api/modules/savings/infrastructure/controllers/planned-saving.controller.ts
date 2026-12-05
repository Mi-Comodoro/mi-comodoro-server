import { Body, Controller, Get, HttpStatus, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { ApiErrorResponse } from '@/common/decorators/api-error.response';
import { CurrentUser } from '@/common/decorators/current-user.request';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';

import { PlannedSavingService } from '../../application/services/planned-saving.service';
import { AssignGoalDto } from '../dto/assign-goal.dto';
import { CreatePlannedSavingDto } from '../dto/create-planned-saving.dto';

@ApiTags('planned-savings')
@ApiBearerAuth('bearerAuth')
@UseGuards(AuthGuard('jwt'))
@Controller('planned-savings')
export class PlannedSavingController {
  constructor(private readonly plannedSavingService: PlannedSavingService) {}

  @Post('/')
  @ApiOperation({ summary: 'Crear ahorro planificado manualmente vinculado a un ingreso' })
  @ApiBody({ type: CreatePlannedSavingDto })
  @ApiCreatedResponse({ description: 'Ahorro planificado creado exitosamente' })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'No autorizado')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Meta, presupuesto o ingreso no encontrado')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'Datos inválidos o presupuesto inactivo')
  async create(@CurrentUser() user: JwtPayload, @Body() dto: CreatePlannedSavingDto) {
    return await this.plannedSavingService.create(user.userId, dto);
  }

  @Get('budget/:budgetId')
  @ApiOperation({ summary: 'Listar ahorros planificados por presupuesto' })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiOkResponse({ description: 'Lista de ahorros planificados' })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'No autorizado')
  async findByBudget(@CurrentUser() user: JwtPayload, @Param('budgetId') budgetId: string) {
    return this.plannedSavingService.findByBudget(budgetId, user.userId);
  }

  @Get('budget/:budgetId/fulfillment')
  @ApiOperation({
    summary: 'Cumplimiento del ahorro separado: a tiempo, cumplido tarde o pendiente, y % a tiempo',
  })
  @ApiParam({ name: 'budgetId', type: String, description: 'UUID del presupuesto' })
  @ApiOkResponse({ description: 'Resumen y estado de cada ahorro planificado' })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'No autorizado')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Presupuesto no encontrado')
  async fulfillment(@CurrentUser() user: JwtPayload, @Param('budgetId') budgetId: string) {
    return this.plannedSavingService.getFulfillment(budgetId, user.userId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Marcar ahorro planificado como completado' })
  @ApiParam({ name: 'id', type: String, description: 'UUID del ahorro planificado' })
  @ApiOkResponse({ description: 'Ahorro marcado como completado' })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'No autorizado')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Ahorro planificado no encontrado')
  async savingDone(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return await this.plannedSavingService.markAsDone(id, user.userId);
  }

  @Patch(':id/late-contribution')
  @ApiOperation({
    summary:
      'Aporte tardío: completa el ahorro separado de un presupuesto cerrado, registrado en el presupuesto activo',
  })
  @ApiParam({
    name: 'id',
    type: String,
    description: 'UUID del ahorro planificado de un presupuesto cerrado',
  })
  @ApiOkResponse({
    description: 'Aporte registrado en el presupuesto activo; el plan queda completado',
  })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'No autorizado')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Ahorro planificado no encontrado')
  @ApiErrorResponse(
    HttpStatus.BAD_REQUEST,
    'El plan ya está completo, el mes sigue abierto o no hay presupuesto activo',
  )
  async lateContribution(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return await this.plannedSavingService.contributeLate(id, user.userId);
  }

  @Patch(':id/goal')
  @ApiOperation({ summary: 'Asignar una meta de ahorro a un ahorro planificado sin meta' })
  @ApiParam({ name: 'id', type: String, description: 'UUID del ahorro planificado' })
  @ApiBody({ type: AssignGoalDto })
  @ApiOkResponse({ description: 'Meta asignada exitosamente' })
  @ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'No autorizado')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'Ahorro planificado o meta no encontrada')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'El ahorro no está pendiente o la meta no tiene cuenta')
  async assignGoal(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AssignGoalDto,
  ) {
    return await this.plannedSavingService.assignGoal(id, dto.savingGoalId, user.userId);
  }
}
