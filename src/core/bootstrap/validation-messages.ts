import { BadRequestException, ValidationError } from '@nestjs/common';

/**
 * Traduce al español los mensajes por defecto de class-validator.
 *
 * Cada regla conoce el texto en inglés que genera class-validator y lo reescribe en español. Un mensaje que no
 * coincide con el patrón por defecto (porque el DTO definió el suyo) se deja intacto, así lo escrito a mano
 * nunca se pisa. Lo que no tiene traducción conocida también sale como llegó: nunca se pierde información.
 */
type Rule = { pattern: RegExp; text: (match: RegExpMatchArray) => string };

const field = (path: string) => `«${path}»`;

const RULES: Record<string, Rule> = {
  whitelistValidation: {
    pattern: /^property (.+) should not exist$/,
    text: (m) => `El campo ${field(m[1])} no está permitido.`,
  },
  isUuid: {
    pattern: /^(.+) must be a UUID$/,
    text: (m) => `${field(m[1])} debe ser un identificador (UUID) válido.`,
  },
  isBoolean: {
    pattern: /^(.+) must be a boolean value$/,
    text: (m) => `${field(m[1])} debe ser verdadero o falso.`,
  },
  isString: {
    pattern: /^(.+) must be a string$/,
    text: (m) => `${field(m[1])} debe ser un texto.`,
  },
  isNumber: {
    pattern: /^(.+) must be a number conforming to the specified constraints$/,
    text: (m) => `${field(m[1])} debe ser un número válido (revisa los decimales permitidos).`,
  },
  isInt: {
    pattern: /^(.+) must be an integer number$/,
    text: (m) => `${field(m[1])} debe ser un número entero.`,
  },
  isPositive: {
    pattern: /^(.+) must be a positive number$/,
    text: (m) => `${field(m[1])} debe ser un número mayor que cero.`,
  },
  min: {
    pattern: /^(.+) must not be less than (.+)$/,
    text: (m) => `${field(m[1])} no puede ser menor que ${m[2]}.`,
  },
  max: {
    pattern: /^(.+) must not be greater than (.+)$/,
    text: (m) => `${field(m[1])} no puede ser mayor que ${m[2]}.`,
  },
  minLength: {
    pattern: /^(.+) must be longer than or equal to (\d+) characters$/,
    text: (m) => `${field(m[1])} debe tener al menos ${m[2]} caracteres.`,
  },
  maxLength: {
    pattern: /^(.+) must be shorter than or equal to (\d+) characters$/,
    text: (m) => `${field(m[1])} no puede tener más de ${m[2]} caracteres.`,
  },
  isNotEmpty: {
    pattern: /^(.+) should not be empty$/,
    text: (m) => `${field(m[1])} no puede estar vacío.`,
  },
  isEnum: {
    pattern: /^(.+) must be one of the following values: (.+)$/,
    text: (m) => `${field(m[1])} debe ser uno de estos valores: ${m[2]}.`,
  },
  isIn: {
    pattern: /^(.+) must be one of the following values: (.+)$/,
    text: (m) => `${field(m[1])} debe ser uno de estos valores: ${m[2]}.`,
  },
  isDate: {
    pattern: /^(.+) must be a Date instance$/,
    text: (m) => `${field(m[1])} debe ser una fecha válida.`,
  },
  isDateString: {
    pattern: /^(.+) must be a valid ISO 8601 date string$/,
    text: (m) => `${field(m[1])} debe ser una fecha válida (formato AAAA-MM-DD).`,
  },
  isEmail: {
    pattern: /^(.+) must be an email$/,
    text: (m) => `${field(m[1])} debe ser un correo electrónico válido.`,
  },
  isArray: {
    pattern: /^(.+) must be an array$/,
    text: (m) => `${field(m[1])} debe ser una lista.`,
  },
  arrayMinSize: {
    pattern: /^(.+) must contain at least (\d+) elements$/,
    text: (m) => `${field(m[1])} debe tener al menos ${m[2]} elementos.`,
  },
  arrayMaxSize: {
    pattern: /^(.+) must contain no more than (\d+) elements$/,
    text: (m) => `${field(m[1])} no puede tener más de ${m[2]} elementos.`,
  },
};

export const translateConstraint = (constraint: string, message: string): string => {
  const rule = RULES[constraint];
  const match = rule ? message.match(rule.pattern) : null;
  return rule && match ? rule.text(match) : message;
};

/**
 * Aplana los errores (incluidos los anidados) en la lista de mensajes, ya traducidos. Como el pipe por defecto,
 * los hijos llevan por delante la ruta del padre (`incomes.0.amount`).
 */
export const buildValidationMessages = (errors: ValidationError[], parentPath = ''): string[] =>
  errors.flatMap((error) => [
    ...Object.entries(error.constraints ?? {}).map(([constraint, message]) =>
      translateConstraint(constraint, parentPath ? `${parentPath}.${message}` : message),
    ),
    ...buildValidationMessages(
      error.children ?? [],
      parentPath ? `${parentPath}.${error.property}` : error.property,
    ),
  ]);

/** Misma forma de respuesta que el pipe por defecto (400, `message` como lista), con los textos en español. */
export const validationExceptionFactory = (errors: ValidationError[]) =>
  new BadRequestException(buildValidationMessages(errors));
