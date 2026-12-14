-- Contratos: varios archivos por contrato (fotos de cada hoja, PDF, Word...). Los existentes pasan a la lista sin cambios.
alter table public.driver_contracts add column if not exists files jsonb not null default '[]'::jsonb;

update public.driver_contracts
   set files = jsonb_build_array(jsonb_build_object('path', file_path, 'name', coalesce(file_name, 'archivo')))
 where files = '[]'::jsonb and file_path is not null;

-- Más formatos: fotos de celular (HEIC), GIF, Word de LibreOffice (ODT) y RTF. Sigue el límite de 10 MB por archivo.
update storage.buckets
   set allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
       'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       'application/vnd.oasis.opendocument.text', 'application/rtf', 'text/rtf']
 where id = 'contracts';

-- Al subir: la lista tiene que tener entre 1 y 15 archivos, todos de la carpeta del equipo; file_path queda con el primero
create or replace function private.contract_defaults() returns trigger language plpgsql security definer set search_path to '' as $$
declare f jsonb;
begin
  new.uploaded_by_name := private.actor_name();
  new.status := 'pendiente'; new.review_note := null; new.reviewed_by_name := null; new.reviewed_at := null;
  if new.files is null or jsonb_typeof(new.files) <> 'array' or jsonb_array_length(new.files) = 0 then
    new.files := jsonb_build_array(jsonb_build_object('path', new.file_path, 'name', coalesce(new.file_name, 'archivo')));
  end if;
  if jsonb_array_length(new.files) > 15 then raise exception 'Hasta 15 archivos por contrato.'; end if;
  for f in select * from jsonb_array_elements(new.files) loop
    if coalesce(f->>'path', '') not like new.team_id::text || '/%' then raise exception 'Archivo inválido.'; end if;
  end loop;
  new.file_path := new.files->0->>'path';
  new.file_name := coalesce(new.files->0->>'name', new.file_name);
  return new;
end $$;
