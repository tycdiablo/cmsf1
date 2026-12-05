import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase, teamIn } from '../../lib/data';
import { useFlag } from '../../lib/features';
import { Loading } from '../../components/ui';
import { useSaver, Field, ImageInput } from './shared';

/**
 * Identidad de un equipo en cada temporada anterior (nombre, logo y colores).
 * Se guarda como "nombre anterior" del equipo (teams.aliases) para esa temporada, sin tocar la identidad actual.
 */
export default function PastIdentityAdmin() {
  const on = useFlag('past_identity');
  const base = useBase();
  const s = useSaver();
  const [teamId, setTeamId] = useState('');
  const [seasonId, setSeasonId] = useState('');
  const [v, setV] = useState(null);
  const b = base.data;
  const team = b && teamId ? b.team[teamId] : null;
  const season = b && seasonId ? b.season[seasonId] : null;
  useEffect(() => {
    if (!team || !season) { setV(null); return; }
    const t = teamIn(team, season.number);
    const a = (team.aliases ?? []).find((x) => x.seasons?.includes(season.number));
    setV({ name: t.name, logo_url: t.logo_url ?? null, color_primary: a?.color_primary ?? team.color_primary ?? '#888888', color_secondary: a?.color_secondary ?? team.color_secondary ?? '#ffffff' });
  }, [teamId, seasonId, b]);
  if (!b) return <Loading />;
  if (!on) return <div className="msg err">Esta función está desactivada (Panel → Funciones).</div>;

  const past = b.seasons.filter((x) => x.id !== b.current?.id || x.status === 'historica');
  const save = async (e) => {
    e.preventDefault();
    const n = season.number;
    let aliases = (team.aliases ?? []).map((a) => ({ ...a, seasons: (a.seasons ?? []).filter((x) => x !== n) })).filter((a) => a.seasons.length);
    const same = v.name.trim() === team.name && (v.logo_url || null) === (team.logo_url || null)
      && v.color_primary === team.color_primary && v.color_secondary === team.color_secondary;
    if (!same) aliases.push({ name: v.name.trim(), logo_url: v.logo_url || null, color_primary: v.color_primary, color_secondary: v.color_secondary, seasons: [n] });
    const ok = await s.run(() => supabase.from('teams').update({ aliases }).eq('id', team.id), `Identidad de ${team.name} en ${season.name} guardada.`);
    if (ok) base.reload();
  };
  const reset = async () => {
    const n = season.number;
    const aliases = (team.aliases ?? []).map((a) => ({ ...a, seasons: (a.seasons ?? []).filter((x) => x !== n) })).filter((a) => a.seasons.length);
    const ok = await s.run(() => supabase.from('teams').update({ aliases }).eq('id', team.id), 'Esa temporada vuelve a usar la identidad actual.');
    if (ok) base.reload();
  };

  return (
    <div className="grid side">
      <div className="grid">
        <p className="muted" style={{ margin: 0 }}>Elegí un equipo y una temporada anterior para cambiar cómo se llamaba, su logo y sus colores en esa temporada. La identidad actual no cambia.</p>
        <div className="form-row">
          <Field id="pit" label="Equipo"><select id="pit" value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">Elegí…</option>{b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field id="pis" label="Temporada"><select id="pis" value={seasonId} onChange={(e) => setSeasonId(e.target.value)}><option value="">Elegí…</option>{past.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        </div>
        {s.msg}
        {team && (
          <div className="list-admin">
            {past.map((x) => {
              const t = teamIn(team, x.number);
              const a = (team.aliases ?? []).find((y) => y.seasons?.includes(x.number));
              return <div key={x.id}><span><span className="swatch" style={{ background: a?.color_primary ?? team.color_primary }} /> <strong>{x.name}</strong> — {t.name}{a ? <span className="tag" style={{ marginLeft: 8 }}>editada</span> : null}</span><button type="button" className="btn small dark" onClick={() => setSeasonId(String(x.id))}>Editar</button></div>;
            })}
          </div>
        )}
      </div>
      {v && team && season && (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{team.name} en {season.name}</h2>
          <Field id="pin" label="Nombre en esa temporada"><input id="pin" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <ImageInput id="pil" label="Logo en esa temporada" value={v.logo_url} onChange={(x) => setV({ ...v, logo_url: x })} folder="teams" />
          <div className="form-row">
            <Field id="pic1" label="Color principal"><input id="pic1" type="color" value={v.color_primary} onChange={(e) => setV({ ...v, color_primary: e.target.value })} /></Field>
            <Field id="pic2" label="Color secundario"><input id="pic2" type="color" value={v.color_secondary} onChange={(e) => setV({ ...v, color_secondary: e.target.value })} /></Field>
          </div>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" disabled={s.busy} onClick={reset}>Usar la identidad actual</button></div>
        </form>
      )}
    </div>
  );
}
