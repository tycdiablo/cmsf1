-- Sugerencias de los pilotos a su jefe: salidas a pista/rebufo y estrategia de carrera.
-- El jefe revisa y, al aprobar, se reutilizan exactamente las mismas funciones que guardan sus propias decisiones.
create table public.driver_suggestions (
  id               bigint generated always as identity primary key,
  race_id          smallint not null references public.races(id) on delete cascade,
  session          text not null,
  driver_id        smallint not null references public.drivers(id) on delete cascade,
  team_id          smallint not null references public.teams(id) on delete cascade,
  kind             text not null check (kind in ('plan', 'estrategia')),
  payload          jsonb not null default '{}'::jsonb,
  note             text check (note is null or length(note) <= 1500),
  status           text not null default 'pendiente' check (status in ('pendiente', 'aprobada', 'rechazada', 'retirada')),
  review_note      text check (review_note is null or length(review_note) <= 1500),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name  text not null,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_by_name text,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (
    (kind = 'plan' and session in ('practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint'))
    or (kind = 'estrategia' and session in ('carrera', 'sprint'))
  )
);
-- Una sola propuesta abierta por sesión y piloto. El historial de revisadas queda guardado.
create unique index driver_suggestions_pending_unique on public.driver_suggestions(race_id, session, driver_id, kind) where status = 'pendiente';
create index driver_suggestions_team_idx on public.driver_suggestions(team_id, status, updated_at desc);
create index driver_suggestions_author_idx on public.driver_suggestions(created_by, updated_at desc);

alter table public.driver_suggestions enable row level security;
create policy "sugerencias piloto propio y jefe" on public.driver_suggestions for select to authenticated
  using (created_by = (select auth.uid())
         or (team_id = (select private.my_team()) and (select private.my_role()) in ('jefe', 'admin')));

-- Equipo del piloto en la temporada activa. La asignación de season_entries tiene prioridad sobre drivers.team_id.
create or replace function private.my_driver_context()
returns table(driver_id smallint, team_id smallint, season_id smallint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.my_role()) <> 'piloto' then
    raise exception 'Sólo una cuenta de piloto puede hacer una sugerencia.';
  end if;
  return query
    select p.driver_id, coalesce(e.team_id, d.team_id), s.id
    from public.profiles p
    join public.drivers d on d.id = p.driver_id
    cross join public.seasons s
    left join public.season_entries e on e.driver_id = p.driver_id and e.season_id = s.id
    where p.id = (select auth.uid()) and s.status = 'activa'
    limit 1;
end $$;
revoke all on function private.my_driver_context() from public, anon, authenticated;

