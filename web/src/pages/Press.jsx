import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { Loading, ErrorBox, PageHead, Stripe } from '../components/ui';

export const SESSION_LABEL = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera',
};
const OPEN_MS = 72 * 3600e3;
const isOpen = (sim) => sim?.status === 'terminada' && new Date(sim.ends_at).getTime() > Date.now() - OPEN_MS;

/** Botón/enlace a la sala de prensa de una sesión terminada. */
export function PressLink({ simId, className = 'btn small ghost' }) {
  return <Link className={className} to={`/prensa/${simId}`}>🎤 Conferencia de prensa</Link>;
}

function AnswerBox({ initial, onSave, canDecline = true, placeholder }) {
  const [text, setText] = useState(initial ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const go = async (body) => {
    setBusy(true); setErr(null);
    const e = await onSave(body);
    setBusy(false);
    if (e) setErr(e);
  };
  return (
    <div className="press-answer-box">
      <textarea rows={3} maxLength={1200} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder ?? 'Tu respuesta…'} aria-label="Respuesta" />
      <div className="btn-row">
        <button type="button" className="btn small" disabled={busy || !text.trim()} onClick={() => go(text)}>{busy ? 'Enviando…' : 'Responder'}</button>
        {canDecline && <button type="button" className="btn small ghost" disabled={busy} onClick={() => go(null)}>Sin comentarios</button>}
        <span className="faint" style={{ fontSize: '0.78rem' }}>{text.length}/1200</span>
      </div>
      {err && <div className="msg err" role="status">{err}</div>}
    </div>
  );
}

