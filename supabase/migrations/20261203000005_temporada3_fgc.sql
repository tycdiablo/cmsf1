-- Generado por scripts/t3-to-sql.mjs. Temporada 3 (FGC), suspendida antes del GP de Italia.
insert into public.teams (slug, name, principal_name, color_primary, color_secondary, active) values
  ('gallo-ford-x', 'Gallo Ford X', 'LocosxMorón/Galloneta', '#FF3B36', '#731B18', false),
  ('rust-eze-racing', 'Rust-eze Racing', 'Rayo News', '#690001', '#2F0000', false),
  ('turbo-tech', 'Turbo Tech', 'Meta AI', '#707070', '#323232', false),
  ('inde-boy', 'Inde Boy', 'Inde Boy', '#C80000', '#5A0000', false)
on conflict (slug) do nothing;
insert into public.drivers (slug, name, active) values
  ('abc-tembo', 'ABC Tembo', false),
  ('armenioneta', 'Armenioneta', false),
  ('cartero-posting', 'Cartero Posting', false),
  ('chat-gpt', 'Chat GPT', false),
  ('futbolero-cai', 'Futbolero CAI', false),
  ('gemini', 'Gemini', false),
  ('kosticneta', 'Kosticneta', false),
  ('ladrillo7', 'Ladrillo7', false),
  ('locosxmoron', 'LocosxMoron', false),
  ('medinazo', 'Medinazo', false),
  ('meme-futbol', 'Meme Fútbol', false),
  ('merentielismo', 'Merentielismo', false),
  ('pou-sovietico', 'Pou Soviético', false),
  ('rayo-news', 'Rayo News', false),
  ('sapian', 'Sapian', false),
  ('sya-sports', 'SyA Sports', false),
  ('tito-calderon', 'Tito Calderón', false),
  ('tyc-boludo', 'TyC Boludo', false),
  ('tyc-careta', 'TyC Careta', false),
  ('tyc-diablo', 'TyC Diablo', false),
  ('tyc-micho', 'TyC Micho', false),
  ('tyc-pancho', 'TyC Pancho', false),
  ('tyc-real', 'TyC Real', false),
  ('zona-bostera', 'Zona Bostera', false)
on conflict (slug) do nothing;
create function pg_temp.s(int) returns smallint language sql as $$ select id from public.seasons where number = $1 $$;
create function pg_temp.d(text) returns smallint language sql as $$ select id from public.drivers where slug = $1 $$;
create function pg_temp.t(text) returns smallint language sql as $$ select id from public.teams where slug = $1 $$;
create function pg_temp.c(text) returns smallint language sql as $$ select id from public.circuits where slug = $1 $$;
-- filas: [slug, posición|null, estado, grilla|null, vuelta_rápida]
create function pg_temp.res(p_season int, p_round int, p_session public.session_kind, p_rows jsonb)
returns void language sql as $$
  insert into public.race_results (race_id, session, driver_id, team_id, position, status, grid, fastest_lap)
  select r.id, p_session, d.id,
         (select e.team_id from public.season_entries e where e.season_id = r.season_id and e.driver_id = d.id limit 1),
         (x ->> 1)::smallint, (x ->> 2)::public.result_status, (x ->> 3)::smallint, (x ->> 4)::boolean
  from (select r.id, r.season_id from public.races r join public.seasons s on s.id = r.season_id
        where s.number = p_season and r.round = p_round) r
  cross join jsonb_array_elements(p_rows) x
  join public.drivers d on d.slug = x ->> 0
$$;
insert into public.seasons (number, name, status, source, suspended, notes, champion_driver_id, champion_team_id) values
  (3, 'Temporada 3', 'historica', 'fgc', true,
   'Importada de Formula Game Companion. Se suspendió antes del GP de Italia (se corrieron 16 de 24 fechas). Los admins decretaron campeón de pilotos a TyC Diablo y de constructores a Speed Pasión.',
   pg_temp.d('tyc-diablo'), pg_temp.t('speed-pasion'));
