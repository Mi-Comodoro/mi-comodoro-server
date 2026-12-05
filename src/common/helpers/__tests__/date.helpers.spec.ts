import { parseDateOnly, transformDateOnly } from '../date.helpers';

describe('parseDateOnly', () => {
  it('builds a plain date at local midnight so the stored day is the one sent', () => {
    const date = parseDateOnly('2026-12-20');

    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(11);
    expect(date.getDate()).toBe(20);
    expect(date.getHours()).toBe(0);
  });

  it('keeps the meaning of a full timestamp', () => {
    const iso = '2026-12-20T15:30:00.000Z';

    expect(parseDateOnly(iso).toISOString()).toBe(iso);
  });
});

describe('transformDateOnly', () => {
  it('turns a plain date text into a local-midnight Date', () => {
    const result = transformDateOnly({ value: '2026-12-20' }) as Date;

    expect(result.getDate()).toBe(20);
    expect(result.getHours()).toBe(0);
  });

  it.each([null, undefined])('lets %p pass untouched', (value) => {
    expect(transformDateOnly({ value })).toBe(value);
  });

  it('lets an existing Date pass untouched', () => {
    const date = new Date();

    expect(transformDateOnly({ value: date })).toBe(date);
  });
});
