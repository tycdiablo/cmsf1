-- Etapa 2: simulación, transmisión en vivo y verificación (commit–reveal).
--
-- Qué es público y qué no:
--   race_sims             público. Entradas congeladas + hash publicado antes de la largada;
--                         la semilla aparece recién cuando termina la transmisión.
--   qualifying_results    público a partir de reveal_at (5 min antes de la largada).
--   private.race_laps     privado. Sólo sale por live_feed() con reveal_at <= now().
--   private.race_events   privado. Ídem (minuto a minuto y radios).
--   private.race_weather  privado. Ídem (clima y bandera por vuelta).
--   private.race_sim_secrets  semilla y resultados hasta el final. Nadie lo lee por la API.
-- Los resultados entran a race_results (y suman a las tablas) sólo cuando termina la transmisión.

-- ───────────── Temporada oculta para carreras de prueba
alter table public.seasons add column hidden boolean not null default false;

insert into public.seasons (number, name, status, source, hidden, notes)
values (99, 'Pruebas', 'futura', 'cmsf1', true,
        'Temporada oculta para probar la simulación. No aparece en la web ni suma a ningún campeonato.')
on conflict (number) do nothing;

-- Parrilla de prueba: la de la Temporada 3
insert into public.season_entries (season_id, driver_id, team_id)
select (select id from public.seasons where number = 99), e.driver_id, e.team_id
from public.season_entries e join public.seasons s on s.id = e.season_id
where s.number = 3
on conflict do nothing;

-- ───────────── Datos de circuito que usa el motor (los cargan los admins)
alter table public.circuits
  add column pit_loss_s numeric(4,1) check (pit_loss_s between 5 and 60),
  add column turns smallint check (turns between 1 and 40);
comment on column public.circuits.base_lap_s is 'Tiempo de vuelta de referencia en seco (s). Si falta, el motor usa 90 s.';
comment on column public.circuits.laps is 'Vueltas de la carrera real. La carrera simulada usa settings.race_distance_pct de esto (57 si falta).';
comment on column public.circuits.pit_loss_s is 'Tiempo que se pierde pasando por boxes, sin contar la detención (s). 21 si falta.';

-- ───────────── Atributos de los autos (sólo lectura: los cambia el I+D, etapa 3)
create table public.car_attributes (
  season_id   smallint not null references public.seasons (id) on delete cascade,
  team_id     smallint not null references public.teams (id) on delete cascade,
  power       smallint not null default 50 check (power between 0 and 100),
  drag        smallint not null default 50 check (drag between 0 and 100),
  downforce   smallint not null default 50 check (downforce between 0 and 100),
  grip        smallint not null default 50 check (grip between 0 and 100),
  efficiency  smallint not null default 50 check (efficiency between 0 and 100),
  tyre_wear   smallint not null default 50 check (tyre_wear between 0 and 100),
  reliability smallint not null default 50 check (reliability between 0 and 100),
  pit_crew    smallint not null default 50 check (pit_crew between 0 and 100),
  updated_at  timestamptz not null default now(),
  primary key (season_id, team_id)
);
create index car_attributes_team_idx on public.car_attributes (team_id);
alter table public.car_attributes enable row level security;
create policy "lectura publica" on public.car_attributes for select to anon, authenticated using (true);
-- Sin políticas de escritura: nadie (ni los admins) puede editarlos desde la API.
create trigger audit_car_attributes after insert or update or delete on public.car_attributes
  for each row execute function private.audit();

insert into public.car_attributes (season_id, team_id)
select s.id, t.id from public.seasons s cross join public.teams t
where (s.status = 'activa' and t.active) or s.number = 99 and t.id in (
  select e.team_id from public.season_entries e where e.season_id = s.id)
on conflict do nothing;

-- ───────────── Simulaciones
create table public.race_sims (
  id             bigint generated always as identity primary key,
  race_id        smallint not null references public.races (id) on delete cascade,
  session        public.session_kind not null default 'carrera',
  engine_version text not null,
  input          jsonb not null,
  input_hash     text not null,          -- SHA-256(semilla | entradas), publicado antes de largar
  output_hash    text not null,          -- huella del resultado completo, también publicada antes
  seed           text,                   -- se publica al terminar la transmisión
  status         text not null default 'programada' check (status in ('programada', 'en_vivo', 'terminada', 'anulada')),
  laps_total     smallint not null,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  live_scale     numeric(10,6) not null, -- ms de transmisión por ms simulado
  quali_reveal_at timestamptz not null,
  created_by     uuid references auth.users (id) on delete set null,
  created_by_name text,
  cancel_reason  text,
  created_at     timestamptz not null default now()
);
create unique index race_sims_one_active on public.race_sims (race_id, session) where status <> 'anulada';
create index race_sims_race_idx on public.race_sims (race_id);
create index race_sims_created_by_idx on public.race_sims (created_by);
alter table public.race_sims enable row level security;
create policy "lectura publica" on public.race_sims for select to anon, authenticated using (true);
create trigger audit_race_sims after insert or update or delete on public.race_sims
  for each row execute function private.audit();

