import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ExpensesByCategoryQueryDto } from '../../../application/dto/expenses-by-category.dto';

const UUID = '2f6f3b8e-7d38-4c1a-9a53-0a3a1d2f4b11';
// Misma conversión implícita que el pipe global (los query llegan como texto)
const options = { enableImplicitConversion: true };

const errors = (query: Record<string, unknown>) =>
  validate(plainToInstance(ExpensesByCategoryQueryDto, query, options));

describe('ExpensesByCategoryQueryDto', () => {
  it('accepts only budgetId', async () => {
    expect(await errors({ budgetId: UUID })).toHaveLength(0);
  });

  it('accepts year and month sent as text', async () => {
    expect(await errors({ budgetId: UUID, year: '2026', month: '11' })).toHaveLength(0);
  });

  it('accepts a year without month', async () => {
    expect(await errors({ budgetId: UUID, year: '2026' })).toHaveLength(0);
  });

  it('requires budgetId to be a UUID', async () => {
    expect(await errors({})).not.toHaveLength(0);
    expect(await errors({ budgetId: 'abc' })).not.toHaveLength(0);
  });

  it('requires year when month is sent', async () => {
    expect(await errors({ budgetId: UUID, month: '3' })).not.toHaveLength(0);
  });

  it.each(['0', '13', '1.5'])('rejects month %p', async (month) => {
    expect(await errors({ budgetId: UUID, year: '2026', month })).not.toHaveLength(0);
  });

  it.each(['1999', '2101', 'abc'])('rejects year %p', async (year) => {
    expect(await errors({ budgetId: UUID, year })).not.toHaveLength(0);
  });
});
