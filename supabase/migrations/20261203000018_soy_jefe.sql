-- ═══════════════════════════════════════════════════════════════════
-- "Soy jefe de equipo": canjear un código de invitación con una cuenta ya creada.
--   · El código sigue siendo de un solo uso y vence a los 30 días.
--   · Puede venir atado a un equipo (lo fija el admin) o dejar que el jefe elija
--     su equipo al canjearlo; en ese caso, sólo equipos activos y sin otro jefe.
-- ═══════════════════════════════════════════════════════════════════

-- Las invitaciones de jefe pueden no traer equipo (lo elige quien la canjea)
alter table public.invites drop constraint invites_check;

-- ¿Qué equipos puede elegir un jefe? Activos y sin jefe asignado
create or replace function private.team_free_for_boss(p_team smallint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.teams t where t.id = p_team and t.active)
     and not exists (select 1 from public.profiles p where p.team_id = p_team and p.role = 'jefe')
$$;

-- Vista previa del código (sin marcarlo como usado): para mostrar a qué equipo corresponde
create or replace function public.invite_info(p_code text)
returns table (valid boolean, role public.user_role, display_name text, team_id smallint, team_name text, needs_team boolean, free_teams jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v public.invites;
begin
  select * into v from public.invites where code = upper(trim(p_code)) and used_at is null and expires_at > now();
  if v.code is null then
    return query select false, null::public.user_role, null::text, null::smallint, null::text, false, null::jsonb;
    return;
  end if;
  return query select true, v.role, v.display_name, v.team_id, (select t.name from public.teams t where t.id = v.team_id),
    v.role = 'jefe' and v.team_id is null,
    case when v.role = 'jefe' and v.team_id is null then
      (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name), '[]'::jsonb)
       from public.teams t where private.team_free_for_boss(t.id))
    end;
end $$;
grant execute on function public.invite_info(text) to anon, authenticated;

-- El guardián de perfiles deja pasar el cambio sólo cuando lo hace el canje del código
create or replace function private.guard_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('cmsf1.redeem', true), '') = '1' then return new; end if;
  if (new.role, new.team_id, new.driver_id) is distinct from (old.role, old.team_id, old.driver_id)
     and auth.uid() is not null and not private.is_admin() then
    raise exception 'Sólo un admin puede cambiar rol, equipo o piloto';
  end if;
  if new.role = 'admin' and old.role <> 'admin' and auth.uid() is not null then
    raise exception 'El rol admin sólo se otorga con invitación';
  end if;
  return new;
end $$;

-- Canje con la cuenta ya creada
create or replace function public.redeem_invite(p_code text, p_team smallint default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v public.invites; v_team smallint; me public.profiles;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión primero.'; end if;
  select * into v from public.invites where code = upper(trim(p_code)) and used_at is null and expires_at > now() for update;
  if v.code is null then raise exception 'El código no existe, ya se usó o venció. Pedile uno nuevo a un admin.'; end if;
  select * into me from public.profiles where id = auth.uid();
  v_team := v.team_id;
  if v.role = 'jefe' and v_team is null then
    if p_team is null then raise exception 'Elegí de qué equipo sos jefe.'; end if;
    if not private.team_free_for_boss(p_team) then raise exception 'Ese equipo ya tiene jefe o no está activo.'; end if;
    v_team := p_team;
  elsif p_team is not null and p_team is distinct from v.team_id then
    raise exception 'Este código es para otro equipo.';
  end if;
  perform set_config('cmsf1.redeem', '1', true);
  update public.profiles set
    role = case when me.role = 'admin' then 'admin'::public.user_role else v.role end,  -- un admin no pierde su rol
    team_id = coalesce(v_team, team_id),
    driver_id = coalesce(v.driver_id, driver_id)
  where id = auth.uid();
  perform set_config('cmsf1.redeem', '', true);
  update public.invites set used_by = auth.uid(), used_at = now(), team_id = v_team where code = v.code;
  return (select t.name from public.teams t where t.id = v_team);
end $$;
revoke all on function public.redeem_invite(text, smallint) from public, anon;
grant execute on function public.redeem_invite(text, smallint) to authenticated;

-- Alta de cuenta con código: si el código de jefe no trae equipo, se usa el que eligió en el formulario
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_code text := nullif(upper(trim(new.raw_user_meta_data ->> 'invite_code')), '');
  v_pick smallint := nullif(new.raw_user_meta_data ->> 'team_id', '')::smallint;
  v_inv  public.invites;
  v_team smallint;
  v_name text := coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1));
begin
  if v_code is not null then
    select * into v_inv from public.invites
     where code = v_code and used_at is null and expires_at > now()
     for update;
  end if;
  v_team := v_inv.team_id;
  if v_inv.code is not null and v_inv.role = 'jefe' and v_team is null then
    v_team := case when v_pick is not null and private.team_free_for_boss(v_pick) then v_pick end;
  end if;

  if v_inv.code is not null and (v_inv.role <> 'jefe' or v_team is not null) then
    insert into public.profiles (id, display_name, role, team_id, driver_id)
    values (new.id, v_inv.display_name, v_inv.role, v_team, v_inv.driver_id);
    update public.invites set used_by = new.id, used_at = now(), team_id = v_team where code = v_inv.code;
  else
    -- Sin código válido (o sin equipo elegible) la cuenta queda como fan; el código sigue sin usar
    insert into public.profiles (id, display_name) values (new.id, left(v_name, 40));
  end if;
  return new;
end $$;
