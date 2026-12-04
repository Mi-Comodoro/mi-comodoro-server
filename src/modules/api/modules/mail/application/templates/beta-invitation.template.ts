import { escapeHtml } from './escape-html';

export interface BetaInvitationData {
  /** Enlace completo de registro (lleva el token). */
  link: string;
  /** Días de vigencia (config `beta_invite_days`). */
  expiresInDays: number;
  /** Correo de soporte (MAIL_SUPPORT_EMAIL): si falta, se omite la línea de contacto. */
  supportEmail?: string | null;
}

export interface RenderedMail {
  subject: string;
  html: string;
  text: string;
}

export const BETA_INVITATION_SUBJECT = 'Tu invitación a Mi Comodoro';
const BUTTON_LABEL = 'Crear mi cuenta';

const dias = (n: number): string => `${n} ${n === 1 ? 'día' : 'días'}`;

/** Invitación a la beta cerrada. Función pura: todo dato dinámico se escapa en el HTML. */
export const renderBetaInvitation = (data: BetaInvitationData): RenderedMail => {
  const validity = `El enlace es solo para ti, funciona una vez y vence en ${dias(data.expiresInDays)}.`;
  const support = data.supportEmail?.trim() || null;

  const text = [
    'Hola,',
    '',
    'Ya puedes entrar a la prueba cerrada de Mi Comodoro. Usa este enlace para crear tu cuenta:',
    '',
    data.link,
    '',
    validity,
    'Si no pediste acceso, ignora este correo.',
    '',
    '— Equipo Mi Comodoro',
    ...(support ? ['', `¿Dudas? Escríbenos a ${support}.`] : []),
  ].join('\n');

  const link = escapeHtml(data.link);
  const supportHtml = support
    ? `<p style="margin:24px 0 0;color:#64748b;font-size:14px">¿Dudas? Escríbenos a <a href="mailto:${escapeHtml(support)}" style="color:#64748b">${escapeHtml(support)}</a>.</p>`
    : '';
  const html = `<!DOCTYPE html>
<html lang="es">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
<p style="margin:0 0 16px;font-size:16px">Hola,</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5">Ya puedes entrar a la prueba cerrada de Mi Comodoro. Usa este botón para crear tu cuenta:</p>
<p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px">${BUTTON_LABEL}</a></p>
<p style="margin:0 0 8px;color:#64748b;font-size:13px">Si el botón no funciona, copia este enlace en tu navegador:</p>
<p style="margin:0 0 24px;font-size:13px;word-break:break-all"><a href="${link}" style="color:#0f766e">${link}</a></p>
<p style="margin:0 0 8px;font-size:15px;line-height:1.5">${escapeHtml(validity)}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5">Si no pediste acceso, ignora este correo.</p>
<p style="margin:0;font-size:15px">— Equipo Mi Comodoro</p>
${supportHtml}
</div>
</body>
</html>`;

  return { subject: BETA_INVITATION_SUBJECT, html, text };
};
