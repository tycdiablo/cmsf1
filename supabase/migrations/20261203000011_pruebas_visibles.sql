-- Carreras de prueba que se muestran en la página (inicio, aviso "En vivo" y /vivo).
-- Siguen en la temporada oculta "Pruebas": no suman puntos ni aparecen en tablas ni calendario.
alter table public.races add column show_live boolean not null default false;
