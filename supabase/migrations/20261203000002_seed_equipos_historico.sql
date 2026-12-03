-- Generado por scripts/legacy-to-sql.mjs. No editar a mano.
-- Equipos actuales + temporadas 1 y 2 importadas del sitio anterior (datos de FGC).
insert into public.teams (slug, name, principal_name, color_primary, color_secondary, sponsor_title, active) values
  ('cheto-legacy', 'Cheto Legacy', 'TyC Cheto', '#1F5BFF', '#0A2463', null, true),
  ('inferno-diablo', 'Inferno Diablo', 'TyC Diablo', '#E1131F', '#6E0A10', null, true),
  ('real-racing', 'Real Racing', 'TyC Real', '#000E7E', '#000639', null, false),
  ('speed-pasion', 'Speed Pasión', 'Benja', '#F2F2F2', '#2B2B30', 'Speed', true),
  ('union-pouvietica', 'Unión Pouviética', 'Pou Soviético', '#E94D0A', '#692305', null, false),
  ('micho-speed', 'Micho Speed', 'TyC Micho', '#FCD113', '#715E09', null, false),
  ('sya-speed', 'SyA Speed', 'SyA Sports', '#00DE36', '#006418', null, false),
  ('red-bull-xeneizes', 'Red Bull Xeneizes', 'Boca Locura Mundial', '#FFAE00', '#734E00', null, false),
  ('carter-force', 'Carter Force', 'Cartero Posting', '#F0F0F0', '#6C6C6C', null, false),
  ('panaderos-energy', 'Panaderos Energy', 'Messi Panadero', '#40E0D0', '#1D655E', null, false),
  ('monumental-motorsport', 'Monumental Motorsport', 'River Plate Monumental', '#8B0000', '#3F0000', null, false),
  ('gagoneta-alfa', 'Gagoneta Alfa', 'Boca Locura Mundial', '#00594F', '#002824', null, false),
  ('boedo-no-problem', 'Boedo No Problem', 'Iralaista', '#8B0000', '#3F0000', null, false);
insert into public.drivers (slug, name, active) values
  ('al-driver', 'Al-Driver', false),
  ('armenioneta', 'Armenioneta', false),
  ('boca-locura-mundial', 'Boca Locura Mundial', false),
  ('boselli-parodia', 'Boselli Parodia', false),
  ('bover', 'Bover', false),
  ('cartero-posting', 'Cartero Posting', false),
  ('dinastia-millonaria', 'Dinastía Millonaria', false),
  ('duki-galaxy', 'Duki Galaxy', false),
  ('el-pibe-rasmus', 'El Pibe Rasmus', false),
  ('futbol-pasion-arg', 'Fútbol Pasión Arg', false),
  ('insuneta-posting', 'Insuneta Posting', false),
  ('iralaista', 'Iralaista', false),
  ('kosticneta', 'Kosticneta', false),
  ('ladrillo7', 'Ladrillo7', false),
  ('leoneta', 'Leoneta', false),
  ('locosxmoron', 'LocosxMoron', false),
  ('mavigoat', 'Mavigoat', false),
  ('medinazo', 'Medinazo', false),
  ('meme-futbol', 'Meme Fútbol', false),
  ('messi-panadero', 'Messi Panadero', false),
  ('nachoklz', 'Nachoklz', false),
  ('pou-sovietico', 'Pou Soviético', false),
  ('river-plate-monumental', 'River Plate Monumental', false),
  ('shitposting-bloque', 'Shitposting Bloque', false),
  ('sya-sports', 'SyA Sports', false),
  ('tito-calderon', 'Tito Calderón', false),
  ('tyc-cheto', 'TyC Cheto', false),
  ('tyc-diablo', 'TyC Diablo', false),
  ('tyc-micho', 'TyC Micho', false),
  ('tyc-mufasa', 'TyC Mufasa', false),
  ('tyc-pancho', 'TyC Pancho', false),
  ('tyc-real', 'TyC Real', false),
  ('zona-bostera', 'Zona Bostera', false);
