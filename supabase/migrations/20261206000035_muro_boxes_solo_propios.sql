-- Muro de boxes: sólo el jefe de un equipo (o un admin que tenga equipo asignado) manda a SUS pilotos.
-- Un admin sin equipo ya no puede dar órdenes a cualquier piloto.
create or replace function private.can_command(p_sim bigint, p_driver smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.race_sims s
    join public.profiles pr on pr.id = auth.uid() and pr.role in ('jefe', 'admin') and pr.team_id is not null
    where s.id = p_sim
      and ((s.input -> 'drivers') @> jsonb_build_array(jsonb_build_object('id', p_driver, 'team_id', pr.team_id)))
  )
$$;
