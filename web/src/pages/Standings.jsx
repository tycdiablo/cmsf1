import { useState } from 'react';
import { useBase, useStandings } from '../lib/data';
import { DriverTable, TeamTable } from '../components/StandingsTables';
import ShareImageButton from '../components/ShareImageButton';
import { teamOfDriver, teamIn } from '../lib/data';
import { fmtPts } from '../lib/format';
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
        {st.data && b && (
          <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <ShareImageButton label={`Compartir la tabla de ${tab === 'pilotos' ? 'pilotos' : 'constructores'}`} build={() => {
              const season = b.season[sid];
              const list = tab === 'pilotos' ? st.data.drivers : st.data.teams;
              return {
                title: tab === 'pilotos' ? 'Campeonato de pilotos' : 'Campeonato de constructores',
                subtitle: season?.name ?? '', file: `${season?.name ?? 'tabla'}-${tab}`,
                columns: ['Victorias', 'Puntos'],
                rows: list.map((r, i) => {
                  if (tab === 'pilotos') {
                    const t = teamIn(teamOfDriver(b, r.driver_id, st.data.entries), season?.number);
                    return { pos: i + 1, name: b.driver[r.driver_id]?.name ?? '?', team: t?.name ?? '', color: t?.color_primary, values: [r.wins || '', fmtPts(r.points)] };
                  }
                  const t = teamIn(b.team[r.team_id], season?.number);
                  return { pos: i + 1, name: t?.name ?? b.team[r.team_id]?.name ?? '?', team: '', color: t?.color_primary, values: [r.wins || '', fmtPts(r.points)] };
                }),
              };
            }} />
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
