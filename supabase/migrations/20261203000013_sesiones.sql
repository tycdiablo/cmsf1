-- Horario y modo de cada sesión, decididos por los admins.
--   progresiva:  se sella antes y se transmite en vivo (ritmo real).
--   instantanea: se simula a la hora indicada y el resultado sale de una.
--   auto:        el servidor la simula solo (pg_cron + pg_net); si no, con el botón del panel.
create table public.race_sessions (
  race_id      smallint not null references public.races (id) on delete cascade,
  session      public.session_kind not null,
  starts_at    timestamptz not null,
  mode         text not null default 'progresiva' check (mode in ('progresiva', 'instantanea')),
  auto         boolean not null default false,
  lead_minutes smallint not null default 15 check (lead_minutes between 2 and 1440),
  duration_min smallint check (duration_min between 5 and 120),
  last_auto_try timestamptz,
  last_auto_error text,
  primary key (race_id, session)
);
alter table public.race_sessions enable row level security;
create policy "lectura publica" on public.race_sessions for select to anon, authenticated using (true);
create policy "admin escribe" on public.race_sessions for insert to authenticated with check ((select private.is_admin()));
create policy "admin edita" on public.race_sessions for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin borra" on public.race_sessions for delete to authenticated using ((select private.is_admin()));
create trigger audit_race_sessions after insert or update or delete on public.race_sessions
  for each row execute function private.audit();

-- Vueltas de clasificación / prácticas: tanda (Q1, Q2, Q3, FP) y si se la borraron
alter table private.race_laps add column segment text, add column deleted boolean not null default false;

-- Resultados de prácticas y clasificación (mejor tiempo y vueltas dadas)
alter table public.qualifying_results add column best_ms integer, add column laps smallint;

-- Guardar: ahora también tanda, vuelta borrada, mejor tiempo y vueltas
create or replace function public.store_race_sim(p jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if exists (select 1 from public.race_sims where race_id = (p ->> 'race_id')::smallint
             and session = (p ->> 'session')::public.session_kind and status <> 'anulada') then
    raise exception 'Esa sesión ya tiene una simulación. Anulala primero (queda registrado).';
  end if;
  insert into public.race_sims (race_id, session, engine_version, input, input_hash, output_hash, laps_total,
                                starts_at, ends_at, live_scale, quali_reveal_at, created_by, created_by_name)
  values ((p ->> 'race_id')::smallint, (p ->> 'session')::public.session_kind, p ->> 'engine_version', p -> 'input',
          p ->> 'input_hash', p ->> 'output_hash', (p ->> 'laps_total')::smallint, (p ->> 'starts_at')::timestamptz,
          (p ->> 'ends_at')::timestamptz, (p ->> 'live_scale')::numeric, (p ->> 'quali_reveal_at')::timestamptz,
          nullif(p ->> 'created_by', '')::uuid, p ->> 'created_by_name')
  returning id into v_id;

  insert into private.race_sim_secrets (sim_id, seed, results, fastest)
  values (v_id, p ->> 'seed', p -> 'results', p -> 'fastest');

  insert into public.qualifying_results (sim_id, race_id, driver_id, pos, q1_ms, q2_ms, q3_ms, best_ms, laps, reveal_at)
  select v_id, (p ->> 'race_id')::smallint, (q ->> 'driver_id')::smallint, (q ->> 'pos')::smallint,
         (q ->> 'q1')::integer, (q ->> 'q2')::integer, (q ->> 'q3')::integer, (q ->> 'best')::integer, (q ->> 'laps')::smallint,
         (p ->> 'quali_reveal_at')::timestamptz
  from jsonb_array_elements(p -> 'quali') q;

  insert into private.race_laps (sim_id, lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status, pen_ms, segment, deleted, reveal_at)
  select v_id, (l ->> 'lap')::smallint, (l ->> 'driver_id')::smallint, (l ->> 'pos')::smallint, (l ->> 'lap_ms')::integer,
         (l ->> 'total_ms')::integer, (l ->> 'gap_ms')::integer, (l ->> 'int_ms')::integer, l ->> 'tyre',
         (l ->> 'tyre_age')::smallint, (l ->> 'pits')::smallint, l ->> 'status', (l ->> 'pen_ms')::integer,
         l ->> 'segment', coalesce((l ->> 'deleted')::boolean, false), (l ->> 'reveal_at')::timestamptz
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

create or replace function public.live_feed(p_sim bigint, p_after_lap smallint default 0, p_after_seq integer default -1)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'now', now(),
    'laps', coalesce((select jsonb_agg(jsonb_build_object('lap', lap, 'driver_id', driver_id, 'pos', pos, 'lap_ms', lap_ms,
              'total_ms', total_ms, 'gap_ms', gap_ms, 'int_ms', int_ms, 'tyre', tyre, 'tyre_age', tyre_age, 'pits', pits,
              'status', status, 'pen_ms', pen_ms, 'segment', segment, 'deleted', deleted) order by lap, total_ms)
            from private.race_laps where sim_id = p_sim and private.sim_visible(p_sim) and lap > p_after_lap and reveal_at <= now()), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('seq', seq, 't', t_ms, 'lap', lap, 'kind', kind, 'text', text,
              'radio', radio, 'drivers', drivers) order by seq)
            from private.race_events where sim_id = p_sim and private.sim_visible(p_sim) and seq > p_after_seq and reveal_at <= now()), '[]'),
    'weather', coalesce((select jsonb_agg(data order by lap)
            from private.race_weather where sim_id = p_sim and private.sim_visible(p_sim) and lap > p_after_lap and reveal_at <= now()), '[]')
  )
