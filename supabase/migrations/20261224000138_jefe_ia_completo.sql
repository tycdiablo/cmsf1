-- Jefe IA completo (Turbo Tech): maneja todo el equipo solo y gratis (reglas en la base, sin servicios de IA pagos).
-- Actúa con SU cuenta de jefe (la del equipo en private.ai_bosses.user_id) y por las mismas funciones que usa la página, así valen
-- las mismas validaciones, topes y sanciones que para cualquier jefe y todo queda registrado a su nombre.
-- En pista (prácticas, clasificación, carrera) corre con el automático inteligente del motor (auto_brain_v1).
alter table private.ai_bosses add column if not exists user_id uuid references public.profiles(id) on delete set null;
update private.ai_bosses b set user_id = (select p.id from public.profiles p where p.team_id = b.team_id and p.role = 'jefe' and p.display_name = 'Claude' limit 1)
where b.user_id is null;

-- Diario de lo que decide (sólo lo ve quien administra la base: son datos privados del equipo)
create table if not exists private.ai_boss_log (
  id bigint generated always as identity primary key, at timestamptz not null default now(), team_id smallint not null, what text not null);
create index if not exists ai_boss_log_team_idx on private.ai_boss_log (team_id, at desc);

create or replace function private.ai_boss_manage()
returns void language plpgsql security definer set search_path to '' as $$
declare b record; v_season smallint; st public.settings; f public.team_finances; nxt record; d record; u record; p record; c record;
        races_left int; n_units int; limite numeric; wk numeric; reserva bigint; en_curso int; res json; ritmo text; k int;
