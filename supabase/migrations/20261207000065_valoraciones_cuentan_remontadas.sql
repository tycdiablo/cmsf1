-- Valoración dinámica después de cada carrera:
--  · mitad por el puesto esperado (según la valoración) y mitad por lugares ganados/perdidos desde la largada
--    (antes sólo contaba lo esperado: TyC Pancho remontó de P17 a P4 y no sumó nada);
--  · +0,5 por podio y +0,5 por ganar, +0,5 por vuelta rápida;
--  · un abandono por falla del auto no resta (antes −2); un accidente propio sí resta 2.
-- Sigue el tope de ±2 por carrera y de ±5 en tres carreras seguidas.
do $$
declare d text;
begin
  d := pg_get_functiondef('private.after_race_hooks'::regproc);
  if position($x$      select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating,$x$ in d) = 0
     or position($x$      if r.st <> 'fin' then delta := -2; why := 'No terminó la carrera';
      else
        delta := (r.exp_pos - r.pos)::numeric / greatest(n, 1) * 3;
        if r.pos <= 3 then delta := delta + 0.5; end if;
        if r.fastest_lap then delta := delta + 0.5; end if;
        why := format('P%s (esperado P%s)', r.pos, r.exp_pos);
      end if;$x$ in d) = 0 then raise exception 'after_race_hooks: no encontré el texto'; end if;
  d := replace(d, $x$      select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating,$x$,
                  $x$      select rr.driver_id, rr.position as pos, rr.status::text as st, rr.fastest_lap, d.rating, rr.grid, rr.time_text,$x$);
  d := replace(d, $x$      if r.st <> 'fin' then delta := -2; why := 'No terminó la carrera';
      else
        delta := (r.exp_pos - r.pos)::numeric / greatest(n, 1) * 3;
        if r.pos <= 3 then delta := delta + 0.5; end if;
        if r.fastest_lap then delta := delta + 0.5; end if;
        why := format('P%s (esperado P%s)', r.pos, r.exp_pos);
      end if;$x$,
  $x$      if r.st <> 'fin' then
        if coalesce(r.time_text, '') ilike '%accidente%' then delta := -2; why := 'Abandono por accidente';
        else delta := 0; why := 'Abandono por falla del auto (no resta)'; end if;
      else
        delta := (r.exp_pos - r.pos)::numeric / greatest(n, 1) * 1.5
               + (coalesce(r.grid, r.pos) - r.pos)::numeric / greatest(n, 1) * 3;
        if r.pos <= 3 then delta := delta + 0.5; end if;
        if r.pos = 1 then delta := delta + 0.5; end if;
        if r.fastest_lap then delta := delta + 0.5; end if;
        why := format('P%s (largó P%s, esperado P%s)', r.pos, coalesce(r.grid, r.pos), r.exp_pos);
      end if;$x$);
  execute d;
end $$;
