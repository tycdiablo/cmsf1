// Genera la migración de la Temporada 3 (FGC, suspendida antes de Italia).
// Uso: node scripts/t3-to-sql.mjs > supabase/migrations/XXXX_temporada3_fgc.sql
import { readFileSync } from 'node:fs';

const legacy = JSON.parse(readFileSync(new URL('../supabase/seed/legacy-sitio-viejo.json', import.meta.url)));
const t3 = JSON.parse(readFileSync(new URL('../supabase/seed/t3-fgc.json', import.meta.url)));
const q = (s) => (s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`);
const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const slug = (s) => strip(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const hex = (rgb) => '#' + rgb.split(',').map((n) => (+n.trim()).toString(16).padStart(2, '0')).join('').toUpperCase();
const darker = (h) => '#' + h.slice(1).match(/../g).map((x) => Math.round(parseInt(x, 16) * 0.45).toString(16).padStart(2, '0')).join('').toUpperCase();
const TEAM_ALIAS = { 'Rust-eze Racing': 'Rust-eze Racing' };

const out = ['-- Generado por scripts/t3-to-sql.mjs. Temporada 3 (FGC), suspendida antes del GP de Italia.'];

// Equipos que faltan (sólo corrieron la T3)
const missing = Object.keys(t3.teams).filter((n) => !['Cheto Legacy', 'Inferno Diablo', 'Real Racing', 'Speed Pasión', 'Unión Pouviética', 'Micho Speed', 'SyA Speed'].includes(n));
if (missing.length) out.push('insert into public.teams (slug, name, principal_name, color_primary, color_secondary, active) values');
if (missing.length) out.push(missing.map((n) => {
  const info = legacy.allTeamDetails[TEAM_ALIAS[n] ?? n];
  if (!info) throw new Error(`Falta el equipo «${n}» en los datos del sitio anterior.`);
  const c1 = hex(info.color);
  return `  (${q(slug(n))}, ${q(n)}, ${q(info.principal.replace(/\s*\(.*\)/, ''))}, ${q(c1)}, ${q(darker(c1))}, false)`;
}).join(',\n') + '\non conflict (slug) do nothing;');

// Pilotos que faltan
const names = new Set([...Object.values(t3.teams).flat(), ...Object.keys(t3.drivers_official)]);
for (const r of legacy.racesDataT3) for (const x of [...(r.results ?? []), ...(r.sprintResults ?? [])]) names.add(x.driver);
out.push('insert into public.drivers (slug, name, active) values');
out.push([...names].sort().map((n) => `  (${q(slug(n))}, ${q(n)}, false)`).join(',\n') + '\non conflict (slug) do nothing;');

out.push(`create function pg_temp.s(int) returns smallint language sql as $$ select id from public.seasons where number = $1 $$;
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
$$;`);

out.push(`insert into public.seasons (number, name, status, source, suspended, notes, champion_driver_id, champion_team_id) values
  (3, 'Temporada 3', 'historica', 'fgc', true,
   'Importada de Formula Game Companion. Se suspendió antes del GP de Italia (se corrieron 16 de 24 fechas). Los admins decretaron campeón de pilotos a TyC Diablo y de constructores a Speed Pasión.',
   pg_temp.d('tyc-diablo'), pg_temp.t('speed-pasion'));`);

out.push('insert into public.season_entries (season_id, driver_id, team_id) values\n' + Object.entries(t3.teams)
  .flatMap(([t, ds]) => ds.map((n) => `  (pg_temp.s(3), pg_temp.d(${q(slug(n))}), pg_temp.t(${q(slug(t))}))`)).join(',\n') + ';');

const state = (pos) => (typeof pos === 'number' ? 'fin' : ['DNP', 'DNS'].includes(pos) ? 'dns' : pos === 'DSQ' ? 'dsq' : 'dnf');
const row = (n, pos, st, grid, fl) => [slug(n), pos, st, grid, !!fl];
const race = (round, name, track, sprint, pole, dotd) =>
  `insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id, driver_of_day_id) values (pg_temp.s(3), ${round}, ${q(name)}, pg_temp.c(${q(slug(track))}), ${sprint}, 'terminada', ${pole ? `pg_temp.d(${q(slug(pole))})` : 'null'}, ${dotd ? `pg_temp.d(${q(slug(dotd))})` : 'null'});`;

// Rondas 1-5 (sitio anterior)
for (const r of legacy.racesDataT3.filter((x) => x.status === 'COMPLETADA')) {
  out.push(race(r.round, r.circuit, r.track, !!r.sprint, r.pole, null));
  for (const [session, list] of [['carrera', r.results], ['sprint', r.sprintResults]]) {
    if (!list?.length) continue;
    const rows = list.map((x) => row(x.driver, typeof x.pos === 'number' ? x.pos : null, state(x.pos), null, session === 'carrera' && x.driver === r.fastLap));
    out.push(`select pg_temp.res(3, ${r.round}, '${session}', '${JSON.stringify(rows).replace(/'/g, "''")}');`);
  }
}
// Rondas 6-16 (capturas de FGC)
for (const r of t3.races) {
  out.push(race(r.round, r.name, r.track, false, r.pole, r.dotd));
  const rows = [
    ...r.fin.map(([n, g], i) => row(n, i + 1, 'fin', g, n === r.fl)),
    ...(r.dnf ?? []).map(([n, g]) => row(n, null, 'dnf', g, false)),
    ...(r.dsq ?? []).map(([n, g]) => row(n, null, 'dsq', g, false)),
  ];
  out.push(`select pg_temp.res(3, ${r.round}, 'carrera', '${JSON.stringify(rows).replace(/'/g, "''")}');`);
}

// Rondas 17-24: no se corrieron (temporada suspendida)
for (const r of legacy.racesDataT3.filter((x) => x.round > 16)) {
  out.push(`insert into public.races (season_id, round, name, circuit_id, status, notes) values (pg_temp.s(3), ${r.round}, ${q(r.circuit)}, pg_temp.c(${q(slug(r.track))}), 'cancelada', 'No se corrió: la temporada se suspendió antes del GP de Italia.');`);
}
out.push('insert into public.historic_standings (season_id, driver_id, points) values\n' +
  Object.entries(t3.drivers_official).map(([n, p]) => `  (pg_temp.s(3), pg_temp.d(${q(slug(n))}), ${p})`).join(',\n') + ';');
out.push('insert into public.historic_constructor_standings (season_id, team_id, points) values\n' +
  Object.entries(t3.teams_official).map(([n, p]) => `  (pg_temp.s(3), pg_temp.t(${q(slug(n))}), ${p})`).join(',\n') + ';');

console.log(out.join('\n'));
