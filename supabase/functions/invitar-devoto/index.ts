// Edge Function: invitar-devoto
// Se dispara via Database Webhook cuando se ACTUALIZA una fila de public.devotos.
// Si el devoto acaba de pasar a aprobado = true:
//   1. crea su cuenta en Supabase Auth (o reutiliza la que ya tenga),
//   2. genera un enlace para que cree su contraseña,
//   3. le envía el email de bienvenida con ese enlace (vía Resend).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const RESEND_API_KEY   = Deno.env.get('RESEND_API_KEY') ?? '';
const SUPABASE_URL     = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SITIO            = 'https://elviajededulcinea.es';
const REDIRECT         = `${SITIO}/devotos/crear-clave`;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
)[c]);

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      'apikey': SERVICE_ROLE_KEY,
      'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

serve(async (req: Request) => {
  try {
    const payload = await req.json();
    const nuevo   = payload.record ?? {};
    const antiguo = payload.old_record ?? {};

    // Solo actuamos cuando aprobado pasa de false a true
    if (payload.type !== 'UPDATE' || nuevo.aprobado !== true || antiguo.aprobado === true) {
      return json({ ok: true, omitido: 'no es una aprobación nueva' });
    }

    // No nos fiamos del payload: comprobamos en la base de datos que de verdad está aprobado
    const chk = await admin(`/rest/v1/devotos?id=eq.${encodeURIComponent(nuevo.id)}&aprobado=eq.true&select=id,nombre,correo`);
    const filas = await chk.json();
    if (!chk.ok || !Array.isArray(filas) || filas.length === 0) {
      return json({ error: 'devoto no aprobado o inexistente' }, 400);
    }
    const devoto = filas[0];
    const correo = String(devoto.correo).trim().toLowerCase();

    // Enlace de invitación (crea la cuenta). Si la cuenta ya existe, enlace de recuperación.
    const generar = (type: 'invite' | 'recovery') =>
      admin('/auth/v1/admin/generate_link', {
        method: 'POST',
        body: JSON.stringify({ type, email: correo, redirect_to: REDIRECT }),
      });

    let res = await generar('invite');
    if (!res.ok) {
      const txt = await res.text();
      console.warn('invite falló, pruebo recovery:', txt);
      res = await generar('recovery');
    }
    const link = await res.json();
    const enlace = link.action_link ?? link.properties?.action_link;
    if (!res.ok || !enlace) {
      console.error('generate_link error:', JSON.stringify(link));
      return json({ error: 'no se pudo generar el enlace' }, 500);
    }

    const nombre = esc(devoto.nombre || 'Devoto');

    const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Ya eres Devoto</title></head>
<body style="margin:0;padding:0;background:#0e0c0a;font-family:Georgia,serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;padding:32px 16px;">
    <tr><td>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-bottom:2px solid #C9A24B;padding-bottom:20px;margin-bottom:28px;">
        <tr><td>
          <p style="margin:0 0 4px;font-size:11px;letter-spacing:3px;color:#C9A24B;text-transform:uppercase;">El Viaje de Dulcinea del Toboso</p>
          <h1 style="margin:0;font-size:26px;font-weight:400;color:#f5edda;line-height:1.2;">Ya eres Devoto, ${nombre}</h1>
        </td></tr>
      </table>

      <p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#f5edda;">
        Tu solicitud ha sido aprobada. Desde hoy tienes acceso a la <strong style="color:#C9A24B;">Biblioteca</strong>:
        dossiers de investigación, hallazgos históricos y los documentos que acompañan cada vídeo del Viaje.
      </p>
      <p style="margin:0 0 28px;font-size:16px;line-height:1.6;color:#f5edda;">
        Para entrar, crea primero tu contraseña:
      </p>

      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
        <tr><td align="center">
          <a href="${enlace}" style="display:inline-block;padding:14px 36px;background:#C9A24B;border-radius:3px;color:#0e0c0a;font-size:15px;font-weight:700;text-decoration:none;letter-spacing:1px;">
            Crear mi contraseña →
          </a>
        </td></tr>
        <tr><td align="center" style="padding-top:12px;">
          <p style="margin:0;font-size:12px;color:#9e8e78;">
            El enlace es personal y de un solo uso. Si ha caducado, pulsa «He olvidado mi contraseña» en la página de acceso.<br>
            Después podrás entrar siempre desde <a href="${SITIO}/devotos/acceso" style="color:#C9A24B;">elviajededulcinea.es/devotos/acceso</a> con tu correo y tu contraseña.
          </p>
        </td></tr>
      </table>

      <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid rgba(201,162,75,0.15);padding-top:20px;">
        <tr><td align="center">
          <p style="margin:0;font-size:11px;color:#9e8e78;opacity:.6;">El Viaje de Dulcinea del Toboso · elviajededulcinea.es</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

    const envio = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from:     'El Viaje de Dulcinea <dulcinea@elviajededulcinea.es>',
        to:       [correo],
        reply_to: 'dulcinea@elviajededulcinea.es',
        subject:  'Ya eres Devoto de Dulcinea — crea tu contraseña',
        html,
      }),
    });

    if (!envio.ok) {
      const err = await envio.text();
      console.error('Resend error:', err);
      return json({ error: err }, 500);
    }

    return json({ ok: true, enviado_a: correo });
  } catch (e) {
    console.error('invitar-devoto error:', e);
    return json({ error: String(e) }, 500);
  }
});