begin
  -- Con una sesión en vivo no hace nada: ni toca el auto ni carga la base
  if exists (select 1 from public.race_sims where status = 'en_vivo') then return; end if;
  select id into v_season from public.seasons where status = 'activa';
  if v_season is null then return; end if;
  select * into st from public.settings limit 1;
  select count(*) into races_left from public.races where season_id = v_season and status in ('programada', 'en_vivo');
  if races_left = 0 then return; end if;

  for b in select * from private.ai_bosses where enabled and user_id is not null loop
    -- La cuenta tiene que seguir siendo jefe de ese equipo; si no, no hace nada
    continue when not exists (select 1 from public.profiles x where x.id = b.user_id and x.team_id = b.team_id and x.role = 'jefe');
    perform set_config('request.jwt.claims', jsonb_build_object('sub', b.user_id, 'role', 'authenticated')::text, true);
    perform private.open_finances(v_season);

    -- 1) Neumáticos del próximo fin de semana: blandos para la clasificación y uno más de medio para la carrera
    begin
      select r.id into nxt from public.races r where r.season_id = v_season and r.status = 'programada' order by r.round limit 1;
      if nxt.id is not null and coalesce((st.tyre_choice ->> 'enabled')::boolean, false) and not private.tyre_choice_closed(nxt.id::smallint) then
        k := coalesce((st.tyre_allocation ->> 'S')::int, 0) + coalesce((st.tyre_allocation ->> 'M')::int, 0) + coalesce((st.tyre_allocation ->> 'H')::int, 0);
        for d in select e.driver_id from public.season_entries e where e.season_id = v_season and e.team_id = b.team_id
                 and not exists (select 1 from public.tyre_choices t where t.race_id = nxt.id and t.driver_id = e.driver_id) loop
          exit when k < 9;
          perform public.set_tyre_choice(nxt.id::smallint, d.driver_id, jsonb_build_object('S', k - 6, 'M', 4, 'H', 2));
          insert into private.ai_boss_log (team_id, what) values (b.team_id, format('Gomas de la carrera %s para el piloto %s', nxt.id, d.driver_id));
        end loop;
      end if;
    exception when others then insert into private.ai_boss_log (team_id, what) values (b.team_id, 'gomas: ' || sqlerrm);
    end;

    -- 2) Motor: reparte los componentes que le permiten entre las carreras que faltan y cambia antes de que se rompan.
    --    Sólo entre fechas (en el fin de semana, pasarse del límite es largar desde boxes) y nunca por encima del límite.
    if private.flag('pu_wear') and not private.in_parc_ferme(v_season) and private.weekend_race(v_season) is null then
      for u in select x.driver_id, x.part, x.wear from public.pu_units x join public.season_entries e on e.season_id = x.season_id and e.driver_id = x.driver_id and e.team_id = b.team_id
               where x.season_id = v_season and x.team_id = b.team_id and x.retired_at is null and x.wear >= 50 order by x.wear desc loop
        begin
          select count(*) into n_units from public.pu_units x where x.season_id = v_season and x.driver_id = u.driver_id and x.part = u.part;
          continue when n_units >= st.pu_limit;
          wk := 16.5 * private.pu_part_factor(u.part) * private.pu_engine_factor(v_season, b.team_id); -- lo que gasta un fin de semana
          limite := least(100, greatest(55, wk * races_left / (st.pu_limit - n_units + 1)));
          if u.wear + wk * 0.5 >= limite then
            res := public.pu_replace(u.driver_id, u.part);
            insert into private.ai_boss_log (team_id, what) values (b.team_id, format('%s nuevo, piloto %s (tenía %s %%)', u.part, u.driver_id, round(u.wear)));
          end if;
        exception when others then insert into private.ai_boss_log (team_id, what) values (b.team_id, 'motor: ' || sqlerrm); exit;
        end;
      end loop;
    end if;

    -- 3) Chasis: cambia lo que ya le saca carga o agarre al auto
    if private.flag('chassis_wear') and not private.in_parc_ferme(v_season) then
      for u in select x.driver_id, x.part, x.wear from public.chassis_units x join public.season_entries e on e.season_id = x.season_id and e.driver_id = x.driver_id and e.team_id = b.team_id
               where x.season_id = v_season and x.team_id = b.team_id and x.retired_at is null and x.wear >= 55 order by x.wear desc loop
        begin
          perform public.chassis_replace(u.driver_id, u.part);
          insert into private.ai_boss_log (team_id, what) values (b.team_id, format('%s nuevo, piloto %s (tenía %s %%)', u.part, u.driver_id, round(u.wear)));
        exception when others then insert into private.ai_boss_log (team_id, what) values (b.team_id, 'chasis: ' || sqlerrm); exit;
        end;
      end loop;
    end if;

    -- 4) Desarrollo: instala lo que está listo y tiene hasta tres proyectos a la vez, los que más ritmo dan por peso gastado en las
    --    pistas que faltan. Deja una reserva para motores y reparaciones.
    if not private.in_parc_ferme(v_season) then
      for p in select x.id, y.is_pu, y.part, y.name from public.rd_projects x join public.rd_catalog y on y.id = x.catalog_id
               where x.season_id = v_season and x.team_id = b.team_id and x.status = 'lista' loop
        begin
          if p.is_pu then
            select coalesce(max(q.n), 0) into n_units from (select count(*) n from public.pu_units x where x.season_id = v_season and x.team_id = b.team_id and x.part = p.part group by x.driver_id) q;
            select * into f from public.team_finances where season_id = v_season and team_id = b.team_id;
            continue when n_units >= st.pu_limit or coalesce((f.pu_used ->> p.part)::int, 0) >= st.pu_limit or private.weekend_race(v_season) is not null;
          end if;
          perform public.rd_install(p.id);
          insert into private.ai_boss_log (team_id, what) values (b.team_id, 'Instala ' || p.name);
        exception when others then insert into private.ai_boss_log (team_id, what) values (b.team_id, 'instalar: ' || sqlerrm);
        end;
      end loop;
    end if;
    begin
      for k in 1..3 loop
        select count(*) into en_curso from public.rd_projects where season_id = v_season and team_id = b.team_id and status in ('diseño', 'fabricación');
        exit when en_curso >= 3;
        select * into f from public.team_finances where season_id = v_season and team_id = b.team_id;
        reserva := st.pu_unit_price * 4 + st.chassis_part_price * 4;
        ritmo := case when races_left > 6 and private.flag('rd_pace') then 'cuidadoso' else 'normal' end; -- con tiempo: más barato y con menos fallas
        select y.id, y.name into c
        from public.rd_catalog y
        cross join lateral (
          select sum((e.value)::numeric * case e.key
            when 'power' then g.power when 'drag' then -g.drag when 'downforce' then g.downforce when 'grip' then g.grip when 'efficiency' then g.efficiency + 0.1
            when 'tyre_wear' then 0.17 when 'reliability' then 0.06 when 'pit_crew' then 0.04 else 0 end) as v
          from jsonb_each_text(y.effects) e cross join (
            -- peso de cada atributo según el tipo de las pistas que faltan (los mismos del motor)
            select avg(case ci.kind when 'velocidad' then 0.34 when 'lento' then 0.10 else 0.24 end) as power, avg(case ci.kind when 'velocidad' then 0.30 when 'lento' then 0.04 else 0.14 end) as drag,
                   avg(case ci.kind when 'velocidad' then 0.10 when 'lento' then 0.42 else 0.26 end) as downforce, avg(case ci.kind when 'velocidad' then 0.10 when 'lento' then 0.36 else 0.22 end) as grip,
                   avg(case ci.kind when 'velocidad' then 0.16 when 'lento' then 0.08 else 0.14 end) as efficiency
            from public.races r join public.circuits ci on ci.id = r.circuit_id where r.season_id = v_season and r.status = 'programada') g) val
        where y.area <> 'infra' and val.v > 0 and races_left >= 3
          and y.cost <= f.balance - reserva and f.spent + y.cost <= st.budget_cap - reserva
          and round(y.tunnel_hours * (1 - 0.1 * coalesce((f.infra ->> 'tunnel')::numeric, 0))) <= f.tunnel_hours
          and (not y.is_pu or coalesce((select max(q.n) from (select count(*) n from public.pu_units x where x.season_id = v_season and x.team_id = b.team_id and x.part = y.part group by x.driver_id) q), 0) + 1 < st.pu_limit)
          and not exists (select 1 from public.rd_projects x join public.rd_catalog z on z.id = x.catalog_id where x.season_id = v_season and x.team_id = b.team_id
                          and z.area = y.area and z.part = y.part and (x.status in ('diseño', 'fabricación', 'lista') or (x.status = 'instalada' and z.level >= y.level)))
          and (y.level = 1 or exists (select 1 from public.rd_projects x join public.rd_catalog z on z.id = x.catalog_id where x.season_id = v_season and x.team_id = b.team_id
                          and x.status = 'instalada' and z.area = y.area and z.part = y.part and z.level = y.level - 1))
        order by val.v * (1 - y.risk * 0.55) / y.cost desc, y.id limit 1;
        exit when c.id is null;
        perform public.rd_start_paced(c.id::smallint, ritmo);
        insert into private.ai_boss_log (team_id, what) values (b.team_id, format('Empieza %s (%s)', c.name, ritmo));
      end loop;
    exception when others then insert into private.ai_boss_log (team_id, what) values (b.team_id, 'desarrollo: ' || sqlerrm);
    end;
    perform set_config('request.jwt.claims', '', true);
  end loop;
