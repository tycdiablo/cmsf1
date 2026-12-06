import { supabase } from './supabase';
import { must } from './useQuery';

/**
 * Circuito de una sesión: el de hoy, con el trazado y las zonas de DRS de la VERSIÓN con la que se corrió
 * (si la sesión la tiene guardada). Así, editar un circuito no cambia los mapas de sesiones pasadas.
 */
export async function circuitForSim(sim) {
  const circuit = await supabase.from('circuits').select('*').eq('id', sim.races.circuit_id).single().then(must);
  if (!sim.circuit_version_id) return circuit;
  const { data: v } = await supabase.from('circuit_versions').select('layout_path, layout_viewbox, drs_zones, version').eq('id', sim.circuit_version_id).maybeSingle();
  return v ? { ...circuit, layout_path: v.layout_path, layout_viewbox: v.layout_viewbox, drs_zones: v.drs_zones, layout_version: v.version } : circuit;
}
