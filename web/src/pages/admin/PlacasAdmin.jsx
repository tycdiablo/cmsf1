import { useEffect, useMemo, useRef, useState } from 'react';
import { useBase, useRaces, teamIn } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { supabase } from '../../lib/supabase';
import { img } from '../../lib/img';
import { trackFor } from '../../lib/track';
import { fmtDateTime } from '../../lib/format';
import { fmtLap } from '../../sim/live';
import { Loading } from '../../components/ui';
import { Field } from './shared';
import PlacasF1 from './PlacasF1';
import PlacasFotos from './PlacasFotos';
import { FORMATS, PLACAS, drawPlaca } from '../../lib/placas';

const defaults = (type) => Object.fromEntries(PLACAS[type].fields.map(([k, , v]) => [k, v]));

/** Panel → Placas: dos grupos, las del estilo de la F1 y las propias de la liga */
export default function PlacasAdmin() {
  const [group, setGroup] = useState('f1');
  return (
    <>
      <div className="btn-row placas-groups" role="group" aria-label="Grupo de placas">
        <button type="button" className={`btn small ${group === 'f1' ? '' : 'ghost'}`} aria-pressed={group === 'f1'} onClick={() => setGroup('f1')}>Estilo F1</button>
        <button type="button" className={`btn small ${group === 'cm' ? '' : 'ghost'}`} aria-pressed={group === 'cm'} onClick={() => setGroup('cm')}>Estilo CM&apos;S F1</button>
        <button type="button" className={`btn small ${group === 'fotos' ? '' : 'ghost'}`} aria-pressed={group === 'fotos'} onClick={() => setGroup('fotos')}>Fotos de los pilotos</button>
      </div>
      {group === 'f1' ? <PlacasF1 /> : group === 'cm' ? <PlacasCm /> : <PlacasFotos />}
    </>
  );
}

