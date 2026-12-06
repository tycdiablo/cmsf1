-- I+D estilo manager:
--  1) Cada equipo elige "Automático (IA)" o "Lo decido yo" para el desarrollo. En automático, la IA del equipo
--     instala lo que está listo y arranca un proyecto por vez, con criterio conservador (máx. 30 % del saldo,
--     respeta el tope de gasto, las horas de túnel y el límite de componentes de motor).
--     Todo detrás del flag rd_auto (apagado por defecto). Si está apagado, nadie desarrolla solo, como hasta ahora.
--  2) Ritmo de desarrollo al empezar un proyecto: normal, acelerado (más caro, más rápido, más riesgo) o
--     cuidadoso (algo más caro, más lento, menos riesgo). Flag rd_pace (apagado por defecto).
-- rd_start y rd_install conservan su firma y su comportamiento: ahora llaman a una función interna común.

insert into public.feature_flags (key, label, description, enabled) values
  ('rd_auto', 'I+D automático', 'Los equipos que no eligen "Lo decido yo" desarrollan solos (la IA del equipo arranca e instala mejoras).', false),
  ('rd_pace', 'Ritmo de desarrollo', 'Al empezar una mejora se elige ritmo normal, acelerado o cuidadoso.', false)
on conflict (key) do nothing;

create table if not exists public.team_rd_mode (
  season_id  smallint not null references public.seasons (id) on delete cascade,
  team_id    smallint not null references public.teams (id) on delete cascade,
  manual     boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by_name text,
  primary key (season_id, team_id)
);
alter table public.team_rd_mode enable row level security;
create policy "propio equipo o admin" on public.team_rd_mode for select to authenticated
  using ((select private.sees_team(season_id, team_id)));
alter table public.rd_projects add column if not exists pace text not null default 'normal' check (pace in ('normal', 'acelerado', 'cuidadoso'));