insert into public.circuits (slug, name, country) values
  ('sakhir', 'Sakhir', 'Bahréin'),
  ('jeddah', 'Jeddah', 'Arabia Saudita'),
  ('albert-park', 'Albert Park', 'Australia'),
  ('suzuka', 'Suzuka', 'Japón'),
  ('shanghai', 'Shanghai', 'China'),
  ('miami-autodrome', 'Miami Autodrome', 'Estados Unidos'),
  ('imola', 'Imola', 'Italia'),
  ('montecarlo', 'Montecarlo', 'Mónaco'),
  ('gilles-villeneuve', 'Gilles Villeneuve', 'Canadá'),
  ('red-bull-ring', 'Red Bull Ring', 'Austria'),
  ('spa-francorchamps', 'Spa-Francorchamps', 'Bélgica'),
  ('monza', 'Monza', 'Italia'),
  ('interlagos', 'Interlagos', 'Brasil'),
  ('autodromo-oscar-y-juan-galvez', 'Autódromo Oscar y Juan Gálvez', 'Argentina'),
  ('barcelona-catalunya', 'Barcelona-Catalunya', 'España'),
  ('silverstone', 'Silverstone', 'Reino Unido'),
  ('zandvoort', 'Zandvoort', 'Países Bajos'),
  ('juan-manuel-fangio', 'Juan Manuel Fangio', 'Argentina'),
  ('jeddah-corniche', 'Jeddah Corniche', 'Arabia Saudita'),
  ('montreal', 'Montreal', 'Canadá'),
  ('austin', 'Austin', 'Estados Unidos'),
  ('barcelona', 'Barcelona', 'España'),
  ('portimao', 'Portimão', 'Portugal'),
  ('paul-ricard', 'Paul Ricard', 'Francia'),
  ('hungaroring', 'Hungaroring', 'Hungría'),
  ('hockenheim', 'Hockenheim', 'Alemania'),
  ('baku', 'Baku', 'Azerbaiyán'),
  ('marina-bay', 'Marina Bay', 'Singapur'),
  ('oscar-y-juan-galvez', 'Oscar y Juan Gálvez', 'Argentina'),
  ('hermanos-rodriguez', 'Hermanos Rodríguez', 'México'),
  ('circuito-callejero-de-buenos-aires', 'Circuito Callejero de Buenos Aires', 'Argentina'),
  ('yas-marina', 'Yas Marina', 'Emiratos Árabes Unidos');
insert into public.seasons (number, name, status, source, notes) values
  (1, 'Temporada 1', 'historica', 'fgc', 'Importada de Formula Game Companion (vía el sitio anterior).'),
  (2, 'Temporada 2', 'historica', 'fgc', 'Importada de Formula Game Companion (vía el sitio anterior).'),
  (3, 'Temporada 3', 'activa', 'cmsf1', 'Primera temporada simulada en CM''S F1.');
create function pg_temp.s(int) returns smallint language sql as $$ select id from public.seasons where number = $1 $$;
create function pg_temp.d(text) returns smallint language sql as $$ select id from public.drivers where slug = $1 $$;
create function pg_temp.t(text) returns smallint language sql as $$ select id from public.teams where slug = $1 $$;
create function pg_temp.c(text) returns smallint language sql as $$ select id from public.circuits where slug = $1 $$;
create function pg_temp.res(p_season int, p_round int, p_session public.session_kind, p_fin text[], p_dnf text[], p_dns text[], p_fl text)
returns void language sql as $$
  insert into public.race_results (race_id, session, driver_id, team_id, position, status, fastest_lap)
  select r.id, p_session, d.id,
         (select e.team_id from public.season_entries e where e.season_id = r.season_id and e.driver_id = d.id limit 1),
         case when x.st = 'fin' then x.ord end, x.st::public.result_status, d.slug = p_fl
  from (select r.id, r.season_id from public.races r join public.seasons s on s.id = r.season_id
        where s.number = p_season and r.round = p_round) r
  cross join lateral (
    select u.slug, u.ord, 'fin' as st from unnest(p_fin) with ordinality u(slug, ord)
    union all select u.slug, null, 'dnf' from unnest(p_dnf) u(slug)
    union all select u.slug, null, 'dns' from unnest(p_dns) u(slug)) x
  join public.drivers d on d.slug = x.slug
$$;

