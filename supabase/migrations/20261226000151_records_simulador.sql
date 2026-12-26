-- Récords del simulador compartidos entre todos los usuarios registrados. La mejor vuelta de cada uno por circuito, auto y piso.
-- Los tiempos los manda el navegador: se controlan (circuito conocido, piso de tiempo, sectores que suman) y un admin puede sacar uno.
create table if not exists private.sim_tracks (id text primary key, name text not null, min_ms int not null);
insert into private.sim_tracks (id, name, min_ms) values
  ('portimao', 'Portimão', 57749),
  ('sakhir', 'Sakhir', 67183),
  ('jeddah_corniche', 'Jeddah', 77003),
  ('mar_del_plata', 'Mar del Plata', 34411),
  ('suzuka', 'Suzuka', 72161),
  ('sepang', 'Sepang', 68934),
  ('little_saint_james', 'Little Saint James', 48513),
  ('gilles_villeneuve', 'Gilles Villeneuve', 54174),
  ('indianapolis', 'Indianápolis', 50710),
  ('montecarlo', 'Mónaco', 40655),
  ('silverstone', 'Silverstone', 73018),
  ('spa_francorchamps', 'Spa-Francorchamps', 86599),
  ('hockenheim', 'Hockenheim', 56446),
  ('paul_ricard', 'Paul Ricard', 72223),
  ('monza', 'Monza', 71826),
  ('baku', 'Bakú', 74247),
  ('istanbul', 'Istanbul Park', 65917),
  ('marina_bay', 'Marina Bay', 61212),
  ('austin', 'Austin', 68139),
  ('hermanos_rodriguez', 'Hermanos Rodríguez', 53280),
  ('interlagos', 'Interlagos', 53354),
  ('las_vegas_strip', 'Las Vegas', 77239),
  ('galvez', 'Autódromo Gálvez', 53392),
  ('albert_park', 'Albert Park', 65470),
  ('shanghai', 'Shanghái', 67581),
  ('miami', 'Miami', 67221),
  ('imola', 'Imola', 60815),
  ('red_bull_ring', 'Red Bull Ring', 53392),
  ('barcelona', 'Barcelona-Cataluña', 57923),
  ('zandvoort', 'Zandvoort', 52858),
  ('hungaroring', 'Hungaroring', 54298),
  ('yas_marina', 'Yas Marina', 65644),
  ('qiddiya', 'Qiddiya Speed Park', 95561),
  ('buenos_aires_callejero', 'Buenos Aires (callejero)', 41661)
on conflict (id) do update set name = excluded.name, min_ms = excluded.min_ms;

create table if not exists private.sim_records (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  board text not null,            -- circuito; en uno importado, su id + la huella del trazado (así sólo comparan los que tienen el mismo zip)
  track_name text not null,
  car text not null,
  wet boolean not null default false,
  ms int not null,
  s1 int not null, s2 int not null, s3 int not null,
  assists text, realism text, input text, compound text,
  set_at timestamptz not null default now(),
  removed_at timestamptz, removed_by uuid,
  unique (user_id, board, car, wet)
);
create index if not exists sim_records_board on private.sim_records (board, car, wet, ms) where removed_at is null;
alter table private.sim_tracks enable row level security;
alter table private.sim_records enable row level security;
revoke all on private.sim_tracks, private.sim_records from public, anon, authenticated;