end $$;
revoke all on function private.ai_boss_manage() from public, anon, authenticated;

-- El setup lo sigue ajustando ai_boss_tick. Dos cambios: no corre con una sesión en vivo y sólo mira a los pilotos que corren.
-- El desarrollo pasa a ai_boss_manage (el modo automático general hacía un proyecto por vez).
do $$
declare src text; nw text;
begin
  select replace(pg_get_functiondef('private.ai_boss_tick()'::regprocedure), E'\r', '') into src;
  nw := replace(src, $a$if not private.flag('setups') then return; end if;$a$,
    $b$if not private.flag('setups') or exists (select 1 from public.race_sims where status = 'en_vivo') then return; end if;$b$);
  if nw = src then raise exception 'ai_boss_tick cambió (1)'; end if; src := nw;
  nw := replace(src, $a$select s.id, b.team_id, false, now(), b.actor from public.seasons s where s.status = 'activa'
    on conflict (season_id, team_id) do update set manual = false, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.team_rd_mode.manual;$a$,
    $b$select s.id, b.team_id, b.user_id is not null, now(), b.actor from public.seasons s where s.status = 'activa'
    on conflict (season_id, team_id) do update set manual = excluded.manual, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.team_rd_mode.manual is distinct from excluded.manual;$b$);
  if nw = src then raise exception 'ai_boss_tick cambió (2)'; end if; src := nw;
  nw := replace(src, $a$select id from public.drivers where team_id = b.team_id loop$a$,
    $b$select e.driver_id as id from public.season_entries e join public.seasons s on s.id = e.season_id and s.status = 'activa' where e.team_id = b.team_id loop$b$);
  if nw = src then raise exception 'ai_boss_tick cambió (3)'; end if;
  execute nw;
end $$;

select cron.schedule('cmsf1-ai-boss-manage', '7,27,47 * * * *', $$select private.ai_boss_manage()$$);