-- ── Temporada 1 ──
insert into public.season_entries (season_id, driver_id, team_id) values
  (pg_temp.s(1), pg_temp.d('tyc-pancho'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(1), pg_temp.d('tyc-cheto'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(1), pg_temp.d('boselli-parodia'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(1), pg_temp.d('nachoklz'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(1), pg_temp.d('tyc-diablo'), pg_temp.t('inferno-diablo')),
  (pg_temp.s(1), pg_temp.d('tyc-mufasa'), pg_temp.t('inferno-diablo')),
  (pg_temp.s(1), pg_temp.d('tyc-real'), pg_temp.t('real-racing')),
  (pg_temp.s(1), pg_temp.d('tito-calderon'), pg_temp.t('real-racing')),
  (pg_temp.s(1), pg_temp.d('bover'), pg_temp.t('real-racing')),
  (pg_temp.s(1), pg_temp.d('boca-locura-mundial'), pg_temp.t('gagoneta-alfa')),
  (pg_temp.s(1), pg_temp.d('futbol-pasion-arg'), pg_temp.t('gagoneta-alfa')),
  (pg_temp.s(1), pg_temp.d('sya-sports'), pg_temp.t('sya-speed')),
  (pg_temp.s(1), pg_temp.d('zona-bostera'), pg_temp.t('sya-speed')),
  (pg_temp.s(1), pg_temp.d('pou-sovietico'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(1), pg_temp.d('shitposting-bloque'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(1), pg_temp.d('ladrillo7'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(1), pg_temp.d('iralaista'), pg_temp.t('boedo-no-problem')),
  (pg_temp.s(1), pg_temp.d('insuneta-posting'), pg_temp.t('boedo-no-problem')),
  (pg_temp.s(1), pg_temp.d('cartero-posting'), pg_temp.t('carter-force')),
  (pg_temp.s(1), pg_temp.d('mavigoat'), pg_temp.t('carter-force')),
  (pg_temp.s(1), pg_temp.d('medinazo'), pg_temp.t('carter-force')),
  (pg_temp.s(1), pg_temp.d('locosxmoron'), pg_temp.t('carter-force'));
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 1, 'GP de Bahréin', pg_temp.c('sakhir'), false, 'terminada', pg_temp.d('pou-sovietico'));
select pg_temp.res(1, 1, 'carrera', '{pou-sovietico,tyc-real,tyc-cheto,shitposting-bloque,iralaista,zona-bostera,meme-futbol,tito-calderon,insuneta-posting,sya-sports,locosxmoron,mavigoat,tyc-mufasa,boca-locura-mundial,tyc-diablo,tyc-pancho}', '{}', '{}', 'tyc-real');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 2, 'GP de Arabia Saudí', pg_temp.c('jeddah'), false, 'terminada', pg_temp.d('boselli-parodia'));
select pg_temp.res(1, 2, 'carrera', '{tyc-real,tyc-diablo,tyc-mufasa,cartero-posting,sya-sports,insuneta-posting,iralaista,tyc-pancho,boca-locura-mundial,mavigoat,pou-sovietico,shitposting-bloque,tito-calderon,meme-futbol}', '{zona-bostera,boselli-parodia}', '{}', 'tyc-real');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 3, 'GP de Australia', pg_temp.c('albert-park'), false, 'terminada', pg_temp.d('boca-locura-mundial'));
select pg_temp.res(1, 3, 'carrera', '{boca-locura-mundial,tyc-mufasa,tyc-real,insuneta-posting,mavigoat,shitposting-bloque,pou-sovietico,tito-calderon,tyc-pancho,tyc-diablo,zona-bostera,sya-sports,cartero-posting,meme-futbol}', '{iralaista,boselli-parodia}', '{}', 'mavigoat');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 4, 'GP de Japón', pg_temp.c('suzuka'), false, 'terminada', pg_temp.d('tyc-pancho'));
select pg_temp.res(1, 4, 'carrera', '{tyc-real,sya-sports,boselli-parodia,cartero-posting,tyc-mufasa,boca-locura-mundial,tyc-diablo,pou-sovietico,insuneta-posting,zona-bostera,shitposting-bloque,tito-calderon}', '{iralaista,tyc-pancho,meme-futbol,mavigoat}', '{}', 'tyc-real');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 5, 'GP de China', pg_temp.c('shanghai'), false, 'terminada', pg_temp.d('tyc-pancho'));
select pg_temp.res(1, 5, 'carrera', '{tyc-diablo,pou-sovietico,tyc-mufasa,meme-futbol,boca-locura-mundial,sya-sports,zona-bostera,insuneta-posting,iralaista,medinazo}', '{tyc-real,tyc-pancho,cartero-posting,boselli-parodia,tito-calderon,shitposting-bloque}', '{}', 'tyc-pancho');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 6, 'GP de Miami', pg_temp.c('miami-autodrome'), false, 'terminada', pg_temp.d('cartero-posting'));
select pg_temp.res(1, 6, 'carrera', '{meme-futbol,tyc-pancho,boca-locura-mundial,tyc-real,tyc-mufasa,insuneta-posting,iralaista,shitposting-bloque,zona-bostera,nachoklz,tyc-diablo,medinazo}', '{cartero-posting,tito-calderon,pou-sovietico,sya-sports}', '{}', 'nachoklz');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 7, 'GP de Emilia Romaña', pg_temp.c('imola'), false, 'terminada', pg_temp.d('tyc-diablo'));
select pg_temp.res(1, 7, 'carrera', '{tyc-diablo,tyc-real,meme-futbol,nachoklz,tyc-pancho,boca-locura-mundial,shitposting-bloque,pou-sovietico,medinazo,sya-sports,bover,tyc-mufasa,cartero-posting,insuneta-posting,iralaista,zona-bostera}', '{}', '{}', 'tyc-pancho');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 8, 'GP de Mónaco', pg_temp.c('montecarlo'), false, 'terminada', pg_temp.d('nachoklz'));
select pg_temp.res(1, 8, 'carrera', '{boca-locura-mundial,tyc-mufasa,nachoklz,tyc-pancho,cartero-posting,tyc-real,meme-futbol,medinazo,pou-sovietico,shitposting-bloque,sya-sports,iralaista}', '{insuneta-posting,tyc-diablo,bover}', '{}', 'medinazo');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 9, 'GP de Canadá', pg_temp.c('gilles-villeneuve'), false, 'terminada', pg_temp.d('meme-futbol'));
select pg_temp.res(1, 9, 'carrera', '{meme-futbol,tyc-real,tyc-diablo,boca-locura-mundial,tyc-mufasa,tyc-pancho,nachoklz,bover,pou-sovietico,sya-sports,medinazo,iralaista,cartero-posting,shitposting-bloque,zona-bostera,insuneta-posting}', '{}', '{}', 'nachoklz');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 10, 'GP de Austria', pg_temp.c('red-bull-ring'), false, 'terminada', pg_temp.d('nachoklz'));
select pg_temp.res(1, 10, 'carrera', '{nachoklz,tyc-pancho,tyc-diablo,tyc-mufasa,pou-sovietico,shitposting-bloque,boca-locura-mundial,sya-sports,bover,tyc-real,cartero-posting,meme-futbol,zona-bostera,medinazo,iralaista,insuneta-posting}', '{}', '{}', 'nachoklz');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 11, 'GP de Bélgica', pg_temp.c('spa-francorchamps'), false, 'terminada', pg_temp.d('nachoklz'));
select pg_temp.res(1, 11, 'carrera', '{nachoklz,bover,tyc-mufasa,tyc-diablo,boca-locura-mundial,tyc-pancho,cartero-posting,tyc-real,meme-futbol,sya-sports,zona-bostera,ladrillo7,pou-sovietico,medinazo,iralaista,insuneta-posting}', '{}', '{}', 'sya-sports');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 12, 'GP de Italia', pg_temp.c('monza'), false, 'terminada', pg_temp.d('tyc-diablo'));
select pg_temp.res(1, 12, 'carrera', '{tyc-diablo,tyc-real,boca-locura-mundial,nachoklz,cartero-posting,tyc-pancho,tyc-mufasa,meme-futbol,ladrillo7,sya-sports,pou-sovietico,medinazo,bover,insuneta-posting,zona-bostera,iralaista}', '{}', '{}', 'tyc-real');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 13, 'GP de Brasil', pg_temp.c('interlagos'), false, 'terminada', pg_temp.d('tyc-real'));
select pg_temp.res(1, 13, 'carrera', '{tyc-real,nachoklz,tyc-diablo,sya-sports,boca-locura-mundial,tyc-pancho,tyc-mufasa,pou-sovietico,cartero-posting,zona-bostera,medinazo,insuneta-posting,bover,iralaista,meme-futbol,ladrillo7}', '{}', '{}', 'tyc-real');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(1), 14, 'GP de Argentina', pg_temp.c('autodromo-oscar-y-juan-galvez'), false, 'terminada', pg_temp.d('nachoklz'));
select pg_temp.res(1, 14, 'carrera', '{nachoklz,tyc-real,tyc-diablo,tyc-mufasa,meme-futbol,tyc-pancho,sya-sports,boca-locura-mundial,cartero-posting,bover,ladrillo7,zona-bostera,pou-sovietico,medinazo,iralaista,insuneta-posting}', '{}', '{}', 'nachoklz');
insert into public.historic_standings (season_id, driver_id, points) values
  (pg_temp.s(1), pg_temp.d('tyc-real'), 213),
  (pg_temp.s(1), pg_temp.d('tyc-diablo'), 173),
  (pg_temp.s(1), pg_temp.d('boca-locura-mundial'), 158),
  (pg_temp.s(1), pg_temp.d('tyc-mufasa'), 153),
  (pg_temp.s(1), pg_temp.d('nachoklz'), 149),
  (pg_temp.s(1), pg_temp.d('tyc-pancho'), 109),
  (pg_temp.s(1), pg_temp.d('futbol-pasion-arg'), 105),
  (pg_temp.s(1), pg_temp.d('pou-sovietico'), 77),
  (pg_temp.s(1), pg_temp.d('sya-sports'), 64),
  (pg_temp.s(1), pg_temp.d('cartero-posting'), 54),
  (pg_temp.s(1), pg_temp.d('shitposting-bloque'), 39),
  (pg_temp.s(1), pg_temp.d('insuneta-posting'), 36),
  (pg_temp.s(1), pg_temp.d('bover'), 30),
  (pg_temp.s(1), pg_temp.d('iralaista'), 24),
  (pg_temp.s(1), pg_temp.d('zona-bostera'), 18),
  (pg_temp.s(1), pg_temp.d('boselli-parodia'), 15),
  (pg_temp.s(1), pg_temp.d('tyc-cheto'), 15),
  (pg_temp.s(1), pg_temp.d('mavigoat'), 11),
  (pg_temp.s(1), pg_temp.d('tito-calderon'), 8),
  (pg_temp.s(1), pg_temp.d('medinazo'), 8),
  (pg_temp.s(1), pg_temp.d('ladrillo7'), 2),
  (pg_temp.s(1), pg_temp.d('locosxmoron'), 0);

