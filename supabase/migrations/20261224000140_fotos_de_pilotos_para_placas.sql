-- Fotos de cada piloto para las placas (Panel → Placas → Fotos de los pilotos): recortes sin fondo en el bucket público `media`.
-- Claves: cuerpo, cabeza, izquierda (mira a la izquierda), derecha (mira a la derecha). Sólo las cambia un admin (política «admin edita»).
alter table public.drivers add column if not exists placa_photos jsonb not null default '{}'::jsonb
  check (jsonb_typeof(placa_photos) = 'object' and length(placa_photos::text) <= 4000);
