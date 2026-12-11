-- Valoraciones dinámicas nuevas: la IA propone los deltas tras cada carrera/sprint y un admin los aprueba.
-- Reemplaza la métrica de "posición esperada" (castigaba al que remitaba si se esperaba que anduviera adelante).
-- Métrica de respaldo (si la IA está apagada): remontada desde la grilla + duelo con el compañero +
-- podio/victoria/vuelta rápida; abandono por accidente propio resta, por falla mecánica no.
-- Topes: ±2 por carrera y ±5 en tres carreras seguidas (igual que antes).

insert into public.feature_flags (key, label, description, enabled)
values ('ai_ratings', 'Valoraciones por IA tras cada carrera',
        'Al terminar cada carrera o sprint, la IA propone cuánto sube o baja la valoración de cada piloto (según remontada, duelo con el compañero, podio y abandonos). La propuesta queda pendiente en Panel → Valoraciones y recién al aprobarla un admin se aplican. Si está apagado, se aplica la fórmula automática de siempre.',
        true)
on conflict (key) do nothing;

create table if not exists public.rating_proposals (
  id            bigint generated always as identity primary key,
  season_id     smallint references public.seasons(id) on delete set null,
  race_id       smallint references public.races(id) on delete set null,
  session       text not null,
  sim_id        bigint references public.race_sims(id) on delete set null,
  proposals     jsonb not null default '[]',
  ai_model      text,
  status        text not null default 'pendiente' check (status in ('pendiente', 'aprobada', 'rechazada')),
  created_by_name text,
  reviewed_by_name text,
  created_at    timestamptz not null default now(),
  reviewed_at   timestamptz
);
create index rating_proposals_sim_idx on public.rating_proposals (sim_id, created_at desc);
alter table public.rating_proposals enable row level security;
drop policy if exists "valoraciones: admin lee" on public.rating_proposals;
create policy "valoraciones: admin lee" on public.rating_proposals for select to authenticated
  using ((select private.is_admin()));
drop policy if exists "valoraciones: admin resuelve" on public.rating_proposals;
create policy "valoraciones: admin resuelve" on public.rating_proposals for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create or replace function private.request_rating_proposal(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/ai-assist',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('sim_id', p_sim, 'kind', 'race_ratings'),
    timeout_milliseconds := 120000
  );
end $$;

create or replace function public.review_rating_proposal(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; it jsonb; v_delta int; v_recent numeric; old_r int; new_r int;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede aprobar valoraciones.'; end if;
  if p_status not in ('aprobada', 'rechazada') then raise exception 'Estado inválido: aprobada o rechazada.'; end if;
  select * into p from public.rating_proposals where id = p_id for update;
  if p.id is null then raise exception 'No existe esa propuesta.'; end if;
  if p.status <> 'pendiente' then raise exception 'Esta propuesta ya fue revisada.'; end if;
  if p_status = 'aprobada' then
    for it in select * from jsonb_array_elements(p.proposals) loop
      if coalesce(it ->> 'driver_id', '') !~ '^[0-9]+$' then continue; end if;
      select rating into old_r from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if old_r is null then continue; end if;
      v_delta := least(2, greatest(-2, round(coalesce((it ->> 'delta')::numeric, 0))::int));
      select coalesce(sum(x.delta), 0) into v_recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = (it ->> 'driver_id')::smallint order by l.at desc, l.id desc limit 2) x;
      if v_delta < 0 then v_delta := least(0, greatest(v_delta, -5 - v_recent::int));
      elsif v_delta > 0 then v_delta := least(v_delta, 5 - v_recent::int); end if;
      new_r := greatest(1, least(100, old_r + v_delta));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values ((it ->> 'driver_id')::smallint, p.race_id, p.session, new_r - old_r, old_r, new_r, 'IA: ' || coalesce(nullif(trim(it ->> 'reason'), ''), 'Propuesta de valoración'));
      if new_r <> old_r then update public.drivers set rating = new_r where id = (it ->> 'driver_id')::smallint; end if;
    end loop;
  end if;
  update public.rating_proposals set status = p_status, reviewed_by_name = private.actor_name(), reviewed_at = now() where id = p_id;
end $$;
revoke all on function public.review_rating_proposal(bigint, text) from public, anon;
grant execute on function public.review_rating_proposal(bigint, text) to authenticated;

