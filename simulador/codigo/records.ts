/**
 * CM'S F1: récords compartidos de la liga. NO es parte de LibreCorsa.
 *
 * Cada vuelta válida del jugador se manda a la base de la liga con la cuenta con la que entró a la página (misma dirección,
 * misma sesión guardada en el navegador). Sin cuenta o sin internet, la mejor de cada circuito espera acá y se manda después.
 * La base (función sim_lap) decide si mejora la que ya tenía.
 */
import type { LapRecording } from "@/lib/sim/lap-types";

const URL_BASE = (process.env.NEXT_PUBLIC_LIGA_URL ?? "").replace(/\/+$/, "");
const CLAVE = process.env.NEXT_PUBLIC_LIGA_KEY ?? "";
const SESION = `sb-${URL_BASE.replace(/^https:\/\/([^.]+).*$/, "$1")}-auth-token`;
const COLA = "cmsf1-sim-records";
const VENCE_MS = 14 * 86_400_000;

interface Vuelta {
  track: string;
  name: string;
  geometry?: string;
  length_m?: number;
  car: string;
  wet: boolean;
  ms: number;
  sectors: number[];
  assists?: string;
  realism?: string;
  input?: string;
  compound?: string;
  at: number;
}
interface Sesion {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
}

const clave = (v: Vuelta) => [v.track, v.geometry ?? "", v.car, v.wet].join("|");
const leerCola = (): Record<string, Vuelta> => {
  try {
    const q = JSON.parse(localStorage.getItem(COLA) ?? "{}") as Record<string, Vuelta>;
    return Object.fromEntries(Object.entries(q).filter(([, v]) => Date.now() - v.at < VENCE_MS));
  } catch {
    return {};
  }
};
const guardarCola = (q: Record<string, Vuelta>) => {
  try {
    localStorage.setItem(COLA, JSON.stringify(q));
  } catch {
    /* sin lugar o navegación privada: se pierde sólo la espera */
  }
};
const leerSesion = (): Sesion | null => {
  try {
    const s = JSON.parse(localStorage.getItem(SESION) ?? "null") as Sesion | null;
    return s?.access_token ? s : null;
  } catch {
    return null;
  }
};

/** El permiso vigente; si venció lo renueva y lo deja guardado para la página (con el mismo candado que usa ella) */
async function permiso(): Promise<string | null> {
  const vigente = (s: Sesion | null) => (s && (s.expires_at ?? 0) * 1000 > Date.now() + 30_000 ? s.access_token : null);
  const s = leerSesion();
  if (!s) return null;
  const ok = vigente(s);
  if (ok) return ok;
  const renovar = async (): Promise<string | null> => {
    const ahora = leerSesion();
    const ya = vigente(ahora);
    if (ya || !ahora) return ya;
    const r = await fetch(`${URL_BASE}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: CLAVE, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: ahora.refresh_token }),
    });
    if (!r.ok) return null;
    const n = (await r.json()) as Sesion & { expires_in?: number };
    if (!n.access_token) return null;
    localStorage.setItem(SESION, JSON.stringify({ ...ahora, ...n, expires_at: n.expires_at ?? Math.floor(Date.now() / 1000) + (n.expires_in ?? 3600) }));
    return n.access_token;
  };
  return navigator.locks ? navigator.locks.request(`lock:${SESION}`, renovar) : renovar();
}

let cartel: HTMLDivElement | null = null;
let apagar = 0;
function avisar(texto: string): void {
  if (!cartel) {
    cartel = document.createElement("div");
    cartel.setAttribute("role", "status");
    cartel.style.cssText =
      "position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:9999;pointer-events:none;background:rgba(10,12,16,.92);color:#fff;border-left:4px solid #c8ff00;border-radius:8px;padding:10px 16px;font:600 15px/1.35 system-ui,sans-serif;max-width:min(90vw,460px);text-align:center;transition:opacity .3s";
    document.body.appendChild(cartel);
  }
  cartel.textContent = texto;
  cartel.style.opacity = "1";
  window.clearTimeout(apagar);
  apagar = window.setTimeout(() => cartel && (cartel.style.opacity = "0"), 6000);
}

let avisoCuenta = false;
let enviando: Promise<void> = Promise.resolve();

/** Manda lo que está esperando. `actual`: la vuelta recién terminada, de la que se muestra el resultado */
export function enviarRecords(actual?: string): Promise<void> {
  if (!URL_BASE || !CLAVE || typeof window === "undefined") return Promise.resolve();
  enviando = enviando.then(async () => {
    const pendientes = Object.entries(leerCola());
    if (!pendientes.length) return;
    const token = await permiso();
    if (!token) {
      if (actual && !avisoCuenta) {
        avisoCuenta = true;
        avisar("Entrá con tu cuenta en la página de la liga para que tus tiempos cuenten como récord.");
      }
      return;
    }
    for (const [k, v] of pendientes) {
      const r = await fetch(`${URL_BASE}/rest/v1/rpc/sim_lap`, {
        method: "POST",
        headers: { apikey: CLAVE, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_lap: v }),
      });
      // 5xx, 401 o 429: queda esperando. Un 4xx de la base es un no definitivo a esa vuelta
      if (r.status >= 500 || r.status === 401 || r.status === 429) return;
      const q = leerCola();
      if (q[k]?.ms === v.ms) {
        delete q[k];
        guardarCola(q);
      }
      if (k !== actual) continue;
      const a = (await r.json().catch(() => null)) as { saved?: boolean; pos?: number; total?: number } | null;
      if (r.ok && a?.saved) avisar(a.pos === 1 ? "🏆 ¡Récord de la liga!" : `Tu mejor tiempo quedó guardado: ${a.pos}.º de ${a.total} en la liga.`);
    }
  }).catch(() => {
    /* sin internet: queda para la próxima */
  });
  return enviando;
}

/** Los autos con permiso van como paquetes fijos de la liga (mod:cmsf1.<auto>/…): sus vueltas cuentan, cada uno en su tabla */
const DE_LA_LIGA = /^mod:cmsf1\.([a-z0-9-]+)\//;

/** Una vuelta válida manejada por el jugador. No cuentan las de un auto importado ni las que pegaron fuerte contra el muro */
export function anotarRecord(rec: LapRecording, nombre: string): void {
  const propio = rec.modCar ? DE_LA_LIGA.exec(rec.modCar)?.[1] : undefined;
  if (!URL_BASE || (rec.modCar && !propio) || rec.wallHit) return;
  const importada = rec.trackId.startsWith("mod:");
  if (rec.mod && !importada && !propio) return;
  const v: Vuelta = {
    track: rec.trackId,
    name: nombre,
    ...(importada ? { geometry: rec.trackGeometry, length_m: rec.trackLengthM } : {}),
    car: propio ?? rec.vehicle,
    wet: rec.conditions?.surface === "wet",
    ms: Math.round(rec.lapTimeMs),
    sectors: rec.sectorTimesMs.map((x) => Math.round(x)),
    assists: rec.conditions?.assists,
    realism: rec.conditions?.realism,
    input: rec.conditions?.input,
    compound: rec.conditions?.compound,
    at: Date.now(),
  };
  const q = leerCola();
  const k = clave(v);
  if (!q[k] || v.ms < q[k].ms) q[k] = v;
  guardarCola(q);
  void enviarRecords(k);
}
