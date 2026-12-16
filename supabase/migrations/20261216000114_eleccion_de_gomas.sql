-- Elección de gomas del fin de semana (como en la F1): cada jefe reparte los juegos secos de cada piloto
-- (p. ej. 7 blandos, 4 medios, 2 duros) respetando el total y un mínimo de cada compuesto.
-- Se elige antes de que arranque el fin de semana: 20 minutos antes de la primera sesión se cierra.
-- Las de lluvia (I, W) no se eligen: quedan como dice settings.tyre_allocation.
-- Es información del equipo: sólo la ve su equipo (y los admins); al largar queda en las entradas públicas
-- de la simulación, como el resto.

alter table public.settings add column if not exists tyre_choice jsonb not null
  default '{"enabled": true, "min": {"S": 2, "M": 2, "H": 2}}';

create table if not exists public.tyre_choices (
  race_id smallint not null references public.races(id) on delete cascade,
  driver_id smallint not null references public.drivers(id) on delete cascade,
  team_id smallint not null references public.teams(id) on delete cascade,
  alloc jsonb not null,
  chosen_by uuid,
  chosen_by_name text,
  chosen_at timestamptz not null default now(),
  primary key (race_id, driver_id)
);
alter table public.tyre_choices enable row level security;
revoke all on public.tyre_choices from anon, authenticated;
-- Sin políticas: se lee y se escribe sólo por las funciones de abajo (y simulate-race con service role).

-- ¿Ya se cerró la elección para esa carrera? (20 min antes de la primera sesión o si ya hay una simulación)
create or replace function private.tyre_choice_closed(p_race smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.race_sessions s where s.race_id = p_race and s.starts_at <= now() + interval '20 minutes')
      or exists (select 1 from public.race_sims m where m.race_id = p_race and m.status <> 'anulada');
$$;

create or replace function public.set_tyre_choice(p_race smallint, p_driver smallint, p_alloc jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me record; st jsonb; base jsonb; mins jsonb; total int; k text; v int; s int := 0; clean jsonb := '{}'::jsonb;
begin
  select * into me from private.my_team_season();
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  select tyre_choice, tyre_allocation into st, base from public.settings limit 1;
  if not coalesce((st->>'enabled')::boolean, false) then raise exception 'La elección de gomas está apagada.'; end if;
  if private.tyre_choice_closed(p_race) then raise exception 'El fin de semana ya arrancó: la elección de gomas quedó cerrada.'; end if;
  mins := coalesce(st->'min', '{}'::jsonb);
  total := coalesce((base->>'S')::int, 0) + coalesce((base->>'M')::int, 0) + coalesce((base->>'H')::int, 0);
  foreach k in array array['S', 'M', 'H'] loop
    v := coalesce((p_alloc->>k)::int, 0);
    if v < coalesce((mins->>k)::int, 0) then
      raise exception 'Tenés que llevar al menos % juegos de %.', (mins->>k)::int, case k when 'S' then 'blandos' when 'M' then 'medios' else 'duros' end;
    end if;
    s := s + v; clean := clean || jsonb_build_object(k, v);
  end loop;
  if s <> total then raise exception 'Son % juegos secos en total (elegiste %).', total, s; end if;
  insert into public.tyre_choices (race_id, driver_id, team_id, alloc, chosen_by, chosen_by_name, chosen_at)
  values (p_race, p_driver, me.team_id, clean, auth.uid(), private.actor_name(), now())
  on conflict (race_id, driver_id) do update set alloc = excluded.alloc, team_id = excluded.team_id,
    chosen_by = excluded.chosen_by, chosen_by_name = excluded.chosen_by_name, chosen_at = now();
end $$;
revoke all on function public.set_tyre_choice(smallint, smallint, jsonb) from public, anon;
grant execute on function public.set_tyre_choice(smallint, smallint, jsonb) to authenticated;

-- Lo que eligió mi equipo para una carrera (+ si ya está cerrada)
create or replace function public.my_tyre_choices(p_race smallint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  return jsonb_build_object(
    'closed', private.tyre_choice_closed(p_race),
    'choices', coalesce((select jsonb_object_agg(driver_id::text, jsonb_build_object('alloc', alloc, 'by', chosen_by_name, 'at', chosen_at))
      from public.tyre_choices where race_id = p_race and team_id = me.team_id), '{}'::jsonb));
end $$;
revoke all on function public.my_tyre_choices(smallint) from public, anon;
grant execute on function public.my_tyre_choices(smallint) to authenticated;
