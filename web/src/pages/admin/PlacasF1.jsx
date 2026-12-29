import { useEffect, useMemo, useRef, useState } from 'react';
import '@fontsource/mr-dafoe/latin-400.css';
import '@fontsource/mr-dafoe/latin-ext-400.css';
import { useBase, useRaces, useStandings, teamIn } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { supabase } from '../../lib/supabase';
import { img } from '../../lib/img';
import { trackFor } from '../../lib/track';
import { fmtLap } from '../../sim/live';
import { Loading } from '../../components/ui';
import { Field } from './shared';
import { DriverShots, prepare } from './PlacasFotos';
import { FRAMES, PLACAS_F1, SHOTS, defaultsF1, drawPlacaF1 } from '../../lib/placasF1';

const SESSIONS = { practica1: ['Practice 1', 'Práctica 1'], practica2: ['Practice 2', 'Práctica 2'], practica3: ['Practice 3', 'Práctica 3'], clasificacion_sprint: ['Sprint qualifying', 'Clasificación sprint'], clasificacion: ['Qualifying', 'Clasificación'] };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }) : '');

const AR = 'America/Argentina/Buenos_Aires', CITIES = [['Los Ángeles','America/Los_Angeles'],['México','America/Mexico_City'],['Bogotá','America/Bogota'],['Lima','America/Lima'],['Miami','America/New_York'],['Caracas','America/Caracas'],['La Paz','America/La_Paz'],['Santiago','America/Santiago'],['Asunción','America/Asuncion'],['Montevideo','America/Montevideo'],['San Pablo','America/Sao_Paulo'],['Londres','Europe/London'],['Lisboa','Europe/Lisbon'],['Madrid','Europe/Madrid'],['Roma','Europe/Rome'],['Mónaco','Europe/Monaco'],['Johannesburgo','Africa/Johannesburg'],['Estambul','Europe/Istanbul'],['Riad','Asia/Riyadh'],['Dubái','Asia/Dubai'],['Nueva Delhi','Asia/Kolkata'],['Singapur','Asia/Singapore'],['Tokio','Asia/Tokyo'],['Sídney','Australia/Sydney']];
const clock = (iso, timeZone = AR) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone });
const GROUPS = [...new Set(Object.values(PLACAS_F1).map((v) => v.group ?? ''))];
const THREE = [0, 1, 2];

