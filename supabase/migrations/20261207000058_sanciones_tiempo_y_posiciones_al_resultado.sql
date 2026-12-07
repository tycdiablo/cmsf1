-- Sanciones de tiempo y de posiciones: se aplican solas al resultado de la carrera.
-- Las de puntos, multas, grilla y superlicencia siguen como estaban (las manejan los admins).
-- Al aplicar o revocar una sanción 'tiempo' (segundos) o 'posiciones_carrera' (lugares) de una carrera ya corrida,
-- se recalcula el orden de los que terminaron a partir del resultado oficial del motor. Los puntos los recalcula
-- el disparador de race_results. El premio en plata de la carrera ya pagado NO se toca.
create or replace function private.apply_result_sanctions(p_race smallint, p_session text default 'carrera')
returns int language plpgsql security definer set search_path to '' as $$
declare v_sim bigint; n int := 0; lead record; r record; gap bigint; down int; txt text;
begin
  select s.id into v_sim from public.race_sims s join private.race_sim_secrets x on x.sim_id = s.id
  where s.race_id = p_race and s.session::text = p_session and s.status = 'terminada' and x.results is not null
  order by s.id desc limit 1;
  if v_sim is null then return 0; end if;
  if not exists (select 1 from public.race_results where race_id = p_race and session::text = p_session) then return 0; end if;

  create temp table if not exists _rs (driver_id smallint, laps int, t bigint, drop_n int, orig text, opos int, ord numeric, pos int) on commit drop;
  truncate _rs;
  insert into _rs (driver_id, laps, t, drop_n, orig, opos)
  select (j ->> 'driver_id')::smallint, (j ->> 'laps')::int,
         (j ->> 'time_ms')::bigint + coalesce((select round(sum(z.amount) * 1000) from public.sanctions z
            where z.race_id = p_race and z.status = 'aplicada' and z.kind = 'tiempo' and z.driver_id = (j ->> 'driver_id')::smallint), 0)::bigint,
         coalesce((select sum(z.amount) from public.sanctions z
            where z.race_id = p_race and z.status = 'aplicada' and z.kind = 'posiciones_carrera' and z.driver_id = (j ->> 'driver_id')::smallint), 0)::int,
         j ->> 'time_text', (j ->> 'position')::int
  from private.race_sim_secrets x cross join jsonb_array_elements(x.results) j
  where x.sim_id = v_sim and j ->> 'status' = 'fin';

  -- Primero por tiempo (con las sanciones de tiempo), después se bajan los lugares sancionados
  update _rs set ord = o.rn + _rs.drop_n + case when _rs.drop_n > 0 then 0.5 else 0 end
  from (select driver_id, row_number() over (order by laps desc, t asc, driver_id) rn from _rs) o where o.driver_id = _rs.driver_id;
  update _rs set pos = o.rn from (select driver_id, row_number() over (order by ord, driver_id) rn from _rs) o where o.driver_id = _rs.driver_id;

  select * into lead from _rs where pos = 1;
  for r in select * from _rs order by pos loop
    if r.pos = 1 then
      txt := case when r.opos = 1 then r.orig
                  else format('%s:%s:%s', r.t / 3600000, lpad(((r.t / 60000) % 60)::text, 2, '0'), lpad(to_char((r.t % 60000) / 1000.0, 'FM00.000'), 6, '0')) end;
    else
      down := lead.laps - r.laps; gap := r.t - lead.t;
      txt := case when down > 0 then format('+%s %s', down, case when down = 1 then 'vuelta' else 'vueltas' end)
                  else '+' || to_char(greatest(gap, 0) / 1000.0, 'FM999990.000') end;
    end if;
    if exists (select 1 from public.sanctions z where z.race_id = p_race and z.status = 'aplicada' and z.driver_id = r.driver_id and z.kind in ('tiempo', 'posiciones_carrera')) then
      txt := txt || ' (sancionado)';
    end if;
    update public.race_results set position = r.pos, time_text = txt
    where race_id = p_race and session::text = p_session and driver_id = r.driver_id and status = 'fin'
      and (position is distinct from r.pos or time_text is distinct from txt);
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function private.apply_result_sanctions(smallint, text) from public, anon, authenticated;

create or replace function private.sanction_to_results() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.kind in ('tiempo', 'posiciones_carrera') and new.race_id is not null and new.driver_id is not null then
    perform private.apply_result_sanctions(new.race_id, 'carrera');
  end if;
  return null;
end $$;

drop trigger if exists sanctions_to_results on public.sanctions;
create trigger sanctions_to_results after insert or update of status on public.sanctions
for each row execute function private.sanction_to_results();