insert into public.season_entries (season_id, driver_id, team_id) values
  (pg_temp.s(3), pg_temp.d('tyc-pancho'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(3), pg_temp.d('cartero-posting'), pg_temp.t('cheto-legacy')),
  (pg_temp.s(3), pg_temp.d('tyc-diablo'), pg_temp.t('inferno-diablo')),
  (pg_temp.s(3), pg_temp.d('tyc-careta'), pg_temp.t('inferno-diablo')),
  (pg_temp.s(3), pg_temp.d('tyc-real'), pg_temp.t('real-racing')),
  (pg_temp.s(3), pg_temp.d('kosticneta'), pg_temp.t('real-racing')),
  (pg_temp.s(3), pg_temp.d('meme-futbol'), pg_temp.t('speed-pasion')),
  (pg_temp.s(3), pg_temp.d('medinazo'), pg_temp.t('speed-pasion')),
  (pg_temp.s(3), pg_temp.d('pou-sovietico'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(3), pg_temp.d('ladrillo7'), pg_temp.t('union-pouvietica')),
  (pg_temp.s(3), pg_temp.d('locosxmoron'), pg_temp.t('gallo-ford-x')),
  (pg_temp.s(3), pg_temp.d('abc-tembo'), pg_temp.t('gallo-ford-x')),
  (pg_temp.s(3), pg_temp.d('tyc-micho'), pg_temp.t('micho-speed')),
  (pg_temp.s(3), pg_temp.d('armenioneta'), pg_temp.t('micho-speed')),
  (pg_temp.s(3), pg_temp.d('sya-sports'), pg_temp.t('sya-speed')),
  (pg_temp.s(3), pg_temp.d('zona-bostera'), pg_temp.t('sya-speed')),
  (pg_temp.s(3), pg_temp.d('rayo-news'), pg_temp.t('rust-eze-racing')),
  (pg_temp.s(3), pg_temp.d('merentielismo'), pg_temp.t('rust-eze-racing')),
  (pg_temp.s(3), pg_temp.d('sapian'), pg_temp.t('rust-eze-racing')),
  (pg_temp.s(3), pg_temp.d('gemini'), pg_temp.t('turbo-tech')),
  (pg_temp.s(3), pg_temp.d('chat-gpt'), pg_temp.t('turbo-tech')),
  (pg_temp.s(3), pg_temp.d('futbolero-cai'), pg_temp.t('inde-boy')),
  (pg_temp.s(3), pg_temp.d('tito-calderon'), pg_temp.t('inde-boy'));
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 1, 'GP de Balcarce', pg_temp.c('juan-manuel-fangio'), false, 'terminada', pg_temp.d('tyc-pancho'), null);
select pg_temp.res(3, 1, 'carrera', '[["tyc-micho",1,"fin",null,false],["tyc-pancho",2,"fin",null,false],["cartero-posting",3,"fin",null,false],["pou-sovietico",4,"fin",null,false],["medinazo",5,"fin",null,false],["tyc-diablo",6,"fin",null,false],["armenioneta",7,"fin",null,false],["tyc-real",8,"fin",null,false],["kosticneta",9,"fin",null,false],["tyc-careta",10,"fin",null,false],["meme-futbol",11,"fin",null,true],["merentielismo",12,"fin",null,false],["futbolero-cai",13,"fin",null,false],["locosxmoron",14,"fin",null,false],["gemini",15,"fin",null,false],["rayo-news",16,"fin",null,false],["tito-calderon",17,"fin",null,false],["chat-gpt",18,"fin",null,false],["abc-tembo",19,"fin",null,false],["sya-sports",20,"fin",null,false],["zona-bostera",null,"dnf",null,false],["ladrillo7",null,"dnf",null,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 2, 'GP de Bahréin', pg_temp.c('sakhir'), false, 'terminada', pg_temp.d('tyc-diablo'), null);
select pg_temp.res(3, 2, 'carrera', '[["tyc-real",1,"fin",null,false],["tyc-diablo",2,"fin",null,false],["ladrillo7",3,"fin",null,false],["tyc-pancho",4,"fin",null,false],["kosticneta",5,"fin",null,false],["cartero-posting",6,"fin",null,false],["meme-futbol",7,"fin",null,true],["pou-sovietico",8,"fin",null,false],["tyc-careta",9,"fin",null,false],["abc-tembo",10,"fin",null,false],["merentielismo",11,"fin",null,false],["armenioneta",12,"fin",null,false],["tyc-micho",13,"fin",null,false],["locosxmoron",14,"fin",null,false],["zona-bostera",15,"fin",null,false],["sya-sports",16,"fin",null,false],["chat-gpt",17,"fin",null,false],["gemini",18,"fin",null,false],["rayo-news",null,"dnf",null,false],["medinazo",null,"dnf",null,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 3, 'GP de Arabia Saudita', pg_temp.c('jeddah-corniche'), false, 'terminada', pg_temp.d('cartero-posting'), null);
select pg_temp.res(3, 3, 'carrera', '[["tyc-pancho",1,"fin",null,false],["medinazo",2,"fin",null,false],["ladrillo7",3,"fin",null,false],["tyc-careta",4,"fin",null,false],["cartero-posting",5,"fin",null,false],["tyc-real",6,"fin",null,false],["kosticneta",7,"fin",null,false],["pou-sovietico",8,"fin",null,false],["meme-futbol",9,"fin",null,false],["tyc-diablo",10,"fin",null,true],["locosxmoron",11,"fin",null,false],["gemini",12,"fin",null,false],["merentielismo",13,"fin",null,false],["tyc-micho",14,"fin",null,false],["rayo-news",15,"fin",null,false],["chat-gpt",16,"fin",null,false],["abc-tembo",17,"fin",null,false],["armenioneta",18,"fin",null,false],["zona-bostera",19,"fin",null,false],["sya-sports",null,"dnf",null,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 4, 'GP de Japón', pg_temp.c('suzuka'), false, 'terminada', pg_temp.d('tyc-pancho'), null);
select pg_temp.res(3, 4, 'carrera', '[["cartero-posting",1,"fin",null,false],["tyc-pancho",2,"fin",null,false],["kosticneta",3,"fin",null,false],["meme-futbol",4,"fin",null,true],["tyc-diablo",5,"fin",null,false],["pou-sovietico",6,"fin",null,false],["tyc-careta",7,"fin",null,false],["ladrillo7",8,"fin",null,false],["tyc-real",9,"fin",null,false],["zona-bostera",10,"fin",null,false],["tyc-micho",11,"fin",null,false],["abc-tembo",12,"fin",null,false],["rayo-news",13,"fin",null,false],["merentielismo",14,"fin",null,false],["locosxmoron",15,"fin",null,false],["gemini",16,"fin",null,false],["sya-sports",17,"fin",null,false],["chat-gpt",18,"fin",null,false],["medinazo",null,"dnf",null,false],["armenioneta",null,"dnf",null,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 5, 'GP de Emilia Romaña', pg_temp.c('imola'), true, 'terminada', pg_temp.d('tyc-diablo'), null);
select pg_temp.res(3, 5, 'carrera', '[["tyc-diablo",1,"fin",null,false],["medinazo",2,"fin",null,false],["pou-sovietico",3,"fin",null,true],["meme-futbol",4,"fin",null,false],["cartero-posting",5,"fin",null,false],["tyc-real",6,"fin",null,false],["tyc-careta",7,"fin",null,false],["kosticneta",8,"fin",null,false],["armenioneta",9,"fin",null,false],["ladrillo7",10,"fin",null,false],["chat-gpt",11,"fin",null,false],["locosxmoron",12,"fin",null,false],["abc-tembo",13,"fin",null,false],["zona-bostera",14,"fin",null,false],["merentielismo",15,"fin",null,false],["rayo-news",16,"fin",null,false],["gemini",17,"fin",null,false],["sya-sports",18,"fin",null,false],["tyc-pancho",null,"dnf",null,false],["tyc-micho",null,"dnf",null,false]]');
select pg_temp.res(3, 5, 'sprint', '[["tyc-real",1,"fin",null,false],["cartero-posting",2,"fin",null,false],["medinazo",3,"fin",null,false],["ladrillo7",4,"fin",null,false],["tyc-pancho",5,"fin",null,false],["pou-sovietico",6,"fin",null,false],["tyc-diablo",7,"fin",null,false],["meme-futbol",8,"fin",null,false],["tyc-careta",9,"fin",null,false],["merentielismo",10,"fin",null,false],["tyc-micho",11,"fin",null,false],["chat-gpt",12,"fin",null,false],["rayo-news",13,"fin",null,false],["gemini",14,"fin",null,false],["abc-tembo",15,"fin",null,false],["sya-sports",16,"fin",null,false],["zona-bostera",17,"fin",null,false],["locosxmoron",18,"fin",null,false],["armenioneta",null,"dnf",null,false],["kosticneta",null,"dnf",null,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 6, 'GP de Mónaco', pg_temp.c('montecarlo'), false, 'terminada', pg_temp.d('medinazo'), pg_temp.d('tyc-pancho'));
select pg_temp.res(3, 6, 'carrera', '[["medinazo",1,"fin",1,true],["tyc-pancho",2,"fin",5,false],["meme-futbol",3,"fin",2,false],["tyc-diablo",4,"fin",6,false],["tyc-real",5,"fin",4,false],["kosticneta",6,"fin",8,false],["cartero-posting",7,"fin",7,false],["tyc-careta",8,"fin",9,false],["rayo-news",9,"fin",10,false],["pou-sovietico",10,"fin",3,false],["merentielismo",11,"fin",16,false],["ladrillo7",12,"fin",12,false],["armenioneta",13,"fin",19,false],["tyc-micho",14,"fin",20,false],["abc-tembo",15,"fin",14,false],["sya-sports",16,"fin",17,false],["locosxmoron",17,"fin",15,false],["gemini",null,"dnf",18,false],["chat-gpt",null,"dnf",11,false],["zona-bostera",null,"dnf",13,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 7, 'GP de Canadá', pg_temp.c('montreal'), false, 'terminada', pg_temp.d('meme-futbol'), pg_temp.d('tyc-careta'));
select pg_temp.res(3, 7, 'carrera', '[["tyc-careta",1,"fin",7,false],["meme-futbol",2,"fin",1,false],["tyc-diablo",3,"fin",5,false],["medinazo",4,"fin",4,true],["kosticneta",5,"fin",12,false],["ladrillo7",6,"fin",13,false],["pou-sovietico",7,"fin",2,false],["armenioneta",8,"fin",19,false],["tyc-real",9,"fin",6,false],["gemini",10,"fin",15,false],["locosxmoron",11,"fin",11,false],["merentielismo",12,"fin",10,false],["rayo-news",13,"fin",8,false],["abc-tembo",14,"fin",17,false],["tyc-micho",15,"fin",20,false],["zona-bostera",16,"fin",18,false],["chat-gpt",17,"fin",14,false],["sya-sports",null,"dnf",16,false],["tyc-pancho",null,"dsq",9,false],["cartero-posting",null,"dsq",3,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 8, 'GP de USA', pg_temp.c('austin'), false, 'terminada', pg_temp.d('cartero-posting'), pg_temp.d('ladrillo7'));
select pg_temp.res(3, 8, 'carrera', '[["medinazo",1,"fin",3,true],["ladrillo7",2,"fin",12,false],["kosticneta",3,"fin",4,false],["tyc-diablo",4,"fin",7,false],["tyc-real",5,"fin",9,false],["tyc-careta",6,"fin",8,false],["meme-futbol",7,"fin",6,false],["rayo-news",8,"fin",11,false],["merentielismo",9,"fin",10,false],["abc-tembo",10,"fin",16,false],["armenioneta",11,"fin",19,false],["gemini",12,"fin",15,false],["chat-gpt",13,"fin",14,false],["locosxmoron",14,"fin",13,false],["sya-sports",15,"fin",17,false],["zona-bostera",16,"fin",18,false],["tyc-micho",null,"dnf",20,false],["pou-sovietico",null,"dnf",2,false],["cartero-posting",null,"dsq",1,false],["tyc-pancho",null,"dsq",5,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 9, 'GP de España', pg_temp.c('barcelona'), false, 'terminada', pg_temp.d('ladrillo7'), pg_temp.d('tyc-careta'));
select pg_temp.res(3, 9, 'carrera', '[["meme-futbol",1,"fin",9,false],["tyc-careta",2,"fin",15,false],["tyc-diablo",3,"fin",2,false],["tyc-real",4,"fin",3,true],["kosticneta",5,"fin",6,false],["ladrillo7",6,"fin",1,false],["tyc-pancho",7,"fin",5,false],["pou-sovietico",8,"fin",12,false],["cartero-posting",9,"fin",8,false],["merentielismo",10,"fin",10,false],["abc-tembo",11,"fin",14,false],["chat-gpt",12,"fin",19,false],["armenioneta",13,"fin",11,false],["tyc-micho",14,"fin",18,false],["rayo-news",15,"fin",7,false],["gemini",16,"fin",17,false],["zona-bostera",17,"fin",16,false],["sya-sports",18,"fin",20,false],["medinazo",null,"dnf",4,false],["locosxmoron",null,"dnf",13,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 10, 'GP de Portugal', pg_temp.c('portimao'), false, 'terminada', pg_temp.d('medinazo'), pg_temp.d('tyc-pancho'));
select pg_temp.res(3, 10, 'carrera', '[["tyc-diablo",1,"fin",2,false],["meme-futbol",2,"fin",3,false],["tyc-careta",3,"fin",6,false],["medinazo",4,"fin",1,false],["tyc-real",5,"fin",8,false],["cartero-posting",6,"fin",7,false],["tyc-pancho",7,"fin",14,false],["ladrillo7",8,"fin",4,false],["kosticneta",9,"fin",9,false],["rayo-news",10,"fin",12,true],["pou-sovietico",11,"fin",5,false],["armenioneta",12,"fin",16,false],["tyc-micho",13,"fin",13,false],["gemini",14,"fin",20,false],["chat-gpt",15,"fin",19,false],["abc-tembo",16,"fin",15,false],["locosxmoron",17,"fin",10,false],["sya-sports",18,"fin",18,false],["zona-bostera",19,"fin",17,false],["merentielismo",20,"fin",11,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 11, 'GP de Francia', pg_temp.c('paul-ricard'), false, 'terminada', pg_temp.d('meme-futbol'), null);
select pg_temp.res(3, 11, 'carrera', '[["tyc-careta",1,"fin",11,false],["tyc-diablo",2,"fin",5,false],["meme-futbol",3,"fin",1,false],["medinazo",4,"fin",3,true],["ladrillo7",5,"fin",6,false],["kosticneta",6,"fin",7,false],["cartero-posting",7,"fin",8,false],["pou-sovietico",8,"fin",4,false],["tyc-real",9,"fin",2,false],["chat-gpt",10,"fin",20,false],["tyc-micho",11,"fin",14,false],["tyc-pancho",12,"fin",9,false],["merentielismo",13,"fin",12,false],["armenioneta",14,"fin",13,false],["zona-bostera",15,"fin",18,false],["gemini",16,"fin",15,false],["locosxmoron",17,"fin",17,false],["abc-tembo",18,"fin",16,false],["sya-sports",19,"fin",19,false],["rayo-news",null,"dnf",10,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 12, 'GP de Gran Bretaña', pg_temp.c('silverstone'), false, 'terminada', pg_temp.d('tyc-real'), pg_temp.d('pou-sovietico'));
select pg_temp.res(3, 12, 'carrera', '[["meme-futbol",1,"fin",4,false],["pou-sovietico",2,"fin",5,false],["medinazo",3,"fin",2,false],["tyc-real",4,"fin",1,true],["tyc-diablo",5,"fin",3,false],["tyc-pancho",6,"fin",12,false],["kosticneta",7,"fin",7,false],["ladrillo7",8,"fin",8,false],["cartero-posting",9,"fin",6,false],["merentielismo",10,"fin",17,false],["sapian",11,"fin",9,false],["tyc-micho",12,"fin",11,false],["abc-tembo",13,"fin",15,false],["armenioneta",14,"fin",16,false],["chat-gpt",15,"fin",13,false],["gemini",16,"fin",19,false],["sya-sports",17,"fin",20,false],["zona-bostera",18,"fin",18,false],["tyc-careta",null,"dnf",14,false],["locosxmoron",null,"dnf",10,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 13, 'GP de Hungría', pg_temp.c('hungaroring'), false, 'terminada', pg_temp.d('tyc-diablo'), pg_temp.d('kosticneta'));
select pg_temp.res(3, 13, 'carrera', '[["tyc-pancho",1,"fin",2,false],["medinazo",2,"fin",4,false],["tyc-diablo",3,"fin",1,false],["cartero-posting",4,"fin",6,false],["meme-futbol",5,"fin",3,false],["kosticneta",6,"fin",13,false],["pou-sovietico",7,"fin",5,false],["ladrillo7",8,"fin",8,false],["tyc-micho",9,"fin",15,false],["tyc-careta",10,"fin",9,false],["merentielismo",11,"fin",12,false],["tyc-real",12,"fin",7,true],["abc-tembo",13,"fin",19,false],["sapian",14,"fin",10,false],["locosxmoron",15,"fin",11,false],["chat-gpt",16,"fin",16,false],["gemini",17,"fin",18,false],["sya-sports",18,"fin",17,false],["zona-bostera",19,"fin",20,false],["armenioneta",null,"dnf",14,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 14, 'GP de Bélgica', pg_temp.c('spa-francorchamps'), false, 'terminada', pg_temp.d('medinazo'), pg_temp.d('ladrillo7'));
select pg_temp.res(3, 14, 'carrera', '[["ladrillo7",1,"fin",7,false],["tyc-pancho",2,"fin",2,false],["tyc-real",3,"fin",3,true],["tyc-diablo",4,"fin",9,false],["kosticneta",5,"fin",8,false],["medinazo",6,"fin",1,false],["cartero-posting",7,"fin",6,false],["tyc-careta",8,"fin",14,false],["sapian",9,"fin",12,false],["meme-futbol",10,"fin",4,false],["tyc-micho",11,"fin",11,false],["pou-sovietico",12,"fin",5,false],["locosxmoron",13,"fin",10,false],["abc-tembo",14,"fin",19,false],["chat-gpt",15,"fin",16,false],["gemini",16,"fin",17,false],["merentielismo",17,"fin",15,false],["zona-bostera",18,"fin",20,false],["sya-sports",19,"fin",18,false],["armenioneta",null,"dnf",13,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 15, 'GP de Países Bajos', pg_temp.c('zandvoort'), false, 'terminada', pg_temp.d('meme-futbol'), pg_temp.d('kosticneta'));
select pg_temp.res(3, 15, 'carrera', '[["medinazo",1,"fin",3,false],["tyc-diablo",2,"fin",4,false],["tyc-pancho",3,"fin",2,true],["tyc-real",4,"fin",6,false],["cartero-posting",5,"fin",9,false],["kosticneta",6,"fin",15,false],["meme-futbol",7,"fin",1,false],["ladrillo7",8,"fin",7,false],["tyc-careta",9,"fin",5,false],["merentielismo",10,"fin",12,false],["chat-gpt",11,"fin",17,false],["armenioneta",12,"fin",13,false],["pou-sovietico",13,"fin",8,false],["abc-tembo",14,"fin",18,false],["gemini",15,"fin",10,false],["locosxmoron",16,"fin",11,false],["tyc-micho",null,"dnf",16,false],["sapian",null,"dnf",14,false]]');
insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), 16, 'GP de Alemania', pg_temp.c('hockenheim'), false, 'terminada', pg_temp.d('tyc-diablo'), null);
select pg_temp.res(3, 16, 'carrera', '[["medinazo",1,"fin",8,false],["tyc-diablo",2,"fin",1,false],["meme-futbol",3,"fin",4,false],["cartero-posting",4,"fin",3,false],["tyc-pancho",5,"fin",2,false],["tyc-careta",6,"fin",9,false],["tyc-real",7,"fin",7,true],["pou-sovietico",8,"fin",6,false],["abc-tembo",9,"fin",13,false],["kosticneta",10,"fin",18,false],["ladrillo7",11,"fin",5,false],["tyc-micho",12,"fin",14,false],["armenioneta",13,"fin",16,false],["merentielismo",14,"fin",10,false],["gemini",15,"fin",17,false],["chat-gpt",16,"fin",15,false],["sapian",17,"fin",12,false],["locosxmoron",null,"dnf",11,false]]');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 17, 'GP de Italia', pg_temp.c('monza'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 18, 'GP de Azerbaiyán', pg_temp.c('baku'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 19, 'GP de Singapur', pg_temp.c('marina-bay'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 20, 'GP de Argentina', pg_temp.c('oscar-y-juan-galvez'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 21, 'GP de México', pg_temp.c('hermanos-rodriguez'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 22, 'GP de Brasil', pg_temp.c('interlagos'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 23, 'GP de Buenos Aires', pg_temp.c('circuito-callejero-de-buenos-aires'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), 24, 'GP de Abu Dhabi', pg_temp.c('yas-marina'), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');
insert into public.historic_standings (season_id, driver_id, points) values
  (pg_temp.s(3), pg_temp.d('tyc-diablo'), 255),
  (pg_temp.s(3), pg_temp.d('medinazo'), 249),
  (pg_temp.s(3), pg_temp.d('meme-futbol'), 195),
  (pg_temp.s(3), pg_temp.d('tyc-real'), 161),
  (pg_temp.s(3), pg_temp.d('tyc-pancho'), 148),
  (pg_temp.s(3), pg_temp.d('ladrillo7'), 141),
  (pg_temp.s(3), pg_temp.d('tyc-careta'), 140),
  (pg_temp.s(3), pg_temp.d('kosticneta'), 127),
  (pg_temp.s(3), pg_temp.d('cartero-posting'), 97),
  (pg_temp.s(3), pg_temp.d('pou-sovietico'), 92),
  (pg_temp.s(3), pg_temp.d('tyc-micho'), 27),
  (pg_temp.s(3), pg_temp.d('armenioneta'), 12),
  (pg_temp.s(3), pg_temp.d('rayo-news'), 7),
  (pg_temp.s(3), pg_temp.d('merentielismo'), 5),
  (pg_temp.s(3), pg_temp.d('abc-tembo'), 4),
  (pg_temp.s(3), pg_temp.d('sapian'), 2),
  (pg_temp.s(3), pg_temp.d('chat-gpt'), 1),
  (pg_temp.s(3), pg_temp.d('gemini'), 1),
  (pg_temp.s(3), pg_temp.d('zona-bostera'), 1),
  (pg_temp.s(3), pg_temp.d('locosxmoron'), 0),
  (pg_temp.s(3), pg_temp.d('sya-sports'), 0),
  (pg_temp.s(3), pg_temp.d('futbolero-cai'), 0),
  (pg_temp.s(3), pg_temp.d('tito-calderon'), 0),
  (pg_temp.s(3), pg_temp.d('tyc-boludo'), 0);
insert into public.historic_constructor_standings (season_id, team_id, points) values
  (pg_temp.s(3), pg_temp.t('speed-pasion'), 444),
  (pg_temp.s(3), pg_temp.t('inferno-diablo'), 395),
  (pg_temp.s(3), pg_temp.t('real-racing'), 288),
  (pg_temp.s(3), pg_temp.t('cheto-legacy'), 240),
  (pg_temp.s(3), pg_temp.t('union-pouvietica'), 233),
  (pg_temp.s(3), pg_temp.t('micho-speed'), 39),
  (pg_temp.s(3), pg_temp.t('rust-eze-racing'), 14),
  (pg_temp.s(3), pg_temp.t('gallo-ford-x'), 4),
  (pg_temp.s(3), pg_temp.t('turbo-tech'), 2),
  (pg_temp.s(3), pg_temp.t('sya-speed'), 1),
  (pg_temp.s(3), pg_temp.t('inde-boy'), 0);
