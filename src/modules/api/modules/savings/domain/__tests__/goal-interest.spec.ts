import { calculateInterest, resolveDueInterestPeriod } from '../goal-interest';

const round2 = (value: number) => Math.round(value * 100) / 100;
const day = (iso: string) => new Date(`${iso}T00:00:00`);
const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

describe('resolveDueInterestPeriod', () => {
  describe('daily', () => {
    it('abona por días exactos desde el último abono', () => {
      const due = resolveDueInterestPeriod('daily', day('2026-06-01'), day('2026-07-01'));
      expect(due?.yearFraction).toBeCloseTo(30 / 365, 10);
      expect(iso(due!.accruedThrough)).toBe('2026-07-01');
    });

    it('no toca si ya se abonó hoy', () => {
      expect(resolveDueInterestPeriod('daily', day('2026-07-01'), day('2026-07-01'))).toBeNull();
    });

    it('acepta la fecha como cadena de la columna date', () => {
      const due = resolveDueInterestPeriod('daily', '2026-06-30', day('2026-07-01'));
      expect(due?.yearFraction).toBeCloseTo(1 / 365, 10);
    });
  });

  describe('monthly', () => {
    it('no toca antes de completar el mes', () => {
      expect(resolveDueInterestPeriod('monthly', day('2026-06-01'), day('2026-06-30'))).toBeNull();
    });

    it('toca al completar el mes, sea de 30 o de 31 días, con la misma fracción', () => {
      const june = resolveDueInterestPeriod('monthly', day('2026-06-01'), day('2026-07-01'));
      const july = resolveDueInterestPeriod('monthly', day('2026-07-01'), day('2026-08-01'));
      expect(june?.yearFraction).toBeCloseTo(1 / 12, 10);
      expect(july?.yearFraction).toBeCloseTo(1 / 12, 10);
      expect(iso(june!.accruedThrough)).toBe('2026-07-01');
      expect(iso(july!.accruedThrough)).toBe('2026-08-01');
    });

    it('conserva el día de abono y cierra en el último día de un mes corto', () => {
      const due = resolveDueInterestPeriod('monthly', day('2026-01-31'), day('2026-02-28'));
      expect(due?.yearFraction).toBeCloseTo(1 / 12, 10);
      expect(iso(due!.accruedThrough)).toBe('2026-02-28');
    });

    it('si pasaron varios meses abona todos los completos y deja el resto', () => {
      const due = resolveDueInterestPeriod('monthly', day('2026-01-10'), day('2026-04-15'));
      expect(due?.yearFraction).toBeCloseTo(3 / 12, 10);
      expect(iso(due!.accruedThrough)).toBe('2026-04-10');
    });
  });

  describe('annually', () => {
    it('solo toca al completar el año', () => {
      expect(resolveDueInterestPeriod('annually', day('2025-07-02'), day('2026-07-01'))).toBeNull();
      const due = resolveDueInterestPeriod('annually', day('2025-07-01'), day('2026-07-01'));
      expect(due?.yearFraction).toBe(1);
      expect(iso(due!.accruedThrough)).toBe('2026-07-01');
    });
  });
});

describe('calculateInterest (saldo 1.000.000)', () => {
  it('10 % E.A. diario durante 30 días ≈ 7.865', () => {
    const due = resolveDueInterestPeriod('daily', day('2026-06-01'), day('2026-07-01'))!;
    const amount = calculateInterest(1_000_000, 10, due.yearFraction, Math.round);
    expect(Math.abs(amount - 7865)).toBeLessThanOrEqual(1);
  });

  it('12 % E.A. mensual durante un mes ≈ 9.489, en meses de 30 y de 31 días', () => {
    const june = resolveDueInterestPeriod('monthly', day('2026-06-01'), day('2026-07-01'))!;
    const july = resolveDueInterestPeriod('monthly', day('2026-07-01'), day('2026-08-01'))!;
    expect(calculateInterest(1_000_000, 12, june.yearFraction, Math.round)).toBe(9489);
    expect(calculateInterest(1_000_000, 12, july.yearFraction, Math.round)).toBe(9489);
  });

  it('una cuenta sin rendimiento (0 %) da 0', () => {
    expect(calculateInterest(1_000_000, 0, 30 / 365, round2)).toBe(0);
  });

  it('el rendimiento diario día a día compone igual que un solo tramo de 30 días', () => {
    let balance = 1_000_000;
    for (let index = 0; index < 30; index += 1) {
      balance += calculateInterest(balance, 10, 1 / 365, (value) => value);
    }
    expect(balance - 1_000_000).toBeCloseTo(7864.5, 0);
  });

  it('con 1 año completo anual rinde exactamente la tasa E.A.', () => {
    expect(calculateInterest(1_000_000, 12, 1, Math.round)).toBe(120_000);
  });
});
