import { getDebtBurdenStrategy } from '../debt-burden.strategy';
import { findUserDebtBurdenStrategy } from '../user-debt-burden.strategy';

describe('getDebtBurdenStrategy', () => {
  it('uses the Colombian strategy for CO, ignoring case and spaces', () => {
    expect(getDebtBurdenStrategy('CO').country).toBe('CO');
    expect(getDebtBurdenStrategy(' co ').country).toBe('CO');
  });

  it.each([undefined, null, '', 'MX', 'XX'])('falls back to the reference for %p', (country) => {
    expect(getDebtBurdenStrategy(country).country).toBe('DEFAULT');
  });

  describe('assess', () => {
    const strategy = getDebtBurdenStrategy('CO');
    const income = 3_000_000;

    it.each([
      // cuotas, puntos, etiqueta del indicador, etiqueta del pilar
      [0, 25, 'Excelente', 'Baja'],
      [450_000, 25, 'Excelente', 'Baja'], // 15 %
      [600_000, 20, 'Saludable', 'Manejable'], // 20 % exacto
      [870_000, 20, 'Saludable', 'Manejable'], // 29 %
      [900_000, 12, 'Atención', 'Moderada'], // 30 % exacto
      [1_170_000, 12, 'Atención', 'Moderada'], // 39 %
      [1_200_000, 5, 'Alto riesgo', 'Alta'], // 40 % exacto
      [1_500_000, 5, 'Alto riesgo', 'Alta'], // 50 % exacto
      [1_530_000, 0, 'Crítico', 'Crítica'], // 51 %
    ])('payments %p -> %p points (%s / %s)', (payments, score, ratioLabel, pillarLabel) => {
      const result = strategy.assess(payments, income);
      expect(result.score).toBe(score);
      expect(result.ratioLabel).toBe(ratioLabel);
      expect(result.pillarLabel).toBe(pillarLabel);
    });

    it('exposes the level that activates the recovery plan', () => {
      expect(strategy.assess(450_000, income).level).toBe('low');
      expect(strategy.assess(600_000, income).level).toBe('manageable');
      expect(strategy.assess(900_000, income).level).toBe('moderate');
      expect(strategy.assess(1_200_000, income).level).toBe('high');
      expect(strategy.assess(1_530_000, income).level).toBe('critical');
    });

    it('returns the ratio as a percentage with 2 decimals', () => {
      expect(strategy.assess(1_000_000, 3_000_000).ratio).toBe(33.33);
    });

    it('maps the tiers to the badges the dashboard already knows', () => {
      expect(strategy.assess(0, income).badge).toBe('success');
      expect(strategy.assess(600_000, income).badge).toBe('primary');
      expect(strategy.assess(900_000, income).badge).toBe('warning');
      expect(strategy.assess(1_200_000, income).badge).toBe('danger');
    });

    it('treats payments without registered income as critical', () => {
      const result = strategy.assess(500_000, 0);
      expect(result.ratio).toBe(200);
      expect(result.score).toBe(0);
    });

    it('does not depend on the currency: only on the ratio', () => {
      expect(strategy.assess(300, 1_000).score).toBe(strategy.assess(300_000, 1_000_000).score);
    });

    it('gives a long mortgage the same score as a short loan with the same payment', () => {
      // La carga mide la cuota, no el saldo: una hipoteca de 200 M con cuota baja no es crítica
      const mortgage = strategy.assess(1_200_000, 5_000_000);
      expect(mortgage.ratio).toBe(24);
      expect(mortgage.score).toBe(20);
    });
  });
});

describe('findUserDebtBurdenStrategy', () => {
  it('reads the country from the profile', async () => {
    const source = { query: jest.fn().mockResolvedValue([{ country: 'CO' }]) };
    const strategy = await findUserDebtBurdenStrategy(source as never, 'u1');
    expect(strategy.country).toBe('CO');
    expect(source.query).toHaveBeenCalledWith(expect.stringContaining('user_profile'), ['u1']);
  });

  it('falls back to the reference without a profile or country', async () => {
    const none = { query: jest.fn().mockResolvedValue([]) };
    expect((await findUserDebtBurdenStrategy(none as never, 'u1')).country).toBe('DEFAULT');
    const empty = { query: jest.fn().mockResolvedValue([{ country: null }]) };
    expect((await findUserDebtBurdenStrategy(empty as never, 'u1')).country).toBe('DEFAULT');
  });
});