create table private.race_sim_secrets (
  sim_id  bigint primary key references public.race_sims (id) on delete cascade,
  seed    text not null,
  results jsonb not null,
  fastest jsonb
);

create table public.qualifying_results (
  sim_id    bigint not null references public.race_sims (id) on delete cascade,
  race_id   smallint not null references public.races (id) on delete cascade,
  driver_id smallint not null references public.drivers (id) on delete cascade,
  pos       smallint not null,
  q1_ms     integer,
  q2_ms     integer,
  q3_ms     integer,
  reveal_at timestamptz not null,
  primary key (sim_id, driver_id)
);
create index qualifying_results_race_idx on public.qualifying_results (race_id);
create index qualifying_results_driver_idx on public.qualifying_results (driver_id);
alter table public.qualifying_results enable row level security;
create policy "lectura cuando se revela" on public.qualifying_results for select to anon, authenticated
  using (reveal_at <= now());

create table private.race_laps (
  sim_id    bigint not null references public.race_sims (id) on delete cascade,
  lap       smallint not null,
  driver_id smallint not null,
  pos       smallint,
  lap_ms    integer,
  total_ms  integer not null,
  gap_ms    integer,
  int_ms    integer,
  tyre      text not null,
  tyre_age  smallint not null,
  pits      smallint not null,
  status    text not null,
  pen_ms    integer not null default 0,
  reveal_at timestamptz not null,
  primary key (sim_id, lap, driver_id)
);
create index race_laps_reveal_idx on private.race_laps (sim_id, reveal_at);

create table private.race_events (
  sim_id    bigint not null references public.race_sims (id) on delete cascade,
  seq       integer not null,
  t_ms      integer not null,
  lap       smallint not null,
  kind      text not null,
  text      text not null,
  radio     text,
  drivers   smallint[] not null default '{}',
  reveal_at timestamptz not null,
  primary key (sim_id, seq)
);
create index race_events_reveal_idx on private.race_events (sim_id, reveal_at);

create table private.race_weather (
  sim_id    bigint not null references public.race_sims (id) on delete cascade,
  lap       smallint not null,
  data      jsonb not null,
  reveal_at timestamptz not null,
  primary key (sim_id, lap)
);

revoke all on private.race_sim_secrets, private.race_laps, private.race_events, private.race_weather
  from public, anon, authenticated;

