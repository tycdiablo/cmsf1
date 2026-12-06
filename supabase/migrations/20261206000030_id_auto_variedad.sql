-- La IA de I+D: cada equipo con su propia preferencia (no todos eligen la misma pieza).
create or replace function private.rd_auto_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare v_season smallint; t record; p record; f public.team_finances; st public.settings; cand record;
begin
  if not private.flag('rd_auto') then return; end if;
  select id into v_season from public.seasons where status = 'activa';
  if v_season is null or private.in_parc_ferme(v_season) then return; end if;
  perform private.rd_tick();
  select * into st from public.settings;
  for t in select distinct e.team_id from public.season_entries e
           left join public.team_rd_mode m on m.season_id = v_season and m.team_id = e.team_id
           where e.season_id = v_season and not coalesce(m.manual, false) loop
    begin
      perform private.open_finances(v_season);
      -- 1) Instala lo que está listo (si es de motor, sólo si no se pasa del límite: la IA no se come penalizaciones)
      for p in select x.id, c.is_pu, c.part from public.rd_projects x join public.rd_catalog c on c.id = x.catalog_id
               where x.season_id = v_season and x.team_id = t.team_id and x.status = 'lista' loop
        select * into f from public.team_finances where season_id = v_season and team_id = t.team_id;
        if p.is_pu and coalesce((f.pu_used ->> p.part)::int, 0) + 1 > st.pu_limit then continue; end if;
        perform private.rd_install_core(p.id);
      end loop;
      -- 2) Un proyecto por vez
      if exists (select 1 from public.rd_projects where season_id = v_season and team_id = t.team_id and status in ('diseño', 'fabricación')) then continue; end if;
      select * into f from public.team_finances where season_id = v_season and team_id = t.team_id;
      select c.* into cand from public.rd_catalog c
      where c.area <> 'infra'
        and c.cost <= f.balance * 0.3 and f.spent + c.cost <= st.budget_cap
        and round(c.tunnel_hours * (1 - 0.1 * coalesce((f.infra ->> 'tunnel')::numeric, 0))) <= f.tunnel_hours
        and (not c.is_pu or coalesce((f.pu_used ->> c.part)::int, 0) + 1 <= st.pu_limit)
        and not exists (select 1 from public.rd_projects x join public.rd_catalog y on y.id = x.catalog_id
                        where x.season_id = v_season and x.team_id = t.team_id and y.area = c.area and y.part = c.part
                          and (x.status in ('diseño', 'fabricación', 'lista') or (x.status = 'instalada' and y.level >= c.level)))
        and (c.level = 1 or exists (select 1 from public.rd_projects x join public.rd_catalog y on y.id = x.catalog_id
                        where x.season_id = v_season and x.team_id = t.team_id and x.status = 'instalada'
                          and y.area = c.area and y.part = c.part and y.level = c.level - 1))
      order by (select sum(abs((e.value)::numeric)) from jsonb_each_text(c.effects) e) * 1000000.0 / greatest(c.cost, 1)
               * (0.7 + (abs(hashtext(t.team_id::text || c.part)) % 600) / 1000.0) desc, c.id -- cada equipo tiene su gusto
      limit 1;
      if cand.id is not null then
        perform private.rd_start_core(v_season, t.team_id, cand.id, 'normal', null, 'IA del equipo');
      end if;
    exception when others then
      raise warning 'rd_auto equipo %: %', t.team_id, sqlerrm; -- un equipo con problemas no frena a los demás
    end;
  end loop;
end $$;
