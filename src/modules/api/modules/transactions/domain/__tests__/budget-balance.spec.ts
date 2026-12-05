import { assertSufficientBalance, getAvailable } from '../budget-balance';

describe('Disponible con ahorro separado', () => {
  it('Disponible = ingresos − gastos − ahorro aportado − ahorro separado', () => {
    expect(
      getAvailable({ income: 5_000_000, expense: 3_000_000, savings: 600_000, reserved: 400_000 }),
    ).toBe(1_000_000);
  });

  it('sin ahorro separado (reserved ausente) se comporta como antes', () => {
    expect(getAvailable({ income: 1000, expense: 200, savings: 100 })).toBe(700);
  });

  it('un gasto que cabe en el Disponible pasa', () => {
    expect(() =>
      assertSufficientBalance(
        { income: 5_000_000, expense: 3_000_000, savings: 600_000, reserved: 400_000 },
        1_000_000,
      ),
    ).not.toThrow();
  });

  it('un gasto que solo cabría con el ahorro separado dice por qué no alcanza', () => {
    expect(() =>
      assertSufficientBalance(
        { income: 5_000_000, expense: 3_000_000, savings: 600_000, reserved: 400_000 },
        1_200_000,
      ),
    ).toThrow(/No alcanza tu Disponible: \$400\.000,00 están separados para tu ahorro\./);
  });

  it('un gasto que no cabe ni sin el ahorro separado da saldo insuficiente', () => {
    expect(() =>
      assertSufficientBalance(
        { income: 5_000_000, expense: 3_000_000, savings: 600_000, reserved: 400_000 },
        2_000_000,
      ),
    ).toThrow(/Saldo insuficiente: tu saldo disponible es \$1\.000\.000,00\./);
  });

  it('el aporte que cubre el plan pendiente no necesita Disponible', () => {
    expect(() =>
      assertSufficientBalance({ income: 1000, expense: 700, savings: 0, reserved: 300 }, 300, 300),
    ).not.toThrow();
  });

  it('solo el exceso sobre el plan pendiente debe caber en el Disponible', () => {
    const totals = { income: 1000, expense: 700, savings: 0, reserved: 300 };
    expect(() => assertSufficientBalance(totals, 400, 300)).toThrow(/No alcanza tu Disponible/);
    expect(() => assertSufficientBalance({ ...totals, expense: 600 }, 400, 300)).not.toThrow();
  });

  it('sin ingresos recibidos no se puede gastar ni aportar', () => {
    expect(() =>
      assertSufficientBalance({ income: 0, expense: 0, savings: 0, reserved: 0 }, 1),
    ).toThrow('Aún no has registrado ingresos en este presupuesto.');
  });
});
