-- Sesiones extra en un fin de semana (Práctica 4 y 5) y duración de cada tanda de la clasificación elegida por los admins.
alter type public.session_kind add value if not exists 'practica4' after 'practica3';
alter type public.session_kind add value if not exists 'practica5' after 'practica4';
alter table public.race_sessions add column if not exists q1_min numeric(4,1) check (q1_min is null or q1_min between 1 and 60);
alter table public.race_sessions add column if not exists q2_min numeric(4,1) check (q2_min is null or q2_min between 1 and 60);
alter table public.race_sessions add column if not exists q3_min numeric(4,1) check (q3_min is null or q3_min between 1 and 60);
