-- Transmisión por WebSocket: canal privado `live:<sesión>` que cualquiera puede escuchar y nadie puede usar para mandar
-- (no hay política de insert: sólo transmite el motor con la clave de servicio). Lleva lo mismo que live_positions y live_feed.
drop policy if exists "escuchar la transmisión" on realtime.messages;
create policy "escuchar la transmisión" on realtime.messages for select to anon, authenticated
  using (realtime.messages.extension = 'broadcast' and (select realtime.topic()) ~ '^live:[0-9]+$');
insert into public.feature_flags (key, label, description, enabled) values ('realtime', 'Transmisión por WebSocket',
  'El motor manda cada actualización una sola vez a todas las pantallas, en vez de que cada una le pregunte a la base cada 3 segundos. Si se apaga o falla, la página vuelve sola a preguntar.', false)
on conflict (key) do nothing;
