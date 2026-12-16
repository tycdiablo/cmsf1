-- Parc fermé en fines de semana con sprint (como en la F1 desde 2024): se cierra en la clasificación sprint, se ABRE
-- cuando termina la sprint (se puede tocar el auto) y se vuelve a cerrar en la clasificación del GP hasta la carrera.
-- Antes quedaba cerrado desde la clasificación sprint hasta el final de la carrera.
-- parc_ferme_start devuelve el inicio de la ventana que corresponde AHORA (los que la usan comparan now() >= ...).
create or replace function private.parc_ferme_start(p_race smallint)
returns timestamptz language sql stable security definer set search_path to '' as $$
  with sq as (
    select min(s.starts_at) - interval '5 minutes' as t from public.race_sessions s where s.race_id = p_race and s.session::text = 'clasificacion_sprint'
  ), sprint_end as (
    select max(m.ends_at) as t from public.race_sims m where m.race_id = p_race and m.session::text = 'sprint' and m.status = 'terminada'
  ), main as (
    select coalesce(
      (select min(s.starts_at) from public.race_sessions s where s.race_id = p_race and s.session::text = 'clasificacion'),
      (select min(s.starts_at) from public.race_sessions s where s.race_id = p_race and s.session::text like 'clasificacion%' and not exists (select 1 from sq where sq.t is not null)),
      (select r.starts_at from public.races r where r.id = p_race)
    ) - interval '5 minutes' as t
  )
  select case
    -- ventana de la sprint: hasta que la sprint terminó
    when (select t from sq) is not null and (select t from sprint_end) is null then (select t from sq)
    else (select t from main)
  end
$$;

-- Para Mi equipo: si está en parc fermé ahora y desde cuándo (o cuándo empieza el próximo)
create or replace function public.parc_ferme_info(p_race smallint)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'from', private.parc_ferme_start(p_race),
    'active', (select r.status <> 'terminada' from public.races r where r.id = p_race) and now() >= coalesce(private.parc_ferme_start(p_race), 'infinity'::timestamptz),
    'sprint_open', exists (select 1 from public.race_sims m where m.race_id = p_race and m.session::text = 'sprint' and m.status = 'terminada')
                   and now() < coalesce(private.parc_ferme_start(p_race), 'infinity'::timestamptz)
  )
$$;
grant execute on function public.parc_ferme_info(smallint) to anon, authenticated;