-- ───────────── Guardar una simulación (sólo la Edge Function, con la service role)
create or replace function public.store_race_sim(p jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_start timestamptz := (p ->> 'starts_at')::timestamptz; v_scale numeric := (p ->> 'live_scale')::numeric;
begin
  if exists (select 1 from public.race_sims where race_id = (p ->> 'race_id')::smallint
             and session = (p ->> 'session')::public.session_kind and status <> 'anulada') then
    raise exception 'Esa carrera ya tiene una simulación. Anulala primero (queda registrado).';
  end if;
  insert into public.race_sims (race_id, session, engine_version, input, input_hash, output_hash, laps_total,
                                starts_at, ends_at, live_scale, quali_reveal_at, created_by, created_by_name)
  values ((p ->> 'race_id')::smallint, (p ->> 'session')::public.session_kind, p ->> 'engine_version', p -> 'input',
          p ->> 'input_hash', p ->> 'output_hash', (p ->> 'laps_total')::smallint, v_start,
          (p ->> 'ends_at')::timestamptz, v_scale, (p ->> 'quali_reveal_at')::timestamptz,
          (p ->> 'created_by')::uuid, p ->> 'created_by_name')
  returning id into v_id;

  insert into private.race_sim_secrets (sim_id, seed, results, fastest)
  values (v_id, p ->> 'seed', p -> 'results', p -> 'fastest');

  insert into public.qualifying_results (sim_id, race_id, driver_id, pos, q1_ms, q2_ms, q3_ms, reveal_at)
  select v_id, (p ->> 'race_id')::smallint, (q ->> 'driver_id')::smallint, (q ->> 'pos')::smallint,
         (q ->> 'q1')::integer, (q ->> 'q2')::integer, (q ->> 'q3')::integer, (p ->> 'quali_reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'quali') q;

  insert into private.race_laps (sim_id, lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status, pen_ms, reveal_at)
  select v_id, (l ->> 'lap')::smallint, (l ->> 'driver_id')::smallint, (l ->> 'pos')::smallint, (l ->> 'lap_ms')::integer,
         (l ->> 'total_ms')::integer, (l ->> 'gap_ms')::integer, (l ->> 'int_ms')::integer, l ->> 'tyre',
         (l ->> 'tyre_age')::smallint, (l ->> 'pits')::smallint, l ->> 'status', (l ->> 'pen_ms')::integer,
         (l ->> 'reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'laps') l;

  insert into private.race_events (sim_id, seq, t_ms, lap, kind, text, radio, drivers, reveal_at)
  select v_id, (e.ord - 1)::integer, (e.v ->> 't')::integer, (e.v ->> 'lap')::smallint, e.v ->> 'kind', e.v ->> 'text',
         e.v ->> 'radio', coalesce((select array_agg(x::smallint) from jsonb_array_elements_text(e.v -> 'drivers') x), '{}'),
         (e.v ->> 'reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'events') with ordinality e(v, ord);

  insert into private.race_weather (sim_id, lap, data, reveal_at)
  select v_id, (w ->> 'lap')::smallint, w - 'reveal_at', (w ->> 'reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'weather') w;

  return v_id;
end $$;
revoke execute on function public.store_race_sim(jsonb) from public, anon, authenticated;
grant execute on function public.store_race_sim(jsonb) to service_role;

-- ───────────── Anular una simulación antes de la largada (queda registrado con motivo)
create or replace function public.cancel_race_sim(p_sim bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.race_sims;
begin
  if not private.is_admin() then raise exception 'Sólo los admins pueden anular una simulación.'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'Escribí el motivo.'; end if;
  select * into s from public.race_sims where id = p_sim for update;
  if s.id is null then raise exception 'No existe.'; end if;
  if s.status <> 'programada' or s.starts_at <= now() + interval '5 minutes' then
    raise exception 'Sólo se puede anular hasta 5 minutos antes de la largada.';
  end if;
  -- La semilla se publica igual: así cualquiera ve qué carrera se anuló.
  update public.race_sims set status = 'anulada', cancel_reason = trim(p_reason) || ' (' || private.actor_name() || ')',
         seed = (select seed from private.race_sim_secrets where sim_id = p_sim)
  where id = p_sim;
  delete from public.qualifying_results where sim_id = p_sim;
end $$;
revoke execute on function public.cancel_race_sim(bigint, text) from public, anon;

-- ───────────── Lo que ya se puede ver de una transmisión
create or replace function private.sim_visible(p_sim bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.race_sims where id = p_sim and status <> 'anulada')
$$;
create or replace function public.live_feed(p_sim bigint, p_after_lap smallint default 0, p_after_seq integer default -1)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'now', now(),
    'laps', coalesce((select jsonb_agg(jsonb_build_object('lap', lap, 'driver_id', driver_id, 'pos', pos, 'lap_ms', lap_ms,
              'total_ms', total_ms, 'gap_ms', gap_ms, 'int_ms', int_ms, 'tyre', tyre, 'tyre_age', tyre_age, 'pits', pits,
              'status', status, 'pen_ms', pen_ms) order by lap, total_ms)
            from private.race_laps where sim_id = p_sim and private.sim_visible(p_sim) and lap > p_after_lap and reveal_at <= now()), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('seq', seq, 't', t_ms, 'lap', lap, 'kind', kind, 'text', text,
              'radio', radio, 'drivers', drivers) order by seq)
            from private.race_events where sim_id = p_sim and private.sim_visible(p_sim) and seq > p_after_seq and reveal_at <= now()), '[]'),
    'weather', coalesce((select jsonb_agg(data order by lap)
            from private.race_weather where sim_id = p_sim and private.sim_visible(p_sim) and lap > p_after_lap and reveal_at <= now()), '[]')
  )
$$;
grant execute on function public.live_feed(bigint, smallint, integer) to anon, authenticated;

-- ───────────── Reloj: arranca y cierra transmisiones (pg_cron, cada minuto)
create or replace function private.race_clock()
returns void language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  -- Arrancan
  for s in select * from public.race_sims where status = 'programada' and starts_at <= now() loop
    update public.race_sims set status = 'en_vivo' where id = s.id;
    update public.races set status = 'en_vivo' where id = s.race_id and status = 'programada';
  end loop;
  -- Terminan: se publican semilla y resultados, y recién ahí suman puntos
  for s in select * from public.race_sims where status = 'en_vivo' and ends_at <= now() loop
    delete from public.race_results where race_id = s.race_id and session = s.session;
    insert into public.race_results (race_id, session, driver_id, team_id, position, status, grid, fastest_lap, time_text)
    select s.race_id, s.session, (r ->> 'driver_id')::smallint, (r ->> 'team_id')::smallint, (r ->> 'position')::smallint,
           (r ->> 'status')::public.result_status, (r ->> 'grid')::smallint, coalesce((r ->> 'fastest_lap')::boolean, false),
           r ->> 'time_text'
    from private.race_sim_secrets x cross join jsonb_array_elements(x.results) r
    where x.sim_id = s.id;
    update public.race_sims set status = 'terminada', seed = (select seed from private.race_sim_secrets where sim_id = s.id)
    where id = s.id;
    if s.session = 'carrera' then
      update public.races set status = 'terminada',
             pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
      where id = s.race_id;
    end if;
  end loop;
end $$;

create extension if not exists pg_cron;
select cron.schedule('cmsf1-race-clock', '* * * * *', $$select private.race_clock()$$);