create or replace function public.rd_set_mode(p_manual boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  insert into public.team_rd_mode (season_id, team_id, manual, updated_at, updated_by_name)
  values (me.season_id, me.team_id, p_manual, now(), private.actor_name())
  on conflict (season_id, team_id) do update set manual = excluded.manual, updated_at = now(), updated_by_name = excluded.updated_by_name;
end $$;

-- ───────────── Núcleo de "empezar proyecto" (mismo cálculo que rd_start, con ritmo)
create or replace function private.rd_start_core(p_season smallint, p_team smallint, p_catalog smallint, p_pace text, p_uid uuid, p_actor text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare c public.rd_catalog; f public.team_finances; v_id bigint; v_cost bigint;
        hours int; design numeric; build numeric; risk numeric; r numeric; outcome numeric; label text;
        k_cost numeric; k_time numeric;
begin
  if p_pace not in ('normal', 'acelerado', 'cuidadoso') then raise exception 'Ritmo desconocido.'; end if;
  if private.in_parc_ferme(p_season) then raise exception 'Parc fermé: no se pueden empezar proyectos hasta que termine la carrera.'; end if;
  perform private.open_finances(p_season);
  select * into c from public.rd_catalog where id = p_catalog;
  if c.id is null then raise exception 'No existe esa mejora.'; end if;
  select * into f from public.team_finances where season_id = p_season and team_id = p_team for update;
  if exists (select 1 from public.rd_projects where season_id = p_season and team_id = p_team
             and catalog_id in (select id from public.rd_catalog where area = c.area and part = c.part)
             and status in ('diseño', 'fabricación', 'lista')) then
    raise exception 'Ya hay un proyecto de % en curso.', c.part;
  end if;
  if c.level > 1 and not exists (select 1 from public.rd_projects p join public.rd_catalog x on x.id = p.catalog_id
             where p.season_id = p_season and p.team_id = p_team and p.status = 'instalada'
               and x.area = c.area and x.part = c.part and x.level = c.level - 1) then
    raise exception 'Primero tenés que instalar el nivel % de %.', c.level - 1, c.part;
  end if;
  k_cost := case p_pace when 'acelerado' then 1.4 when 'cuidadoso' then 1.1 else 1 end;
  k_time := case p_pace when 'acelerado' then 0.6 when 'cuidadoso' then 1.3 else 1 end;
  v_cost := round(c.cost * k_cost);
  hours := round(c.tunnel_hours * (1 - 0.1 * coalesce((f.infra ->> 'tunnel')::numeric, 0)));
  if hours > f.tunnel_hours then raise exception 'No te alcanzan las horas de túnel (necesitás %, tenés %).', hours, f.tunnel_hours; end if;
  if v_cost > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + v_cost > (select budget_cap from public.settings) then raise exception 'Te pasarías del tope de presupuesto.'; end if;
  design := c.design_days * k_time;
  build := c.build_days * (1 - 0.1 * coalesce((f.infra ->> 'factory')::numeric, 0));
  risk := greatest(0.02, c.risk - 0.04 * coalesce((f.infra ->> 'simulator')::numeric, 0));
  if p_pace = 'acelerado' then risk := least(0.9, risk + 0.08); elsif p_pace = 'cuidadoso' then risk := greatest(0.01, risk * 0.6); end if;
  r := random();
  if r < risk * 0.35 then outcome := 0; label := 'Falló: el diseño no funcionó en el túnel.';
  elsif r < risk then outcome := round((0.55 + random() * 0.35)::numeric, 2); label := 'Salió peor de lo esperado.';
  elsif r > 0.9 then outcome := round((1.15 + random() * 0.2)::numeric, 2); label := 'Salió mejor de lo esperado.';
  else outcome := round((0.9 + random() * 0.25)::numeric, 2); label := 'Salió como se esperaba.';
  end if;
  insert into public.rd_projects (season_id, team_id, catalog_id, cost, tunnel_hours, design_done_at, build_done_at, started_by, started_by_name, pace)
  values (p_season, p_team, c.id, v_cost, hours, now() + make_interval(secs => design * 86400),
          now() + make_interval(secs => (design + build) * 86400), p_uid, p_actor, p_pace)
  returning id into v_id;
  insert into private.rd_outcomes values (v_id, outcome, label);
  update public.team_finances set balance = balance - v_cost, spent = spent + v_cost, tunnel_hours = tunnel_hours - hours, updated_at = now()
  where season_id = p_season and team_id = p_team;
  insert into public.finance_ledger (season_id, team_id, amount, kind, description, project_id)
  values (p_season, p_team, -v_cost, 'diseño', 'Proyecto: ' || c.name || case p_pace when 'acelerado' then ' (acelerado)' when 'cuidadoso' then ' (cuidadoso)' else '' end, v_id);
  return v_id;
end $$;

create or replace function public.rd_start(p_catalog smallint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  return private.rd_start_core(me.season_id, me.team_id, p_catalog, 'normal', auth.uid(), private.actor_name());
end $$;

create or replace function public.rd_start_paced(p_catalog smallint, p_pace text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me record;
begin
  if p_pace <> 'normal' and not private.flag('rd_pace') then raise exception 'Esta función está desactivada.'; end if;
  select * into me from private.my_team_season();
  return private.rd_start_core(me.season_id, me.team_id, p_catalog, p_pace, auth.uid(), private.actor_name());
end $$;

-- ───────────── Núcleo de "instalar" (mismo cálculo que rd_install)
create or replace function private.rd_install_core(p_project bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.rd_projects; c public.rd_catalog; st public.settings; used int;
begin
  select * into p from public.rd_projects where id = p_project for update;
  if private.in_parc_ferme(p.season_id) then raise exception 'Parc fermé: no se puede instalar nada hasta que termine la carrera.'; end if;
  if p.status <> 'lista' then raise exception 'Todavía no está lista para instalar.'; end if;
  select * into c from public.rd_catalog where id = p.catalog_id;
  select * into st from public.settings;
  update public.rd_projects set status = 'instalada', installed_at = now() where id = p.id;
  update public.rd_projects x set status = 'cancelada'
  from public.rd_catalog y where y.id = x.catalog_id and x.season_id = p.season_id and x.team_id = p.team_id
    and x.status = 'instalada' and x.id <> p.id and y.area = c.area and y.part = c.part;
  if c.is_pu then
    update public.team_finances set pu_used = jsonb_set(pu_used, array[c.part], to_jsonb(coalesce((pu_used ->> c.part)::int, 0) + 1)), updated_at = now()
    where season_id = p.season_id and team_id = p.team_id
    returning (pu_used ->> c.part)::int into used;
    if used > st.pu_limit then
      insert into public.grid_penalties (season_id, team_id, places, reason)
      values (p.season_id, p.team_id, st.pu_grid_penalty, format('Superó el límite de %s componentes de %s (%s usados)', st.pu_limit, c.part, used));
    end if;
  end if;
  perform private.recompute_car(p.season_id, p.team_id);
end $$;

create or replace function public.rd_install(p_project bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare me record;
begin
  select * into me from private.my_team_season();
  if not exists (select 1 from public.rd_projects where id = p_project and team_id = me.team_id) then raise exception 'No es un proyecto de tu equipo.'; end if;
  perform private.rd_install_core(p_project);
end $$;

-- ───────────── IA del equipo: corre cada hora si el flag está prendido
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
      order by (select sum(abs((e.value)::numeric)) from jsonb_each_text(c.effects) e) * 1000000.0 / greatest(c.cost, 1) desc, c.id
      limit 1;
      if cand.id is not null then
        perform private.rd_start_core(v_season, t.team_id, cand.id, 'normal', null, 'IA del equipo');
      end if;
    exception when others then
      raise warning 'rd_auto equipo %: %', t.team_id, sqlerrm; -- un equipo con problemas no frena a los demás
    end;
  end loop;
end $$;

revoke all on function private.rd_start_core(smallint, smallint, smallint, text, uuid, text) from public, anon, authenticated;
revoke all on function private.rd_install_core(bigint) from public, anon, authenticated;
revoke all on function private.rd_auto_tick() from public, anon, authenticated;
revoke all on function public.rd_set_mode(boolean) from public, anon;
revoke all on function public.rd_start_paced(smallint, text) from public, anon;
grant execute on function public.rd_set_mode(boolean) to authenticated;
grant execute on function public.rd_start_paced(smallint, text) to authenticated;
select cron.schedule('cmsf1-rd-auto', '17 * * * *', $$select private.rd_auto_tick()$$);
