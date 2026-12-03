import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { GOAL_REASONS } from '../../../domain/goal-reasons';
import { SavingsGoalsCreateDto } from '../savings-goals.dto';
import { UpdateGoalDto } from '../update-goal.dto';

const createDto = (reason: unknown) =>
  plainToInstance(SavingsGoalsCreateDto, {
    name: 'Mi meta',
    reason,
    isActive: true,
    accountId: '2f6f3b8e-7d38-4c1a-9a53-0a3a1d2f4b11',
  });

const reasonErrors = async (dto: object) =>
  (await validate(dto)).filter((error) => error.property === 'reason');

describe('goal reason validation', () => {
  describe('create', () => {
    it.each(GOAL_REASONS)('accepts the reason %s', async (reason) => {
      expect(await reasonErrors(createDto(reason))).toHaveLength(0);
    });

    it.each(['Vivienda (Compra/Reforma)', 'otro', 'HOME', '', ' home'])(
      'rejects the reason %p and says which are valid',
      async (reason) => {
        const [error] = await reasonErrors(createDto(reason));
        expect(error).toBeDefined();
        expect(Object.values(error.constraints ?? {}).join(' ')).toContain('home');
      },
    );

    it('rejects a missing reason', async () => {
      expect(await reasonErrors(createDto(undefined))).not.toHaveLength(0);
    });
  });

  describe('target date', () => {
    it('keeps the day sent in any timezone', () => {
      const dto = plainToInstance(SavingsGoalsCreateDto, { targetDate: '2099-12-20' });
      const date = dto.targetDate as Date;

      expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2099, 11, 20]);
    });

    it('keeps the day sent on update and allows null', () => {
      const dto = plainToInstance(UpdateGoalDto, { targetDate: '2099-12-20' });
      expect((dto.targetDate as Date).getDate()).toBe(20);
      expect(plainToInstance(UpdateGoalDto, { targetDate: null }).targetDate).toBeNull();
    });
  });

  describe('update', () => {
    it('accepts a valid reason', async () => {
      expect(await reasonErrors(plainToInstance(UpdateGoalDto, { reason: 'school' }))).toHaveLength(
        0,
      );
    });

    it('does not require the reason', async () => {
      expect(
        await reasonErrors(plainToInstance(UpdateGoalDto, { name: 'Otro nombre' })),
      ).toHaveLength(0);
    });

    it('rejects an unknown reason', async () => {
      expect(
        await reasonErrors(plainToInstance(UpdateGoalDto, { reason: 'cualquier cosa' })),
      ).not.toHaveLength(0);
    });
  });
});
