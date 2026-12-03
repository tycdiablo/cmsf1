-- ═══════════════════════════════════════════════════════════════════
-- Etapa 4: noticias con IA (cola de aprobación) y comunidad
--   · news: tipo de nota, modelo usado, datos de origen y quién la revisó.
--     Ninguna nota generada se publica sola: entra como 'pendiente'.
--   · Piloto del Día: un voto por cuenta, abierto durante la carrera y hasta
--     30 minutos después. Al cerrar se fija el ganador en races.driver_of_day_id.
--   · Prode: podio pronosticado antes del parc fermé, puntos y ranking por temporada.
-- ═══════════════════════════════════════════════════════════════════

-- ───────────── Noticias
alter table public.news
  add column kind text not null default 'manual'
    check (kind in ('manual', 'cronica', 'figura', 'estrategia', 'previa', 'auge', 'silly')),
  add column ai_model text,
  add column source jsonb,
  add column reviewed_by_name text,
  add column reviewed_at timestamptz;

-- Una nota de IA sólo se publica si un admin la revisa (queda registrado quién)
create or replace function private.news_review_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.ai_generated and new.status = 'publicada' and (tg_op = 'INSERT' or old.status <> 'publicada') then
    if not private.is_admin() then raise exception 'Sólo un admin puede publicar una nota redactada con IA.'; end if;
    new.reviewed_by_name := private.actor_name();
    new.reviewed_at := now();
  end if;
  return new;
end $$;
create trigger news_review_guard before insert or update on public.news
  for each row execute function private.news_review_guard();

-- Pedido de notas a la Edge Function (lo usan el reloj de carrera y el panel)
create or replace function private.request_news(p_race smallint, p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/generate-news',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('race_id', p_race, 'kind', p_kind),
    timeout_milliseconds := 120000
  );
end $$;

-- ───────────── Piloto del Día
alter table public.races add column dotd_closed boolean not null default false;

