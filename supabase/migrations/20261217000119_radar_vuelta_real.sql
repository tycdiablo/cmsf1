-- Radar de lluvia en carrera/sprint: el clima cambia por VUELTA (la del líder). Antes el radar sacaba la vuelta dividiendo
-- el tiempo por una vuelta seca sin SC (base_ms); con lluvia las vueltas son más lentas y el radar se adelantaba
-- (en Little Saint James creía estar en la vuelta 25 con el líder en la 23: avisaba "para en ~1 min" y seguía lloviendo).
-- Ahora usa la última vuelta del líder que ya se vio en la transmisión y el ritmo de sus últimas 3 vueltas.
-- Prácticas y qualy siguen como antes (ahí el clima va por tiempo).
create or replace function public.weather_outlook(p_sim bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  s record; w record; t_ms double precision; idx int; n int; cur jsonb; k int; nxt jsonb; horizon int;
  soon jsonb := null; stops jsonb := null; early jsonb := null;
  lead_lap int; lead_t double precision; lap_avg double precision; eta double precision;
begin
  select id, starts_at, coalesce(nullif(live_scale, 0), 1) sc, status, session::text as session into s from public.race_sims where id = p_sim;
  if not found then return null; end if;
  select plan, base_ms into w from private.weather_plan where sim_id = p_sim;
  if not found then return jsonb_build_object('ready', false); end if;
  n := jsonb_array_length(w.plan);
  t_ms := (extract(epoch from (now() - s.starts_at)) * 1000 - 13000) / s.sc;   -- tiempo de la transmisión
  horizon := ceil(12 * 60000 / w.base_ms);
  if t_ms < 0 then
    for k in 0 .. least(n - 1, ceil(15 * 60000 / w.base_ms)::int) loop
      if ((w.plan -> k ->> 'rain')::int > 0) then early := jsonb_build_object('in_min', round((k * w.base_ms) / 60000.0), 'rain', (w.plan -> k ->> 'rain')::int); exit; end if;
    end loop;
    return jsonb_build_object('ready', true, 'pre', true, 'start', w.plan -> 0, 'early', early);
  end if;
  if s.status not in ('programada', 'en_vivo') then return jsonb_build_object('ready', true, 'over', true); end if;

  if s.session in ('carrera', 'sprint') then
    -- última vuelta completa del líder que ya se vio, y cuándo la terminó
    select l.lap, l.total_ms into lead_lap, lead_t from private.race_laps l
      where l.sim_id = p_sim and l.reveal_at <= now() and l.pos = 1 and l.total_ms is not null order by l.lap desc limit 1;
    select avg(x.lap_ms) into lap_avg from (
      select l.lap_ms from private.race_laps l where l.sim_id = p_sim and l.reveal_at <= now() and l.pos = 1 and l.lap_ms > 0
      order by l.lap desc limit 3) x;
    lead_lap := coalesce(lead_lap, 0); lead_t := coalesce(lead_t, 0); lap_avg := coalesce(lap_avg, w.base_ms);
    idx := least(n - 1, lead_lap);                 -- el líder va en la vuelta lead_lap + 1 → plan[lead_lap]
    cur := w.plan -> idx;
    horizon := ceil(12 * 60000 / lap_avg);
    for k in idx + 1 .. least(n - 1, idx + horizon) loop
      nxt := w.plan -> k;
      eta := lead_t + (k - lead_lap) * lap_avg - t_ms;   -- cuando el líder empieza la vuelta k + 1
      if (cur ->> 'rain')::int = 0 and (nxt ->> 'rain')::int > 0 and soon is null then
        soon := jsonb_build_object('in_min', greatest(1, round(eta / 60000.0)), 'rain', (nxt ->> 'rain')::int, 'in_laps', k - lead_lap);
      end if;
      if (cur ->> 'rain')::int > 0 and (nxt ->> 'rain')::int = 0 and stops is null then
        stops := jsonb_build_object('in_min', greatest(1, round(eta / 60000.0)), 'in_laps', k - lead_lap);
      end if;
    end loop;
    return jsonb_build_object('ready', true, 'pre', false, 'now', cur, 'soon', soon, 'stops', stops);
  end if;

  idx := least(n - 1, floor(t_ms / w.base_ms)::int);
  cur := w.plan -> idx;
  for k in idx + 1 .. least(n - 1, idx + horizon) loop
    nxt := w.plan -> k;
    if (cur ->> 'rain')::int = 0 and (nxt ->> 'rain')::int > 0 and soon is null then
      soon := jsonb_build_object('in_min', greatest(1, round((k * w.base_ms - t_ms) / 60000.0)), 'rain', (nxt ->> 'rain')::int);
    end if;
    if (cur ->> 'rain')::int > 0 and (nxt ->> 'rain')::int = 0 and stops is null then
      stops := jsonb_build_object('in_min', greatest(1, round((k * w.base_ms - t_ms) / 60000.0)));
    end if;
  end loop;
  return jsonb_build_object('ready', true, 'pre', false, 'now', cur, 'soon', soon, 'stops', stops);
end $$;
grant execute on function public.weather_outlook(bigint) to anon, authenticated;
