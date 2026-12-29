-- La fábrica también acorta lo que ya está en marcha (pedido del 29/12), para todos los equipos.
-- Antes sólo contaba al EMPEZAR un proyecto. No mueve plata, horas de túnel ni resultados: sólo la fecha de fabricación.

-- Al instalar un nivel de fábrica: lo que falta fabricar se acorta en la misma proporción que tendría un proyecto nuevo.
create or replace function private.rd_factory_speedup(p_season smallint, p_team smallint, p_old numeric, p_new numeric)
returns void language plpgsql security definer set search_path to '' as $function$
declare k numeric;
begin
  k := greatest(0, 1 - 0.1 * coalesce(p_new, 0)) / nullif(greatest(0, 1 - 0.1 * coalesce(p_old, 0)), 0);
  if k is null or k >= 1 then return; end if;
  update public.rd_projects p
     set build_done_at = greatest(p.design_done_at, now()) + (p.build_done_at - greatest(p.design_done_at, now())) * k::double precision
   where p.season_id = p_season and p.team_id = p_team and p.status in ('diseño', 'fabricación')
     and p.build_done_at > greatest(p.design_done_at, now());
end $function$;
revoke all on function private.rd_factory_speedup(smallint, smallint, numeric, numeric) from public, anon, authenticated;

create or replace function private.rd_install_core(p_project bigint, p_allowed boolean default false)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare p public.rd_projects; c public.rd_catalog; st public.settings; used int; f_old numeric; f_new numeric;
begin
  select * into p from public.rd_projects where id = p_project for update;
  if not p_allowed and private.in_parc_ferme(p.season_id) then raise exception 'Parc fermé: no se puede instalar nada hasta que termine la carrera.'; end if;
  if p.status <> 'lista' then raise exception 'Todavía no está lista para instalar.'; end if;
  select * into c from public.rd_catalog where id = p.catalog_id;
  select * into st from public.settings;
  select (infra ->> 'factory')::numeric into f_old from public.team_finances where season_id = p.season_id and team_id = p.team_id;
  update public.rd_projects set status = 'instalada', installed_at = now() where id = p.id;
  -- Los niveles se suman: el nivel anterior de la misma pieza queda instalado.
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
  -- Fábrica nueva: acorta lo que falta fabricar de los proyectos en marcha.
  select (infra ->> 'factory')::numeric into f_new from public.team_finances where season_id = p.season_id and team_id = p.team_id;
  perform private.rd_factory_speedup(p.season_id, p.team_id, f_old, f_new);
end $function$;

-- Una sola vez: los proyectos en marcha de equipos que ya tenían la fábrica instalada, contando desde que la instalaron.
with base as (
  select p.id, p.design_done_at, p.build_done_at,
         extract(epoch from p.build_done_at - p.design_done_at) / 86400
           / nullif(c.build_days * case p.pace when 'acelerado' then 0.6 when 'cuidadoso' then 1.4 else 1 end, 0) as actual,
         greatest(0, 1 - 0.1 * (f.infra ->> 'factory')::numeric) as meta,
         greatest(p.design_done_at, p.started_at, (select max(q.installed_at) from public.rd_projects q join public.rd_catalog x on x.id = q.catalog_id
            where q.season_id = p.season_id and q.team_id = p.team_id and q.status = 'instalada' and x.area = 'infra' and x.part = 'fábrica')) as desde
  from public.rd_projects p
  join public.rd_catalog c on c.id = p.catalog_id
  join public.team_finances f on f.season_id = p.season_id and f.team_id = p.team_id
  where p.status in ('diseño', 'fabricación') and coalesce((f.infra ->> 'factory')::numeric, 0) > 0
)
update public.rd_projects p
   set build_done_at = b.desde + (b.build_done_at - b.desde) * (b.meta / b.actual)::double precision
  from base b
 where p.id = b.id and b.desde is not null and b.actual > b.meta + 0.005 and b.build_done_at > b.desde;