-- ── Temporada 2 ──
insert into public.season_entries (season_id, driver_id, team_id) values
  (pg_temp.s(2), pg_temp.d('tyc-pancho'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(2), pg_temp.d('nachoklz'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(2), pg_temp.d('cartero-posting'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(2), pg_temp.d('tyc-diablo'), pg_temp.t('inferno-diablo')),
  (pg_temp.s(2), pg_temp.d('tyc-mufasa'), pg_temp.t('inferno-diablo')),
  (pg_temp.s(2), pg_temp.d('tyc-real'), pg_temp.t('real-racing')),
  (pg_temp.s(2), pg_temp.d('kosticneta'), pg_temp.t('real-racing')),
  (pg_temp.s(2), pg_temp.d('meme-futbol'), pg_temp.t('speed-pasion')),
  (pg_temp.s(2), pg_temp.d('medinazo'), pg_temp.t('speed-pasion')),
  (pg_temp.s(2), pg_temp.d('duki-galaxy'), pg_temp.t('speed-pasion')),
  (pg_temp.s(2), pg_temp.d('pou-sovietico'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(2), pg_temp.d('ladrillo7'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(2), pg_temp.d('sya-sports'), pg_temp.t('sya-speed')),
  (pg_temp.s(2), pg_temp.d('zona-bostera'), pg_temp.t('sya-speed')),
  (pg_temp.s(2), pg_temp.d('tyc-micho'), pg_temp.t('micho-speed')),
  (pg_temp.s(2), pg_temp.d('armenioneta'), pg_temp.t('micho-speed')),
  (pg_temp.s(2), pg_temp.d('boca-locura-mundial'), pg_temp.t('red-bull-xeneizes')),
  (pg_temp.s(2), pg_temp.d('bover'), pg_temp.t('red-bull-xeneizes')),
  (pg_temp.s(2), pg_temp.d('leoneta'), pg_temp.t('red-bull-xeneizes')),
  (pg_temp.s(2), pg_temp.d('messi-panadero'), pg_temp.t('panaderos-energy')),
  (pg_temp.s(2), pg_temp.d('el-pibe-rasmus'), pg_temp.t('panaderos-energy')),
  (pg_temp.s(2), pg_temp.d('river-plate-monumental'), pg_temp.t('monumental-motorsport')),
  (pg_temp.s(2), pg_temp.d('dinastia-millonaria'), pg_temp.t('monumental-motorsport'));
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 1, 'GP de Australia', pg_temp.c('albert-park'), false, 'terminada', pg_temp.d('tyc-real'));
select pg_temp.res(2, 1, 'carrera', '{tyc-pancho,tyc-mufasa,medinazo,boca-locura-mundial,zona-bostera,ladrillo7,messi-panadero,duki-galaxy,pou-sovietico,tyc-diablo,sya-sports,el-pibe-rasmus,armenioneta,river-plate-monumental,kosticneta,tyc-micho}', '{al-driver,nachoklz,dinastia-millonaria,tyc-real}', '{}', 'tyc-pancho');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 2, 'GP de Arabia Saudí', pg_temp.c('jeddah'), false, 'terminada', pg_temp.d('tyc-real'));
select pg_temp.res(2, 2, 'carrera', '{tyc-mufasa,tyc-pancho,tyc-real,medinazo,el-pibe-rasmus,sya-sports,ladrillo7,dinastia-millonaria}', '{armenioneta,river-plate-monumental,zona-bostera,meme-futbol,tyc-micho,pou-sovietico,messi-panadero,al-driver,nachoklz,kosticneta,bover,boca-locura-mundial}', '{}', 'tyc-real');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 3, 'GP de China', pg_temp.c('shanghai'), false, 'terminada', pg_temp.d('tyc-pancho'));
select pg_temp.res(2, 3, 'carrera', '{tyc-pancho,kosticneta,nachoklz,pou-sovietico,tyc-real,tyc-mufasa,bover,zona-bostera,sya-sports,meme-futbol,boca-locura-mundial,messi-panadero,medinazo,ladrillo7,el-pibe-rasmus,armenioneta,tyc-micho,dinastia-millonaria,river-plate-monumental}', '{}', '{tyc-diablo}', 'tyc-pancho');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 4, 'GP de Japón', pg_temp.c('suzuka'), false, 'terminada', pg_temp.d('pou-sovietico'));
select pg_temp.res(2, 4, 'carrera', '{meme-futbol,pou-sovietico,nachoklz,ladrillo7,el-pibe-rasmus,kosticneta,bover,tyc-real,messi-panadero,zona-bostera,medinazo,sya-sports,river-plate-monumental,boca-locura-mundial,dinastia-millonaria,armenioneta}', '{tyc-mufasa,tyc-pancho,tyc-diablo,tyc-micho}', '{}', 'ladrillo7');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 5, 'GP de Bahréin', pg_temp.c('sakhir'), false, 'terminada', pg_temp.d('kosticneta'));
select pg_temp.res(2, 5, 'carrera', '{nachoklz,tyc-diablo,meme-futbol,tyc-mufasa,tyc-real,tyc-pancho,kosticneta,medinazo,ladrillo7,messi-panadero,bover,boca-locura-mundial,zona-bostera,el-pibe-rasmus,pou-sovietico,armenioneta,sya-sports,dinastia-millonaria,river-plate-monumental,tyc-micho}', '{}', '{}', 'tyc-diablo');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 6, 'GP de Miami', pg_temp.c('miami-autodrome'), false, 'terminada', pg_temp.d('tyc-pancho'));
select pg_temp.res(2, 6, 'carrera', '{tyc-pancho,tyc-mufasa,ladrillo7,tyc-real,boca-locura-mundial,meme-futbol,pou-sovietico,tyc-diablo,kosticneta,armenioneta,bover,tyc-micho,el-pibe-rasmus,sya-sports,zona-bostera,medinazo,dinastia-millonaria,river-plate-monumental}', '{nachoklz,messi-panadero}', '{}', 'tyc-pancho');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 7, 'GP de Emilia Romaña', pg_temp.c('imola'), false, 'terminada', pg_temp.d('tyc-real'));
select pg_temp.res(2, 7, 'carrera', '{pou-sovietico,medinazo,kosticneta,tyc-mufasa,tyc-pancho,armenioneta,boca-locura-mundial,meme-futbol,messi-panadero,river-plate-monumental,tyc-micho,ladrillo7,tyc-real}', '{dinastia-millonaria,el-pibe-rasmus,tyc-diablo,nachoklz}', '{}', 'tyc-mufasa');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 8, 'GP de Mónaco', pg_temp.c('montecarlo'), false, 'terminada', pg_temp.d('tyc-pancho'));
select pg_temp.res(2, 8, 'carrera', '{nachoklz,kosticneta,tyc-diablo,tyc-mufasa,boca-locura-mundial,meme-futbol,tyc-real,armenioneta,tyc-pancho,leoneta,sya-sports,river-plate-monumental,dinastia-millonaria}', '{el-pibe-rasmus,ladrillo7,medinazo,messi-panadero,pou-sovietico,zona-bostera,tyc-micho}', '{}', 'kosticneta');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 9, 'GP de España', pg_temp.c('barcelona-catalunya'), false, 'terminada', pg_temp.d('boca-locura-mundial'));
select pg_temp.res(2, 9, 'carrera', '{boca-locura-mundial,tyc-pancho,medinazo,nachoklz,zona-bostera,tyc-diablo,tyc-mufasa,sya-sports,armenioneta,meme-futbol,tyc-real,pou-sovietico,el-pibe-rasmus,river-plate-monumental,messi-panadero,leoneta,tyc-micho,ladrillo7}', '{dinastia-millonaria,kosticneta}', '{}', 'kosticneta');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 10, 'GP de Gran Bretaña', pg_temp.c('silverstone'), false, 'terminada', pg_temp.d('boca-locura-mundial'));
select pg_temp.res(2, 10, 'carrera', '{tyc-pancho,tyc-real,tyc-diablo,tyc-mufasa,boca-locura-mundial,cartero-posting,meme-futbol,armenioneta,pou-sovietico,kosticneta,ladrillo7,sya-sports,zona-bostera,leoneta,river-plate-monumental,messi-panadero,el-pibe-rasmus,dinastia-millonaria}', '{tyc-micho,medinazo}', '{}', 'tyc-diablo');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (pg_temp.s(2), 11, 'GP de Países Bajos', pg_temp.c('zandvoort'), false, 'terminada', pg_temp.d('tyc-diablo'));
select pg_temp.res(2, 11, 'carrera', '{tyc-mufasa,tyc-real,boca-locura-mundial,meme-futbol,cartero-posting,tyc-pancho,tyc-diablo,armenioneta,zona-bostera,leoneta,ladrillo7,messi-panadero,pou-sovietico,el-pibe-rasmus,tyc-micho,sya-sports,river-plate-monumental,dinastia-millonaria}', '{kosticneta,medinazo}', '{}', 'cartero-posting');
insert into public.historic_standings (season_id, driver_id, points) values
  (pg_temp.s(2), pg_temp.d('tyc-pancho'), 171),
  (pg_temp.s(2), pg_temp.d('tyc-mufasa'), 149),
  (pg_temp.s(2), pg_temp.d('tyc-real'), 94),
  (pg_temp.s(2), pg_temp.d('nachoklz'), 92),
  (pg_temp.s(2), pg_temp.d('boca-locura-mundial'), 88),
  (pg_temp.s(2), pg_temp.d('meme-futbol'), 80),
  (pg_temp.s(2), pg_temp.d('kosticneta'), 69),
  (pg_temp.s(2), pg_temp.d('tyc-diablo'), 69),
  (pg_temp.s(2), pg_temp.d('pou-sovietico'), 65),
  (pg_temp.s(2), pg_temp.d('medinazo'), 64),
  (pg_temp.s(2), pg_temp.d('ladrillo7'), 44),
  (pg_temp.s(2), pg_temp.d('zona-bostera'), 27),
  (pg_temp.s(2), pg_temp.d('armenioneta'), 25),
  (pg_temp.s(2), pg_temp.d('el-pibe-rasmus'), 20),
  (pg_temp.s(2), pg_temp.d('cartero-posting'), 19),
  (pg_temp.s(2), pg_temp.d('sya-sports'), 14),
  (pg_temp.s(2), pg_temp.d('bover'), 12),
  (pg_temp.s(2), pg_temp.d('messi-panadero'), 11),
  (pg_temp.s(2), pg_temp.d('dinastia-millonaria'), 4),
  (pg_temp.s(2), pg_temp.d('duki-galaxy'), 0),
  (pg_temp.s(2), pg_temp.d('leoneta'), 2),
  (pg_temp.s(2), pg_temp.d('river-plate-monumental'), 1),
  (pg_temp.s(2), pg_temp.d('tyc-micho'), 0);
