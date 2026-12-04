/**
 * Enmascara un correo para los logs: `ana@ejemplo.com` -> `a***@e***.com`.
 * Conserva la primera letra de cada parte y la terminación del dominio; no sirve para reconstruir el correo.
 */
export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const name = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${local[0]}***@${name[0] ?? ''}***${tld}`;
};
