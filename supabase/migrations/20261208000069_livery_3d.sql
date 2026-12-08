-- Livery 3D de cada equipo: imagen (PNG/JPG de 2048 × 2048) pintada sobre la plantilla de /models/livery/.
-- La usan el visor 3D del equipo y la cámara delantera. Sin imagen, el auto va con los colores del equipo.
alter table public.teams add column if not exists livery_3d_url text;
comment on column public.teams.livery_3d_url is 'Textura de la livery 3D (plantilla en /models/livery/plantilla-livery.png).';
