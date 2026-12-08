import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { translateConstraint, validationExceptionFactory } from '../validation-messages';

enum Kind {
  A = 'a',
  B = 'b',
}

class ChildDto {
  @IsString()
  name: string;
}

class SampleDto {
  @IsUUID()
  id: string;

  @IsBoolean()
  paused: boolean;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @IsString()
  @MinLength(10)
  @MaxLength(20)
  reason: string;

  @IsNotEmpty()
  title: string;

  @IsEnum(Kind)
  kind: Kind;

  @IsEmail()
  email: string;

  @Matches(/^\d+$/, { message: 'El código solo lleva dígitos.' })
  code: string;

  @ValidateNested()
  @Type(() => ChildDto)
  child: ChildDto;
}

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: validationExceptionFactory,
});
const metadata: ArgumentMetadata = { type: 'body', metatype: SampleDto };

const messagesFor = async (body: object): Promise<string[]> => {
  try {
    await pipe.transform(body, metadata);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as { message: string[] };
    return response.message;
  }
  throw new Error('la validación debía fallar');
};

describe('validation messages', () => {
  it('translates the default messages and answers with a 400 list', async () => {
    const messages = await messagesFor({
      id: 'x',
      paused: 'si',
      amount: -1,
      reason: 'corto',
      title: '',
      kind: 'z',
      email: 'no',
      code: 'abc',
      child: { name: 5 },
      extra: 1,
    });

    expect(messages).toEqual(
      expect.arrayContaining([
        'El campo «extra» no está permitido.',
        '«id» debe ser un identificador (UUID) válido.',
        '«amount» debe ser un número mayor que cero.',
        '«reason» debe tener al menos 10 caracteres.',
        '«title» no puede estar vacío.',
        '«kind» debe ser uno de estos valores: a, b.',
        '«email» debe ser un correo electrónico válido.',
        '«child.name» debe ser un texto.',
      ]),
    );
  });

  it('keeps a message the DTO wrote by hand', async () => {
    expect(await messagesFor({ code: 'abc' })).toContain('El código solo lleva dígitos.');
  });

  it('leaves no English default behind for the covered rules', async () => {
    const messages = await messagesFor({ id: 'x', amount: 'a', reason: 1, paused: 'x' });

    expect(messages.join(' ')).not.toMatch(/\bmust\b|should not|conforming/);
  });

  it('leaves unknown rules untouched instead of losing the information', () => {
    expect(translateConstraint('isSomethingNew', 'x must be unusual')).toBe('x must be unusual');
  });

  it('does not rewrite a custom message that reuses a known rule name', () => {
    expect(translateConstraint('isString', 'Escribe tu nombre')).toBe('Escribe tu nombre');
  });
});
