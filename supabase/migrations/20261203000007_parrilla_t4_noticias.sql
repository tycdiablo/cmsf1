-- Parrilla de la Temporada 4, nombres anteriores de equipos y primeras noticias.

-- Palermo's Bulls finalmente no corre (se cargó por error en la migración anterior).
delete from public.teams where slug = 'palermos-bulls';
update public.teams set active = true where slug = 'real-racing';

-- Nombres (y logos) que un equipo usó en temporadas anteriores.
alter table public.teams add column aliases jsonb not null default '[]'
  check (jsonb_typeof(aliases) = 'array');
comment on column public.teams.aliases is
  'Nombres anteriores: [{"name": "...", "seasons": [1], "logo_url": "..."}]';
update public.teams set logo_url = null,
  aliases = '[{"name": "Cheto Racing", "seasons": [1], "logo_url": "/logos/cheto-racing.webp"}]'
where slug = 'cheto-legacy';

insert into public.news (slug, title, dek, body, team_id, status, ai_generated, published_at, author_name)
values
('temporada-3-campeones-decretados',
 'TyC Diablo y Speed Pasión, campeones de la Temporada 3',
 'La temporada se suspendió antes del GP de Italia y los admins decretaron a los campeones.',
 $b$La Temporada 3 se cortó después de 16 de las 24 fechas, antes del GP de Italia. Con la tabla congelada, los admins decretaron campeón de pilotos a TyC Diablo, que terminó primero con 255 puntos, seis más que Medinazo.

En constructores el título fue para Speed Pasión, con 444 puntos contra los 395 de Inferno Diablo. Medinazo fue el que más ganó en el año, con cuatro victorias; TyC Diablo ganó dos.

Todos los resultados, carrera por carrera, están cargados en la sección Historia.$b$,
 (select id from public.teams where slug = 'inferno-diablo'), 'publicada', true, now() - interval '2 minutes', 'Redacción CM''S F1'),
('reglamento-temporada-4',
 'Así es el reglamento de la Temporada 4',
 'Máximo cuatro pilotos por equipo en toda la temporada y patrocinadores principales exclusivos.',
 $b$La Temporada 4 llega con reglas nuevas para los fichajes y los patrocinios. Cada escudería va a poder usar como máximo cuatro pilotos distintos en el año, contando titulares, suplentes y reemplazos.

Todos los contratos se mandan por privado a TyC Cheto para registrarlos; si un fichaje no está registrado, no es oficial. En patrocinios, cada equipo tiene que tener su identidad comercial y los patrocinadores principales no se pueden repetir entre escuderías.

El reglamento completo está en la sección Reglamento.$b$,
 null, 'publicada', true, now() - interval '1 minute', 'Redacción CM''S F1'),
('nueva-web-cms-f1',
 'CM''S F1 estrena web: carreras en vivo y todo el historial',
 'Las carreras de la Temporada 4 se van a simular en el servidor y transmitir en vivo para todos.',
 $b$El campeonato tiene web nueva. Acá van a estar las tablas, el calendario, los equipos, los pilotos y el historial completo de las tres temporadas que se corrieron en Formula Game Companion.

Desde la Temporada 4, las carreras se simulan en el servidor y se miran en vivo, todos al mismo tiempo. Cada cambio de puntos queda en el registro público de la sección Transparencia.$b$,
 null, 'publicada', true, now(), 'Redacción CM''S F1');
