-- I+D: los niveles de una misma pieza se SUMAN (reclamo del jefe de Cheto Legacy, 21/12).
-- Desde la mig 14, instalar el nivel II, III o IV de una pieza "cancelaba" el nivel anterior, pero el catálogo está
-- armado con rendimientos decrecientes (p. ej. pit crew +4, +4, +4, +3; cada nivel más caro): con el reemplazo, el
-- que llegaba al nivel IV quedaba PEOR que con el nivel I. Se corrige:
--  1) rd_install_core deja de cancelar el nivel anterior (las piezas de repuesto físicas, part_use, siguen igual:
--     ahí sí una pieza montada reemplaza a la otra).
--  2) Se vuelven a instalar los niveles de la temporada en juego que quedaron anulados por ese reemplazo (los que
--     tienen installed_at: los que un jefe canceló en la etapa de diseño nunca se instalaron y no se tocan).
--  3) Se recalcula el auto de todos los equipos. No mueve plata ni toca finanzas.

create or replace function private.rd_install_core(p_project bigint)
returns void language plpgsql security definer set search_path = '' as $function$
declare p public.rd_projects; c public.rd_catalog; st public.settings; used int;
begin
  select * into p from public.rd_projects where id = p_project for update;
  if private.in_parc_ferme(p.season_id) then raise exception 'Parc fermé: no se puede instalar nada hasta que termine la carrera.'; end if;
  if p.status <> 'lista' then raise exception 'Todavía no está lista para instalar.'; end if;
  select * into c from public.rd_catalog where id = p.catalog_id;
  select * into st from public.settings;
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
end $function$;

do $$
declare s smallint; t record; n int;
begin
  select id into s from public.seasons where source = 'cmsf1' and not hidden order by id desc limit 1;
  update public.rd_projects set status = 'instalada'
  where season_id = s and status = 'cancelada' and installed_at is not null;
  get diagnostics n = row_count;
  raise notice 'Niveles devueltos: %', n;
  for t in select distinct team_id from public.rd_projects where season_id = s loop
    perform private.recompute_car(s, t.team_id);
  end loop;
end $$;
