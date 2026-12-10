-- El tipo de nota 'sesion' (resumen automático de prácticas/qualy/sprint) entra en el check de news.kind.
alter table public.news drop constraint if exists news_kind_check;
alter table public.news add constraint news_kind_check
  check (kind in ('manual', 'cronica', 'figura', 'estrategia', 'previa', 'auge', 'silly', 'sesion'));
