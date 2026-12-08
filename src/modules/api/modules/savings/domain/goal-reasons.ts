/**
 * Motivos de ahorro que ofrece la aplicación. El valor guardado es la clave del icono con el que el
 * dashboard dibuja la meta: una clave desconocida deja la meta sin icono, así que la API solo acepta estas.
 * Si se añade un motivo, hay que añadirlo aquí y en la lista de motivos del dashboard.
 */
export const GOAL_REASONS = [
  'emergency',
  'elderly',
  'home',
  'school',
  'flight',
  'medical_services',
  'payments',
  'trending_up',
  'directions_car',
  'shopping_cart',
] as const;

export type GoalReason = (typeof GOAL_REASONS)[number];

/** El motivo del fondo de emergencia, el único del que se puede retirar en el plan de recuperación */
export const EMERGENCY_GOAL_REASON: GoalReason = 'emergency';

/** Mensaje de validación (en español) cuando el motivo de una meta no es válido; lista las claves permitidas */
export const GOAL_REASON_INVALID_MESSAGE = `El motivo de la meta no es válido. Los motivos permitidos son: ${GOAL_REASONS.join(', ')}`;