create or replace function public.suggest_to_boss(
  p_race smallint, p_session text, p_kind text, p_payload jsonb, p_note text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  ctx record;
  r public.races;
  clean jsonb;
  mode text;
  item jsonb;
  runs jsonb := '[]'::jsonb;
  stops jsonb := '[]'::jsonb;
  n integer := 0;
  last_pct numeric := 0;
  tow_text text;
  tow smallint;
  tow_seg smallint;
  v_id bigint;
begin
  select * into ctx from private.my_driver_context();
  if ctx.driver_id is null or ctx.team_id is null or ctx.season_id is null then
    raise exception 'Tu cuenta de piloto no tiene un equipo en la temporada activa.';
  end if;
  select * into r from public.races where id = p_race;
  if r.id is null or r.season_id <> ctx.season_id then raise exception 'Esa carrera no es de la temporada activa.'; end if;
  if p_kind not in ('plan', 'estrategia') then raise exception 'Tipo de sugerencia inválido.'; end if;
  if length(coalesce(p_note, '')) > 1500 then raise exception 'El comentario puede tener hasta 1500 caracteres.'; end if;

  if p_kind = 'plan' then
    if p_session not in ('practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint') then
      raise exception 'Esa sesión no admite un plan.';
    end if;
    if not exists (select 1 from public.race_sessions rs where rs.race_id = p_race and rs.session::text = p_session) then
      raise exception 'Esa sesión todavía no está cargada en el calendario.';
    end if;
    if exists (select 1 from public.race_sessions rs where rs.race_id = p_race and rs.session::text = p_session and rs.starts_at <= now()) then
      raise exception 'La sesión ya empezó: el plan quedó cerrado.';
    end if;
    mode := coalesce(p_payload ->> 'mode', 'auto');
    if mode not in ('auto', 'manual') then raise exception 'Modo de plan inválido.'; end if;
    if mode = 'manual' then
      for item in select value from jsonb_array_elements(coalesce(p_payload -> 'runs', '[]'::jsonb)) loop
        n := n + 1;
        if n > 6 then raise exception 'Podés sugerir hasta 6 salidas.'; end if;
        runs := runs || jsonb_build_array(jsonb_build_object(
          'seg', least(3, greatest(1, coalesce((item ->> 'seg')::integer, 1))),
          'at', round(least(1, greatest(0, coalesce((item ->> 'at')::numeric, 0.5))), 3),
          'laps', least(8, greatest(1, coalesce((item ->> 'laps')::integer, 3))),
          'tyre', case when item ->> 'tyre' in ('S', 'M', 'H') then item ->> 'tyre' else 'S' end
        ));
      end loop;
    end if;

    tow_text := nullif(p_payload ->> 'tow_for', '');
    if tow_text is not null then
      if tow_text !~ '^[0-9]+$' then raise exception 'Piloto de rebufo inválido.'; end if;
      tow := tow_text::smallint;
      if p_session not like 'clasificacion%' then raise exception 'El rebufo es sólo para la clasificación.'; end if;
      if tow = ctx.driver_id or not exists (
        select 1 from public.season_entries se where se.season_id = ctx.season_id and se.team_id = ctx.team_id and se.driver_id = tow
      ) then raise exception 'El rebufo se le da a un compañero de tu equipo.'; end if;
      tow_seg := least(3, greatest(1, coalesce((p_payload ->> 'tow_seg')::smallint, 3)));
    end if;
    clean := jsonb_build_object('mode', mode, 'runs', runs, 'tow_for', tow, 'tow_seg', case when tow is null then null else tow_seg end);
  else
    if p_session not in ('carrera', 'sprint') then raise exception 'La estrategia es para carrera o sprint.'; end if;
    if private.strategy_locked(p_race) then raise exception 'La carrera ya está armada: la estrategia quedó fija.'; end if;
    mode := coalesce(p_payload ->> 'mode', 'custom');
    if mode not in ('auto', 'custom') then raise exception 'Modo de estrategia inválido.'; end if;
    if mode = 'auto' then
      clean := jsonb_build_object('mode', 'auto');
    else
      if coalesce(p_payload ->> 'start', '') not in ('S', 'M', 'H') then raise exception 'Neumático de largada inválido.'; end if;
      if coalesce(p_payload ->> 'start_set', 'new') not in ('new', 'used') then raise exception 'Juego de largada inválido.'; end if;
      for item in select value from jsonb_array_elements(coalesce(p_payload -> 'stops', '[]'::jsonb)) loop
        n := n + 1;
        if n > 3 then raise exception 'Máximo 3 paradas.'; end if;
        if item ->> 'tyre' not in ('S', 'M', 'H') then raise exception 'Neumático inválido.'; end if;
        if coalesce(item ->> 'set', 'new') not in ('new', 'used') then raise exception 'Juego inválido en una parada.'; end if;
        if (item ->> 'pct')::numeric <= last_pct + 0.05 or (item ->> 'pct')::numeric > 0.92 then
          raise exception 'Las paradas tienen que ir en orden y dentro de la carrera.';
        end if;
        last_pct := (item ->> 'pct')::numeric;
        stops := stops || jsonb_build_array(jsonb_build_object(
          'pct', round(last_pct, 3), 'tyre', item ->> 'tyre', 'set', coalesce(item ->> 'set', 'new')
        ));
      end loop;
      if n = 0 then raise exception 'Agregá al menos una parada o pedí la estrategia automática.'; end if;
      clean := jsonb_build_object('mode', 'custom', 'start', p_payload ->> 'start',
        'start_set', coalesce(p_payload ->> 'start_set', 'new'), 'stops', stops);
    end if;
  end if;

  insert into public.driver_suggestions(race_id, session, driver_id, team_id, kind, payload, note, created_by, created_by_name)
  values (p_race, p_session, ctx.driver_id, ctx.team_id, p_kind, clean, nullif(trim(coalesce(p_note, '')), ''), auth.uid(), private.actor_name())
  on conflict (race_id, session, driver_id, kind) where status = 'pendiente'
  do update set payload = excluded.payload, note = excluded.note,
    created_by = excluded.created_by, created_by_name = excluded.created_by_name, updated_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.withdraw_driver_suggestion(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.driver_suggestions
  set status = 'retirada', updated_at = now(), reviewed_at = null, reviewed_by = null, reviewed_by_name = null, review_note = null
  where id = p_id and created_by = (select auth.uid()) and status = 'pendiente';
  if not found then raise exception 'No hay una sugerencia pendiente tuya para retirar.'; end if;
end $$;

create or replace function public.review_driver_suggestion(p_id bigint, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me record;
  s public.driver_suggestions;
  admin boolean;
begin
  if p_approve is null then raise exception 'Tenés que aprobar o rechazar la sugerencia.'; end if;
  if length(coalesce(p_note, '')) > 1500 then raise exception 'La respuesta puede tener hasta 1500 caracteres.'; end if;
  admin := (select private.is_admin());
  if admin then
    select * into s from public.driver_suggestions where id = p_id for update;
  else
    select * into me from private.my_team_season();
    select * into s from public.driver_suggestions where id = p_id and team_id = me.team_id for update;
  end if;
  if s.id is null then raise exception 'Esa sugerencia no es de tu equipo.'; end if;
  if s.status <> 'pendiente' then raise exception 'La sugerencia ya fue revisada o retirada.'; end if;

  if p_approve then
    if s.kind = 'plan' then
      perform public.save_session_plan(s.race_id, s.session, s.driver_id, s.payload ->> 'mode',
        coalesce(s.payload -> 'runs', '[]'::jsonb), nullif(s.payload ->> 'tow_for', '')::smallint,
        nullif(s.payload ->> 'tow_seg', '')::smallint);
    elsif s.payload ->> 'mode' = 'auto' then
      perform public.set_strategy(s.race_id, s.driver_id, 'auto');
    else
      perform public.set_custom_strategy(s.race_id, s.driver_id, s.payload ->> 'start',
        coalesce(s.payload -> 'stops', '[]'::jsonb), coalesce(s.payload ->> 'start_set', 'new'));
    end if;
  end if;

  update public.driver_suggestions
  set status = case when p_approve then 'aprobada' else 'rechazada' end,
      review_note = nullif(trim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(),
      reviewed_by_name = private.actor_name(), reviewed_at = now(), updated_at = now()
  where id = s.id;
end $$;

revoke all on function public.suggest_to_boss(smallint, text, text, jsonb, text),
  public.withdraw_driver_suggestion(bigint), public.review_driver_suggestion(bigint, boolean, text) from public, anon;
grant execute on function public.suggest_to_boss(smallint, text, text, jsonb, text),
  public.withdraw_driver_suggestion(bigint), public.review_driver_suggestion(bigint, boolean, text) to authenticated;
