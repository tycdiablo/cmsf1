import { useState } from 'react';
import { useBase, useStandings } from '../lib/data';
import { DriverTable, TeamTable } from '../components/StandingsTables';
import { Loading, ErrorBox, PageHead } from '../components/ui';
import SeasonPicker, { useSeasonParam } from '../components/SeasonPicker';

export default function Standings() {
  const base = useBase();
  const [sid, setSid] = useSeasonParam(base.data);
  const st = useStandings(sid);
  const [tab, setTab] = useState('pilotos');
  const b = base.data;

  return (
    <>
      <PageHead title="Tablas">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14, alignItems: 'center' }}>
          <div className="seg" role="tablist" aria-label="Campeonato">
            <button role="tab" aria-selected={tab === 'pilotos'} className={tab === 'pilotos' ? 'on' : ''} onClick={() => setTab('pilotos')}>Pilotos</button>
            <button role="tab" aria-selected={tab === 'equipos'} className={tab === 'equipos' ? 'on' : ''} onClick={() => setTab('equipos')}>Constructores</button>
          </div>
          {b && <SeasonPicker base={b} value={sid} onChange={setSid} />}
        </div>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error || st.error} />
        {b?.season[sid]?.suspended && (
          <p className="panel pad" style={{ marginTop: 0 }}>
            <strong>Temporada suspendida.</strong> {b.season[sid].notes}
          </p>
        )}
        {!st.data || !b ? <Loading rows={10} /> : tab === 'pilotos'
          ? <DriverTable base={b} standings={st.data} seasonId={sid} />
          : <TeamTable base={b} standings={st.data} seasonId={sid} />}
        <p className="faint" style={{ fontSize: '0.85rem', marginTop: 14 }}>
          El asterisco rojo marca puntos con ajustes aprobados por los dos admins. Tocalo para ver el motivo.
        </p>
      </div>
    </>
  );
}
