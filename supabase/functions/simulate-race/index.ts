// Edge Function: simulate-race
// Congela las entradas de una carrera, genera la semilla, publica el hash (commit) y
// guarda la carrera completa con la hora a la que se revela cada vuelta y cada evento.
// Sólo para admins. La semilla queda privada hasta que termina la transmisión.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { simulate, commitHash, outputHash, ENGINE_VERSION } from './engine.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

    // ¿Quién llama? Tiene que ser admin.
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: 'Tenés que iniciar sesión.' }, 401);
    const { data: prof } = await admin.from('profiles').select('role, display_name').eq('id', u.user.id).single();
    if (prof?.role !== 'admin') return json({ error: 'Sólo los admins pueden programar simulaciones.' }, 403);

    const body = await req.json();
    const { data: settings } = await admin.from('settings').select('*').single();
    let raceId: number = body.race_id;
    const session: 'carrera' | 'sprint' = body.session === 'sprint' ? 'sprint' : 'carrera';

    // Carrera de prueba: se crea en la temporada oculta "Pruebas"
    if (body.action === 'test') {
      const { data: season } = await admin.from('seasons').select('id').eq('number', 99).single();
      const mins = Math.min(120, Math.max(2, Number(body.minutes) || 3));
      const { data: last } = await admin.from('races').select('round').eq('season_id', season!.id).order('round', { ascending: false }).limit(1);
      const { data: circ } = await admin.from('circuits').select('name').eq('id', body.circuit_id).single();
      if (!circ) return json({ error: 'Elegí un circuito.' }, 400);
      const { data: race, error } = await admin.from('races').insert({
        season_id: season!.id, round: (last?.[0]?.round ?? 0) + 1, name: `Prueba en ${circ.name}`,
        circuit_id: body.circuit_id, starts_at: new Date(Date.now() + mins * 60000).toISOString(), status: 'programada',
        show_live: body.show_live !== false,
      }).select('id').single();
      if (error) throw error;
      raceId = race.id;
    }

    const { data: race } = await admin.from('races').select('*').eq('id', raceId).single();
    if (!race) return json({ error: 'No existe esa carrera.' }, 404);
    if (race.status !== 'programada') return json({ error: 'La carrera ya se corrió o está en vivo.' }, 400);
    const startsAt = new Date(session === 'sprint' ? race.sprint_at : race.starts_at);
    if (isNaN(startsAt.getTime())) return json({ error: `Cargale fecha y hora de ${session === 'sprint' ? 'la sprint' : 'largada'}.` }, 400);
    if (startsAt.getTime() < Date.now() + 60000) return json({ error: 'La largada tiene que ser al menos 1 minuto en el futuro.' }, 400);

    const [{ data: season }, { data: circuit }, { data: entries }, { data: teams }] = await Promise.all([
      admin.from('seasons').select('*').eq('id', race.season_id).single(),
      admin.from('circuits').select('*').eq('id', race.circuit_id).single(),
      admin.from('season_entries').select('driver_id, team_id, drivers(id, name, rating, number)').eq('season_id', race.season_id),
      admin.from('teams').select('id, name'),
    ]);
    if (!circuit) return json({ error: 'La carrera no tiene circuito.' }, 400);
    if (!entries?.length) return json({ error: 'La temporada no tiene pilotos inscriptos.' }, 400);
    const teamIds = [...new Set(entries.map((e: any) => e.team_id))].sort((a, b) => a - b);
    const { data: cars } = await admin.from('car_attributes').select('*').eq('season_id', race.season_id).in('team_id', teamIds);

    const realLaps = circuit.laps ?? 57;
    const raceLaps = race.laps ?? Math.max(5, Math.round((realLaps * settings.race_distance_pct) / 100));
    const laps = session === 'sprint' ? Math.max(3, Math.round(raceLaps / 3)) : raceLaps;
    const corners = (Array.isArray(circuit.corners) ? circuit.corners : [])
      .map((c: any) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);
    const air = Math.round((14 + rnd() * 18) * 10) / 10;

    // Entradas congeladas (todo esto entra al hash)
    const input = {
      engine: ENGINE_VERSION,
      race: { id: race.id, name: race.name, round: race.round, sprint: session === 'sprint' },
      circuit: {
        slug: circuit.slug, name: circuit.name, laps, real_laps: realLaps,
        base_lap_ms: Math.round(Number(circuit.base_lap_s ?? 90) * 1000), kind: circuit.kind,
        overtaking: circuit.overtaking, pit_loss_ms: Math.round(Number(circuit.pit_loss_s ?? 21) * 1000),
        corners, turns: circuit.turns ?? 14,
      },
      weather: {
        air_c: air, track_c: Math.round((air + 6 + rnd() * 14) * 10) / 10, wind_kmh: Math.round(rnd() * 25),
        wind_dir: Math.floor(rnd() * 360), humidity: Math.round(30 + rnd() * 55), rain_prob: Math.round(rnd() < 0.25 ? 20 + rnd() * 60 : rnd() * 15),
      },
      teams: (teams ?? []).filter((t: any) => teamIds.includes(t.id)).map((t: any) => ({ id: t.id, name: t.name })).sort((a: any, b: any) => a.id - b.id),
      drivers: entries.map((e: any) => ({ id: e.drivers.id, name: e.drivers.name, team_id: e.team_id, rating: e.drivers.rating, number: e.drivers.number ?? null }))
        .sort((a: any, b: any) => a.id - b.id),
      cars: teamIds.map((id) => {
        const c: any = cars?.find((x: any) => x.team_id === id) ?? {};
        return { team_id: id, power: c.power ?? 50, drag: c.drag ?? 50, downforce: c.downforce ?? 50, grip: c.grip ?? 50,
          efficiency: c.efficiency ?? 50, tyre_wear: c.tyre_wear ?? 50, reliability: c.reliability ?? 50, pit_crew: c.pit_crew ?? 50 };
      }),
    };

    const seed = hex(crypto.getRandomValues(new Uint8Array(16)));
    const out = simulate(input, seed);
    const [inputHash, outHash] = await Promise.all([commitHash(seed, input), outputHash(out)]);

    // Reloj de la transmisión
    // En las carreras de prueba se puede elegir la duración (5 a 60 min)
    const testMinutes = body.action === 'test' && Number(body.live_minutes) ? Math.min(60, Math.max(5, Number(body.live_minutes))) : null;
    const liveMs = (testMinutes ?? settings.live_minutes) * 60000 * (session === 'sprint' ? 0.5 : 1);
    const scale = liveMs / out.duration_ms;
    const at = (ms: number) => new Date(startsAt.getTime() + Math.round(ms * scale)).toISOString();
    const prevTotal = new Map<number, number>();
    const lapRows = out.laps.map((r: any) => {
      const from = r.status === 'dnf' ? r.total_ms : (prevTotal.get(r.driver_id) ?? 0);
      if (r.status !== 'dnf') prevTotal.set(r.driver_id, r.total_ms);
      return { ...r, reveal_at: at(from) };
    });
    const lapStart = new Map<number, string>();
    for (const r of lapRows) if (!lapStart.has(r.lap) || r.reveal_at < lapStart.get(r.lap)!) lapStart.set(r.lap, r.reveal_at);
    const lastMs = Math.max(...out.laps.map((r: any) => r.total_ms), ...out.events.map((e: any) => e.t));
    const endsAt = new Date(startsAt.getTime() + Math.round(lastMs * scale) + 15000);
    const qualiReveal = new Date(Math.max(Date.now(), startsAt.getTime() - 5 * 60000));

    const { data: simId, error } = await admin.rpc('store_race_sim', {
      p: {
        race_id: race.id, session, engine_version: ENGINE_VERSION, input, input_hash: inputHash, output_hash: outHash,
        seed, laps_total: out.laps_total, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(),
        live_scale: scale, quali_reveal_at: qualiReveal.toISOString(),
        created_by: u.user.id, created_by_name: prof.display_name,
        results: out.results, fastest: out.fastest,
        quali: out.quali,
        laps: lapRows,
        events: out.events.map((e: any) => ({ ...e, reveal_at: at(e.t) })),
        weather: out.weather.map((w: any, i: number) => ({ ...w, flag: out.flags[i]?.flag ?? 'verde', reveal_at: lapStart.get(w.lap) ?? at(0) })),
      },
    });
    if (error) return json({ error: error.message }, 400);
    return json({ sim_id: simId, race_id: race.id, input_hash: inputHash, starts_at: startsAt, ends_at: endsAt });
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
