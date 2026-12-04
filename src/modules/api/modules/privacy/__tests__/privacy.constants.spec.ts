import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as Joi from 'joi';

import { DEFAULT_RETENTION_DAYS, getRetentionDays, MAX_RETENTION_DAYS } from '../privacy.constants';

describe('plazo de eliminación de cuenta', () => {
  it('por defecto es de 30 días y ese es el máximo', () => {
    expect(DEFAULT_RETENTION_DAYS).toBe(30);
    expect(MAX_RETENTION_DAYS).toBe(30);
    expect(getRetentionDays({})).toBe(30);
  });

  it('acepta de 1 a 30 días', () => {
    expect(getRetentionDays({ ACCOUNT_DELETION_RETENTION_DAYS: '1' })).toBe(1);
    expect(getRetentionDays({ ACCOUNT_DELETION_RETENTION_DAYS: '15' })).toBe(15);
    expect(getRetentionDays({ ACCOUNT_DELETION_RETENTION_DAYS: '30' })).toBe(30);
  });

  it('un valor mayor a 30 o inválido no alarga el plazo', () => {
    for (const value of ['31', '90', '365', '0', '-5', 'abc', '']) {
      expect(getRetentionDays({ ACCOUNT_DELETION_RETENTION_DAYS: value })).toBe(30);
    }
  });

  it('.env.example documenta el valor por defecto de 30', () => {
    const example = readFileSync(join(__dirname, '../../../../../../.env.example'), 'utf8');
    expect(example).toMatch(/^ACCOUNT_DELETION_RETENTION_DAYS=30\b/m);
  });
});

describe('validación de la configuración (AppConfigModule)', () => {
  // La misma regla que declara AppConfigModule: se comprueba que el módulo la contiene
  const source = readFileSync(
    join(__dirname, '../../../../../core/config/app/config.module.ts'),
    'utf8',
  );
  const schema = Joi.object({
    ACCOUNT_DELETION_RETENTION_DAYS: Joi.number().integer().min(1).max(30).default(30),
  });

  it('el módulo declara el tope de 30 días', () => {
    // Prettier puede partir la cadena en varias líneas: se compara sin espacios
    expect(source.replace(/\s+/g, '')).toContain(
      'ACCOUNT_DELETION_RETENTION_DAYS:Joi.number().integer().min(1).max(30).default(30)',
    );
  });

  it('rechaza más de 30 días y aplica 30 si no se define', () => {
    expect(schema.validate({ ACCOUNT_DELETION_RETENTION_DAYS: '31' }).error).toBeDefined();
    expect(schema.validate({ ACCOUNT_DELETION_RETENTION_DAYS: '90' }).error).toBeDefined();
    expect(schema.validate({ ACCOUNT_DELETION_RETENTION_DAYS: '30' }).error).toBeUndefined();
    expect(schema.validate({}).value.ACCOUNT_DELETION_RETENTION_DAYS).toBe(30);
  });
});
