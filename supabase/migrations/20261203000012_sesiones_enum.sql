-- Sesiones del fin de semana: prácticas y clasificación como sesiones propias.
alter type public.session_kind add value if not exists 'practica1';
alter type public.session_kind add value if not exists 'practica2';
alter type public.session_kind add value if not exists 'practica3';
alter type public.session_kind add value if not exists 'clasificacion';
alter type public.session_kind add value if not exists 'clasificacion_sprint';
