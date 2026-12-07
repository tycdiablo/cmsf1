-- Los admins pueden repetir una sesión que salió mal: la actual queda anulada (con motivo público) y la sesión
-- se vuelve a programar para la fecha y hora elegidas (se arma sola). La carrera y la sprint sólo se pueden repetir
-- si todavía no terminaron (así no se pagan premios dos veces).
create or replace function public.admin_repeat_session(p_race smallint, p_session text, p_starts_at timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.race_sims; r public.races;
begin
  if not private.is_admin() then raise exception 'Sólo los admins.'; end if;
  if p_session not in ('practica1', 'practica2', 'practica3', 'clasificacion', 'clasificacion_sprint', 'sprint', 'carrera') then raise exception 'Sesión inválida.'; end if;
  if p_starts_at is null or p_starts_at < now() + interval '2 minutes' then raise exception 'Elegí un horario al menos 2 minutos en el futuro.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Poné un motivo (se publica).'; end if;
  select * into r from public.races where id = p_race;
  if r.id is null then raise exception 'No existe esa carrera.'; end if;
  select * into s from public.race_sims where race_id = p_race and session::text = p_session and status <> 'anulada' order by id desc limit 1;
  if s.id is not null then
    if p_session in ('carrera', 'sprint') and s.status = 'terminada' then raise exception 'Esa carrera ya terminó y repartió puntos y premios: no se puede repetir.'; end if;
    update public.race_sims set status = 'anulada', cancel_reason = 'Se repite: ' || trim(p_reason) || ' (' || private.actor_name() || ')' where id = s.id;
    perform private.reveal_sim(s.id);
  end if;
  insert into public.race_sessions (race_id, session, starts_at, mode, auto, lead_minutes, duration_min)
  values (p_race, p_session::public.session_kind, p_starts_at, 'progresiva', true, 15,
          case when p_session in ('carrera', 'sprint') then null else (select x.duration_min from public.race_sessions x where x.race_id = p_race and x.session::text = p_session) end)
  on conflict (race_id, session) do update set starts_at = excluded.starts_at, auto = true, last_auto_try = null, last_auto_error = null;
  if p_session = 'carrera' then update public.races set starts_at = p_starts_at where id = p_race; end if;
  if p_session = 'sprint' then update public.races set sprint_at = p_starts_at where id = p_race; end if;
  -- Si la carrera quedó "en vivo" sólo por esta sesión, vuelve a programada
  update public.races set status = 'programada' where id = p_race and status = 'en_vivo'
    and not exists (select 1 from public.race_sims x where x.race_id = p_race and x.status = 'en_vivo');
end $$;
revoke all on function public.admin_repeat_session(smallint, text, timestamptz, text) from public, anon;
grant execute on function public.admin_repeat_session(smallint, text, timestamptz, text) to authenticated;
