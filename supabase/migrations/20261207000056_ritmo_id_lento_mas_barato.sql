-- Ritmo de I+D: apresurado (más caro y más rápido), normal, lento (más barato y más lento).
-- Se guarda con los mismos valores de antes ('acelerado' / 'cuidadoso') para no tocar la restricción.
-- El ritmo ahora afecta diseño y fabricación.
CREATE OR REPLACE FUNCTION private.rd_start_core(p_season smallint, p_team smallint, p_catalog smallint, p_pace text, p_uid uuid, p_actor text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.rd_catalog; f public.team_finances; v_id bigint; v_cost bigint;
        hours int; design numeric; build numeric; risk numeric; r numeric; outcome numeric; label text;
        k_cost numeric; k_time numeric;
begin
  if p_pace = 'apresurado' then p_pace := 'acelerado'; elsif p_pace = 'lento' then p_pace := 'cuidadoso'; end if;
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
  k_cost := case p_pace when 'acelerado' then 1.4 when 'cuidadoso' then 0.8 else 1 end;
  k_time := case p_pace when 'acelerado' then 0.6 when 'cuidadoso' then 1.4 else 1 end;
  v_cost := round(c.cost * k_cost);
  hours := round(c.tunnel_hours * (1 - 0.1 * coalesce((f.infra ->> 'tunnel')::numeric, 0)));
  if hours > f.tunnel_hours then raise exception 'No te alcanzan las horas de túnel (necesitás %, tenés %).', hours, f.tunnel_hours; end if;
  if v_cost > f.balance then raise exception 'No te alcanza la plata.'; end if;
  if f.spent + v_cost > (select budget_cap from public.settings) then raise exception 'Te pasarías del tope de presupuesto.'; end if;
  design := c.design_days * k_time;
  build := c.build_days * k_time * (1 - 0.1 * coalesce((f.infra ->> 'factory')::numeric, 0));
  risk := greatest(0.02, c.risk - 0.04 * coalesce((f.infra ->> 'simulator')::numeric, 0));
  if p_pace = 'acelerado' then risk := least(0.9, risk + 0.08); elsif p_pace = 'cuidadoso' then risk := greatest(0.01, risk * 0.7); end if;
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
  values (p_season, p_team, -v_cost, 'diseño', 'Proyecto: ' || c.name || case p_pace when 'acelerado' then ' (apresurado)' when 'cuidadoso' then ' (lento)' else '' end, v_id);
  return v_id;
end $function$;
