import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Response } from 'express';
import { QueryFailedError } from 'typeorm';

import { AccountDisabledException } from '@/common/exceptions/account-disabled.exception';

import { LoggerProviderService } from '../providers';

interface ErrorResponse {
  success: false;
  message: string;
  error: string;
  statusCode: number;
  /** Solo con error AccountDisabled: hasta cuándo se puede reactivar la cuenta */
  deletionScheduledAt?: Date | null;
}

/** Postgres: invalid_text_representation (p. ej. un id que no es un UUID) */
const PG_INVALID_TEXT = '22P02';

/** Errores del analizador de cuerpos (cuerpo demasiado grande, JSON inválido): traen su propio 4xx */
const bodyParserStatus = (exception: unknown): number | null => {
  const { status, statusCode, expose } = (exception ?? {}) as {
    status?: unknown;
    statusCode?: unknown;
    expose?: unknown;
  };
  const code = typeof status === 'number' ? status : statusCode;
  return expose === true && typeof code === 'number' && code >= 400 && code < 500 ? code : null;
};

const isInvalidInput = (exception: unknown): boolean =>
  exception instanceof QueryFailedError &&
  (exception.driverError as { code?: string } | undefined)?.code === PG_INVALID_TEXT;

@Catch()
@Injectable()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly context: string = GlobalHttpExceptionFilter.name;
  constructor(private readonly logger: LoggerProviderService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let status = 500;
    let message = 'Internal Server Error';
    let error = 'InternalServerError';

    // === HTTP EXCEPTIONS ===
    if (exception instanceof BadRequestException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = 'BadRequest';
    } else if (exception instanceof UnauthorizedException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = 'Unauthorized';
    } else if (exception instanceof ForbiddenException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = 'Forbidden';
    } else if (exception instanceof NotFoundException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = 'NotFound';
    } else if (exception instanceof ConflictException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = 'Conflict';
    } else if (exception instanceof InternalServerErrorException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = 'InternalServerError';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      message = this.extractMessage(exception);
      error = this.getExceptionName(exception);
    } else if (bodyParserStatus(exception) !== null) {
      status = bodyParserStatus(exception) as number;
      message =
        status === 413
          ? 'La petición supera el tamaño permitido.'
          : 'Petición con formato inválido.';
      error = status === 413 ? 'PayloadTooLarge' : 'BadRequest';
    } else if (isInvalidInput(exception)) {
      status = 400;
      message = 'Identificador o valor con formato inválido.';
      error = 'BadRequest';
      // Sin el mensaje de Postgres: incluye el valor que envió el cliente
      this.logger.warn(this.context, 'Petición con un valor que la base de datos rechaza (22P02)');
    } else {
      this.logger.error(
        this.context,
        `Unhandled exception: ${(exception as Error)?.message ?? String(exception)}`,
      );
    }

    const json: ErrorResponse = {
      success: false,
      message,
      error,
      statusCode: status,
    };
    if (exception instanceof AccountDisabledException) {
      json.deletionScheduledAt = exception.deletionScheduledAt;
    }

    response.status(status).json(json);
  }

  private extractMessage(exception: HttpException): string {
    const response = exception.getResponse();
    if (typeof response === 'string') return response;

    if (typeof response === 'object' && response !== null && 'message' in response) {
      const msg = response.message;
      if (Array.isArray(msg)) return msg.join(', ');
      if (typeof msg === 'string') return msg;
    }

    return exception.message;
  }

  private getExceptionName(exception: HttpException): string {
    return exception.constructor.name.replace('Exception', '');
  }
}