function Room({ simId }) {
  const { me, session } = useAuth();
  const base = useBase();
  const [gen, setGen] = useState(null);
  const q = useQuery(`press:${simId}`, async () => {
    const sim = await supabase.from('race_sims').select('id, race_id, session, status, ends_at, races(id, name, round, season_id)').eq('id', simId).single().then(must);
    const [room, questions, answers] = await Promise.all([
      supabase.from('press_rooms').select('*').eq('sim_id', simId).maybeSingle().then((r) => r.data),
      supabase.from('press_questions').select('*').eq('sim_id', simId).order('sort').then(must),
      supabase.from('press_answers').select('*').eq('sim_id', simId).order('created_at').then(must),
    ]);
    return { sim, room, questions, answers };
  }, [simId]);

  // Si la sala no existe (o quedó a medias), la pide armar cualquier usuario con sesión
  const room = q.data?.room;
  const sim = q.data?.sim;
  useEffect(() => {
    if (!session || !sim || !isOpen(sim) || gen) return;
    const stale = room?.status === 'generando' && Date.now() - new Date(room.created_at).getTime() > 4 * 60e3;
    if (room && room.status === 'lista') return;
    if (room && room.status === 'generando' && !stale) { const t = setTimeout(q.reload, 6000); return () => clearTimeout(t); }
    setGen('pidiendo');
    supabase.functions.invoke('press-room', { body: { sim_id: sim.id } }).then(({ error }) => { setGen(error ? 'error' : 'ok'); q.reload(); });
  }, [session, sim, room, gen]); // eslint-disable-line react-hooks/exhaustive-deps

  const [filter, setFilter] = useState('todos');
  const data = q.data;
  const b = base.data;
  const grouped = useMemo(() => {
    if (!data || !b) return [];
    const byTeam = new Map();
    const season = b.season[data.sim.races?.season_id];
    for (const x of data.questions) {
      const tid = x.team_id ?? b.driver[x.driver_id]?.team_id ?? 0;
      if (!byTeam.has(tid)) byTeam.set(tid, { team: teamIn(b.team[tid], season?.number) ?? b.team[tid], items: [] });
      byTeam.get(tid).items.push(x);
    }
    for (const a of data.answers.filter((a) => !a.question_id)) {
      const tid = a.team_id ?? 0;
      if (!byTeam.has(tid)) byTeam.set(tid, { team: b.team[tid], items: [] });
      byTeam.get(tid).items.unshift({ statement: a });
    }
    return [...byTeam.values()].sort((x, y) => (x.team?.name ?? '').localeCompare(y.team?.name ?? '', 'es'));
  }, [data, b]);

  if (q.error || base.error) return <ErrorBox error={q.error || base.error} />;
  if (!data || !b) return <Loading rows={6} />;
  const open = isOpen(sim);
  const ansOf = (id) => data.answers.find((a) => a.question_id === id);
  const canAnswer = (x) => open && me && (x.driver_id ? me.role === 'piloto' && me.driver_id === x.driver_id : ['jefe', 'admin'].includes(me.role) && me.team_id === x.team_id);
  const speaker = open && me && ((me.role === 'piloto' && me.driver_id) || (['jefe', 'admin'].includes(me.role) && me.team_id));
  const myStatement = me && data.answers.find((a) => !a.question_id && a.profile_id === me.id);
  const mine = (x) => canAnswer(x);
  const pending = data.questions.filter((x) => mine(x) && !ansOf(x.id)).length;

  const answer = async (x, body) => {
    const { error } = await supabase.rpc('press_answer', { p_question: x.id, p_body: body });
    if (!error) q.reload();
    return error?.message;
  };
  const statement = async (body) => {
    const { error } = await supabase.rpc('press_statement', { p_sim: sim.id, p_body: body });
    if (!error) q.reload();
    return error?.message;
  };
  const who = (x) => (x.driver_id ? b.driver[x.driver_id]?.name : `Jefe de ${b.team[x.team_id]?.name ?? 'equipo'}`);
  const visible = (x) => filter === 'todos' || (filter === 'respondidas' ? !!ansOf(x.id) : filter === 'mias' ? mine(x) : true);
  const answeredN = data.answers.filter((a) => a.question_id && !a.declined).length;

  return (
    <>
      <p className="lede" style={{ marginTop: 0 }}>
        <Link to={`/carreras/${sim.race_id}`}>{sim.races?.name}</Link> · {SESSION_LABEL[sim.session] ?? sim.session}
        {' · '}{open ? `abierta hasta ${fmtDateTime(new Date(new Date(sim.ends_at).getTime() + OPEN_MS).toISOString())}` : 'cerrada'}
      </p>
      {sim.status !== 'terminada' && <div className="msg">La conferencia se abre cuando termina la sesión.</div>}
      {(!room || room.status === 'generando') && sim.status === 'terminada' && open && (
        <div className="msg" role="status">{session ? 'Los periodistas están preparando las preguntas con la data de la sesión… (tarda unos segundos)' : 'Iniciá sesión para abrir la conferencia de prensa.'}</div>
      )}
      {room?.status === 'error' && <div className="msg err" role="status">No se pudieron armar las preguntas ({room.error}). {me?.role === 'admin' && <button className="btn small" onClick={() => { setGen(null); supabase.functions.invoke('press-room', { body: { sim_id: sim.id, force: true } }).then(q.reload); }}>Reintentar</button>}</div>}

      {speaker && (
        <section className="panel pad press-me">
          <h2 className="h4" style={{ marginTop: 0 }}>Tu declaración</h2>
          <p className="muted" style={{ marginTop: 0 }}>Lo que quieras decir sobre la sesión, sin pregunta de por medio. {pending > 0 ? <b>Tenés {pending} pregunta{pending > 1 ? 's' : ''} de la prensa sin contestar: podés responder o elegir «Sin comentarios».</b> : ''}</p>
          <AnswerBox key={myStatement?.id ?? 'new'} initial={myStatement?.body} canDecline={false} placeholder="Ej.: «El auto respondió bien, el equipo hizo un trabajo enorme…»" onSave={statement} />
          {myStatement && <button type="button" className="btn small ghost" onClick={() => statement(null)}>Borrar mi declaración</button>}
        </section>
      )}

      {data.questions.length > 0 && (
        <div className="seg" role="group" aria-label="Filtrar" style={{ margin: '16px 0' }}>
          {[['todos', `Todas (${data.questions.length})`], ['respondidas', `Respondidas (${answeredN})`], ...(speaker ? [['mias', `Para mí (${data.questions.filter(mine).length})`]] : [])]
            .map(([k, l]) => <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
        </div>
      )}

      <div className="press-grid">
        {grouped.map(({ team, items }) => {
          const shown = items.filter((x) => x.statement ? filter !== 'mias' || x.statement.profile_id === me?.id : visible(x));
          if (!shown.length) return null;
          return (
            <section key={team?.id ?? 0} className="panel pad press-team">
              <h2 className="h4 press-team-h"><Stripe team={team} /> {team?.name ?? 'Otros'}</h2>
              {shown.map((x) => {
                if (x.statement) {
                  const a = x.statement;
                  return (
                    <blockquote key={`s${a.id}`} className="press-statement">
                      <p>«{a.body}»</p>
                      <footer>— {a.author_name}{a.driver_id ? ` (${b.driver[a.driver_id]?.name})` : ''}, declaración</footer>
                    </blockquote>
                  );
                }
                const a = ansOf(x.id);
                return (
                  <article key={x.id} className={'press-q' + (a ? ' done' : '')}>
                    <p className="press-ask"><small className="faint">{x.outlet ?? 'Prensa'} → {who(x)}</small><br />{x.question}</p>
                    {a ? (
                      a.declined ? <p className="press-reply declined">{who(x)}: <i>Sin comentarios.</i></p>
                        : <p className="press-reply"><b>{who(x)}:</b> «{a.body}»</p>
                    ) : canAnswer(x) ? <AnswerBox onSave={(body) => answer(x, body)} />
                      : <p className="faint press-reply">{open ? 'Todavía sin respuesta.' : 'No respondió.'}</p>}
                    {a && canAnswer(x) && <details className="press-edit"><summary>Cambiar respuesta</summary><AnswerBox initial={a.body ?? ''} onSave={(body) => answer(x, body)} /></details>}
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
    </>
  );
}

/** Lista de conferencias recientes. */
function List() {
  const q = useQuery('press:list', async () => {
    const sims = await supabase.from('race_sims').select('id, session, status, ends_at, race_id, races(name, round)').eq('status', 'terminada')
      .order('ends_at', { ascending: false }).limit(30).then(must);
    const ids = sims.map((s) => s.id);
    const counts = ids.length ? await supabase.from('press_answers').select('sim_id').in('sim_id', ids).then(must) : [];
    return sims.map((s) => ({ ...s, n: counts.filter((c) => c.sim_id === s.id).length }));
  });
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading rows={5} />;
  return (
    <ul className="press-list">
      {q.data.map((s) => (
        <li key={s.id} className="panel pad">
          <Link to={`/prensa/${s.id}`}><b>{s.races?.name}</b> · {SESSION_LABEL[s.session] ?? s.session}</Link>
          <span className="faint"> · {fmtDateTime(s.ends_at)} · {s.n} {s.n === 1 ? 'respuesta' : 'respuestas'}{isOpen(s) ? ' · abierta' : ''}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Press() {
  const { simId } = useParams();
  return (
    <>
      <PageHead title="Conferencia de prensa">
        <p className="lede">Después de cada sesión, los periodistas preguntan con la data en la mano. Jefes y pilotos declaran y eligen qué contestar.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        {simId ? <><p style={{ margin: '0 0 8px' }}><Link to="/prensa">← Todas las conferencias</Link></p><Room simId={Number(simId)} /></> : <List />}
      </div>
    </>
  );
}