/** Gráficos para redes con los pilotos, equipos y carreras de la liga. No guarda nada: se descarga o se comparte. */
function PlacasCm() {
  const base = useBase();
  const b = base.data;
  const races = useRaces(b?.current?.id);
  const [type, setType] = useState('news');
  const [format, setFormat] = useState('feed');
  const [f, setF] = useState(() => defaults('news'));
  const [ids, setIds] = useState(['', '', '']);
  const [teamId, setTeamId] = useState('');
  const [raceId, setRaceId] = useState('');
  const [session, setSession] = useState('carrera');
  const [color, setColor] = useState('');
  const [sponsor, setSponsor] = useState('');
  const [photo, setPhoto] = useState(null);
  const [pos, setPos] = useState({ zoom: 1, dx: 0, dy: 0 });
  const [state, setState] = useState('');
  const cv = useRef(null), drag = useRef(null), turn = useRef(0);
  const spec = PLACAS[type];
  const race = races.data?.find((r) => r.id === Number(raceId)) ?? null;
  const circuit = race ? b?.circuit[race.circuit_id] : null;
  const track = useMemo(() => (circuit ? trackFor(circuit) : null), [circuit]);

  const res = useQuery(raceId ? `placa:${raceId}:${session}` : null, async () => {
    const [r, q] = await Promise.all([
      supabase.from('race_results').select('driver_id, team_id, position, grid, time_text, points').eq('race_id', raceId).eq('session', session).order('position').then(must),
      supabase.from('qualifying_results').select('driver_id, pos, best_ms, race_sims!inner(session)').eq('race_id', raceId).order('pos').then(must).catch(() => []),
    ]);
    return { r: r.filter((x) => x.position), q };
  }, [raceId, session]);

  const pickType = (t) => { setType(t); setF(defaults(t)); };
  // Con la carrera elegida, la placa se completa sola (después se puede cambiar todo)
  useEffect(() => {
    if (!race) return;
    if (type === 'next') setF((o) => ({ ...o, title: `Gran Premio de ${race.name}`, sub: [circuit?.name, race.starts_at ? fmtDateTime(race.starts_at) : ''].filter(Boolean).join('\n') }));
    if (!res.data || !spec.auto) return;
    const { r, q } = res.data;
    if (spec.auto === 'winner' && r[0]) { setIds([String(r[0].driver_id), '', '']); setF((o) => ({ ...o, kicker: session === 'sprint' ? 'Ganó la sprint' : 'Ganador', sub: r[0].grid ? `Largó ${r[0].grid}° y ganó` : '' })); }
    if (spec.auto === 'podium' && r.length) { setIds([0, 1, 2].map((i) => String(r[i]?.driver_id ?? ''))); setF((o) => ({ ...o, title: `Gran Premio de ${race.name}`, v1: r[0]?.time_text ?? '', v2: r[1]?.time_text ?? '', v3: r[2]?.time_text ?? '' })); }
    if (spec.auto === 'pole') { const p = q.filter((x) => (x.race_sims?.session ?? '').includes('sprint') === (session === 'sprint'))[0]; const id = p?.driver_id ?? (session === 'carrera' ? race.pole_driver_id : null); if (id) { setIds([String(id), '', '']); setF((o) => ({ ...o, sub: p?.best_ms ? fmtLap(p.best_ms) : '' })); } }
    if (spec.auto === 'dotd' && race.driver_of_day_id) setIds([String(race.driver_of_day_id), '', '']);
  }, [type, race?.id, session, res.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const people = !b ? [] : ids.slice(0, Math.max(1, spec.people)).map((id, i) => {
    const d = b.driver[id];
    const team = b.team[(i === 0 && teamId) || d?.team_id];
    if (!d && !(i === 0 && team)) return null;
    const t = teamIn(team, b.current?.number);
    return { name: d?.name ?? t?.name, num: d?.number ?? null, team: d ? t?.name : '', color: t?.color_primary ?? '#e10600', logo: img(t?.logo_url, 400), photo: img(d?.photo_url ?? d?.placa_photos?.cuerpo, 1000) };
  });
  const data = { type, format, f, people: spec.people ? people : [], color, photo, ...pos, track, event: race ? `GP de ${race.name}` : '', sponsor };
  const key = JSON.stringify({ ...data, photo: photo ? photo.slice(-40) : null });
  useEffect(() => {
    if (!b) return undefined;
    const n = ++turn.current;
    const t = setTimeout(async () => { const tmp = document.createElement('canvas'); await drawPlaca(tmp, data); if (n === turn.current && cv.current) { cv.current.width = tmp.width; cv.current.height = tmp.height; cv.current.getContext('2d').drawImage(tmp, 0, 0); } }, 60);
    return () => clearTimeout(t);
  }, [key, !!b]); // eslint-disable-line react-hooks/exhaustive-deps

  const onFile = (file) => { if (!file?.type.startsWith('image/')) return; const r = new FileReader(); r.onload = () => { setPhoto(r.result); setPos({ zoom: 1, dx: 0, dy: 0 }); }; r.readAsDataURL(file); };
  const out = async (share) => {
    setState('');
    try {
      const c = document.createElement('canvas'); await drawPlaca(c, data);
      const blob = await new Promise((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error('vacía'))), 'image/png'));
      const name = `cmsf1-${type}-${format}.png`, file = new File([blob], name, { type: 'image/png' });
      if (share && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      setState('Imagen descargada.');
    } catch (e) { if (e?.name !== 'AbortError') setState('No se pudo armar la imagen.'); }
  };
  if (!b) return <Loading rows={6} />;
  const set = (k) => (e) => setF((o) => ({ ...o, [k]: e.target.value }));
  const drivers = [...b.drivers].sort((x, y) => (y.active ? 1 : 0) - (x.active ? 1 : 0) || x.name.localeCompare(y.name, 'es'));
  const labels = spec.people === 3 ? ['1°', '2°', '3°'] : spec.people === 2 ? ['Piloto de la izquierda', 'Piloto de la derecha'] : ['Piloto (opcional)'];
  return (
    <div className="placas">
      <section className="panel pad placas-form">
        <h2 className="h3">Placas para redes</h2>
        <Field label="Qué placa" id="pl-type"><select id="pl-type" value={type} onChange={(e) => pickType(e.target.value)}>{Object.entries(PLACAS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select></Field>
        <Field label="Formato" id="pl-fmt"><select id="pl-fmt" value={format} onChange={(e) => setFormat(e.target.value)}>{Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></Field>
        <Field label="Carrera (opcional)" id="pl-race" hint={spec.auto ? 'Al elegirla se completa sola con los resultados.' : undefined}>
          <select id="pl-race" value={raceId} onChange={(e) => setRaceId(e.target.value)}><option value="">Sin carrera</option>{(races.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.round}. {r.name}</option>)}</select>
        </Field>
        {spec.auto && race?.sprint && <Field label="Sesión" id="pl-ses"><select id="pl-ses" value={session} onChange={(e) => setSession(e.target.value)}><option value="carrera">Carrera</option><option value="sprint">Sprint</option></select></Field>}
        {spec.people > 0 && labels.map((l, i) => <Field key={l} label={l} id={`pl-d${i}`}><select id={`pl-d${i}`} value={ids[i]} onChange={(e) => setIds((o) => o.map((x, k) => (k === i ? e.target.value : x)))}><option value="">Ninguno</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>)}
        {spec.people === 1 && <Field label="Equipo" id="pl-team" hint="Para un fichaje: el equipo nuevo. Si no, va el del piloto."><select id="pl-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">El del piloto</option>{b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
        {spec.fields.map(([k, l, , kind]) => <Field key={k} label={l} id={`pl-${k}`}>{kind === 'area' ? <textarea id={`pl-${k}`} rows={k === 'rows' ? 5 : 2} value={f[k] ?? ''} onChange={set(k)} /> : <input id={`pl-${k}`} value={f[k] ?? ''} onChange={set(k)} />}</Field>)}
        {spec.draw !== 'doc' && spec.draw !== 'versus' && (
          <Field label="Foto de fondo" id="pl-photo" hint="No se sube a ningún lado: queda en este navegador. Arrastrala sobre la placa para acomodarla.">
            <input id="pl-photo" type="file" accept="image/*" onChange={(e) => onFile(e.target.files?.[0])} />
            {photo && <div className="btn-row" style={{ alignItems: 'center', marginTop: 8 }}><input type="range" min="1" max="3" step="0.02" aria-label="Tamaño de la foto" value={pos.zoom} onChange={(e) => setPos((o) => ({ ...o, zoom: Number(e.target.value) }))} /><button type="button" className="btn small ghost" onClick={() => setPhoto(null)}>Sacar la foto</button></div>}
          </Field>
        )}
        {spec.draw !== 'doc' && <Field label="Color" id="pl-color"><div className="btn-row" style={{ alignItems: 'center' }}><input id="pl-color" type="color" value={color || people[0]?.color || '#e10600'} onChange={(e) => setColor(e.target.value)} style={{ width: 64, height: 38, padding: 2 }} />{color && <button type="button" className="btn small ghost" onClick={() => setColor('')}>Usar el del equipo</button>}</div></Field>}
        {spec.draw !== 'doc' && <Field label="Sponsor o firma (abajo a la derecha)" id="pl-sp"><input id="pl-sp" value={sponsor} onChange={(e) => setSponsor(e.target.value)} /></Field>}
      </section>
      <section className="placas-view">
        <canvas ref={cv} role="img" aria-label={`Vista previa: ${spec.name}`} className={photo ? 'can-drag' : ''}
          onPointerDown={(e) => { if (!photo) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ...pos }; }}
          onPointerMove={(e) => { const s = drag.current; if (!s) return; const r = e.currentTarget.getBoundingClientRect(); setPos((o) => ({ ...o, dx: s.dx + (e.clientX - s.x) / r.width, dy: s.dy + (e.clientY - s.y) / r.height })); }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
        <div className="btn-row"><button type="button" className="btn" onClick={() => out(false)}>Descargar PNG</button><button type="button" className="btn ghost" onClick={() => out(true)}>Compartir</button></div>
        {state && <p className="faint" role="status">{state}</p>}
      </section>
    </div>
  );
}
