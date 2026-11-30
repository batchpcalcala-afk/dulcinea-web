-- Aplicado en Supabase el 30/11/2026 desde el SQL Editor.
-- 1) Columna para el usuario de YouTube cuando el Devoto elige "Ambas"
alter table public.devotos add column if not exists usuario_youtube text;

-- 2) La función invitar-devoto lee la fila con la clave de servidor
grant select on public.devotos to service_role;

-- 3) Webhook "invitar-devoto": al actualizar devotos llama a la Edge Function
--    (se creó copiando URL, método, cabeceras y timeout del webhook
--    notificar-nuevo-devoto, cambiando solo la URL a /functions/v1/invitar-devoto)
-- create trigger "invitar-devoto" after update on public.devotos
--   for each row execute function supabase_functions.http_request(
--     'https://mjdaeihmvlkhajmpxuet.supabase.co/functions/v1/invitar-devoto',
--     'POST', '<cabeceras del webhook existente>', '{}', '5000');
