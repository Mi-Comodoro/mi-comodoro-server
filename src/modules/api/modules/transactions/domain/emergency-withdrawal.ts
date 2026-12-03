/**
 * Un retiro del fondo de emergencia se guarda como un aporte negativo (transacción de ahorro con la meta y su
 * ahorro planificado completado, ambos con importe negativo): todos los saldos que suman aportes (la meta, la
 * base de los intereses y el disponible del presupuesto) lo reflejan sin tocar cada uno. Se reconoce por este
 * origen y por el signo.
 */
export const EMERGENCY_WITHDRAWAL_SOURCE = 'Retiro del fondo de emergencia';
