/**
 * Carga de deuda: qué parte del ingreso mensual se va en cuotas de deuda.
 *
 * Mide capacidad de pago, no apalancamiento: depende de la tasa y del plazo de cada crédito, así que
 * un mismo saldo no pesa igual en un país con tasas altas que en uno con tasas bajas. La razón no tiene
 * unidades: no cambia con la moneda. Lo que cambia entre países es el criterio de cada regulador o
 * prestamista, y por eso la estrategia se elige por el país del perfil (ISO-2) y no por la moneda.
 *
 * Para añadir un país: crear sus límites con una fuente verificada (anotarla junto a los límites),
 * registrarlo en `STRATEGIES` y añadir su prueba. Un país sin estrategia usa la de referencia.
 */

export type DebtBurdenBadge = 'success' | 'primary' | 'warning' | 'danger';

/** Nivel de la carga, de menor a mayor. «high» y «critical» son los que activan el plan de recuperación */
export type DebtBurdenLevel = 'low' | 'manageable' | 'moderate' | 'high' | 'critical';

export interface DebtBurdenAssessment {
  /** Cuotas mensuales sobre ingreso mensual, en % y con 2 decimales */
  ratio: number;
  /** Puntos del pilar, de 0 a 25 */
  score: number;
  badge: DebtBurdenBadge;
  level: DebtBurdenLevel;
  /** Etiqueta del indicador: Excelente, Saludable, Atención, Alto riesgo o Crítico */
  ratioLabel: string;
  /** Etiqueta del pilar: Baja, Manejable, Moderada, Alta o Crítica */
  pillarLabel: string;
}

export interface DebtBurdenStrategy {
  /** ISO-2 del país, o DEFAULT para la referencia general */
  readonly country: string;
  assess(monthlyPayments: number, monthlyIncome: number): DebtBurdenAssessment;
}

/** Fronteras entre tramos, en % de cuotas sobre ingreso mensual */
export interface DebtBurdenLimits {
  /** Por debajo: carga baja */
  low: number;
  /** Por debajo: manejable */
  manageable: number;
  /** Por debajo: moderada. Desde aquí se considera riesgosa */
  moderate: number;
  /** Hasta aquí: alta. Por encima: crítica */
  high: number;
}

/**
 * Límites de referencia: 30 % y 40 % son los niveles que el FMI cita como «riesgoso» y «vulnerable» para la carga
 * financiera de los hogares (así los recoge el Banco de la República) y los que usan los bancos colombianos para
 * clasificar la relación cuotas/ingresos: de 30 a 40 % moderado, más de 40 % riesgoso. El 20 % y el 50 % son
 * subdivisiones propias de Mi Comodoro, sin fuente: orientan, no son una norma.
 */
const REFERENCE_LIMITS: DebtBurdenLimits = { low: 20, manageable: 30, moderate: 40, high: 50 };

const round2 = (value: number) => Math.round(value * 100) / 100;

export class TieredDebtBurdenStrategy implements DebtBurdenStrategy {
  constructor(
    readonly country: string,
    private readonly limits: DebtBurdenLimits,
  ) {}

  assess(monthlyPayments: number, monthlyIncome: number): DebtBurdenAssessment {
    // Cuotas sin ingreso registrado: la carga no se puede acotar y se trata como crítica
    const ratio = monthlyIncome > 0 ? round2((monthlyPayments / monthlyIncome) * 100) : 200;
    const { low, manageable, moderate, high } = this.limits;

    if (ratio < low) {
      return {
        ratio,
        score: 25,
        badge: 'success',
        level: 'low',
        ratioLabel: 'Excelente',
        pillarLabel: 'Baja',
      };
    }
    if (ratio < manageable) {
      return {
        ratio,
        score: 20,
        badge: 'primary',
        level: 'manageable',
        ratioLabel: 'Saludable',
        pillarLabel: 'Manejable',
      };
    }
    if (ratio < moderate) {
      return {
        ratio,
        score: 12,
        badge: 'warning',
        level: 'moderate',
        ratioLabel: 'Atención',
        pillarLabel: 'Moderada',
      };
    }
    if (ratio <= high) {
      return {
        ratio,
        score: 5,
        badge: 'danger',
        level: 'high',
        ratioLabel: 'Alto riesgo',
        pillarLabel: 'Alta',
      };
    }
    return {
      ratio,
      score: 0,
      badge: 'danger',
      level: 'critical',
      ratioLabel: 'Crítico',
      pillarLabel: 'Crítica',
    };
  }
}

const REFERENCE_STRATEGY = new TieredDebtBurdenStrategy('DEFAULT', REFERENCE_LIMITS);

/**
 * Países con estrategia propia. Hoy Colombia usa los límites de referencia; vive aparte para que pueda
 * divergir cuando haya una fuente local distinta.
 */
const STRATEGIES: Record<string, DebtBurdenStrategy> = {
  CO: new TieredDebtBurdenStrategy('CO', REFERENCE_LIMITS),
};

export const getDebtBurdenStrategy = (country?: string | null): DebtBurdenStrategy =>
  STRATEGIES[country?.trim().toUpperCase() ?? ''] ?? REFERENCE_STRATEGY;
