-- Tests de pretemporada.
-- Cada test es una sesión de práctica (misma simulación en vivo de siempre) en un circuito, con los pilotos
-- que elijan los admins y la duración que quieran. Se pueden cargar varios, en distintos circuitos.
--
-- Para no tocar el motor ni las tablas, cada test tiene una "carrera" de apoyo en la temporada oculta
-- "Pruebas" (n.º 99) con una sola sesión (practica1). Ahí no suma puntos ni plata ni sale en el calendario
-- normal: el test se muestra por su cuenta (Calendario, cuenta regresiva y /tests/:id).
-- Todo se escribe con funciones que sólo pueden usar los admins.

create table public.pretests (
  id           smallint generated always as identity primary key,
  season_id    smallint not null references public.seasons (id) on delete cascade,
  race_id      smallint not null unique references public.races (id) on delete cascade,
  name         text not null,
  circuit_id   smallint references public.circuits (id) on delete set null,
  starts_at    timestamptz not null,
  duration_min smallint not null default 20 check (duration_min between 5 and 120),
  cancelled    boolean not null default false,
  notes        text,
  created_at   timestamptz not null default now()
);
create index pretests_season_idx on public.pretests (season_id);
create index pretests_starts_idx on public.pretests (starts_at);
create index pretests_circuit_idx on public.pretests (circuit_id);
alter table public.pretests enable row level security;
create policy "lectura publica" on public.pretests for select to anon, authenticated using (true);
create trigger audit_pretests after insert or update or delete on public.pretests
  for each row execute function private.audit();

create table public.pretest_drivers (
  pretest_id smallint not null references public.pretests (id) on delete cascade,
  driver_id  smallint not null references public.drivers (id) on delete cascade,
  team_id    smallint not null references public.teams (id) on delete cascade,
  primary key (pretest_id, driver_id)
);
create index pretest_drivers_driver_idx on public.pretest_drivers (driver_id);
create index pretest_drivers_team_idx on public.pretest_drivers (team_id);
alter table public.pretest_drivers enable row level security;
create policy "lectura publica" on public.pretest_drivers for select to anon, authenticated using (true);

-- ───────────── Crear o editar un test (sólo mientras no tenga una simulación sellada)
-- p = { id?, season_id, name, circuit_id, starts_at, duration_min, mode, auto, lead_minutes, notes,
--       drivers: [{ driver_id, team_id }] }
create or replace function public.save_pretest(p jsonb)
returns smallint language plpgsql security definer set search_path = '' as $$
declare
  v_id      smallint := nullif(p ->> 'id', '')::smallint;
  v_race    smallint;
  v_hidden  smallint;
  v_name    text := trim(coalesce(p ->> 'name', ''));
  v_start   timestamptz := nullif(p ->> 'starts_at', '')::timestamptz;
  v_dur     smallint := coalesce(nullif(p ->> 'duration_min', '')::smallint, 20);
  v_circuit smallint := nullif(p ->> 'circuit_id', '')::smallint;
  v_mode    text := case when p ->> 'mode' = 'instantanea' then 'instantanea' else 'progresiva' end;
  v_auto    boolean := coalesce((p ->> 'auto')::boolean, false);
  v_lead    smallint := least(1440, greatest(2, coalesce(nullif(p ->> 'lead_minutes', '')::smallint, 15)));
  v_season  smallint := nullif(p ->> 'season_id', '')::smallint;
  v_rname   text;
  v_n       integer;
