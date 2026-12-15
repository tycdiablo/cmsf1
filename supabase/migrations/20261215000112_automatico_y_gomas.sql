-- El automático de prácticas y clasificación no estrena juegos de gomas nuevos sin la aprobación del jefe, y cada
-- equipo elige si sus pilotos arrancan cada sesión en automático (por defecto) o en "Lo decido yo".
-- No toca saldos ni finanzas.

-- Modo con el que arrancan los pilotos del equipo en cada sesión (sigue siendo 'auto' si no se elige nada)
create table if not exists public.team_session_prefs (
  team_id smallint primary key references public.teams(id),
  default_mode text not null default 'auto' check (default_mode in ('auto', 'manual')),
  updated_at timestamptz not null default now(),
  updated_by_name text
);
alter table public.team_session_prefs enable row level security;
-- Privado: sólo el propio equipo (jefe y pilotos)
create policy "su equipo" on public.team_session_prefs for select to authenticated using (team_id = private.my_team());

-- Juegos NUEVOS que el automático puede estrenar en una sesión (por piloto). Sin fila: ninguno.
create table if not exists public.auto_tyre_approvals (
  race_id smallint not null references public.races(id),
  session text not null,
  driver_id smallint not null references public.drivers(id),
  team_id smallint not null references public.teams(id),
  new_sets smallint not null default 0 check (new_sets between 0 and 13),
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz not null default now(),
  primary key (race_id, session, driver_id)
);
alter table public.auto_tyre_approvals enable row level security;
create policy "su equipo" on public.auto_tyre_approvals for select to authenticated using (team_id = private.my_team());

create or replace function public.set_session_default_mode(p_mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  if p_mode not in ('auto', 'manual') then raise exception 'Modo inválido.'; end if;
  insert into public.team_session_prefs (team_id, default_mode, updated_at, updated_by_name)
  values (me.team_id, p_mode, now(), private.actor_name())
  on conflict (team_id) do update set default_mode = excluded.default_mode, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $$;
revoke all on function public.set_session_default_mode(text) from public, anon;
grant execute on function public.set_session_default_mode(text) to authenticated;

create or replace function public.approve_auto_tyres(p_race smallint, p_session text, p_driver smallint, p_new_sets smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  if p_session not in ('practica1', 'practica2', 'practica3', 'clasificacion', 'clasificacion_sprint') then raise exception 'Sólo prácticas y clasificación.'; end if;
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  if exists (select 1 from public.race_sessions s where s.race_id = p_race and s.session::text = p_session and s.starts_at <= now() + interval '20 minutes') then
    raise exception 'Ya se está armando la sesión: la aprobación quedó cerrada.';
  end if;
  insert into public.auto_tyre_approvals (race_id, session, driver_id, team_id, new_sets, approved_by, approved_by_name, approved_at)
  values (p_race, p_session, p_driver, me.team_id, greatest(0, least(13, coalesce(p_new_sets, 0))), auth.uid(), private.actor_name(), now())
  on conflict (race_id, session, driver_id) do update set new_sets = excluded.new_sets, approved_by = excluded.approved_by,
    approved_by_name = excluded.approved_by_name, approved_at = now();
end $$;
revoke all on function public.approve_auto_tyres(smallint, text, smallint, smallint) from public, anon;
grant execute on function public.approve_auto_tyres(smallint, text, smallint, smallint) to authenticated;

-- Para simulate-race (sólo service role): aprobaciones de la sesión y pilotos que arrancan en "Lo decido yo"
create or replace function public.session_auto_inputs(p_race smallint, p_session text)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'auto_new', coalesce((select jsonb_object_agg(driver_id::text, new_sets) from public.auto_tyre_approvals where race_id = p_race and session = p_session), '{}'::jsonb),
    'manual_teams', coalesce((select jsonb_agg(team_id) from public.team_session_prefs where default_mode = 'manual'), '[]'::jsonb));
$$;
revoke all on function public.session_auto_inputs(smallint, text) from public, anon, authenticated;

-- Al crear la sesión en vivo: los pilotos de los equipos en "Lo decido yo" arrancan así (orden a los 0 ms)
create or replace function public.live_seed_manual(p_sim bigint, p_drivers smallint[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into private.live_decisions (sim_id, t_ms, driver_id, kind, value, by_user, by_name)
  select p_sim, 0, d, 'manual', null, null, 'Preferencia del equipo' from unnest(p_drivers) d;
end $$;
revoke all on function public.live_seed_manual(bigint, smallint[]) from public, anon, authenticated;