create or replace function public.sim_lap(p_lap jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare uid uuid := auth.uid(); t text := p_lap ->> 'track'; v_board text; v_name text; v_car text := p_lap ->> 'car'; v_wet boolean := coalesce((p_lap ->> 'wet')::boolean, false);
        v_ms int := round((p_lap ->> 'ms')::numeric); a int; b int; c int; floor_ms int; old record; pos int; tot int;
begin
  if uid is null or not exists (select 1 from public.profiles where id = uid) then raise exception 'Entrá con tu cuenta para guardar el tiempo.'; end if;
  if t ~ '^mod:[a-z0-9._/-]{3,90}$' and (p_lap ->> 'geometry') ~ '^[A-Za-z0-9._:-]{4,64}$' then
    v_board := t || '#' || (p_lap ->> 'geometry');
    v_name := left(coalesce(nullif(btrim(p_lap ->> 'name'), ''), t), 80);
    floor_ms := greatest(20000, least(600000, coalesce((p_lap ->> 'length_m')::numeric, 0) / 1000 / 290 * 3600000)::int);
  else
    select s.id, s.name, s.min_ms into v_board, v_name, floor_ms from private.sim_tracks s where s.id = t;
    if v_board is null then raise exception 'Circuito desconocido.'; end if;
  end if;
  if v_car is null or v_car !~ '^[a-z0-9-]{2,40}$' then raise exception 'Auto desconocido.'; end if;
  a := round((p_lap -> 'sectors' ->> 0)::numeric); b := round((p_lap -> 'sectors' ->> 1)::numeric); c := round((p_lap -> 'sectors' ->> 2)::numeric);
  if v_ms is null or v_ms < floor_ms or v_ms > 1200000 or a is null or b is null or c is null or least(a, b, c) < 1000 or abs(a + b + c - v_ms) > 50 then
    raise exception 'Ese tiempo no es posible.';
  end if;
  select * into old from private.sim_records r where r.user_id = uid and r.board = v_board and r.car = v_car and r.wet = v_wet for update;
  if old.id is null and (select count(*) from private.sim_records r where r.user_id = uid) >= 400 then raise exception 'Llegaste al máximo de récords guardados.'; end if;
  if old.id is not null and old.removed_at is null and old.ms <= v_ms then
    return jsonb_build_object('saved', false, 'best', old.ms);
  end if;
  insert into private.sim_records as r (user_id, board, track_name, car, wet, ms, s1, s2, s3, assists, realism, input, compound)
    values (uid, v_board, v_name, v_car, v_wet, v_ms, a, b, c, left(p_lap ->> 'assists', 20), left(p_lap ->> 'realism', 20), left(p_lap ->> 'input', 20), left(p_lap ->> 'compound', 20))
    on conflict (user_id, board, car, wet) do update set ms = excluded.ms, s1 = excluded.s1, s2 = excluded.s2, s3 = excluded.s3, assists = excluded.assists,
      realism = excluded.realism, input = excluded.input, compound = excluded.compound, set_at = now(), removed_at = null, removed_by = null
      where r.removed_at is not null or r.ms > excluded.ms;
  select count(*) filter (where r.ms < v_ms) + 1, count(*) into pos, tot from private.sim_records r where r.board = v_board and r.car = v_car and r.wet = v_wet and r.removed_at is null;
  return jsonb_build_object('saved', true, 'pos', pos, 'total', tot);
end $$;

-- Los 20 mejores de cada tabla (y siempre el propio)
create or replace function public.sim_board() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'board', x.board, 'name', x.track_name, 'car', x.car, 'wet', x.wet, 'pos', x.pos, 'who', x.who, 'ms', x.ms,
    's', jsonb_build_array(x.s1, x.s2, x.s3), 'assists', x.assists, 'realism', x.realism, 'input', x.input, 'at', x.set_at, 'mine', x.mine) order by x.board, x.car, x.wet, x.pos), '[]')
  from (select r.*, coalesce(d.name, p.display_name, 'Sin nombre') who, coalesce(r.user_id = auth.uid(), false) mine,
          row_number() over (partition by r.board, r.car, r.wet order by r.ms, r.set_at) pos
        from private.sim_records r join public.profiles p on p.id = r.user_id left join public.drivers d on d.id = p.driver_id
        where r.removed_at is null) x
  where x.pos <= 20 or x.mine
$$;

create or replace function public.sim_record_remove(p_id bigint) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not private.is_admin() then raise exception 'Sólo un admin puede sacar un récord.'; end if;
  update private.sim_records set removed_at = now(), removed_by = auth.uid() where id = p_id and removed_at is null;
end $$;

revoke all on function public.sim_lap(jsonb), public.sim_board(), public.sim_record_remove(bigint) from public, anon;
grant execute on function public.sim_lap(jsonb), public.sim_record_remove(bigint) to authenticated;
grant execute on function public.sim_board() to anon, authenticated;
