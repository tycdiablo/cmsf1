-- Reglamento por temporada (texto editable por los admins) y logos de equipos.
alter table public.seasons add column rules text;

update public.seasons set rules = $r$## 1. Pilotos, contratos y fichajes

- Cada equipo deberá contar con dos pilotos titulares.
- Cada escudería podrá utilizar un máximo de 4 pilotos diferentes por temporada. Esto incluye titulares, suplentes y reemplazos.
- Una vez que un piloto haya competido oficialmente para una escudería durante la temporada, contará dentro de ese límite, aunque posteriormente abandone el equipo.
- Los equipos podrán realizar cambios de pilotos libremente, siempre que no superen el máximo de cuatro pilotos utilizados.
- Un piloto no podrá competir para dos escuderías diferentes durante un mismo Gran Premio.
- Los fichajes y acuerdos entre equipos deberán respetar la disponibilidad contractual de cada piloto.
- Todos los contratos deberán ser enviados por privado a TyC Cheto para su registro y validación.
- Los contratos deberán especificar la duración del acuerdo y el equipo al que pertenece el piloto.
- No se considerará oficial ningún fichaje que no haya sido comunicado y registrado.

## 2. Patrocinios

- Cada equipo deberá contar con una identidad comercial propia.
- Los patrocinadores principales no podrán repetirse entre diferentes escuderías.
- Cada equipo deberá tener sus propios patrocinadores y no podrá utilizar los patrocinadores principales de otro equipo.
- Se limitará la repetición de marcas para evitar que todas las escuderías tengan las mismas publicidades.
- La asignación de patrocinadores deberá comunicarse y registrarse antes del comienzo de la temporada.
- Una vez registrado un patrocinador principal, quedará reservado para esa escudería durante la temporada.
- Los equipos podrán modificar la ubicación y distribución de sus patrocinadores en el monoplaza, siempre que respeten la exclusividad de las marcas.

**Aclaración:** la exclusividad se aplicará a los patrocinadores principales. Se podrán establecer excepciones para marcas secundarias si la organización lo autoriza.$r$
where number = 4;

insert into public.teams (slug, name, color_primary, color_secondary, active)
values ('palermos-bulls', 'Palermo''s Bulls', '#F2B705', '#1E3A8A', true)
on conflict (slug) do nothing;

update public.teams t set logo_url = '/logos/' || t.slug || '.webp'
where t.slug in ('boedo-no-problem', 'sya-speed', 'cheto-legacy', 'real-racing', 'inferno-diablo',
                 'gagoneta-alfa', 'carter-force', 'palermos-bulls');
