-- Parc fermé: empieza 5 minutos antes de la primera clasificación del fin de semana (o de la carrera si no hay
-- clasificación) y dura hasta que la carrera termina. (El cierre del prode no cambia: sigue con parc_ferme_hours.)
create or replace function private.parc_ferme_start(p_race smallint)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select min(s.starts_at) from public.race_sessions s where s.race_id = p_race and s.session::text like 'clasificacion%'),
    (select r.starts_at from public.races r where r.id = p_race)
  ) - interval '5 minutes'
$$;
revoke execute on function private.parc_ferme_start(smallint) from public, anon, authenticated;

create or replace function private.setup_locked(p_race smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.races r where r.id = p_race
                 and (r.status = 'terminada' or now() >= coalesce(private.parc_ferme_start(p_race), 'infinity'::timestamptz)))
$$;
revoke execute on function private.setup_locked(smallint) from public, anon, authenticated;

create or replace function private.in_parc_ferme(p_season smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.races r
    where r.season_id = p_season and r.status <> 'terminada'
      and now() >= coalesce(private.parc_ferme_start(r.id), 'infinity'::timestamptz)
  )
$$;
