import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { EmergencyWithdrawalDto } from '../emergency-withdrawal.dto';
import { SavingsPauseDto } from '../savings-pause.dto';

const UUID = '2f6f3b8e-7d38-4c1a-9a53-0a3a1d2f4b11';
// Misma conversión implícita que el pipe global
const options = { enableImplicitConversion: true };

const pauseErrors = async (paused: unknown) =>
  validate(plainToInstance(SavingsPauseDto, { budgetId: UUID, paused }, options));

const withdrawal = (overrides: object) =>
  plainToInstance(
    EmergencyWithdrawalDto,
    { budgetId: UUID, goalId: UUID, amount: 1000, reason: 'Motivo válido real', ...overrides },
    options,
  );

describe('SavingsPauseDto', () => {
  it.each([true, false])('accepts the boolean %p', async (paused) => {
    expect(await pauseErrors(paused)).toHaveLength(0);
  });

  it.each(['false', 'true', 1, 0, null])('rejects %p', async (paused) => {
    expect(await pauseErrors(paused)).not.toHaveLength(0);
  });

  it('keeps false as false', () => {
    expect(plainToInstance(SavingsPauseDto, { paused: false }, options).paused).toBe(false);
  });
});

describe('EmergencyWithdrawalDto', () => {
  it('accepts 10 real characters', async () => {
    expect(await validate(withdrawal({ reason: 'abcdefghij' }))).toHaveLength(0);
  });

  it('rejects 10 spaces', async () => {
    expect(await validate(withdrawal({ reason: ' '.repeat(10) }))).not.toHaveLength(0);
  });

  it('rejects 9 real characters surrounded by spaces', async () => {
    expect(await validate(withdrawal({ reason: '  abcdefghi  ' }))).not.toHaveLength(0);
  });

  it('trims the accepted reason', async () => {
    const dto = withdrawal({ reason: '  abcdefghij  ' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.reason).toBe('abcdefghij');
  });

  it('rejects a numeric reason and a text amount', async () => {
    expect(await validate(withdrawal({ reason: 1234567890 }))).not.toHaveLength(0);
    expect(await validate(withdrawal({ amount: '1000' }))).not.toHaveLength(0);
  });
});
