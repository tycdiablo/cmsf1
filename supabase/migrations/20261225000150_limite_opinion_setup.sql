-- Límite a la opinión del piloto sobre el setup: UNA por auto por cada práctica que ya arrancó (y una por los tests previos).
-- Las que no se usan se acumulan. Repetir la consulta con el mismo setup no gasta; sin consultas, devuelve la última guardada.
-- El jefe IA ajusta con la misma cuenta: un ajuste por consulta (antes, dos cada 20 minutos sin límite).
create table if not exists private.setup_opinions (
  id bigint generated always as identity primary key,
  race_id smallint not null references public.races(id) on delete cascade,
  driver_id smallint not null references public.drivers(id) on delete cascade,
  setup jsonb not null,
  result jsonb,
  created_at timestamptz not null default now()
);
create index if not exists setup_opinions_idx on private.setup_opinions (race_id, driver_id, id desc);
alter table private.setup_opinions enable row level security;
revoke all on private.setup_opinions from public, anon, authenticated;

create or replace function private.setup_opinions_total(p_race smallint) returns int
language sql stable security definer set search_path to '' as $$
  select (select count(*) from public.race_sessions s where s.race_id = p_race and s.session::text like 'practica%' and s.starts_at <= now())::int
       + (exists (select 1 from public.pretests t where t.race_id = p_race and t.starts_at <= now() and not coalesce(t.cancelled, false)))::int
$$;
revoke all on function private.setup_opinions_total(smallint) from public, anon, authenticated;

create or replace function public.setup_feedback(p_race smallint, p_driver smallint) returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare me record; v jsonb; k text; ideal numeric; cur numeric; hints jsonb := '{}'; sc numeric; total int; used int; last record; res jsonb;
begin
  if not private.flag('setups') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season('setup', p_driver);
  if not private.my_driver_check(p_driver, me.team_id) then raise exception 'Ese piloto no es de tu equipo.'; end if;
  total := private.setup_opinions_total(p_race);
  if total = 0 then
    return jsonb_build_object('available', false, 'punto_de_partida_del_circuito', private.setup_circuit_base(p_race));
  end if;
  -- Dos toques a la vez no pueden gastar (ni regalar) dos consultas
  perform pg_advisory_xact_lock(hashtext('setup_opinion'), p_race::int * 100000 + p_driver);
  select cs.setup into v from public.car_setups cs where cs.race_id = p_race and cs.driver_id = p_driver;
  select jsonb_object_agg(x, coalesce((v ->> x)::numeric, 50)) into v
    from unnest(array['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing']) x;
  select count(*) into used from private.setup_opinions o where o.race_id = p_race and o.driver_id = p_driver;
  select o.setup, o.result into last from private.setup_opinions o
    where o.race_id = p_race and o.driver_id = p_driver and o.result is not null order by o.id desc limit 1;
  if last.result is not null and last.setup = v then
    return last.result || jsonb_build_object('left', greatest(0, total - used), 'repetida', true);
  end if;
  if used >= total then
    return coalesce(last.result, jsonb_build_object('available', false))
      || jsonb_build_object('left', 0, 'limite', true, 'setup_opinado', last.setup);
  end if;
  foreach k in array array['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing'] loop
    ideal := private.setup_ideal(p_race, p_driver, k);
    cur := (v ->> k)::numeric;
    hints := hints || jsonb_build_object(k, jsonb_build_object(
      'dir', case when abs(cur - ideal) <= 6 then 'ok' when cur < ideal then 'subir' else 'bajar' end,
      'mag', case when abs(cur - ideal) <= 6 then 'nada' when abs(cur - ideal) <= 16 then 'poco' else 'mucho' end));
  end loop;
  sc := private.setup_score(p_race, p_driver, v);
  res := jsonb_build_object('available', true, 'punto_de_partida_del_circuito', private.setup_circuit_base(p_race), 'hints', hints,
    'band', case when sc >= 90 then 'excelente' when sc >= 75 then 'buena' when sc >= 60 then 'regular' else 'mala' end);
  insert into private.setup_opinions (race_id, driver_id, setup, result) values (p_race, p_driver, v, res);
  return res || jsonb_build_object('left', total - used - 1);
end $function$;

-- Jefe IA: cada ajuste gasta una consulta
do $mig$
declare src text; nw text;
begin
  select replace(pg_get_functiondef('private.ai_boss_tick()'::regprocedure), E'\r', '') into src;
  nw := replace(src, 'for it in 1..2 loop',
    'for it in 1..greatest(0, private.setup_opinions_total(r.id) - (select count(*) from private.setup_opinions o where o.race_id = r.id and o.driver_id = d.id)::int) loop');
  if nw = src then raise exception 'ai_boss_tick cambió'; end if;
  src := nw;
  nw := replace(src, 'exit when not changed;',
    'exit when not changed; insert into private.setup_opinions (race_id, driver_id, setup) values (r.id, d.id, cur);');
  if nw = src then raise exception 'ai_boss_tick cambió (2)'; end if;
  execute nw;
end $mig$;
