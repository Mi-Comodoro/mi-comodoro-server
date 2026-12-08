import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '@/common/decorators/current-user.request';
import { AdminGuard } from '@/common/guards/admin.guard';
import { JwtPayload } from '@/core/config/security/jwt/jwt.payload';
import { SystemConfigEntity } from '@/core/modules/system-config/system-config.entity';
import { SystemConfigService } from '@/core/modules/system-config/system-config.service';
import {
  isProtectedConfigKey,
  parseConfigValue,
} from '@/core/modules/system-config/system-config.types';
import { LoggerProviderService } from '@/core/providers';

import { AuditLogService } from '../../application/audit-log.service';
import { AuditedByService } from '../decorators/audit.decorator';
import {
  CreateSystemConfigDto,
  SystemConfigHistoryPageDto,
  SystemConfigHistoryQueryDto,
  SystemConfigItemDto,
  UpdateSystemConfigDto,
} from '../dto/system-config.dto';

const toItem = (config: SystemConfigEntity): SystemConfigItemDto => ({
  key: config.key,
  value: config.value,
  type: config.type,
  typedValue: parseConfigValue(config.type, config.value),
  protected: isProtectedConfigKey(config.key),
  description: config.description,
  updatedAt: config.updatedAt,
  updatedBy: config.updatedBy,
});

@ApiTags('admin')
@ApiBearerAuth('bearerAuth')
@UseGuards(AuthGuard('jwt'), AdminGuard)
@Controller('admin/config')
export class AdminConfigController {
  private readonly context = AdminConfigController.name;

  constructor(
    private readonly logger: LoggerProviderService,
    private readonly systemConfigService: SystemConfigService,
    private readonly auditLogService: AuditLogService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Listar todas las variables de configuración del sistema' })
  @ApiOkResponse({ description: 'Lista de variables', type: [SystemConfigItemDto] })
  @ApiForbiddenResponse({ description: 'Requiere rol ADMIN o SUPER_ADMIN' })
  async findAll() {
    this.logger.info(this.context, 'Listando configuración del sistema');
    return (await this.systemConfigService.findAll()).map(toItem);
  }

  @Post()
  @AuditedByService()
  @ApiOperation({ summary: 'Crear una variable de configuración con su tipo' })
  @ApiCreatedResponse({ description: 'Variable creada', type: SystemConfigItemDto })
  @ApiBadRequestResponse({
    description: 'Clave con formato inválido o valor que no cumple el tipo',
  })
  @ApiConflictResponse({ description: 'Ya existe una variable con esa clave' })
  @ApiForbiddenResponse({ description: 'Requiere rol ADMIN o SUPER_ADMIN' })
  async create(
    @Body() dto: CreateSystemConfigDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
  ) {
    this.logger.info(this.context, `Creando config ${dto.key} por ${user.userId}`);
    const created = await this.systemConfigService.create(dto, user.userId);
    await this.auditLogService.log({
      adminId: user.userId,
      adminHandle: user.email,
      action: 'CONFIG_CREATED',
      targetId: created.key,
      targetType: 'config',
      before: null,
      after: { value: created.value, type: created.type },
      ip,
    });
    return toItem(created);
  }

  @Get(':key/history')
  @ApiOperation({ summary: 'Historial paginado de cambios de una variable (más reciente primero)' })
  @ApiParam({ name: 'key', type: String, description: 'Clave de la variable' })
  @ApiOkResponse({ description: 'Cambios de la variable', type: SystemConfigHistoryPageDto })
  @ApiNotFoundResponse({ description: 'La variable no existe ni tiene historial' })
  @ApiForbiddenResponse({ description: 'Requiere rol ADMIN o SUPER_ADMIN' })
  async history(@Param('key') key: string, @Query() query: SystemConfigHistoryQueryDto) {
    return this.systemConfigService.getHistory(key, query.page, query.limit);
  }

  @Patch(':key')
  @AuditedByService()
  @ApiOperation({ summary: 'Actualizar el valor de una variable de configuración' })
  @ApiParam({ name: 'key', type: String, description: 'Clave de la variable' })
  @ApiOkResponse({ description: 'Variable actualizada', type: SystemConfigItemDto })
  @ApiBadRequestResponse({ description: 'El valor no cumple el tipo de la variable' })
  @ApiNotFoundResponse({ description: 'La variable no existe' })
  @ApiConflictResponse({ description: 'Intento de cambiar el tipo de una variable del sistema' })
  @ApiForbiddenResponse({ description: 'Requiere rol ADMIN o SUPER_ADMIN' })
  async update(
    @Param('key') key: string,
    @Body() dto: UpdateSystemConfigDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
  ) {
    this.logger.info(this.context, `Actualizando config ${key} por ${user.userId}`);
    const { before, after } = await this.systemConfigService.update(key, dto, user.userId);
    await this.auditLogService.log({
      adminId: user.userId,
      adminHandle: user.email,
      action: 'CONFIG_UPDATED',
      targetId: key,
      targetType: 'config',
      before: { value: before?.value },
      after: { value: after?.value },
      ip,
    });
    return after ? toItem(after) : null;
  }

  @Delete(':key')
  @AuditedByService()
  @ApiOperation({ summary: 'Borrar una variable creada por un administrador' })
  @ApiParam({ name: 'key', type: String, description: 'Clave de la variable' })
  @ApiOkResponse({ description: 'Variable borrada (su historial se conserva)' })
  @ApiNotFoundResponse({ description: 'La variable no existe' })
  @ApiConflictResponse({ description: 'Variable del sistema: no se puede borrar' })
  @ApiForbiddenResponse({ description: 'Requiere rol ADMIN o SUPER_ADMIN' })
  async remove(@Param('key') key: string, @CurrentUser() user: JwtPayload, @Ip() ip: string) {
    this.logger.info(this.context, `Borrando config ${key} por ${user.userId}`);
    const removed = await this.systemConfigService.remove(key, user.userId);
    await this.auditLogService.log({
      adminId: user.userId,
      adminHandle: user.email,
      action: 'CONFIG_DELETED',
      targetId: key,
      targetType: 'config',
      before: { value: removed.value, type: removed.type },
      after: null,
      ip,
    });
    return { key };
  }
}
