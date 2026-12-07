-- Parc fermé: no se pueden instalar, prender ni apagar mejoras ni montar/desmontar piezas (rd_install_core, rd_toggle
-- y part_use siguen bloqueados), pero SÍ se puede diseñar mejoras nuevas, cancelar un diseño y fabricar piezas.
-- La IA de I+D (modo automático) sigue diseñando durante el parc fermé; sólo espera para instalar.
do $$
declare d text;
begin
  d := pg_get_functiondef('private.rd_start_core'::regproc);
  if position($x$  if private.in_parc_ferme(p_season) then raise exception 'Parc fermé: no se pueden empezar proyectos hasta que termine la carrera.'; end if;$x$ in d) = 0 then raise exception 'rd_start_core: no encontré el texto'; end if;
  execute replace(d, $x$  if private.in_parc_ferme(p_season) then raise exception 'Parc fermé: no se pueden empezar proyectos hasta que termine la carrera.'; end if;$x$, '');

  d := pg_get_functiondef('public.part_make'::regproc);
  if position($x$  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede fabricar ahora.'; end if;$x$ in d) = 0 then raise exception 'part_make: no encontré el texto'; end if;
  execute replace(d, $x$  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se puede fabricar ahora.'; end if;$x$, '');

  d := pg_get_functiondef('public.rd_cancel'::regproc);
  if position($x$  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se pueden cancelar proyectos ahora.'; end if;$x$ in d) = 0 then raise exception 'rd_cancel: no encontré el texto'; end if;
  execute replace(d, $x$  if private.in_parc_ferme(me.season_id) then raise exception 'Parc fermé: no se pueden cancelar proyectos ahora.'; end if;$x$, '');

  d := pg_get_functiondef('private.rd_auto_tick'::regproc);
  if position($x$if v_season is null or private.in_parc_ferme(v_season) then return; end if;$x$ in d) = 0
     or position($x$      for p in select x.id, c.is_pu, c.part from public.rd_projects x join public.rd_catalog c on c.id = x.catalog_id
               where x.season_id = v_season and x.team_id = t.team_id and x.status = 'lista' loop$x$ in d) = 0 then raise exception 'rd_auto_tick: no encontré el texto'; end if;
  d := replace(d, $x$if v_season is null or private.in_parc_ferme(v_season) then return; end if;$x$, $x$if v_season is null then return; end if;$x$);
  d := replace(d, $x$               where x.season_id = v_season and x.team_id = t.team_id and x.status = 'lista' loop$x$,
                  $x$               where x.season_id = v_season and x.team_id = t.team_id and x.status = 'lista' and not private.in_parc_ferme(v_season) loop$x$);
  execute d;
end $$;
