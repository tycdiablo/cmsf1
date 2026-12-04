import { Link } from 'react-router-dom';
import { useBase, useRaces } from '../lib/data';
import { fmtDateTime, statusLabel } from '../lib/format';
import { Loading, ErrorBox, Empty, PageHead } from '../components/ui';
import SeasonPicker, { useSeasonParam } from '../components/SeasonPicker';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { flagOf } from '../lib/flags';
import { useTests, testStatus, testStatusLabel } from '../lib/upcoming';

export default function Calendar() {
  const base = useBase();
  const [sid, setSid] = useSeasonParam(base.data);
  const races = useRaces(sid);
  const tests = useTests(sid);
  const st = useQuery('settings:flags', async () => supabase.from('settings').select('show_flags').single().then(must));
  const showFlags = st.data?.show_flags !== false;
  const b = base.data;
  const now = Date.now();
  const nextId = races.data?.find((r) => r.status === 'programada' && r.starts_at && new Date(r.starts_at) > now)?.id;

  return (
    <>
      <PageHead title="Calendario">
        <p className="lede">Todos los horarios en hora de Argentina (UTC−3).</p>
        {b && <SeasonPicker base={b} value={sid} onChange={setSid} />}
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 20 }}>
        <ErrorBox error={base.error || races.error} />
        {tests.data?.length > 0 && b && (
          <section aria-label="Tests de pretemporada" style={{ marginBottom: 28 }}>
            <p className="kicker">Tests de pretemporada</p>
            <ol className="cal" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {tests.data.map((t, i) => {
                const c = b.circuit[t.circuit_id];
                const st = testStatus(t, now);
                return (
                  <li key={t.id} className="reveal">
                    <Link to={`/tests/${t.id}`} className="cal-row">
                      <span className="rnd">T{i + 1}</span>
                      <span>
                        <span className="t">{t.name}</span> <span className="tag">Test</span>
                        <span className="muted" style={{ display: 'block', fontSize: '0.92rem' }}>
                          {showFlags && flagOf(c?.country) && <span aria-hidden="true">{flagOf(c?.country)} </span>}
                          {c ? `${c.name}${c.country ? ` · ${c.country}` : ''}` : 'Circuito a confirmar'}
                          {' · '}{fmtDateTime(t.starts_at)} · {t.duration_min} min · {t.pretest_drivers.length} pilotos
                        </span>
                      </span>
                      <span className={'status ' + st}>{testStatusLabel[st]}</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
        {!races.data ? <Loading rows={8} /> : !races.data.length ? (
          <Empty title="El calendario todavía no está cargado">Apenas los admins carguen las fechas, aparecen acá con su cuenta regresiva.</Empty>
        ) : (
          <ol className="cal" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {races.data.map((r) => {
              const c = b.circuit[r.circuit_id];
              return (
                <li key={r.id} className="reveal">
                  <Link to={`/carreras/${r.id}`} className="cal-row">
                    <span className={'rnd' + (r.id === nextId ? ' next' : '')}>{String(r.round).padStart(2, '0')}</span>
                    <span>
                      <span className="t">{r.name}</span>{' '}
                      {r.sprint && <span className="tag red">Sprint</span>}
                      <span className="muted" style={{ display: 'block', fontSize: '0.92rem' }}>
                        {showFlags && flagOf(c?.country) && <span aria-hidden="true">{flagOf(c?.country)} </span>}
                        {c ? `${c.name}${c.country ? ` · ${c.country}` : ''}` : 'Circuito a confirmar'}
                        {r.starts_at && <> · {fmtDateTime(r.starts_at)}</>}
                      </span>
                    </span>
                    <span className={'status ' + r.status}>{statusLabel[r.status]}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </>
  );
}
