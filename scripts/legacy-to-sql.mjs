// Genera el SQL de importación de temporadas históricas a partir de los
// datos que tenía el sitio anterior (index.html → supabase/seed/legacy-sitio-viejo.json).
// Uso: node scripts/legacy-to-sql.mjs > supabase/migrations/XXXX_seed_historico.sql
import { readFileSync } from 'node:fs';

const d = JSON.parse(readFileSync(new URL('../supabase/seed/legacy-sitio-viejo.json', import.meta.url)));
const q = (s) => (s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`);
const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const slug = (s) => strip(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const hex = (rgb) => '#' + rgb.split(',').map((n) => (+n.trim()).toString(16).padStart(2, '0')).join('').toUpperCase();

// Nombres canónicos (unifica tildes y variantes)
const CANON = { 'Dinastia Millonaria': 'Dinastía Millonaria', 'Futbol Pasión Arg': 'Fútbol Pasión Arg' };
const canon = (n) => CANON[n] ?? n;

// Equipos: nombre limpio y colores
const TEAM_NAME = {
  'Red Bull Xeneizes (Antes Gagoneta Alfa)': 'Red Bull Xeneizes',
  'Gagoneta Alfa (Ahora Red Bull Xeneizes)': 'Gagoneta Alfa',
};
const CURRENT = {
  'Cheto Legacy':   { principal: 'TyC Cheto',  c1: '#1F5BFF', c2: '#0A2463' },
  'Inferno Diablo': { principal: 'TyC Diablo', c1: '#E1131F', c2: '#6E0A10' },
  'Speed Pasión':   { principal: 'Benja',      c1: '#F2F2F2', c2: '#2B2B30', sponsor: 'Speed' },
};
const darker = (h) => '#' + h.slice(1).match(/../g).map((x) => Math.round(parseInt(x, 16) * 0.45).toString(16).padStart(2, '0')).join('').toUpperCase();

const out = [];
out.push('-- Generado por scripts/legacy-to-sql.mjs. No editar a mano.');
out.push('-- Equipos actuales + temporadas 1 y 2 importadas del sitio anterior (datos de FGC).');

// Equipos
const used = new Set(Object.keys(CURRENT));
for (const k of ['teamsSeason1', 'teamsSeason2']) for (const t of d[k]) used.add(TEAM_NAME[t.name] ?? t.name);
const teams = new Map();
for (const [raw, info] of Object.entries(d.allTeamDetails)) {
  const name = TEAM_NAME[raw] ?? raw;
  if (!used.has(name)) continue;
  const cur = CURRENT[name];
  const c1 = cur?.c1 ?? hex(info.color);
  teams.set(name, {
    name, slug: slug(name), active: !!cur, principal: cur?.principal ?? info.principal.replace(/\s*\(.*\)/, ''),
    c1, c2: cur?.c2 ?? darker(c1), sponsor: cur?.sponsor ?? null,
  });
}
out.push('insert into public.teams (slug, name, principal_name, color_primary, color_secondary, sponsor_title, active) values');
out.push([...teams.values()].map((t) => `  (${q(t.slug)}, ${q(t.name)}, ${q(t.principal)}, ${q(t.c1)}, ${q(t.c2)}, ${q(t.sponsor)}, ${t.active})`).join(',\n') + ';');

// Pilotos
const drivers = new Set();
const addD = (n) => drivers.add(canon(n));
for (const k of ['teamsSeason1', 'teamsSeason2']) for (const t of d[k]) t.drivers.forEach(addD);
for (const k of ['racesDataT1', 'racesDataT2']) for (const r of d[k]) {
  [...(r.results ?? []), ...(r.sprintResults ?? [])].forEach((x) => addD(x.driver));
  if (r.pole) addD(r.pole);
  if (r.fastLap) addD(r.fastLap);
}
for (const k of ['driverPointsDataT1', 'driverPointsDataT2']) Object.keys(d[k]).forEach(addD);
out.push('insert into public.drivers (slug, name, active) values');
out.push([...drivers].sort().map((n) => `  (${q(slug(n))}, ${q(n)}, false)`).join(',\n') + ';');

// Circuitos (todos los que aparecen, incluido el calendario viejo de T3)
const circuits = new Map();
for (const k of ['racesDataT1', 'racesDataT2', 'racesDataT3']) for (const r of d[k]) {
  const key = slug(r.track);
  if (!circuits.has(key)) circuits.set(key, { slug: key, name: r.track, country: r.country });
}
out.push('insert into public.circuits (slug, name, country) values');
out.push([...circuits.values()].map((c) => `  (${q(c.slug)}, ${q(c.name)}, ${q(c.country)})`).join(',\n') + ';');

// Temporadas
out.push(`insert into public.seasons (number, name, status, source, notes) values
  (1, 'Temporada 1', 'historica', 'fgc', 'Importada de Formula Game Companion (vía el sitio anterior).'),
  (2, 'Temporada 2', 'historica', 'fgc', 'Importada de Formula Game Companion (vía el sitio anterior).'),
  (3, 'Temporada 3', 'activa', 'cmsf1', 'Primera temporada simulada en CM''S F1.');`);

out.push(`create function pg_temp.s(int) returns smallint language sql as $$ select id from public.seasons where number = $1 $$;
create function pg_temp.d(text) returns smallint language sql as $$ select id from public.drivers where slug = $1 $$;
create function pg_temp.t(text) returns smallint language sql as $$ select id from public.teams where slug = $1 $$;
create function pg_temp.c(text) returns smallint language sql as $$ select id from public.circuits where slug = $1 $$;
create function pg_temp.res(p_season int, p_round int, p_session public.session_kind, p_fin text[], p_dnf text[], p_dns text[], p_dsq text[], p_fl text)
returns void language sql as $$
  insert into public.race_results (race_id, session, driver_id, team_id, position, status, fastest_lap)
  select r.id, p_session, d.id,
         (select e.team_id from public.season_entries e where e.season_id = r.season_id and e.driver_id = d.id limit 1),
         case when x.st = 'fin' then x.ord end, x.st::public.result_status, coalesce(d.slug = p_fl, false)
  from (select r.id, r.season_id from public.races r join public.seasons s on s.id = r.season_id
        where s.number = p_season and r.round = p_round) r
  cross join lateral (
    select u.slug, u.ord, 'fin' as st from unnest(p_fin) with ordinality u(slug, ord)
    union all select u.slug, null, 'dnf' from unnest(p_dnf) u(slug)
    union all select u.slug, null, 'dns' from unnest(p_dns) u(slug)
    union all select u.slug, null, 'dsq' from unnest(p_dsq) u(slug)) x
  join public.drivers d on d.slug = x.slug
$$;`);

const sid = (n) => `pg_temp.s(${n})`;
const did = (n) => `pg_temp.d(${q(slug(canon(n)))})`;
const tid = (n) => `pg_temp.t(${q(slug(n))})`;

for (const [num, tk, rk, pk] of [[1, 'teamsSeason1', 'racesDataT1', 'driverPointsDataT1'], [2, 'teamsSeason2', 'racesDataT2', 'driverPointsDataT2']]) {
  out.push(`\n-- ── Temporada ${num} ──`);
  const teamOf = new Map();
  const entries = [];
  for (const t of d[tk]) {
    const tn = TEAM_NAME[t.name] ?? t.name;
    for (const n of t.drivers) { teamOf.set(canon(n), tn); entries.push(`  (${sid(num)}, ${did(n)}, ${tid(tn)})`); }
  }
  out.push('insert into public.season_entries (season_id, driver_id, team_id) values\n' + entries.join(',\n') + ';');

  for (const r of d[rk]) {
    out.push(`insert into public.races (season_id, round, name, circuit_id, sprint, status, pole_driver_id) values (${sid(num)}, ${r.round}, ${q(r.circuit)}, pg_temp.c(${q(slug(r.track))}), ${!!r.sprint}, 'terminada', ${r.pole ? did(r.pole) : 'null'});`);
    const rid = `pg_temp.r(${num}, ${r.round})`;
    for (const [session, list] of [['carrera', r.results], ['sprint', r.sprintResults]]) {
      if (!list?.length) continue;
      const seen = new Set();
      const fin = [], dnf = [], dns = [], dsq = [];
      for (const x of list) {
        const n = canon(x.driver);
        if (seen.has(n)) continue;
        seen.add(n);
        (typeof x.pos === 'number' ? fin : ['DNP', 'DNS'].includes(x.pos) ? dns : x.pos === 'DSQ' ? dsq : dnf).push(slug(n));
      }
      const arr = (a) => `'{${a.join(',')}}'`;
      const fl = session === 'carrera' && r.fastLap ? q(slug(canon(r.fastLap))) : 'null';
      out.push(`select pg_temp.res(${num}, ${r.round}, '${session}', ${arr(fin)}, ${arr(dnf)}, ${arr(dns)}, ${arr(dsq)}, ${fl});`);
    }
  }
  out.push('insert into public.historic_standings (season_id, driver_id, points) values\n' +
    Object.entries(d[pk]).map(([n, p]) => `  (${sid(num)}, ${did(n)}, ${p})`).join(',\n') + ';');
}

console.log(out.join('\n'));
