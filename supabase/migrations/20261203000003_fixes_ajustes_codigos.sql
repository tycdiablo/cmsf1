-- Los ajustes aprobados se suman también sobre los totales oficiales importados.
create or replace view public.driver_standings with (security_invoker = true) as
with res as (
  select r.season_id, rr.driver_id,
         sum(rr.points) as race_points,
         count(*) filter (where rr.session = 'carrera' and rr.position = 1) as wins,
         count(*) filter (where rr.session = 'carrera' and rr.position <= 3) as podiums,
         count(*) filter (where rr.session = 'carrera') as starts,
         count(*) filter (where rr.session = 'carrera' and rr.status = 'dnf') as dnfs,
         count(*) filter (where rr.session = 'carrera' and rr.fastest_lap) as fastest_laps,
         min(rr.position) filter (where rr.session = 'carrera') as best
  from public.race_results rr join public.races r on r.id = rr.race_id
  group by r.season_id, rr.driver_id
), poles as (
  select season_id, pole_driver_id as driver_id, count(*) as poles
  from public.races where pole_driver_id is not null group by 1, 2
), adj as (
  select season_id, driver_id, sum(delta) as adj
  from public.points_adjustments where status = 'aprobado' and driver_id is not null group by 1, 2
), keys as (
  select season_id, driver_id from res
  union select season_id, driver_id from adj
  union select season_id, driver_id from public.historic_standings
)
select k.season_id, k.driver_id,
       coalesce(h.points, coalesce(res.race_points, 0)) + coalesce(adj.adj, 0) as points,
       coalesce(res.race_points, 0) as computed_points,
       coalesce(adj.adj, 0) as adjustments,
       (h.points is not null) as official_total,
       coalesce(res.wins, 0) as wins, coalesce(res.podiums, 0) as podiums,
       coalesce(res.starts, 0) as starts, coalesce(res.dnfs, 0) as dnfs,
       coalesce(res.fastest_laps, 0) as fastest_laps, coalesce(poles.poles, 0) as poles,
       res.best
from keys k
left join res   on res.season_id = k.season_id and res.driver_id = k.driver_id
left join adj   on adj.season_id = k.season_id and adj.driver_id = k.driver_id
left join poles on poles.season_id = k.season_id and poles.driver_id = k.driver_id
left join public.historic_standings h on h.season_id = k.season_id and h.driver_id = k.driver_id;

-- Códigos sin caracteres ambiguos (0/O, 1/I/L)
create or replace function public.create_invite(
  p_role public.user_role, p_display_name text,
  p_team_id smallint default null, p_driver_id smallint default null, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_role = 'admin' then raise exception 'Las invitaciones de admin no se generan desde la web'; end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Falta el nombre'; end if;
  v_code := substr(translate(upper(encode(extensions.gen_random_bytes(16), 'base64')), '+/=0O1IL', ''), 1, 10);
  insert into public.invites (code, role, team_id, driver_id, display_name, note, created_by)
  values (v_code, p_role, p_team_id, p_driver_id, trim(p_display_name), p_note, auth.uid());
  return v_code;
end $$;
revoke execute on function public.create_invite from public, anon;
grant execute on function public.create_invite to authenticated;
