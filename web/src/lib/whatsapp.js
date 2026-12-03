// Minuto a minuto en formato WhatsApp: negritas con *, emojis moderados.
import { TYRE } from './sim';

const pts = (season, pos) => season?.points_race?.[pos - 1] ?? 0;

/** Resumen de una vuelta: top 10 con diferencias. */
export function lapSummary(lap, rows, driver, totalLaps) {
  const run = rows.filter((r) => r.status !== 'dnf').sort((a, b) => a.pos - b.pos).slice(0, 10);
  const lines = run.map((r) => `${r.pos}. ${driver[r.driver_id]?.name ?? '?'}${r.pos === 1 ? '' : ` +${(r.gap_ms / 1000).toFixed(1)}`} (${TYRE[r.tyre]?.short ?? r.tyre})`);
  return `📋 *Vuelta ${lap}/${totalLaps}*\n${lines.join('\n')}`;
}

/** Resumen final: podio, vuelta rápida, abandonos y campeonato. */
export function finalSummary({ race, results, driver, team, fastest, standings, season }) {
  const fin = results.filter((r) => r.status === 'fin');
  const medals = ['🥇', '🥈', '🥉'];
  const podium = fin.slice(0, 3).map((r, i) => `${medals[i]} ${driver[r.driver_id]?.name} (${team[r.team_id]?.name ?? ''})`).join('\n');
  const dnf = results.filter((r) => r.status === 'dnf').map((r) => driver[r.driver_id]?.name);
  const top = (standings ?? []).slice(0, 5).map((s, i) => `${i + 1}. ${driver[s.driver_id]?.name} ${s.points}`).join('\n');
  return [
    `🏁 *Resultado final · ${race.name}*`,
    podium,
    fastest ? `⏱️ Vuelta rápida: ${driver[fastest.driver_id]?.name}` : null,
    dnf.length ? `❌ Abandonos: ${dnf.join(', ')}` : '✅ Sin abandonos',
    top ? `\n🏆 *Campeonato de pilotos*\n${top}` : null,
    `\nPuntos por carrera: ${(season?.points_race ?? []).join('-')}`,
  ].filter(Boolean).join('\n');
}

/**
 * Arma el texto del minuto a minuto. items = eventos y resúmenes ya ordenados.
 * Los radios se incluyen en cursiva.
 */
export function buildText(title, items) {
  const body = items.map((it) => {
    if (it.type === 'summary') return `\n${it.text}\n`;
    const e = it.e;
    if (e.radio) return `📻 _${e.radio}: "${e.text}"_`;
    return `*V${e.lap}* · ${e.text}`;
  });
  return [`🏎️ *CM'S F1 · ${title}*`, '', ...body].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function waLink(text) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export { pts };