// Fotos que se cargaron cuando todavía quedaban sólo en el navegador (24/12): se siguen usando si el piloto no tiene otra
const db = () => new Promise((ok, no) => { const r = indexedDB.open('cmsf1-placas', 1); r.onupgradeneeded = () => r.result.createObjectStore('fotos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const loadPhotos = async () => { const s = (await db()).transaction('fotos').objectStore('fotos'); const get = (q) => new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); const [k, v] = await Promise.all([get(s.getAllKeys()), get(s.getAll())]); return Object.fromEntries(k.map((x, i) => [x, v[i]])); };
const FREE = { zoom: 1, dx: 0, dy: 0, pose: '', frame: '', crop: 0 }, MEM = 'cmsf1-placas-foto';
// Cómo quedó acomodada la foto de cada piloto en cada placa (en este navegador), para no repetirlo en cada carrera
const memory = () => { try { return JSON.parse(localStorage.getItem(MEM)) ?? {}; } catch { return {}; } };
const remember = (k, v) => { try { const m = memory(); if (v) m[k] = v; else delete m[k]; localStorage.setItem(MEM, JSON.stringify(m)); } catch { /* sin almacenamiento */ } };
/** Placas «Estilo F1»: las composiciones de las cuentas de la F1, con los datos de la liga. Se completan solas y se puede cambiar todo. */
export default function PlacasF1() {
  const base = useBase(), b = base.data, season = b?.current?.id;
  const races = useRaces(season), standings = useStandings(season);
  const [lang, setLang] = useState('en');
  const [type, setType] = useState('breaking');
  const [f, setF] = useState(() => defaultsF1('breaking', 'en'));
  const [ids, setIds] = useState(['', '', '']);
  const [teamId, setTeamId] = useState('');
  const [raceId, setRaceId] = useState('');
  const [session, setSession] = useState('carrera');
  const [qses, setQses] = useState('clasificacion');
  const [color, setColor] = useState('');
  const [bg, setBg] = useState(null);
  const [bgPos, setBgPos] = useState({ zoom: 1, dx: 0, dy: 0, pose: '' });
  const [adj, setAdj] = useState([FREE, FREE, FREE]);
  const [more, setMore] = useState([null, null]); // segunda y tercera foto (el fin de semana en tres fotos)
  const [accent, setAccent] = useState('');
  const [over, setOver] = useState(false);
  const [plain, setPlain] = useState(false);
  const [flat, setFlat] = useState(false);
  const [page, setPage] = useState(0);
  const [photos, setPhotos] = useState({});
  const [state, setState] = useState('');
  const cv = useRef(null), drag = useRef(null), turn = useRef(0);
  const spec = PLACAS_F1[type], es = lang === 'es';
  useEffect(() => { const m = memory(); setAdj(THREE.map((i) => ({ ...FREE, ...m[`${type}:${ids[i]}`] }))); }, [type, ids[0], ids[1], ids[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadPhotos().then(setPhotos).catch(() => {}); }, []);

  const list = races.data ?? [], done = list.filter((r) => r.status === 'terminada'), last = done.at(-1) ?? null;
  useEffect(() => { if (!raceId && last) setRaceId(String(last.id)); }, [last?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const race = list.find((r) => r.id === Number(raceId)) ?? null, circuit = race ? b?.circuit[race.circuit_id] : null;
  const track = useMemo(() => (circuit ? trackFor(circuit) : null), [circuit]);

  const all = useQuery(season ? `placasf1:${season}` : null, () => supabase.from('race_results').select('race_id, session, driver_id, team_id, position, grid, points, status, time_text, races!inner(season_id)').eq('races.season_id', season).order('race_id').order('position').limit(1000).then(must), [season]);
  const rq = useQuery(raceId ? `placasf1q:${raceId}` : null, async () => {
    const [q, tally] = await Promise.all([
      supabase.from('qualifying_results').select('driver_id, pos, best_ms, q1_ms, q2_ms, laps, race_sims!inner(session)').eq('race_id', raceId).order('pos').then(must),
      supabase.rpc('dotd_tally', { p_race: Number(raceId) }).then(must).catch(() => []),
    ]);
    return { q, tally: (tally ?? []).filter((x) => x.driver_id).sort((x, y) => y.votes - x.votes) };
  }, [raceId]);
  // Las paradas salen de los eventos públicos de la transmisión («entra a boxes … (2.7 s)»)
  const pits = useQuery(type === 'pitstop' && raceId ? `placasf1p:${raceId}:${session}` : null, async () => {
    const sims = await supabase.from('race_sims').select('id').eq('race_id', raceId).eq('session', session).eq('status', 'terminada').order('id', { ascending: false }).limit(1).then(must);
    if (!sims[0]) return [];
    const r = await supabase.rpc('live_feed', { p_sim: sims[0].id, p_after_lap: 9999, p_after_seq: -1 }).then(must), best = new Map();
    for (const e of r?.events ?? []) { const m = e.kind === 'pit' && /\((\d+[.,]\d+) s\)/.exec(e.text ?? ''); if (!m) continue; const id = e.drivers?.[0], v = Number(m[1].replace(',', '.')); if (id && (!best.has(id) || v < best.get(id))) best.set(id, v); }
    return [...best.entries()].sort((x, y) => x[1] - y[1]);
  }, [type, raceId, session]);

  // Datos de otras temporadas y de otras fechas: sólo se piden cuando la placa los usa
  const hist = useQuery(['totals', 'starts', 'gridwins', 'seasons'].includes(spec.auto) ? 'placasf1h' : null, async () => {
    const [d, t] = await Promise.all([supabase.from('driver_standings').select('season_id, driver_id, starts, wins').then(must), supabase.from('constructor_standings').select('season_id, team_id, points, wins').then(must)]);
    return { d, t };
  }, [spec.auto]);
  const times = useQuery(spec.auto === 'schedule' && raceId ? `placasf1t:${raceId}` : null, () => supabase.from('race_sessions').select('session, starts_at').eq('race_id', raceId).order('starts_at').then(must), [spec.auto, raceId]);
  const prev = done.filter((r) => race && r.round < race.round).at(-1) ?? null;
  const oldq = useQuery(spec.auto === 'qualydiff' && prev ? `placasf1o:${prev.id}:${qses}` : null, () => supabase.from('qualifying_results').select('driver_id, pos, race_sims!inner(session)').eq('race_id', prev.id).eq('race_sims.session', 'clasificacion').order('pos').then(must), [spec.auto, prev?.id]);
  const career = useQuery(spec.auto === 'titles' && ids[0] ? `placasf1c:${ids[0]}` : null, () => supabase.from('race_results').select('position, session, races!inner(name, round, seasons!inner(number, hidden))').eq('driver_id', ids[0]).lte('position', 3).eq('races.seasons.hidden', false).then(must), [spec.auto, ids[0]]);

  const pick = (t) => {
    const n = PLACAS_F1[t], sprints = new Set((all.data ?? []).filter((x) => x.session === 'sprint').map((x) => x.race_id));
    if (n.sprint) { const x = race?.sprint && sprints.has(race.id) ? race : list.filter((r) => sprints.has(r.id)).at(-1); if (x) setRaceId(String(x.id)); }
    else if (n.next) { const x = list.find((r) => ['programada', 'en_vivo'].includes(r.status)); if (x) setRaceId(String(x.id)); }
    else if ((spec.next || spec.sprint) && last) setRaceId(String(last.id));
    if (n.qual && !/^clasif/.test(qses)) setQses('clasificacion');
    setType(t); setF(defaultsF1(t, lang)); setPage(0); setAccent(''); setTeamId('');
  };
  const pickLang = (l) => { setLang(l); setF(defaultsF1(type, l)); };

  const raceTeam = useMemo(() => new Map((all.data ?? []).filter((x) => x.race_id === Number(raceId)).map((x) => [x.driver_id, x.team_id])), [all.data, raceId]);
  // Datos de la carrera elegida → textos, pilotos y renglones de la placa
  useEffect(() => {
    if (!b || !all.data) return;
    const nm = (id) => b.driver[id]?.name ?? '', short = (n) => n;
    const p = race ? { round: String(race.round), event: race.name } : {};
    const fields = new Set(spec.fields.map(([k]) => k)); let who = null;
    const r = all.data.filter((x) => x.race_id === Number(raceId) && x.session === session && x.position).sort((x, y) => x.position - y.position);
    const qs = (rq.data?.q ?? []).filter((x) => x.race_sims?.session === qses);
    const st = standings.data?.drivers ?? [], pts = (i) => Math.round(Number(st[i]?.points ?? 0) * 10) / 10;
    // Cambio de puesto desde antes de la última fecha: a los puntos de hoy se les restan los de esa carrera
    const inLast = new Map(); all.data.filter((x) => x.race_id === last?.id).forEach((x) => inLast.set(x.driver_id, (inLast.get(x.driver_id) ?? 0) + Number(x.points ?? 0)));
    const before = st.map((x, i) => ({ id: x.driver_id, v: Number(x.points) - (inLast.get(x.driver_id) ?? 0), i })).sort((x, y) => y.v - x.v || x.i - y.i).map((x) => x.id);
    const move = (i) => { const d = before.indexOf(st[i].driver_id) - i; return d ? (d > 0 ? `+${d}` : String(d)) : '0'; };
    const foot = last ? (es ? `Después del Gran Premio de ${last.name}` : `Points after the ${last.name} GP`) : '';
    const raw = (ms) => fmtLap(ms), gap = (x, i) => (!x.best_ms ? '-' : i === 0 ? raw(x.best_ms) : `+${((x.best_ms - qs[0].best_ms) / 1000).toFixed(3)}`);
    const ses = (SESSIONS[qses] ?? [qses, qses])[es ? 1 : 0];
    // Herramientas de las placas nuevas: el piloto elegido y su compañero, sus carreras, y lo que sumó cada equipo en la última fecha
    const me = b.driver[ids[0]] ? Number(ids[0]) : null, mate = (id) => b.drivers.find((x) => x.active && x.role_kind === 'titular' && x.id !== id && x.team_id && x.team_id === b.driver[id]?.team_id)?.id;
    const res = all.data.filter((x) => x.race_id === Number(raceId) && x.session === session), sr = all.data.filter((x) => x.race_id === Number(raceId) && x.session === 'sprint' && x.position).sort((x, y) => x.position - y.position);
    const round = (x) => list.find((y) => y.id === x.race_id), gpOf = (x) => round(x)?.name ?? '', mineIn = (id, s) => all.data.filter((x) => x.driver_id === id && (!s || x.session === s)).sort((x, y) => (round(x)?.round ?? 0) - (round(y)?.round ?? 0) || (x.session === 'sprint' ? -1 : 1));
    const total = (l, id, k) => { const m = new Map(), ok = new Set(b.seasons.map((x) => x.id)); (l ?? []).filter((x) => ok.has(x.season_id)).forEach((x) => m.set(x[id], (m.get(x[id]) ?? 0) + Number(x[k] ?? 0))); return [...m].filter((x) => x[1] > 0).sort((x, y) => y[1] - x[1]); };
    const onGrid = (k) => total(hist.data?.d, 'driver_id', k).filter(([id]) => b.driver[id]?.active && b.driver[id].role_kind === 'titular').slice(0, 22).map(([id, v]) => `${nm(id)} | ${v}`).join('\n');
    const teamLast = new Map(); all.data.filter((x) => x.race_id === last?.id).forEach((x) => teamLast.set(x.team_id, (teamLast.get(x.team_id) ?? 0) + Number(x.points ?? 0)));
    const teamMoves = (l) => { const o = l.map((x, i) => ({ id: x.team_id, i, v: Number(x.points) - (teamLast.get(x.team_id) ?? 0) })).sort((x, y) => y.v - x.v || x.i - y.i).map((x) => x.id); return l.map((x, i) => o.indexOf(x.team_id) - i); };
    const A = {
      winner() { who = [r[0]?.driver_id]; },
      pole() { const q = (rq.data?.q ?? []).find((x) => x.pos === 1 && x.race_sims?.session === (session === 'sprint' ? 'clasificacion_sprint' : 'clasificacion')); who = [q?.driver_id ?? race?.pole_driver_id]; },
      dotd() { who = [race?.driver_of_day_id]; },
      votes() { p.rows = (rq.data?.tally ?? []).slice(0, 5).map((x) => `${nm(x.driver_id)} | ${String(Number(x.pct)).replace('.', es ? ',' : '.')}%`).join('\n'); },
      standings() { p.rows = st.map((x, i) => `${nm(x.driver_id)} | ${pts(i)} | ${move(i)}`).join('\n'); p.foot = foot; },
      teams() { p.rows = (standings.data?.teams ?? []).map((x) => `${b.team[x.team_id]?.name ?? ''} | ${Number(x.points)}`).join('\n'); p.foot = foot; },
      grid() { p.rows = r.filter((x) => x.grid).sort((x, y) => x.grid - y.grid).map((x) => nm(x.driver_id)).join('\n') || qs.map((x) => nm(x.driver_id)).join('\n'); },
      results() { p.rows = r.slice(0, 10).map((x) => `${nm(x.driver_id)} | ${Number(x.points)}`).join('\n'); },
      top3() { p.rows = qs.slice(0, 3).map((x) => nm(x.driver_id)).join('\n'); p.sub = ses; },
      classification() { p.rows = qs.map((x, i) => `${nm(x.driver_id)} | ${gap(x, i)} | ${x.laps ?? ''}`).join('\n'); p.sub = `${ses}${/^clasif/.test(qses) ? '' : es ? ' - Clasificación' : ' - Classification'}`; if (!es) { p.c1 = 'Gap'; p.c2 = 'Laps'; } },
      leader() { who = [st[0]?.driver_id]; },
      fight() { const n = Math.max(1, parseInt(f.from, 10) || 2); p.rows = st.slice(n - 1, n + 4).map((x, i) => `${nm(x.driver_id)} | ${pts(n - 1 + i)} | ${move(n - 1 + i)}`).join('\n'); p.title = es ? `Pelea por el ${n}°` : `Fight for P${n}`; p.over = last ? (es ? `Después de ${last.name}` : `After ${last.name}`) : ''; who = [st[n - 1]?.driver_id]; },
      frontrow() { const g = r.filter((x) => x.grid).sort((x, y) => x.grid - y.grid); who = g.length ? [g[0]?.driver_id, g[1]?.driver_id] : [qs[0]?.driver_id, qs[1]?.driver_id]; },
      h2h() { who = [st[0]?.driver_id, st[1]?.driver_id]; p.a = String(pts(0)); p.b = String(pts(1)); p.gap = String(Math.round((pts(0) - pts(1)) * 10) / 10); },
      keystats() { who = [st[0]?.driver_id]; const L = es ? ['Puntos', 'De ventaja', 'Victorias'] : ['Points', 'Points lead', 'Wins']; p.rows = `${pts(0)} | ${L[0]}\n${Math.round((pts(0) - pts(1)) * 10) / 10} | ${L[1]}\n${st[0]?.wins ?? 0} | ${L[2]}`; },
      lastfive() { const w = done.slice(-5).reverse().map((x) => [all.data.find((y) => y.race_id === x.id && y.session === 'carrera' && y.position === 1), x]).filter((x) => x[0]); p.rows = w.map(([x, g]) => `${nm(x.driver_id)} | ${short(g.name)}`).join('\n'); who = [w[0]?.[0].driver_id]; },
      power() { const n = r.length || 1; p.rows = r.map((x) => { const v = 9.6 - ((x.position - 1) / Math.max(1, n - 1)) * 4.4 + Math.max(-0.6, Math.min(0.6, ((x.grid ?? x.position) - x.position) * 0.05)); return [nm(x.driver_id), Math.min(10, v)]; }).sort((x, y) => y[1] - x[1]).slice(0, 11).map(([n2, v]) => `${n2} | ${v.toFixed(1)}`).join('\n'); },
      pitstop() { p.rows = (pits.data ?? []).slice(0, 10).map(([id, v]) => `${nm(id)} | ${v.toFixed(1)}`).join('\n'); },
      startfinish() { const g = r.filter((x) => x.grid).sort((x, y) => (y.grid - y.position) - (x.grid - x.position))[0]; if (g) { who = [g.driver_id]; p.a = `P${g.grid}`; p.b = `P${g.position}`; } },
      tyres() { const n = Number(race?.laps ?? circuit?.laps) || 0, v = (k) => { const q = Number(circuit?.tyre_life?.[k]); return q > 0 && n ? String(Math.max(1, Math.round((q > 5 ? q / 100 : q) * n))) : ''; }; p.h = v('H'); p.m = v('M'); p.s = v('S'); p.circuit = circuit?.name ?? ''; p.dates = day(race?.starts_at); p.unit = es ? 'Vueltas que dura' : 'Laps of life'; },
      calendar() { p.rows = list.map((x) => `${day(x.starts_at)} | ${x.name} | ${b.circuit[x.circuit_id]?.name ?? ''}${x.sprint ? ' | sprint' : ''}`).join('\n'); p.title = `${es ? 'Temporada' : 'Season'} ${b.current?.number ?? ''}`; },
      poster() { p.circuit = circuit?.name ?? ''; p.sub = day(race?.starts_at); },
      event() {},
      sprintwin() { who = [sr[0]?.driver_id]; },
      sprintpole() { const q = (rq.data?.q ?? []).find((x) => x.pos === 1 && x.race_sims?.session === 'clasificacion_sprint'); who = [q?.driver_id ?? sr.find((x) => x.grid === 1)?.driver_id]; },
      schedule() {
        const at = (times.data ?? []).map((x) => [x.session, x.starts_at]), has = new Set(at.map((x) => x[0])); if (race?.sprint_at && !has.has('sprint')) at.push(['sprint', race.sprint_at]); if (race?.starts_at && !has.has('carrera')) at.push(['carrera', race.starts_at]);
        p.rows = at.filter((x) => x[1]).sort((x, y) => new Date(x[1]) - new Date(y[1])).map(([k, t]) => `${new Date(t).toLocaleDateString(es ? 'es-AR' : 'en-GB', { weekday: 'long', timeZone: AR })} | ${clock(t)} | ${k === 'sprint' ? 'Sprint' : k === 'carrera' ? (es ? 'Carrera' : 'Race') : (SESSIONS[k] ?? [k, k])[es ? 1 : 0]}`).join('\n'); who = [st[0]?.driver_id];
      },
      raceweek() { who = THREE.map((i) => st[i]?.driver_id); },
      worldtime() { const t = race?.starts_at; p.time = t ? clock(t) : ''; p.rows = t ? CITIES.map(([n, z]) => `${n} | ${clock(t, z)}`).join('\n') : ''; },
      lineup() { p.big = `${es ? 'Temporada' : 'Season'} ${b.current?.number ?? ''}`; p.rows = b.teams.filter((t) => t.active).map((t) => [t.name, ...b.drivers.filter((x) => x.active && x.team_id === t.id && x.role_kind === 'titular').slice(0, 2).map((x) => x.name)].join(' | ')).join('\n'); },
      mates() { who = [me, mate(me)]; [p.a, p.b] = who.map((id) => { const i = st.findIndex((x) => x.driver_id === id); return i < 0 ? '' : `${pts(i)} ${es ? 'puntos' : 'points'}`; }); },
      outq() { const n = parseInt(f.q, 10) === 2 ? 2 : 1, a = n === 2 ? 11 : 16, o = qs.filter((x) => x.pos >= a && x.pos < a + 5); p.rows = o.map((x) => nm(x.driver_id)).join('\n'); p.from = String(a); p.title = es ? `Afuera\nen Q${n}` : `Out\nin Q${n}`; who = [o[0]?.driver_id]; },
      teamq() { const m = me ?? qs[0]?.driver_id; who = [m, mate(m)]; [p.a, p.b] = who.map((id) => { const x = qs.find((y) => y.driver_id === id); return x ? `P${x.pos}` : '-'; }); },
      gains() {
        const sum = (id) => r.filter((x) => x.grid && [id, mate(id)].includes(x.driver_id)).reduce((s, x) => s + x.grid - x.position, 0), m = me ?? r.map((x) => x.driver_id).sort((x, y) => sum(y) - sum(x))[0]; who = [m, mate(m)]; const up = sum(m) > 0, t = b.team[b.driver[m]?.team_id]?.name ?? '';
        [p.a, p.b] = who.map((id) => { const x = res.find((y) => y.driver_id === id); return x ? `${x.grid ?? '-'} | ${x.position ?? 'DNF'}` : ''; }); p.title = up ? (es ? `Remontada de ${t}` : `${t} recovery`) : t; p.sub = up ? `${es ? 'Puestos ganados en' : 'Positions gained in'} ${race?.name ?? ''}` : `${es ? 'De la largada a la llegada en' : 'From grid to flag in'} ${race?.name ?? ''}`;
      },
      teamrace() { const m = me ?? r[0]?.driver_id; who = [m, mate(m)]; [p.a, p.b] = who.map((id) => { const x = res.find((y) => y.driver_id === id); return x ? (x.position ? `P${x.position}` : 'DNF') : '-'; }); if (session === 'sprint') p.sub = es ? 'Sprint' : 'Sprint result'; },
      podium() { who = THREE.map((i) => r[i]?.driver_id); },
      fastlap() { const x = (rq.data?.q ?? []).filter((y) => y.best_ms).sort((y, z) => y.best_ms - z.best_ms)[0]; who = [x?.driver_id]; p.time = x ? raw(x.best_ms) : ''; p.sub = es ? `Vuelta más rápida del finde en ${race?.name ?? ''}` : `Fastest lap of the ${race?.name ?? ''} weekend`; },
      qualydiff() { const top = (l) => { const m = new Map(); l.forEach((x) => { const t = b.driver[x.driver_id]?.team_id; if (t && !m.has(t)) m.set(t, x.pos); }); return m; }, A0 = top(oldq.data ?? []), B0 = top(qs); p.c1 = prev?.name ?? ''; p.c2 = race?.name ?? ''; p.rows = [...B0].map(([t, v]) => [t, A0.get(t), v]).sort((x, y) => ((y[1] ?? 0) - y[2]) - ((x[1] ?? 0) - x[2])).map(([t, v, w]) => `${b.team[t]?.name ?? ''} | ${v ?? ''} | ${w}`).join('\n'); },
      tower() { p.rows = r.map((x, i) => `${nm(x.driver_id)} | ${i ? x.time_text ?? '' : es ? 'Líder' : 'Leader'} |`).join('\n'); p.title = session === 'sprint' ? 'Sprint' : es ? 'Carrera' : 'Race'; },
      classtop() { p.rows = qs.slice(0, 10).map((x, i) => `${nm(x.driver_id)} | ${gap(x, i)} |`).join('\n'); },
      totals() { const l = total(hist.data?.t, 'team_id', 'wins').filter((x) => b.team[x[0]]).slice(0, 8); p.rows = l.map(([id, v], i) => `${b.team[id].name} | ${v}${i ? '' : ' | *'}`).join('\n'); who = [st.find((x) => b.driver[x.driver_id]?.team_id === l[0]?.[0])?.driver_id]; },
      starts() { p.rows = onGrid('starts'); },
      gridwins() { p.rows = onGrid('wins'); },
      everyrace() {
        who = [me ?? st[0]?.driver_id]; const l = mineIn(who[0], 'carrera').slice(-5), worst = Math.max(...l.map((x) => x.position ?? 99)), N = es ? ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'] : ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
        p.rows = l.map((x) => `${gpOf(x)} | ${x.position ? `P${x.position}` : 'DNF'}`).join('\n'); p.title = worst <= 10 ? `Top ${N[worst]}` : es ? 'Resultados' : 'Results'; p.sub = worst <= 10 && done.length <= 5 ? (es ? 'En cada carrera' : 'In every race') : es ? `En las últimas ${l.length} carreras` : `In the last ${l.length} races`;
      },
      success() { who = [me ?? st[0]?.driver_id]; const x = st.find((y) => y.driver_id === who[0]) ?? {}, L = es ? ['Victorias', 'Poles', 'Podios', 'Puntos'] : ['Wins', 'Pole positions', 'Podiums', 'Points']; p.rows = [x.wins, x.poles, x.podiums, Number(x.points ?? 0)].map((v, i) => `${v ?? 0} | ${L[i]}`).join('\n'); },
      progress() { who = [me ?? st[0]?.driver_id]; const m = new Map(); mineIn(who[0]).forEach((x) => m.set(gpOf(x), (m.get(gpOf(x)) ?? 0) + Number(x.points ?? 0))); p.rows = [...m].slice(-6).map(([k, v]) => `${k} | ${v}`).join('\n'); },
      titles() {
        who = [me ?? st[0]?.driver_id]; const l = (career.data ?? []).sort((x, y) => x.races.seasons.number - y.races.seasons.number || x.races.round - y.races.round), w = l.filter((x) => x.position === 1), use = w.length ? w : l;
        p.title = w.length ? (es ? 'Todas sus\nvictorias' : 'All\nwins') : es ? 'Todos sus\npodios' : 'All\npodiums'; p.rows = use.map((x) => `${es ? 'T' : 'S'}${x.races.seasons.number} · ${x.races.name.replace(/^GP de /, '')}${x.session === 'sprint' ? ' (sprint)' : ''}`).join('\n');
      },
      teamgains() {
        const T0 = standings.data?.teams ?? [], g = teamMoves(T0), k = g.indexOf(Math.max(...g)), a = Math.max(0, Math.min(T0.length - 3, g[k] > 0 ? k : 0)); p.from = String(a + 1); p.rows = T0.slice(a, a + 3).map((x, i) => `${b.team[x.team_id]?.name ?? ''} | ${Number(x.points)} | ${g[a + i] > 0 ? '+' : ''}${g[a + i]}`).join('\n');
        if (g[k] > 0) p.title = es ? `${b.team[T0[k].team_id]?.name} en alza` : `${b.team[T0[k].team_id]?.name} gains`; else p.title = es ? 'La pelea de equipos' : 'Team battle';
      },
      teampoints() { p.sub = foot; p.c1 = es ? 'Antes' : 'Before'; p.rows = (standings.data?.teams ?? []).map((x) => `${b.team[x.team_id]?.name ?? ''} | ${Number(x.points)} | ${Math.round((Number(x.points) - (teamLast.get(x.team_id) ?? 0)) * 10) / 10}`).join('\n'); },
      seasons() { const o = b.seasons.filter((x) => x.number < b.current.number).at(-1), row = (x) => `${b.team[x.team_id]?.name ?? ''} | ${Number(x.points)}`; p.c1 = o ? `T${o.number}` : ''; p.c2 = `T${b.current.number}`; if (!es) { p.c1 = p.c1.replace('T', 'S'); p.c2 = p.c2.replace('T', 'S'); } p.sub = last ? (es ? `Final y fecha ${last.round}` : `Final vs round ${last.round}`) : ''; p.rows = (hist.data?.t ?? []).filter((x) => x.season_id === o?.id && b.team[x.team_id]).sort((x, y) => y.points - x.points).slice(0, 10).map(row).join('\n'); p.rows2 = (standings.data?.teams ?? []).slice(0, 10).map(row).join('\n'); },
      laps() { const k = ['practica1', 'practica2', 'practica3'].filter((s) => (rq.data?.q ?? []).some((x) => x.race_sims?.session === s)), m = new Map(); (rq.data?.q ?? []).forEach((x) => { const i = k.indexOf(x.race_sims?.session), t = raceTeam.get(x.driver_id) ?? b.driver[x.driver_id]?.team_id; if (i < 0 || !t) return; if (!m.has(t)) m.set(t, k.map(() => 0)); m.get(t)[i] += x.laps ?? 0; }); p.cols = k.map((s) => `P${s.at(-1)}`).join(' | '); p.rows = [...m].map(([t, v]) => [b.team[t]?.name ?? '', ...v].join(' | ')).join('\n'); },
      firsts() { p.title = es ? 'La primera vez de\ncada uno en el año' : "Every driver's first\nof the season"; p.rows = st.filter((x) => b.driver[x.driver_id]).slice(0, 22).map((x) => { const l = mineIn(x.driver_id), at = (fn) => { const y = l.find(fn); return y ? gpOf(y) : '-'; }; return `${nm(x.driver_id)} | ${at((y) => Number(y.points) > 0)} | ${at((y) => y.position && y.position <= 3 && y.session === 'carrera')} | ${at((y) => y.position === 1 && y.session === 'carrera')}`; }).join('\n'); },
      mine() { who = [me ?? st[0]?.driver_id]; },
    };
    A[spec.auto]?.();
    if (type === 'notice') p.dates = day(race?.starts_at);
    setF((o) => ({ ...o, ...Object.fromEntries(Object.entries(p).filter(([k]) => fields.has(k))) }));
    if (who) setIds(THREE.map((i) => String(who[i] ?? '')));
  }, [type, lang, raceId, session, qses, !!b, all.data, rq.data, pits.data, standings.data, races.data, type === 'fight' ? f.from : type === 'outq' ? f.q : null, spec.mine || spec.pair ? ids[0] : null, hist.data, times.data, oldq.data, career.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const shotsOf = (d) => { const o = Object.fromEntries(Object.entries(d.placa_photos ?? {}).map(([k, v]) => [k, img(v, 1200)])); if (!Object.keys(o).length && (photos[d.id] || d.photo_url)) o.cuerpo = photos[d.id] ?? img(d.photo_url, 1000); return o; };
  const pack = (d, team, extra) => { const t = teamIn(team, b.current?.number); return { name: d?.name ?? t?.name, num: d?.number ?? null, nat: d?.nationality, rating: d?.rating, attrs: d?.attrs, team: t?.name ?? '', color: t?.color_primary ?? '#e10600', color2: t?.color_secondary, logo: img(t?.logo_url, 400), photos: d ? shotsOf(d) : {}, isTeam: !d, ...extra }; };
  const people = !b ? [] : ids.slice(0, spec.people).map((id, i) => { const d = b.driver[id], team = b.team[(i === 0 && teamId) || d?.team_id]; return d ? pack(d, team, adj[i]) : null; });
  const byName = useMemo(() => { const m = new Map(); if (!b) return m; b.teams.forEach((t) => m.set(norm(t.name), { t })); b.drivers.forEach((d) => m.set(norm(d.name), { d })); return m; }, [b]);
  const rowsKind = spec.fields.some(([, , , k]) => k === 'rows');
  const unknown = [];
  const table = (t) => (!b || !rowsKind ? [] : String(t ?? '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((l) => l[0]).map(toRow));
  const rows = table(f.rows), rows2 = table(f.rows2);
  function toRow(cells) {
    const [n, v = '', x = ''] = cells;
    const hit = byName.get(norm(n)); if (!hit) { unknown.push(n); return { name: n, team: '', color: '#444450', v, x, cells }; }
    return pack(hit.d, hit.d ? b.team[raceTeam.get(hit.d.id) ?? hit.d.team_id] : hit.t, { v, x, cells });
  }
  const best = String(f.best ?? '').split('|').map((x) => x.trim());
  const data = { type, f, lang, people: spec.optional ? people.filter(Boolean) : people, rows, rows2, best: b && best[0] ? toRow(best) : null, color, accent, over, plain, flat, sprint: session === 'sprint', photo: bg, photos: spec.photos ? [bg, ...more] : [], ...bgPos, track: spec.track ? track : null, page: rows.length > 10 ? page : 0 };
  const cut = (s) => (s?.startsWith?.('data:') ? s.length + s.slice(-30) : s);
  const key = JSON.stringify({ ...data, photo: cut(bg), photos: data.photos.map(cut) });
  useEffect(() => {
    if (!b) return undefined;
    const n = ++turn.current;
    const t = setTimeout(async () => { try { const tmp = document.createElement('canvas'); await drawPlacaF1(tmp, data); if (n === turn.current && cv.current) { cv.current.width = tmp.width; cv.current.height = tmp.height; cv.current.getContext('2d').drawImage(tmp, 0, 0); cv.current.dataset.type = type; } } catch (e) { console.error(e); setState('No se pudo dibujar la placa.'); } }, 80);
    return () => clearTimeout(t);
  }, [key, !!b]); // eslint-disable-line react-hooks/exhaustive-deps

  const out = async (share) => {
    setState('');
    try {
      const c = document.createElement('canvas'); await drawPlacaF1(c, data);
      const blob = await new Promise((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error('vacía'))), 'image/png'));
      const name = `cmsf1-${type}${data.page ? '-2' : ''}.png`, file = new File([blob], name, { type: 'image/png' });
      if (share && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      setState('Imagen descargada.');
    } catch (e) { if (e?.name !== 'AbortError') setState('No se pudo armar la imagen.'); }
  };
  const setAt = (i, v) => { const n = { ...adj[i], ...v }; setAdj((o) => o.map((x, k) => (k === i ? n : x))); remember(`${type}:${ids[i]}`, n); };
  if (!b) return <Loading rows={6} />;
  const drivers = [...b.drivers].sort((x, y) => (y.active ? 1 : 0) - (x.active ? 1 : 0) || x.name.localeCompare(y.name, 'es'));
  const qual = spec.qual || ['top3', 'classification'].includes(spec.auto), movable = bg || (people.some(Boolean) && !spec.noFace);
  return (
    <div className="placas">
      <section className="panel pad placas-form">
        <h2 className="h3">Placas estilo F1</h2>
        <Field label="Qué placa" id="pf-type"><select id="pf-type" value={type} onChange={(e) => pick(e.target.value)}>{GROUPS.map((g) => <optgroup key={g} label={g || 'Las de siempre'}>{Object.entries(PLACAS_F1).filter(([, v]) => (v.group ?? '') === g).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</optgroup>)}</select></Field>
        <Field label="Idioma de los títulos" id="pf-lang"><select id="pf-lang" value={lang} onChange={(e) => pickLang(e.target.value)}><option value="en">Inglés, como las originales</option><option value="es">Español</option></select></Field>
        <Field label="Carrera" id="pf-race"><select id="pf-race" value={raceId} onChange={(e) => setRaceId(e.target.value)}><option value="">Sin carrera</option>{list.map((r) => <option key={r.id} value={r.id}>{r.round}. {r.name}</option>)}</select></Field>
        {race?.sprint && !qual && !spec.sprint && <Field label="Sesión" id="pf-ses"><select id="pf-ses" value={session} onChange={(e) => setSession(e.target.value)}><option value="carrera">Carrera</option><option value="sprint">Sprint</option></select></Field>}
        {qual && <Field label="Sesión" id="pf-q"><select id="pf-q" value={qses} onChange={(e) => setQses(e.target.value)}>{Object.entries(SESSIONS).filter(([k]) => race?.sprint || k !== 'clasificacion_sprint').map(([k, v]) => <option key={k} value={k}>{v[1]}</option>)}</select></Field>}
        {Array.from({ length: spec.people }, (_, i) => {
          const d = b.driver[ids[i]];
          return (
            <Field key={i} label={spec.people > 1 ? ['Primer piloto', 'Segundo piloto', 'Tercer piloto'][i] : 'Piloto'} id={`pf-d${i}`} hint={i === 0 && !spec.noFace ? 'Sin fotos cargadas va dibujado con el casco y el buzo del equipo.' : undefined}>
              <select id={`pf-d${i}`} value={ids[i]} onChange={(e) => setIds((o) => o.map((x, k) => (k === i ? e.target.value : x)))}><option value="">Ninguno</option>{drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              {d && !spec.noFace && (
                <>
                  <div className="placas-foto">
                    <label>Foto <select value={adj[i].pose ?? ''} onChange={(e) => setAt(i, { pose: e.target.value })}><option value="">La que mejor queda</option>{Object.entries(SHOTS).map(([k, l]) => <option key={k} value={k} disabled={!d.placa_photos?.[k]}>{l}{d.placa_photos?.[k] ? '' : ' (sin cargar)'}</option>)}</select></label>
                    <label>Encuadre <select value={adj[i].frame} onChange={(e) => setAt(i, { frame: e.target.value, dx: 0, dy: 0, zoom: 1, crop: 0 })}><option value="">{type === 'winner' ? 'El de la placa (cintura)' : 'El de la placa'}</option>{Object.entries(FRAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                    <span className="placas-size">Tamaño <button type="button" className="btn small dark" aria-label="Achicar la foto" onClick={() => setAt(i, { zoom: Math.max(0.3, adj[i].zoom / 1.1) })}>−</button><input type="range" min="0.3" max="4" step="0.02" aria-label="Tamaño de la foto" value={adj[i].zoom} onChange={(e) => setAt(i, { zoom: Number(e.target.value) })} /><button type="button" className="btn small dark" aria-label="Agrandar la foto" onClick={() => setAt(i, { zoom: Math.min(4, adj[i].zoom * 1.1) })}>+</button></span>
                    <label>Recortar abajo <input type="range" min="0" max="0.8" step="0.01" value={adj[i].crop} onChange={(e) => setAt(i, { crop: Number(e.target.value) })} /></label>
                    <button type="button" className="btn small ghost" onClick={() => { setAdj((o) => o.map((x, k) => (k === i ? FREE : x))); remember(`${type}:${ids[i]}`, null); }}>Volver al original</button>
                  </div>
                  <details className="placas-det"><summary>Cargar fotos de {d.name}</summary><DriverShots key={d.id} driver={d} onSaved={base.refresh} /></details>
                </>
              )}
            </Field>
          );
        })}
        {spec.people > 0 && <Field label="Equipo" id="pf-team" hint="Para un fichaje: el equipo nuevo."><select id="pf-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">El del piloto</option>{b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
        {spec.fields.map(([k, l, , kind]) => <Field key={k} label={l} id={`pf-${k}`} hint={kind === 'rows' ? (unknown.length ? `No encontré a: ${unknown.slice(0, 3).join(', ')}. Escribí el nombre igual que en la página.` : type === 'power' ? 'El puntaje es una sugerencia según cómo largó y llegó: cambialo a gusto.' : 'Uno por renglón, separado con |.') : undefined}>{kind ? <textarea id={`pf-${k}`} rows={kind === 'rows' ? 6 : k === 'rows' ? 5 : 2} value={f[k] ?? ''} onChange={(e) => setF((o) => ({ ...o, [k]: e.target.value }))} /> : <input id={`pf-${k}`} value={f[k] ?? ''} onChange={(e) => setF((o) => ({ ...o, [k]: e.target.value }))} />}</Field>)}
        {spec.photo && <Field label={/^onboard/.test(type) ? 'Captura del onboard (fondo)' : 'Foto de fondo (opcional)'} id="pf-bg" hint={/^onboard/.test(type) ? 'Una captura horizontal de la vuelta. Sin captura va el trazado del circuito. No se sube a ningún lado.' : `${type === 'breaking' && people[0] ? 'Va recortada en el hueco de la placa, en lugar del piloto. Si es sólo un fondo, tildá «Poner al piloto adelante».' : 'Reemplaza al piloto dibujado.'} No se sube a ningún lado.`}>
          <input id="pf-bg" type="file" accept="image/*" onChange={async (e) => { const x = e.target.files?.[0]; if (!x?.type.startsWith('image/')) return; try { setBg(await prepare(x, false).then((r) => r.url)); setBgPos({ zoom: 1, dx: 0, dy: 0, pose: '' }); } catch { setState('No se pudo leer esa imagen.'); } }} />
          {bg && <div className="placas-foto"><label>Tamaño <input type="range" min="1" max="3" step="0.02" value={bgPos.zoom} onChange={(e) => setBgPos((o) => ({ ...o, zoom: Number(e.target.value) }))} /></label><button type="button" className="btn small ghost" onClick={() => setBg(null)}>Sacar la foto</button></div>}
          {spec.photos > 1 && more.map((_, i) => <label key={i}>{i ? 'Tercera foto' : 'Segunda foto'} <input type="file" accept="image/*" onChange={async (e) => { const x = e.target.files?.[0]; if (!x?.type.startsWith('image/')) return; try { const { url } = await prepare(x, false); setMore((o) => o.map((y, k) => (k === i ? url : y))); } catch { setState('No se pudo leer esa imagen.'); } }} /></label>)}
          {type === 'breaking' && people[0] && (bg ? <label style={{ display: 'flex', gap: 8 }}><input type="checkbox" checked={over} onChange={(e) => setOver(e.target.checked)} /> Poner al piloto adelante</label> : <label style={{ display: 'flex', gap: 8 }}><input type="checkbox" checked={plain} onChange={(e) => setPlain(e.target.checked)} /> Sin fondo gris (el color del equipo)</label>)}
        </Field>}
        {type === 'breaking' && people[0]?.logo && <label style={{ display: 'flex', gap: 8 }}><input type="checkbox" checked={flat} onChange={(e) => setFlat(e.target.checked)} /> Escudo de un solo color (si no se lee sobre el fondo)</label>}
        <Field label="Color" id="pf-color"><div className="btn-row" style={{ alignItems: 'center' }}><input id="pf-color" type="color" value={color || people[0]?.color || '#e10600'} onChange={(e) => setColor(e.target.value)} style={{ width: 64, height: 38, padding: 2 }} />{color && <button type="button" className="btn small ghost" onClick={() => setColor('')}>Usar el del equipo</button>}</div></Field>
        <Field label={type === 'winner' ? 'Color de las líneas y el logo de arriba' : 'Color del logo de CM\'S F1'} id="pf-accent"><div className="btn-row" style={{ alignItems: 'center' }}><input id="pf-accent" type="color" value={accent || '#ffffff'} onChange={(e) => setAccent(e.target.value)} style={{ width: 64, height: 38, padding: 2 }} /><button type="button" className="btn small dark" onClick={() => setAccent('#ffffff')}>Blanco</button><button type="button" className="btn small dark" onClick={() => setAccent('#15151e')}>Negro</button>{accent && <button type="button" className="btn small ghost" onClick={() => setAccent('')}>Automático</button>}</div></Field>
      </section>
      <section className="placas-view">
        <canvas ref={cv} role="img" aria-label={`Vista previa: ${spec.name}`} className={movable ? 'can-drag' : ''}
          onPointerDown={(e) => { if (!movable) return; e.currentTarget.setPointerCapture(e.pointerId); const r = e.currentTarget.getBoundingClientRect(), at = (e.clientX - r.left) / r.width, i = people[2] ? (at < 0.33 ? 1 : at > 0.67 ? 2 : 0) : people[1] && at > 0.5 ? 1 : 0; const useBg = bg && !(spec.both && people[0] && e.clientX - r.left > r.width * 0.62) && spec.photo && !(over && type === 'breaking' && people[0]); drag.current = { x: e.clientX, y: e.clientY, i: useBg ? -1 : i, from: useBg ? bgPos : adj[i] }; }}
          onPointerMove={(e) => { const s = drag.current; if (!s) return; const r = e.currentTarget.getBoundingClientRect(), v = { dx: s.from.dx + (e.clientX - s.x) / r.width, dy: s.from.dy + (e.clientY - s.y) / r.height }; if (s.i < 0) setBgPos((o) => ({ ...o, ...v })); else setAt(s.i, v); }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
        <div className="btn-row">
          {rows.length > 10 && ['standings', 'teams', 'grid'].includes(type) && <button type="button" className="btn ghost" onClick={() => setPage((x) => (x ? 0 : 1))}>{page ? 'Ver del 1 al 10' : `Ver del 11 al ${Math.min(20, rows.length)}`}</button>}
          <button type="button" className="btn" onClick={() => out(false)}>Descargar PNG</button><button type="button" className="btn ghost" onClick={() => out(true)}>Compartir</button>
        </div>
        {movable && <p className="faint">{spec.both && bg && people[0] ? 'Arrastrá la parte derecha para mover al piloto y el resto para mover la captura.' : <>Arrastrá la placa para acomodar {bg && spec.photo && !(over && type === 'breaking' && people[0]) ? 'la foto' : 'al piloto'}.</>}</p>}
        {state && <p className="faint" role="status">{state}</p>}
      </section>
    </div>
  );
}