begin
  if not (select private.is_admin()) then raise exception 'Sólo los admins pueden cargar tests.'; end if;
  if v_name = '' then raise exception 'Ponele un nombre al test.'; end if;
  if v_circuit is null then raise exception 'Elegí el circuito.'; end if;
  if v_start is null then raise exception 'Poné fecha y hora.'; end if;
  if v_dur < 5 or v_dur > 120 then raise exception 'La duración va de 5 a 120 minutos.'; end if;
  if jsonb_typeof(p -> 'drivers') is distinct from 'array' or jsonb_array_length(p -> 'drivers') < 1 then
    raise exception 'Elegí al menos un piloto.';
  end if;
  -- Nombre que se ve en la transmisión: "Test de pretemporada · Monza" (salvo que ya empiece con "Test")
  v_rname := case when v_name ~* '^test' then v_name else 'Test de pretemporada · ' || v_name end;
  select id into v_hidden from public.seasons where number = 99;
  if v_hidden is null then raise exception 'Falta la temporada oculta de pruebas.'; end if;

  if v_id is null then
    if v_season is null then raise exception 'Falta la temporada.'; end if;
    insert into public.races (season_id, round, name, circuit_id, starts_at, status, show_live)
    values (v_hidden, coalesce((select max(round) from public.races where season_id = v_hidden), 0) + 1,
            v_rname, v_circuit, v_start, 'programada', true)
    returning id into v_race;
    insert into public.pretests (season_id, race_id, name, circuit_id, starts_at, duration_min, notes)
    values (v_season, v_race, v_name, v_circuit, v_start, v_dur, nullif(trim(coalesce(p ->> 'notes', '')), ''))
    returning id into v_id;
  else
    select race_id into v_race from public.pretests where id = v_id for update;
    if v_race is null then raise exception 'No existe ese test.'; end if;
    if exists (select 1 from public.race_sims where race_id = v_race and session = 'practica1' and status <> 'anulada') then
      raise exception 'Ese test ya tiene la simulación sellada. Anulala primero para poder editarlo.';
    end if;
    update public.pretests
       set name = v_name, circuit_id = v_circuit, starts_at = v_start, duration_min = v_dur,
           notes = nullif(trim(coalesce(p ->> 'notes', '')), ''),
           season_id = coalesce(v_season, season_id)
     where id = v_id;
    update public.races set name = v_rname, circuit_id = v_circuit, starts_at = v_start where id = v_race;
  end if;

  insert into public.race_sessions (race_id, session, starts_at, mode, auto, lead_minutes, duration_min)
  values (v_race, 'practica1', v_start, v_mode, v_auto, v_lead, v_dur)
  on conflict (race_id, session) do update
    set starts_at = excluded.starts_at, mode = excluded.mode, auto = excluded.auto,
        lead_minutes = excluded.lead_minutes, duration_min = excluded.duration_min,
        last_auto_try = null, last_auto_error = null;

  delete from public.pretest_drivers where pretest_id = v_id;
  insert into public.pretest_drivers (pretest_id, driver_id, team_id)
  select v_id, (d ->> 'driver_id')::smallint, (d ->> 'team_id')::smallint
  from jsonb_array_elements(p -> 'drivers') d
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n < 1 then raise exception 'Elegí al menos un piloto.'; end if;
  return v_id;
end $$;
revoke execute on function public.save_pretest(jsonb) from public, anon;
grant execute on function public.save_pretest(jsonb) to authenticated;

-- ───────────── Cancelar / reactivar un test (no se puede con una simulación sellada o en vivo)
create or replace function public.set_pretest_cancelled(p_id smallint, p_cancelled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_race smallint;
begin
  if not (select private.is_admin()) then raise exception 'Sólo los admins.'; end if;
  select race_id into v_race from public.pretests where id = p_id for update;
  if v_race is null then raise exception 'No existe ese test.'; end if;
  if p_cancelled and exists (select 1 from public.race_sims where race_id = v_race and session = 'practica1'
                              and status in ('programada', 'en_vivo')) then
    raise exception 'Tiene una simulación sellada o en vivo. Anulala primero (hasta 5 minutos antes de empezar).';
  end if;
  update public.pretests set cancelled = p_cancelled where id = p_id;
  if p_cancelled then update public.race_sessions set auto = false where race_id = v_race and session = 'practica1'; end if;
end $$;
revoke execute on function public.set_pretest_cancelled(smallint, boolean) from public, anon;
grant execute on function public.set_pretest_cancelled(smallint, boolean) to authenticated;

-- ───────────── Borrar un test (sólo si nunca se simuló, o si todas sus simulaciones se anularon)
create or replace function public.delete_pretest(p_id smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_race smallint;
begin
  if not (select private.is_admin()) then raise exception 'Sólo los admins.'; end if;
  select race_id into v_race from public.pretests where id = p_id for update;
  if v_race is null then raise exception 'No existe ese test.'; end if;
  if exists (select 1 from public.race_sims where race_id = v_race and status <> 'anulada') then
    raise exception 'Ya se simuló: queda en el registro y no se puede borrar.';
  end if;
  delete from public.races where id = v_race; -- arrastra el test, sus pilotos, su sesión y sus simulaciones anuladas
end $$;
revoke execute on function public.delete_pretest(smallint) from public, anon;
grant execute on function public.delete_pretest(smallint) to authenticated;
