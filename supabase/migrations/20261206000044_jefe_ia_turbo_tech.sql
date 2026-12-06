-- Jefe de equipo automático ("Claude (IA)") para los equipos marcados en private.ai_bosses (Turbo Tech).
-- Reglas, sin costo y sin API: corre solo en la base cada 20 minutos.
--  · I+D: el equipo queda en "Automático" (rd_auto_tick instala lo listo y arranca una mejora por vez, cuidando el saldo).
--  · Setup: si un piloto no tiene setup para la próxima carrera, carga el preset recomendado para el circuito.
--    Desde la primera práctica, lo ajusta con lo MISMO que ve un jefe humano: la opinión del piloto
--    (subir/bajar, poco/mucho). No lee el setup ideal secreto. Respeta el parc fermé.
--  · Prácticas, clasificación y carrera: sus pilotos van en "Automático" (la IA del motor arma tandas, paradas,
--    ERS y estrategia con su optimizador, que ya usa la degradación de cada compuesto).
create table if not exists private.ai_bosses (
  team_id smallint primary key references public.teams (id) on delete cascade,
  enabled boolean not null default true,
  actor   text not null default 'Claude (IA)'
);
insert into private.ai_bosses (team_id) values (16) on conflict do nothing;

-- I+D en automático para Turbo Tech (temporada activa)
insert into public.team_rd_mode (season_id, team_id, manual, updated_at, updated_by_name)
select s.id, b.team_id, false, now(), b.actor from public.seasons s cross join private.ai_bosses b where s.status = 'activa' and b.enabled
on conflict (season_id, team_id) do update set manual = false, updated_at = now(), updated_by_name = excluded.updated_by_name;

create or replace function private.ai_boss_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare b record; r record; d record; c record; cur jsonb; nv jsonb; k text; ideal numeric; v numeric; diff numeric; step numeric;
        preset jsonb; changed boolean; it int;
begin
  if not private.flag('setups') then return; end if;
  for b in select * from private.ai_bosses where enabled loop
    -- I+D: que siga en automático en la temporada activa
    insert into public.team_rd_mode (season_id, team_id, manual, updated_at, updated_by_name)
    select s.id, b.team_id, false, now(), b.actor from public.seasons s where s.status = 'activa'
    on conflict (season_id, team_id) do update set manual = false, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.team_rd_mode.manual;
    -- Próxima carrera de la temporada activa cuyo setup todavía se puede tocar (antes del parc fermé)
    select ra.* into r from public.races ra join public.seasons s on s.id = ra.season_id
    where s.status = 'activa' and ra.status in ('programada', 'en_vivo') and not private.setup_locked(ra.id)
    order by ra.starts_at nulls last, ra.round limit 1;
    continue when r.id is null;
    select * into c from public.circuits where id = r.circuit_id;
    preset := case
      when coalesce(c.slug, '') ~ 'callejero|montecarlo|monaco|baku|marina-bay|jeddah|las-vegas|miami' then
        '{"front_wing":70,"rear_wing":72,"ride_height":62,"suspension":35,"differential":40,"brake_bias":48,"tyre_pressure":42,"gearing":28}'
      when c.kind = 'velocidad' then '{"front_wing":28,"rear_wing":22,"ride_height":40,"suspension":60,"differential":55,"brake_bias":55,"tyre_pressure":55,"gearing":75}'
      when c.kind = 'lento' then '{"front_wing":74,"rear_wing":78,"ride_height":45,"suspension":45,"differential":45,"brake_bias":50,"tyre_pressure":45,"gearing":30}'
      else '{"front_wing":50,"rear_wing":50,"ride_height":50,"suspension":50,"differential":50,"brake_bias":52,"tyre_pressure":50,"gearing":50}' end::jsonb;
    for d in select id from public.drivers where team_id = b.team_id loop
      select cs.setup into cur from public.car_setups cs where cs.race_id = r.id and cs.driver_id = d.id;
      if cur is null then
        insert into public.car_setups (race_id, driver_id, team_id, setup, updated_by_name) values (r.id, d.id, b.team_id, preset, b.actor)
        on conflict (race_id, driver_id) do nothing;
        cur := preset;
      end if;
      -- La opinión del piloto existe desde que empezó la primera práctica (igual que para un jefe humano)
      continue when not exists (select 1 from public.race_sessions s where s.race_id = r.id and s.session::text like 'practica%' and s.starts_at <= now());
      -- Dos rondas de "preguntarle al piloto y mover" por pasada
      for it in 1..2 loop
        nv := cur; changed := false;
        foreach k in array array['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing'] loop
          ideal := private.setup_ideal(r.id, d.id, k);
          v := coalesce((cur ->> k)::numeric, 50);
          diff := abs(v - ideal);
          -- Sólo se usa lo que diría el piloto: "está bien" (≤6), "poco" (≤16) o "mucho", y para qué lado
          continue when diff <= 6;
          step := case when diff <= 16 then 4 else 10 end;
          nv := nv || jsonb_build_object(k, least(100, greatest(0, v + case when v < ideal then step else -step end)));
          changed := true;
        end loop;
        exit when not changed;
        cur := nv;
      end loop;
      update public.car_setups set setup = cur, updated_at = now(), updated_by_name = b.actor
      where race_id = r.id and driver_id = d.id and setup is distinct from cur;
    end loop;
  end loop;
end $$;
revoke all on function private.ai_boss_tick() from public, anon, authenticated;

select cron.schedule('cmsf1-ai-boss', '*/20 * * * *', $$select private.ai_boss_tick()$$);
