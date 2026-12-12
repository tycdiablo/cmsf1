-- Comunidad: además del jefe del equipo, un admin que también es el jefe de un equipo
-- (TyC Diablo en Inferno Diablo, TyC Cheto en Cheto Legacy) puede editar los posteos
-- de SU equipo. La cuenta oficial CMSF1 la siguen pudiendo editar todos los admins.
-- Reemplaza la política de la migración 92.
drop policy if exists "social edita su equipo u oficial" on public.social_posts;
create policy "social edita su equipo u oficial" on public.social_posts for update to authenticated
  using (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and (team_id = (select private.my_team())
          or team_id = (select id from public.teams where slug = 'cmsf1'))))
  with check (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and (team_id = (select private.my_team())
          or team_id = (select id from public.teams where slug = 'cmsf1'))));
