-- Comunidad: un admin ya no edita posteos de equipos ajenos. Edita sólo el jefe del
-- equipo dueño del posteo; los posteos de la cuenta oficial (slug 'cmsf1') los puede
-- editar un admin. Borrar sigue igual (dueño o admin, por moderación).
drop policy if exists "social edita su equipo o admin" on public.social_posts;
create policy "social edita su equipo u oficial" on public.social_posts for update to authenticated
  using (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and team_id = (select id from public.teams where slug = 'cmsf1')))
  with check (((select private.my_role()) = 'jefe' and team_id = (select private.my_team()))
      or ((select private.is_admin()) and team_id = (select id from public.teams where slug = 'cmsf1')));

-- Cuentas de jefes/admins que además son pilotos: se les carga su driver_id en el perfil
-- (sólo si todavía no tienen piloto vinculado). Casos puntuales pedidos:
update public.profiles set driver_id = 28 where driver_id is null and role = 'admin' and team_id = 2; -- TyC Diablo (admin y piloto de Inferno Diablo)
update public.profiles set driver_id = 22 where driver_id is null and role = 'jefe' and team_id = 5;  -- Pou Soviético
update public.profiles set driver_id = 29 where driver_id is null and role = 'jefe' and team_id = 22; -- TyC Micho
update public.profiles set driver_id = 45 where driver_id is null and role = 'jefe' and team_id = 20; -- Merentielismo
update public.profiles set driver_id = 38 where driver_id is null and role = 'jefe' and team_id = 19; -- Futbolero CAI
update public.profiles set driver_id = 52 where driver_id is null and role = 'jefe' and team_id = 23; -- TyC Careta
update public.profiles set driver_id = 19 where driver_id is null and role = 'jefe' and team_id = 4;  -- Meme Fútbol
update public.profiles set driver_id = 63 where driver_id is null and role = 'jefe' and team_id = 21; -- Hinchada C.F.C
-- Barrido general: cualquier otra cuenta de jefe/admin cuyo nombre visible sea el de un
-- piloto activo de su mismo equipo queda vinculada (p. ej. Claude, equipo 16).
update public.profiles p set driver_id = d.id
from public.drivers d
where p.driver_id is null and p.role in ('jefe', 'admin') and d.active
  and p.team_id = d.team_id and lower(p.display_name) = lower(d.name);