$$;

-- Reloj: arranca y cierra cada sesión. Sólo carrera y sprint suman puntos.
create or replace function private.race_clock()
returns void language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  for s in select * from public.race_sims where status = 'programada' and starts_at <= now() loop
    update public.race_sims set status = 'en_vivo' where id = s.id;
    update public.races set status = 'en_vivo' where id = s.race_id and status = 'programada';
  end loop;
  for s in select * from public.race_sims where status = 'en_vivo' and ends_at <= now() loop
    if s.session in ('carrera', 'sprint') then
      delete from public.race_results where race_id = s.race_id and session = s.session;
      insert into public.race_results (race_id, session, driver_id, team_id, position, status, grid, fastest_lap, time_text)
      select s.race_id, s.session, (r ->> 'driver_id')::smallint, (r ->> 'team_id')::smallint, (r ->> 'position')::smallint,
             (r ->> 'status')::public.result_status, (r ->> 'grid')::smallint, coalesce((r ->> 'fastest_lap')::boolean, false),
             r ->> 'time_text'
      from private.race_sim_secrets x cross join jsonb_array_elements(x.results) r
      where x.sim_id = s.id;
    end if;
    update public.race_sims set status = 'terminada', seed = (select seed from private.race_sim_secrets where sim_id = s.id)
    where id = s.id;
    if s.session = 'carrera' then
      update public.races set status = 'terminada',
             pole_driver_id = coalesce(pole_driver_id, (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1))
      where id = s.race_id;
    else
      -- Terminó una sesión previa: la carrera vuelve a "programada"
      update public.races set status = 'programada' where id = s.race_id and status = 'en_vivo';
      if s.session = 'clasificacion' then
        update public.races set pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
        where id = s.race_id;
      end if;
    end if;
  end loop;
end $$;

-- ───────────── Simulación automática de sesiones (pg_net → Edge Function)
create extension if not exists pg_net;

-- Secreto compartido entre la base y la Edge Function. Se genera acá y nunca sale de la base:
-- la función lo compara con check_cron_secret().
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cmsf1_cron_secret', 'Llamadas automáticas a simulate-race');

create or replace function public.check_cron_secret(p text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cmsf1_cron_secret' and decrypted_secret = p)
$$;
revoke execute on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;

create or replace function private.auto_sessions()
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  for r in
    select rs.* from public.race_sessions rs
    where rs.auto
      and not exists (select 1 from public.race_sims x where x.race_id = rs.race_id and x.session = rs.session and x.status <> 'anulada')
      and (rs.last_auto_try is null or rs.last_auto_try < now() - interval '4 minutes')
      and ((rs.mode = 'progresiva' and now() >= rs.starts_at - make_interval(mins => rs.lead_minutes) and now() < rs.starts_at - interval '90 seconds')
        or (rs.mode = 'instantanea' and now() >= rs.starts_at and now() < rs.starts_at + interval '6 hours'))
  loop
    update public.race_sessions set last_auto_try = now() where race_id = r.race_id and session = r.session;
    perform net.http_post(
      url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/simulate-race',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      body := jsonb_build_object('race_id', r.race_id, 'session', r.session, 'auto', true)
    );
  end loop;
end $$;
select cron.schedule('cmsf1-auto-sessions', '* * * * *', $$select private.auto_sessions()$$);