create table public.driver_of_day_votes (
  race_id    smallint not null references public.races (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  driver_id  smallint not null references public.drivers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (race_id, user_id)
);
create index dotd_votes_driver_idx on public.driver_of_day_votes (driver_id);
create index dotd_votes_user_idx on public.driver_of_day_votes (user_id);
alter table public.driver_of_day_votes enable row level security;
-- Cada uno ve su propio voto; el conteo sale por dotd_tally
create policy "mi voto" on public.driver_of_day_votes for select to authenticated using (user_id = (select auth.uid()));

-- Ventana de votación: desde la largada de la carrera hasta 30 min después de la bandera a cuadros
create or replace function private.dotd_window(p_race smallint)
returns table (opens timestamptz, closes timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.starts_at, s.ends_at + interval '30 minutes'
  from public.race_sims s
  where s.race_id = p_race and s.session = 'carrera' and s.status in ('en_vivo', 'terminada', 'programada')
  order by s.id desc limit 1
$$;

create or replace function public.vote_driver_of_day(p_race smallint, p_driver smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare w record; v_season smallint;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión para votar.'; end if;
  select * into w from private.dotd_window(p_race);
  if w.opens is null or now() < w.opens then raise exception 'La votación abre cuando larga la carrera.'; end if;
  if now() > w.closes then raise exception 'La votación ya cerró.'; end if;
  select season_id into v_season from public.races where id = p_race;
  if not exists (select 1 from public.season_entries where season_id = v_season and driver_id = p_driver) then
    raise exception 'Ese piloto no corre esta carrera.';
  end if;
  insert into public.driver_of_day_votes (race_id, user_id, driver_id) values (p_race, auth.uid(), p_driver)
  on conflict (race_id, user_id) do update set driver_id = excluded.driver_id, created_at = now();
end $$;

-- Resultados de la votación: porcentajes públicos sólo cuando cierra (para no condicionar)
create or replace function public.dotd_tally(p_race smallint)
returns table (driver_id smallint, votes integer, pct numeric, open boolean, closes timestamptz, total integer)
language sql stable security definer set search_path = '' as $$
  with w as (select * from private.dotd_window(p_race)),
       t as (select v.driver_id, count(*)::int n from public.driver_of_day_votes v where v.race_id = p_race group by 1),
       tot as (select coalesce(sum(n), 0)::int s from t)
  select t.driver_id, t.n, round(100.0 * t.n / nullif(tot.s, 0), 1), now() <= w.closes, w.closes, tot.s
  from t, tot, w
  where now() > w.closes or private.is_admin()
  union all
  -- Mientras está abierta sólo se publica el total de votos
  select null, null, null, true, w.closes, tot.s from tot, w where now() <= w.closes and not private.is_admin()
$$;

-- ───────────── Prode
create table public.predictions (
  race_id    smallint not null references public.races (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  p1         smallint not null references public.drivers (id),
  p2         smallint not null references public.drivers (id),
  p3         smallint not null references public.drivers (id),
  updated_at timestamptz not null default now(),
  primary key (race_id, user_id),
  check (p1 <> p2 and p1 <> p3 and p2 <> p3)
);
create index predictions_user_idx on public.predictions (user_id);
create index predictions_p1_idx on public.predictions (p1);
create index predictions_p2_idx on public.predictions (p2);
create index predictions_p3_idx on public.predictions (p3);
alter table public.predictions enable row level security;

-- Cierre del prode: cuando empieza el parc fermé de esa carrera
create or replace function private.prode_deadline(p_race smallint)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select r.starts_at - make_interval(hours => st.parc_ferme_hours) from public.races r, public.settings st where r.id = p_race
$$;

create policy "mi pronostico o carrera cerrada" on public.predictions for select to anon, authenticated
  using (user_id = (select auth.uid()) or now() >= private.prode_deadline(race_id));

create or replace function public.set_prediction(p_race smallint, p_p1 smallint, p_p2 smallint, p_p3 smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_season smallint; v_status public.race_status; v_deadline timestamptz;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión para jugar al prode.'; end if;
  select season_id, status into v_season, v_status from public.races where id = p_race;
  if v_season is null then raise exception 'No existe esa carrera.'; end if;
  v_deadline := private.prode_deadline(p_race);
  if v_status <> 'programada' or v_deadline is null or now() >= v_deadline then
    raise exception 'El prode de esta carrera ya cerró (cierra al empezar el parc fermé).';
  end if;
  if p_p1 = p_p2 or p_p1 = p_p3 or p_p2 = p_p3 then raise exception 'Elegí tres pilotos distintos.'; end if;
  if (select count(*) from public.season_entries where season_id = v_season and driver_id in (p_p1, p_p2, p_p3)) < 3 then
    raise exception 'Algún piloto no corre esta temporada.';
  end if;
  insert into public.predictions (race_id, user_id, p1, p2, p3) values (p_race, auth.uid(), p_p1, p_p2, p_p3)
  on conflict (race_id, user_id) do update set p1 = excluded.p1, p2 = excluded.p2, p3 = excluded.p3, updated_at = now();
end $$;

-- Puntos: 3 por piloto en su posición exacta, 1 si está en el podio en otro lugar, +2 si acierta el podio exacto (máx. 11)
create or replace function private.prode_points(p_race smallint, p1 smallint, p2 smallint, p3 smallint)
returns integer language sql stable security definer set search_path = '' as $$
  with res as (
    select array_agg(driver_id order by position) a from public.race_results
    where race_id = p_race and session = 'carrera' and status = 'fin' and position between 1 and 3
  )
  select case when res.a is null or cardinality(res.a) < 3 then null else
    (case when res.a[1] = p1 then 3 when p1 = any(res.a) then 1 else 0 end)
    + (case when res.a[2] = p2 then 3 when p2 = any(res.a) then 1 else 0 end)
    + (case when res.a[3] = p3 then 3 when p3 = any(res.a) then 1 else 0 end)
    + (case when res.a[1] = p1 and res.a[2] = p2 and res.a[3] = p3 then 2 else 0 end) end
  from res
$$;

create or replace function public.prode_ranking(p_season smallint)
returns table (user_id uuid, name text, points integer, races integer, perfect integer)
language sql stable security definer set search_path = '' as $$
  with sc as (
    select p.user_id, private.prode_points(p.race_id, p.p1, p.p2, p.p3) pts
    from public.predictions p join public.races r on r.id = p.race_id
    where r.season_id = p_season and r.status = 'terminada'
  )
  select sc.user_id, coalesce(pr.display_name, 'Fan'), sum(pts)::int, count(*)::int, count(*) filter (where pts = 11)::int
  from sc left join public.profiles pr on pr.id = sc.user_id
  where pts is not null
  group by sc.user_id, pr.display_name
  order by 3 desc, 5 desc, 2
$$;

-- Puntos de mis pronósticos (para "Mi prode")
create or replace function public.my_predictions(p_season smallint)
returns table (race_id smallint, p1 smallint, p2 smallint, p3 smallint, points integer)
language sql stable security definer set search_path = '' as $$
  select p.race_id, p.p1, p.p2, p.p3, private.prode_points(p.race_id, p.p1, p.p2, p.p3)
  from public.predictions p join public.races r on r.id = p.race_id
  where p.user_id = auth.uid() and r.season_id = p_season
$$;

revoke all on function public.vote_driver_of_day(smallint, smallint), public.set_prediction(smallint, smallint, smallint, smallint), public.my_predictions(smallint) from public, anon;
grant execute on function public.vote_driver_of_day(smallint, smallint), public.set_prediction(smallint, smallint, smallint, smallint), public.my_predictions(smallint) to authenticated;
grant execute on function public.dotd_tally(smallint), public.prode_ranking(smallint) to anon, authenticated;

-- ───────────── Reloj: al terminar la carrera pide las notas; 30 min después cierra el Piloto del Día
create or replace function private.race_clock()
returns void language plpgsql security definer set search_path = '' as $$
declare s record; rc record;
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
    update public.race_sims set status = 'terminada' where id = s.id;
    perform private.reveal_sim(s.id);
    if s.session = 'carrera' then
      update public.races set status = 'terminada',
             pole_driver_id = coalesce(pole_driver_id, (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1))
      where id = s.race_id;
    else
      update public.races set status = 'programada' where id = s.race_id and status = 'en_vivo';
      if s.session = 'clasificacion' then
        update public.races set pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
        where id = s.race_id;
      end if;
    end if;
    perform private.race_money(s.id);
    -- Crónica automática (queda pendiente de aprobación). No en la temporada de pruebas.
    if s.session = 'carrera' and not exists (
      select 1 from public.races ra join public.seasons se on se.id = ra.season_id where ra.id = s.race_id and se.hidden
    ) then
      perform private.request_news(s.race_id, 'cronica');
    end if;
  end loop;
  -- Cierre del Piloto del Día
  for rc in
    select ra.id, w.closes from public.races ra cross join lateral private.dotd_window(ra.id) w
    where not ra.dotd_closed and ra.status = 'terminada' and w.closes <= now()
  loop
    update public.races set dotd_closed = true,
      driver_of_day_id = coalesce((select v.driver_id from public.driver_of_day_votes v where v.race_id = rc.id
                                   group by v.driver_id order by count(*) desc, min(v.created_at) limit 1), driver_of_day_id)
    where id = rc.id;
  end loop;
end $$;

-- Las carreras históricas (sin simulación) no tienen votación
update public.races set dotd_closed = true where status = 'terminada';

