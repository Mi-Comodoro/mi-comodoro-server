import { assertSufficientBalance, getAvailable } from '../budget-balance';

const empty = { income: 0, expense: 0, savings: 0 };

describe('saldo arrastrado', () => {
  it('suma lo traído al Disponible y permite gastarlo sin ingresos del mes', () => {
    const totals = { ...empty, carriedIn: 300_000 };
    expect(getAvailable(totals)).toBe(300_000);
    expect(() => assertSufficientBalance(totals, 300_000)).not.toThrow();
  });

  it('el cerrado que lo entregó queda sin ese saldo', () => {
    expect(getAvailable({ ...empty, income: 300_000, carriedOut: 300_000 })).toBe(0);
  });
});
