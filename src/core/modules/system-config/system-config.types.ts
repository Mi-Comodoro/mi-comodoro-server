export const SYSTEM_CONFIG_TYPES = ['string', 'number', 'boolean', 'json'] as const;
export type SystemConfigType = (typeof SYSTEM_CONFIG_TYPES)[number];
export type SystemConfigTypedValue = string | number | boolean | object | null;

/** Formato de una clave nueva: minúsculas, dígitos, guion bajo, punto y guion; de 3 a 64 caracteres. */
export const CONFIG_KEY_REGEX = /^[a-z0-9_.-]{3,64}$/;

export const MAX_CONFIG_VALUE_LENGTH = 4000;

/**
 * Claves que el código lee con SystemConfigService (auth, presupuestos y beta). No se pueden borrar ni
 * cambiar de tipo: quitarlas o cambiarles el tipo haría que la lectura caiga al valor por defecto del
 * código sin avisar. Su valor sí se edita desde el panel.
 */
export const PROTECTED_CONFIG_KEYS: Readonly<Record<string, SystemConfigType>> = {
  trial_duration_days: 'number',
  savings_default_pct: 'number',
  beta_max_users: 'number',
  beta_invite_days: 'number',
};

export const isProtectedConfigKey = (key: string): boolean =>
  Object.prototype.hasOwnProperty.call(PROTECTED_CONFIG_KEYS, key);

export type ConfigValueResult = { ok: true; value: string } | { ok: false; reason: string };

/** Valida el texto contra el tipo y devuelve la forma canónica con la que se guarda. */
export const normalizeConfigValue = (type: SystemConfigType, raw: string): ConfigValueResult => {
  if (raw.length > MAX_CONFIG_VALUE_LENGTH) {
    return {
      ok: false,
      reason: `El valor supera el máximo de ${MAX_CONFIG_VALUE_LENGTH} caracteres.`,
    };
  }
  switch (type) {
    case 'string':
      return raw.trim().length > 0
        ? { ok: true, value: raw }
        : { ok: false, reason: 'El valor de texto no puede estar vacío.' };
    case 'number': {
      const text = raw.trim();
      if (!/^-?\d+(\.\d+)?$/.test(text) || !Number.isFinite(Number(text))) {
        return { ok: false, reason: `El valor "${text}" no es un número válido.` };
      }
      return { ok: true, value: String(Number(text)) };
    }
    case 'boolean': {
      const text = raw.trim().toLowerCase();
      if (text !== 'true' && text !== 'false') {
        return { ok: false, reason: 'El valor booleano debe ser "true" o "false".' };
      }
      return { ok: true, value: text };
    }
    case 'json':
      try {
        return { ok: true, value: JSON.stringify(JSON.parse(raw)) };
      } catch {
        return { ok: false, reason: 'El valor no es un JSON válido.' };
      }
  }
};

/** Convierte el texto guardado a su valor tipado; null si no se puede interpretar. */
export const parseConfigValue = (type: string, stored: string): SystemConfigTypedValue => {
  switch (type) {
    case 'number': {
      const n = Number(stored);
      return Number.isFinite(n) ? n : null;
    }
    case 'boolean':
      return stored === 'true' ? true : stored === 'false' ? false : null;
    case 'json':
      try {
        return JSON.parse(stored) as object;
      } catch {
        return null;
      }
    default:
      return stored;
  }
};
