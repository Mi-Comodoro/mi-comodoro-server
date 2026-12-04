import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Falta marcar alguna de las dos casillas del registro (o no vino en true).
 * Responde 400 con error: 'ConsentsRequired' (código estable para el frontend).
 */
export class ConsentsRequiredException extends HttpException {
  constructor(message: string) {
    super(message, HttpStatus.BAD_REQUEST);
  }
}

/**
 * La versión que vio la persona ya no es la vigente en el servidor.
 * Responde 400 con error: 'ConsentVersionOutdated': el frontend debe recargar los textos.
 */
export class ConsentVersionOutdatedException extends HttpException {
  constructor(message: string) {
    super(message, HttpStatus.BAD_REQUEST);
  }
}
