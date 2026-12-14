-- Casco 3D de cada piloto: imagen pintada sobre /models/casco/plantilla-casco.png (la carga un admin en Admin → Pilotos).
-- Sin imagen, el casco del mapa 3D va con el color del equipo. (helmet_url sigue siendo la imagen 2D del casco.)
alter table public.drivers add column if not exists helmet_3d_url text check (helmet_3d_url is null or length(helmet_3d_url) <= 1000);
