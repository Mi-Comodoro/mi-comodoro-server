import { extractDay } from '../dates';

describe('extractDay', () => {
  it('reads the day of a plain date as sent, whatever the process time zone', () => {
    expect(extractDay('2026-12-05')).toEqual([5]);
    expect(extractDay('2026-12-31')).toEqual([31]);
  });

  it('reads the day of each date in a pair', () => {
    expect(extractDay(['2026-12-01', '2026-12-15'])).toEqual([1, 15]);
  });

  it('keeps the meaning of a full timestamp', () => {
    const iso = '2026-12-20T15:30:00.000Z';

    expect(extractDay(iso)).toEqual([new Date(iso).getDate()]);
  });

  it('falls back to today when there is no date', () => {
    expect(extractDay(null)).toEqual([new Date().getDate()]);
  });
});
