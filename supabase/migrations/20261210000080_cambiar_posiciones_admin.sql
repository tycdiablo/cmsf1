-- Admin: cambiar las posiciones finales de una carrera/sprint ya corrida.
-- Reordena sólo a los clasificados (status 'fin') y recalcula sus puntos según la escala de la temporada
-- (incluido el punto de vuelta rápida en carrera si corresponde). No toca abandonos ni el dinero ya pagado:
-- los premios de team_finances quedan como están (la plata de carrera ya se acreditó al terminar).
create or replace function public.admin_set_race_order(p_race smallint, p_session text, p_order jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.seasons; v_season smallint; ids smallint[];
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede cambiar las posiciones de una carrera.'; end if;
  if p_session not in ('carrera', 'sprint') then raise exception 'Las posiciones se cambian en la carrera o el sprint.'; end if;
  select season_id into v_season from public.races where id = p_race;
  if v_season is null then raise exception 'Esa carrera no existe.'; end if;
  select * into s from public.seasons where id = v_season;

  select array_agg(driver_id order by position) into ids
  from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' and position is not null;
  if ids is null then raise exception 'Esta carrera no tiene posiciones cargadas para reordenar.'; end if;
  if coalesce(jsonb_typeof(p_order), '') <> 'array' or jsonb_array_length(p_order) <> cardinality(ids) then
    raise exception 'El nuevo orden tiene que incluir a todos los pilotos clasificados, ni más ni menos.';
  end if;
  if exists (select 1 from jsonb_array_elements_text(p_order) x where x !~ '^[0-9]+$') then
    raise exception 'El nuevo orden tiene pilotos inválidos.';
  end if;
  if (select count(distinct (x::text)::int) from jsonb_array_elements_text(p_order) x) <> cardinality(ids)
     or exists (select 1 from unnest(ids) id where not exists (select 1 from jsonb_array_elements_text(p_order) x where (x::text)::int = id)) then
    raise exception 'El nuevo orden no coincide con los pilotos clasificados.';
  end if;

  perform 1 from public.race_results
  where race_id = p_race and session = p_session::public.session_kind and status = 'fin' for update;

  with o as (
    select (value::text)::smallint as driver_id, ord::smallint as pos
    from jsonb_array_elements(p_order) with ordinality as t(value, ord)
  )
  update public.race_results rr
  set position = o.pos,
      points = coalesce((case when p_session = 'sprint' then s.points_sprint else s.points_race end)[o.pos], 0)
             + (case when p_session = 'carrera' and s.fastest_lap_point and rr.fastest_lap and o.pos <= 10 then 1 else 0 end)
  from o
  where rr.race_id = p_race and rr.session = p_session::public.session_kind
    and rr.driver_id = o.driver_id and rr.status = 'fin';
end $$;
revoke all on function public.admin_set_race_order(smallint, text, jsonb) from public, anon;
grant execute on function public.admin_set_race_order(smallint, text, jsonb) to authenticated;
