import { getSavingFulfillment, summarizeFulfillment } from '../saving-fulfillment';
import { PlannedSavingStatus } from '../savings-planned';

const octubre = { month: 'Octubre', year: 2026, status: 'CLOSED' };
const TZ = 'America/Bogota';

const done = (completedAt: string, amount = 100) => ({
  amount,
  status: PlannedSavingStatus.COMPLETED,
  completedAt: new Date(completedAt),
});
const pending = (amount = 100) => ({
  amount,
  status: PlannedSavingStatus.PENDING,
  completedAt: null,
});

describe('getSavingFulfillment', () => {
  it('aportado dentro del mes del presupuesto es «a tiempo»', () => {
    expect(getSavingFulfillment(done('2026-10-20T15:00:00Z'), octubre, TZ)).toBe('on_time');
  });

  it('el último día del mes en la zona del usuario cuenta como a tiempo', () => {
    // 31 oct 23:30 en Bogotá = 1 nov 04:30 UTC
    expect(getSavingFulfillment(done('2026-11-01T04:30:00Z'), octubre, TZ)).toBe('on_time');
  });

  it('aportado después de cerrar el mes es «tarde»', () => {
    expect(getSavingFulfillment(done('2026-11-12T15:00:00Z'), octubre, TZ)).toBe('late');
  });

  it('sin aportar es pendiente y en pausa es omitido', () => {
    expect(getSavingFulfillment(pending(), octubre, TZ)).toBe('pending');
    expect(
      getSavingFulfillment({ status: PlannedSavingStatus.SKIPPED, completedAt: null }, octubre, TZ),
    ).toBe('skipped');
  });
});

describe('summarizeFulfillment', () => {
  // Ingreso 5.000.000, ahorro 20 % = 1.000.000 en dos metas 60/40
  const now = new Date('2026-11-20T15:00:00Z');

  it('una a tiempo (600.000) y otra tarde (400.000): 60 % a tiempo', () => {
    const summary = summarizeFulfillment(
      [done('2026-10-15T15:00:00Z', 600000), done('2026-11-12T15:00:00Z', 400000)],
      octubre,
      TZ,
      now,
    );
    expect(summary).toEqual({
      separated: 1000000,
      onTime: 600000,
      late: 400000,
      pending: 0,
      percentOnTime: 60,
    });
  });

  it('un mes cerrado con un plan pendiente cuenta el pendiente como no aportado a tiempo', () => {
    const summary = summarizeFulfillment(
      [done('2026-10-15T15:00:00Z', 600000), pending(400000)],
      octubre,
      TZ,
      now,
    );
    expect(summary.pending).toBe(400000);
    expect(summary.percentOnTime).toBe(60);
  });

  it('mientras el mes sigue abierto, lo pendiente no baja el porcentaje', () => {
    const noviembre = { month: 'Noviembre', year: 2026, status: 'ACTIVE' };
    const summary = summarizeFulfillment(
      [done('2026-11-05T15:00:00Z', 600000), pending(400000)],
      noviembre,
      TZ,
      now,
    );
    expect(summary.percentOnTime).toBe(100);
  });

  it('sin nada que medir el porcentaje es null y lo omitido no cuenta como separado', () => {
    const noviembre = { month: 'Noviembre', year: 2026, status: 'ACTIVE' };
    const summary = summarizeFulfillment(
      [{ amount: 500, status: PlannedSavingStatus.SKIPPED, completedAt: null }, pending(400000)],
      noviembre,
      TZ,
      now,
    );
    expect(summary.separated).toBe(400000);
    expect(summary.percentOnTime).toBeNull();
  });
});
