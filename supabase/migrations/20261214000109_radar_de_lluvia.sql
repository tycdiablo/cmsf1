-- Radar de lluvia: el plan de clima de cada sesión en vivo (lo calcula live-tick con la semilla, igual que el motor)
-- queda privado; la página sólo puede preguntar cómo larga y si llueve en los próximos ~12 minutos de la transmisión.
create table if not exists private.weather_plan (
  sim_id bigint primary key references public.race_sims(id) on delete cascade,
  plan jsonb not null,           -- [{rain 0-100, wet 0-1}] uno por vuelta (carrera) o por tramo de una vuelta base (sesiones)
  base_ms integer not null,      -- duración de cada tramo
  created_at timestamptz not null default now()
);

-- Sesiones en vivo que empiezan dentro de 30 minutos (o ya empezaron) y todavía no tienen plan
create or replace function public.live_forecast_pending()
returns table(sim_id bigint) language sql stable security definer set search_path to '' as $$
  select s.id from public.race_sims s
  where s.live and s.status in ('programada', 'en_vivo') and s.starts_at <= now() + interval '30 minutes'
    and not exists (select 1 from private.weather_plan w where w.sim_id = s.id)
$$;

create or replace function public.live_save_forecast(p_sim bigint, p_plan jsonb, p_base integer)
returns void language sql security definer set search_path to '' as $$
  insert into private.weather_plan(sim_id, plan, base_ms) values (p_sim, p_plan, greatest(1000, p_base))
  on conflict (sim_id) do nothing
$$;
revoke all on function public.live_forecast_pending() from public, anon, authenticated;
revoke all on function public.live_save_forecast(bigint, jsonb, integer) from public, anon, authenticated;

-- Lo que ve cualquiera: cómo está para la largada y el radar (si empieza o para de llover en los próximos 12 minutos)
create or replace function public.weather_outlook(p_sim bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  s record; w record; t_ms double precision; idx int; n int; cur jsonb; k int; nxt jsonb; horizon int;
  soon jsonb := null; stops jsonb := null; early jsonb := null;
begin
  select id, starts_at, coalesce(nullif(live_scale, 0), 1) sc, status into s from public.race_sims where id = p_sim;
  if not found then return null; end if;
  select plan, base_ms into w from private.weather_plan where sim_id = p_sim;
  if not found then return jsonb_build_object('ready', false); end if;
  n := jsonb_array_length(w.plan);
  t_ms := (extract(epoch from (now() - s.starts_at)) * 1000 - 13000) / s.sc;   -- tiempo de la transmisión
  horizon := ceil(12 * 60000 / w.base_ms);
  if t_ms < 0 then
    -- Antes de largar: cómo larga y si llueve en los primeros 15 minutos
    for k in 0 .. least(n - 1, ceil(15 * 60000 / w.base_ms)::int) loop
      if ((w.plan -> k ->> 'rain')::int > 0) then early := jsonb_build_object('in_min', round((k * w.base_ms) / 60000.0), 'rain', (w.plan -> k ->> 'rain')::int); exit; end if;
    end loop;
    return jsonb_build_object('ready', true, 'pre', true, 'start', w.plan -> 0, 'early', early);
  end if;
  if s.status not in ('programada', 'en_vivo') then return jsonb_build_object('ready', true, 'over', true); end if;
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
