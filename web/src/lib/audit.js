// Convierte una fila de audit_log en una frase legible.
const FIELD = {
  name: 'nombre', full_name: 'nombre completo', slug: 'dirección', rating: 'valoración', number: 'número', code: 'código',
  nationality: 'nacionalidad', team_id: 'equipo', active: 'activo', photo_url: 'foto', placa_photos: 'fotos para placas', helmet_url: 'casco', bio: 'biografía',
  principal_name: 'jefe de equipo', color_primary: 'color principal', color_secondary: 'color secundario', logo_url: 'logo',
  base: 'base', founded: 'fundación', history: 'historia', livery_url: 'livery', suit_url: 'traje', sponsor_title: 'patrocinador',
  starts_at: 'largada', sprint_at: 'sprint', laps: 'vueltas', sprint: 'sprint', status: 'estado', round: 'ronda', circuit_id: 'circuito',
  pole_driver_id: 'pole', position: 'posición', points: 'puntos', fastest_lap: 'vuelta rápida', title: 'título', dek: 'bajada',
  body: 'cuerpo', image_url: 'imagen', publish_at: 'publicación programada', parc_ferme_hours: 'horas de parc fermé',
  race_distance_pct: '% de distancia', live_minutes: 'minutos de transmisión', budget_cap: 'tope de presupuesto',
  summary_every_laps: 'resumen cada N vueltas', points_race: 'puntos de carrera', points_sprint: 'puntos de sprint',
  fastest_lap_point: 'punto por vuelta rápida', role: 'rol', display_name: 'nombre visible', kind: 'tipo', overtaking: 'dificultad de adelantar',
  layout_path: 'trazado', length_km: 'longitud', country: 'país', url: 'enlace', caption: 'epígrafe', delta: 'puntos', reason: 'motivo',
};
const SKIP = new Set(['id', 'created_at', 'updated_at', 'published_at']);

function nameOf(table, row, base) {
  if (!row) return '';
  switch (table) {
    case 'drivers': return `el piloto ${row.name}`;
    case 'teams': return `el equipo ${row.name}`;
    case 'races': return `la carrera ${row.name}`;
    case 'circuits': return `el circuito ${row.name}`;
    case 'seasons': return `la ${row.name}`;
    case 'news': return `la noticia «${row.title}»`;
    case 'settings': return 'el reglamento';
    case 'sponsors': return `el sponsor ${row.name}${base?.team[row.team_id] ? ` de ${base.team[row.team_id].name}` : ''}`;
    case 'team_photos': return `una foto${base?.team[row.team_id] ? ` de ${base.team[row.team_id].name}` : ''}`;
    case 'invites': return `una invitación (${row.role}) para ${row.display_name}`;
    case 'profiles': return `la cuenta de ${row.display_name}`;
    case 'race_results': return `el resultado de ${base?.driver[row.driver_id]?.name ?? 'un piloto'}`;
    case 'season_entries': return `la inscripción de ${base?.driver[row.driver_id]?.name ?? 'un piloto'} en ${base?.team[row.team_id]?.name ?? 'un equipo'}`;
    case 'historic_standings': return `el total histórico de ${base?.driver[row.driver_id]?.name ?? 'un piloto'}`;
    case 'points_adjustments': {
      const who = base?.driver[row.driver_id]?.name ?? base?.team[row.team_id]?.name ?? '';
      return `el ajuste #${row.id} (${row.delta > 0 ? '+' : ''}${row.delta} pts a ${who})`;
    }
    default: return `un registro de ${table}`;
  }
}

function show(field, v, base) {
  if (v == null || v === '') return '∅';
  if (field === 'team_id') return base?.team[v]?.name ?? v;
  if (field === 'circuit_id') return base?.circuit[v]?.name ?? v;
  if (field.endsWith('driver_id')) return base?.driver[v]?.name ?? v;
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (Array.isArray(v)) return v.join('-');
  const s = String(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}

export function describe(e, base) {
  const row = e.new_data ?? e.old_data;
  const what = nameOf(e.table_name, row, base);
  if (e.action === 'INSERT') {
    if (e.table_name === 'points_adjustments') return { text: `${e.actor_name} propuso ${what}. Motivo: ${row.reason}` };
    return { text: `${e.actor_name} creó ${what}` };
  }
  if (e.action === 'DELETE') return { text: `${e.actor_name} borró ${what}` };
  if (e.table_name === 'points_adjustments' && e.old_data?.status !== e.new_data?.status) {
    return { text: `${e.actor_name} ${e.new_data.status === 'aprobado' ? 'aprobó' : 'rechazó'} ${what}` };
  }
  const changes = Object.keys(e.new_data ?? {})
    .filter((k) => !SKIP.has(k) && JSON.stringify(e.new_data[k]) !== JSON.stringify(e.old_data?.[k]))
    .map((k) => `${FIELD[k] ?? k}: ${show(k, e.old_data?.[k], base)} → ${show(k, e.new_data[k], base)}`);
  if (e.table_name === 'drivers' && changes.length === 1 && e.old_data && 'rating' in e.new_data && e.old_data.rating !== e.new_data.rating) {
    return { text: `${e.actor_name} modificó la valoración de ${row.name}: ${e.old_data.rating} → ${e.new_data.rating}` };
  }
  return { text: `${e.actor_name} modificó ${what}`, changes };
}