CREATE OR REPLACE FUNCTION private.after_race_hooks(p_sim bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s record; n int; r record; delta numeric; recent numeric; t record; why text; old_r int; new_r int; v_mate smallint;
begin
  select rs.id, rs.race_id, rs.session::text as session, ra.season_id, se.hidden, se.source into s
  from public.race_sims rs join public.races ra on ra.id = rs.race_id join public.seasons se on se.id = ra.season_id
  where rs.id = p_sim;
  if s.id is null or s.hidden or s.source <> 'cmsf1' then return; end if;

  perform private.make_repair_reports(p_sim);

  if private.flag('parts') then
    update public.part_units set condition = greatest(0, condition - case when s.session = 'carrera' then 35 when s.session = 'sprint' then 12 else 5 end)
    where season_id = s.season_id and status = 'montada';
    -- Choques: cada accidente de un piloto del equipo rompe 40 puntos más de las piezas montadas
    for t in
      select e.team_id, count(*) as crashes
      from (select unnest(ev.drivers) as driver_id from private.race_events ev where ev.sim_id = p_sim and ev.kind = 'crash') c
      join public.season_entries e on e.season_id = s.season_id and e.driver_id = c.driver_id
      group by e.team_id
    loop
      update public.part_units set condition = greatest(0, condition - 40 * t.crashes)
      where season_id = s.season_id and team_id = t.team_id and status = 'montada';
    end loop;
    update public.part_units set status = 'gastada' where season_id = s.season_id and status = 'montada' and condition <= 0;
    for t in select distinct pu.team_id from public.part_units pu where pu.season_id = s.season_id loop
      perform private.recompute_car(s.season_id, t.team_id);
    end loop;
  end if;

  if private.flag('dynamic_rating') and s.session in ('carrera', 'sprint') then
    if private.flag('ai_ratings') then
      -- La IA propone los deltas y un admin los aprueba en Panel → Valoraciones (nada se aplica solo)
      perform private.request_rating_proposal(p_sim);
    else
      select count(*) into n from public.race_results where race_id = s.race_id and session::text = s.session;
      for r in
        select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text, rr.team_id
        from public.race_results rr join public.drivers d on d.id = rr.driver_id
        where rr.race_id = s.race_id and rr.session::text = s.session
      loop
        if exists (select 1 from public.driver_rating_log l where l.driver_id = r.driver_id and l.race_id = s.race_id and l.session = s.session) then continue; end if;
        if r.st = 'dns' then continue; end if;
        if r.st <> 'fin' then
          if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
          else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
        else
          select min(rr2.position) into v_mate from public.race_results rr2
          where rr2.race_id = s.race_id and rr2.session::text = s.session and rr2.team_id = r.team_id and rr2.driver_id <> r.driver_id and rr2.status = 'fin';
          delta := round((coalesce(r.grid, r.pos) - r.pos)::numeric * 0.30
                       + (coalesce(v_mate, r.pos) - r.pos)::numeric * 0.35
                       + (case when r.pos <= 3 then 0.5 else 0 end)
                       + (case when r.pos = 1 then 0.5 else 0 end)
                       + (case when r.fastest_lap then 0.5 else 0 end));
          why := format('P%s (largó P%s)%s', r.pos, coalesce(r.grid, r.pos), case when v_mate is not null then format(', compañero P%s', v_mate) else '' end);
        end if;
        if s.session = 'sprint' then delta := delta / 2; end if;
        delta := round(least(2, greatest(-2, delta)));
        select coalesce(sum(x.delta), 0) into recent
        from (select l.delta from public.driver_rating_log l where l.driver_id = r.driver_id order by l.at desc, l.id desc limit 2) x;
        if delta < 0 then delta := least(0, greatest(delta, -5 - recent));
        elsif delta > 0 then delta := greatest(0, least(delta, 5 - recent)); end if;
        old_r := r.rating;
        new_r := greatest(1, least(100, old_r + delta::int));
        insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
        values (r.driver_id, s.race_id, s.session, (new_r - old_r), old_r, new_r, why);
        if new_r <> old_r then update public.drivers set rating = new_r where id = r.driver_id; end if;
      end loop;
    end if;
  end if;
end $function$;
