-- Al terminar una sesión que no es la carrera, el fin de semana vuelve a "programada" sólo si no hay OTRA sesión
-- de esa carrera en vivo (antes, si la P1 cerraba tarde con la P2 ya corriendo, la carrera dejaba de figurar en vivo).
-- No cambia nada más de la función (premios, noticias y piloto del día siguen igual).
create or replace function private.race_clock()
returns void language plpgsql security definer set search_path = '' as $function$
declare s record; rc record;
begin
  for s in select * from public.race_sims where status = 'programada' and starts_at <= now() loop
    update public.race_sims set status = 'en_vivo' where id = s.id;
    update public.races set status = 'en_vivo' where id = s.race_id and status = 'programada';
  end loop;
  for s in select * from public.race_sims where status = 'en_vivo' and ends_at <= now() and (not live or output_hash <> 'pendiente') loop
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
      update public.races set status = 'programada' where id = s.race_id and status = 'en_vivo'
        and not exists (select 1 from public.race_sims o where o.race_id = s.race_id and o.id <> s.id and o.status = 'en_vivo');
      if s.session = 'clasificacion' then
        update public.races set pole_driver_id = (select driver_id from public.qualifying_results where sim_id = s.id and pos = 1)
        where id = s.race_id;
      end if;
    end if;
    perform private.race_money(s.id);
    if s.session = 'carrera' and not exists (
      select 1 from public.races ra join public.seasons se on se.id = ra.season_id where ra.id = s.race_id and se.hidden
    ) then
      perform private.request_news(s.race_id, 'cronica');
    end if;
  end loop;
  for rc in
    select ra.id, w.closes from public.races ra cross join lateral private.dotd_window(ra.id) w
    where not ra.dotd_closed and ra.status = 'terminada' and w.closes <= now()
  loop
    update public.races set dotd_closed = true,
      driver_of_day_id = coalesce((select v.driver_id from public.driver_of_day_votes v where v.race_id = rc.id
                                   group by v.driver_id order by count(*) desc, min(v.created_at) limit 1), driver_of_day_id)
    where id = rc.id;
  end loop;
  -- Si quedó un fin de semana en "programada" con una sesión corriendo, se vuelve a poner en vivo
  update public.races ra set status = 'en_vivo'
  where ra.status = 'programada' and exists (select 1 from public.race_sims o where o.race_id = ra.id and o.status = 'en_vivo');
end $function$;
