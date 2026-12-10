-- Comunidad: carruseles (varios archivos por posteo) y cuenta oficial de la organización.
-- media_paths guarda todas las rutas (jsonb array de texto); media_path/media_kind quedan como el primero,
-- así todo lo que ya lee un solo archivo sigue funcionando igual.
alter table public.social_posts add column if not exists media_paths jsonb;
alter table public.social_posts drop constraint if exists social_posts_media_paths_check;
alter table public.social_posts add constraint social_posts_media_paths_check
  check (media_paths is null or (jsonb_typeof(media_paths) = 'array' and jsonb_array_length(media_paths) between 1 and 10));

-- Equipo “organización”: no corre en la liga (active=false, sin season_entries) pero publica como CM'S F1.
insert into public.teams (slug, name, full_name, color_primary, color_secondary, active, history)
values ('cmsf1', 'CM''S F1', 'CM''S F1 (organización)', '#E10600', '#15151E', false,
        'Cuenta oficial de la organización. Avisos, comunicados y contenido de la liga.')
on conflict (slug) do nothing;
