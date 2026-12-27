"""Convierte una copia de LibreCorsa (github.com/librecorsa/librecorsa, AGPL-3.0-or-later, commit de VERSION) en el simulador de
CM'S F1: nombre y logo propios (lo pide su TRADEMARK.md), equipos y pilotos de la liga, nuestras pistas y castellano por defecto.
NO TOCA la física, las cámaras, la IA ni el volante: en src/lib/sim sólo cambian la lista de nombres de los rivales, la
dirección del sonido y una ayuda extra para el jugador con las ayudas al máximo (codigo/estabilidad.ts). `python adaptar.py <copia>` se puede correr una sola vez sobre una copia limpia."""
import json, os, re, shutil, sys, glob
HERE = os.path.dirname(os.path.abspath(__file__)); R = sys.argv[1]; NAME = "CM'S F1 Simulador"
LIGA = json.load(open(f'{HERE}/liga.json', encoding='utf-8')); TRACKS = [c['id'] for c in json.load(open(f'{HERE}/pistas/circuitos.json', encoding='utf-8')).values()]
rd = lambda p: open(f'{R}/{p}', encoding='utf-8').read()
def wr(p, s): os.makedirs(os.path.dirname(f'{R}/{p}'), exist_ok=True); open(f'{R}/{p}', 'w', encoding='utf-8').write(s)
def sub(p, *pairs):
    s = rd(p)
    for a, b in pairs:
        if s.count(a) != 1: raise SystemExit(f'{p}: esperaba una vez y hay {s.count(a)}: {a[:90]!r}')
        s = s.replace(a, b)
    wr(p, s)
def rx(p, a, b, n=1, flags=re.S):
    s, k = re.subn(a, lambda m: b, rd(p), flags=flags)
    if k != n: raise SystemExit(f'{p}: esperaba {n} y hay {k}: {a[:90]!r}')
    wr(p, s)
js = lambda o: json.dumps(o, ensure_ascii=False)

# ── Contenido: los dos autos con licencia CC BY y nuestras pistas
sub('src/lib/hosted-content.ts', ('REPO_CAR_IDS: ReadonlySet<string> = new Set([])', 'REPO_CAR_IDS: ReadonlySet<string> = new Set(["lc26", "lc25"])'), ('REPO_TRACK_IDS: ReadonlySet<string> = new Set([])', f'REPO_TRACK_IDS: ReadonlySet<string> = new Set({js(TRACKS)})'))
sub('src/lib/track-data.ts', ('export const DEFAULT_TRACK_ID = "rwanda_official_short"', f'export const DEFAULT_TRACK_ID = "{TRACKS[0]}"'),
    ('export const LIVERIES: LiveryConfig[] = [', 'const BASE_LIVERIES: LiveryConfig[] = ['), ('\nexport const LIVERY_CATEGORY_LABELS', '\n/** Las pinturas de la liga primero (liga.ts); de las originales quedan las que no llevan el nombre de LibreCorsa */\nexport const LIVERIES: LiveryConfig[] = [...LIGA_LIVERIES, ...BASE_LIVERIES.filter((l) => l.id !== "librecorsa" && l.category !== "grid2026")];\n\nexport const LIVERY_CATEGORY_LABELS'),
    ('  house: "LibreCorsa",', '  house: "Otras",'), ('        title: "LIBRECORSA",\n        wing: "APEX LABS",\n        nose: "VELOX",\n        halo: "KRONOS",\n        tech: "STRATA",\n      },\n      swatchCss: `', '        title: "CM\'S F1",\n        wing: "APEX LABS",\n        nose: "VELOX",\n        halo: "KRONOS",\n        tech: "STRATA",\n      },\n      swatchCss: `'))
rx('src/lib/track-data.ts', r'const AI_DRIVER_LIVERY_ID: Readonly<Record<string, LiveryId>> = \{.*?\n\};', 'const AI_DRIVER_LIVERY_ID: Readonly<Record<string, LiveryId>> = LIGA_LIVERY_BY_CODE;')
s = rd('src/lib/track-data.ts'); i = s.index('\nimport ') + 1; wr('src/lib/track-data.ts', s[:i] + 'import { LIGA_LIVERIES, LIGA_LIVERY_BY_CODE } from "@/lib/liga";\n' + s[i:])
sub('src/lib/track-registry.ts', ('trackIndex as TrackInfo[]', 'trackIndex as unknown as TrackInfo[]'))
sub('src/lib/net/wire.ts', ("FALLBACK_TRACK_ID = 'rwanda_official_short'", f"FALLBACK_TRACK_ID = '{TRACKS[0]}'"))
# Las salas de a varios van por el servicio público de PeerJS: prefijo propio para no cruzarse con las de LibreCorsa
s = rd('src/lib/sim/multiplayer-sync.ts'); assert s.count('rwanda2026_room_') == 3; wr('src/lib/sim/multiplayer-sync.ts', s.replace('rwanda2026_room_', 'cmsf1_room_'))

T = {t['id']: t for t in LIGA['equipos']}; L = []
for p in LIGA['pilotos']:
    t = T[p['equipo']]; n = f"{p['nombre']} #{p['numero']}" if p['numero'] else p['nombre']
    L.append({'id': f"liga_{p['codigo'].lower()}", 'name': n, 'team': t['nombre'], 'primary': t['base'], 'secondary': t['segundo'], 'accent': t['franja'], 'number': p['numero'], 'category': 'grid2026', 'visual': {
        'pattern': t['patron'], 'finish': 'satin', 'bodyBase': t['base'], 'bodySecondary': t['segundo'], 'stripePrimary': t['franja'], 'stripeSecondary': t['franja2'], 'noseTip': t['base'], 'airbox': t['segundo'], 'halo': t['segundo'], 'wingMain': t['segundo'], 'endplate': t['base'], 'numberBg': t['segundo'], 'numberColor': t['franja'], 'carbonExposure': .6,
        'sponsors': {'title': t['nombre'].upper().replace(' F1 TEAM', ''), 'wing': "CM'S F1", 'nose': p['codigo'], 'halo': "CM'S F1", 'tech': "CM'S F1"}, 'swatchCss': f"linear-gradient(125deg, {t['base']} 0 46%, {t['franja']} 46% 56%, {t['segundo']} 56% 100%)"}})
wr('src/lib/liga.ts', '/** Los equipos y pilotos de CM\'S F1 (lo escribe simulador/adaptar.py con liga.json) */\nimport type { LiveryConfig, LiveryId } from "@/types/f1";\n\nexport const LIGA_LIVERIES: LiveryConfig[] = ' + json.dumps(L, ensure_ascii=False, indent=2) + ';\n\nexport const LIGA_LIVERY_BY_CODE: Readonly<Record<string, LiveryId>> = ' + js({p['codigo']: f"liga_{p['codigo'].lower()}" for p in LIGA['pilotos']}) + ';\n')
sub('src/types/f1.ts', ('export type BuiltInLiveryId =\n', 'export type BuiltInLiveryId =\n  | `liga_${string}`\n'))
s = rd('tsconfig.json'); c = json.loads(re.sub(r'(?m)^\s*//.*$', '', s)); c['exclude'] = c.get('exclude', []) + ['scripts/verify']; wr('tsconfig.json', json.dumps(c, indent=2))
# Rivales: los nombres de la liga sobre los mismos once pilotos de la IA (ritmo y carácter sin tocar)
s = rd('src/lib/sim/ai-drivers.ts'); P = {p['codigo']: p for p in LIGA['pilotos']}; it = iter(LIGA['parrilla'])
def row(m): c = next(it); p = P[c]; return f"{{ code: '{c}', name: {js(p['nombre'])}, teamColorHex: '{T[p['equipo']]['base'].lower()}', pace:"
s, k = re.subn(r"\{ code: '[A-Z]{3}', teamColorHex: '#[0-9a-f]{6}', pace:", row, s); assert k == 11; wr('src/lib/sim/ai-drivers.ts', s)
# El sonido original del LC26 no se puede redistribuir: usa el del LC25 (sintetizado por el proyecto, AGPL)
sub('src/lib/sim/CarAudio.ts', ("'/cars/f12026-ford/audio/' : '/cars/f12026/audio/'", "'/cars/f12026-ford/audio/' : '/cars/lc25/audio/'"))

# La música de LibreCorsa está en su servidor (no en el repo): apagada y sin su tarjeta en Ajustes
sub('src/lib/settings/player-settings.ts', ('  menuMusic: 0.8,', '  menuMusic: 0,'), ('  replayMusic: 0.8,', '  replayMusic: 0,'), ('  musicMuted: false,', '  musicMuted: true,'))
rx('src/components/settings/panes/AudioPane.tsx', r'      <SettingsCard title=\{tx\("music"\)\}[^\n]*\n(      \{POOLS\.map.*?\n      \)\)\}\n)?', '')

# ── Nombre y dirección
SITE = 'https://cms-f1.netlify.app/simulador-juego'
sub('src/lib/site.ts', ('|| "https://librecorsa.org"', f'|| "{SITE}"'), ('SITE_NAME = "LibreCorsa"', f'SITE_NAME = "{NAME}"'), ('SITE_TITLE = "LibreCorsa: Free Open-Source Browser Racing Simulator"', f'SITE_TITLE = "{NAME}"'),
    ('"Free, open-source sim racing in your browser. 500 Hz physics, open-wheelers, GT3s, prototypes, road cars and karts, dynamic rain, AI and online racing, and wheel force feedback. No install required."', '"El simulador de la liga CM\'S F1: corré en los circuitos del campeonato desde el navegador. Versión modificada de LibreCorsa (AGPL-3.0)."'),
    ('REPO_URL = "https://github.com/librecorsa/librecorsa"', 'REPO_URL = "https://github.com/tycdiablo/cmsf1"'), ('`${REPO_URL}/issues/new?template=takedown-request.yml`', '`${REPO_URL}/issues/new`'))
rx('src/components/menu/TitleMenu.tsx', r'\n                \[\n                  // The press kit offers.*?\] as const\n', '\n                [\n                  ["codigo", "Código fuente (AGPL)", `${REPO_URL}/tree/revision-opus/simulador`],\n                  ["librecorsa", "Basado en LibreCorsa", "https://librecorsa.org"],\n                ] as const\n')
sub('src/components/menu/TitleMenu.tsx', ('  const items: MenuItem[] = [\n', '  const allItems: MenuItem[] = [\n'), ('  const panelItems = items.filter((i) => i.panel);', '  // Lo que depende de los servidores de LibreCorsa (o de sus autos y pistas) no va en esta versión\n  const items = allItems.filter((i) => !["career", "challenge", "request", "support", "whatsNew"].includes(i.id));\n  const panelItems = items.filter((i) => i.panel);'), ('${REPO_URL}/blob/main/THIRD_PARTY_NOTICES.md', 'https://github.com/librecorsa/librecorsa/blob/main/THIRD_PARTY_NOTICES.md'))
rx('src/components/menu/TitleMenu.tsx', r'(?m)^import \{ [^\n]*DOCS_URL[^\n]*\} from "@/lib/site";$', 'import { REPO_URL, TAKEDOWN_URL } from "@/lib/site";', flags=0)
sub('src/components/LibreCorsaSimulator.tsx', ('supportNote={roomLobby === null && !inScheduledRace ? supportNote : null}', 'supportNote={null}'), ('    setSettings(loaded);\n    setOnboarded(loadOnboarded());', '    // Desde la página de la liga se llega con el auto del piloto elegido (?livery=liga_dia)\n    const deLaLiga = new URLSearchParams(window.location.search).get("livery");\n    if (deLaLiga?.startsWith("liga_")) {\n      loaded = { ...loaded, liveryId: deLaLiga };\n      savePlayerSettings(loaded);\n    }\n    setSettings(loaded);\n    setOnboarded(loadOnboarded());'))
rx('src/i18n/catalogs.ts', r'  for \(const wanted of browser\) \{', '  // La liga es argentina: sin elección del jugador, castellano\n  if (hasCatalog("es")) return "es";\n  for (const wanted of browser) {')
KEEP = {'gameBy', 'ogDetail', 'creatorDetail'}
def ren(o, k=''):
    if isinstance(o, dict): return {a: ren(b, a) for a, b in o.items()}
    if isinstance(o, list): return [ren(b, k) for b in o]
    return o if not isinstance(o, str) or k in KEEP else o.replace('LibreCorsa', NAME)
for f in glob.glob(f'{R}/src/i18n/messages/*/*.json'):
    raw = open(f, encoding='utf-8').read(); o = ren(json.loads(raw)); loc = f.split('/')[-2]
    if f.endswith('menu.json'):
        if loc == 'es': o['credits']['intro'] = f"{NAME} es una versión modificada de LibreCorsa, el simulador de código abierto de Alp Yalay (KhazP). La física, las cámaras, la inteligencia de los rivales y el force feedback son los de LibreCorsa, sin cambios; los circuitos, los equipos y los pilotos son de la liga CM'S F1. Con las ayudas al máximo suma un control de estabilidad propio. El código es libre (AGPL-3.0)."; o['loading']['gameBy'] = 'Basado en LibreCorsa, de <name>{maker}</name>'
        else: o['credits']['intro'] = f'{NAME} is a modified version of LibreCorsa, the open-source simulator by Alp Yalay (KhazP). Its physics, cameras, AI and force feedback are LibreCorsa\'s, unchanged, plus our own stability control on the Beginner assist level. AGPL-3.0.'
    if loc == 'es' and f.endswith('game.json'): o['livery']['grid2026'] = "Equipos de CM'S F1"; o['circuitQuality']['sim'] = 'Circuitos de la liga'; o['circuitQuality']['simDetail'] = "Hecho para CM'S F1 con el trazado y el relieve reales de OpenStreetMap."
    open(f, 'w', encoding='utf-8').write(json.dumps(o, ensure_ascii=False, indent=2) + '\n')

sub('src/i18n/messages/es/settings.json', ('"TC y ABS totales, línea de carrera, ayuda de dirección"', '"TC y ABS totales, control de estabilidad, línea de carrera, ayuda de dirección"'))

# ── Récords compartidos de la liga (codigo/records.ts): cada vuelta válida del jugador va a la base de la liga con su cuenta
wr('src/lib/liga-records.ts', open(f'{HERE}/codigo/records.ts', encoding='utf-8').read())
sub('src/components/LibreCorsaSimulator.tsx',
    ('import { challengeOf, flushQueuedLaps, postLap, type PostedBy } from "@/lib/net/board-queue";', 'import { challengeOf, flushQueuedLaps, postLap, type PostedBy } from "@/lib/net/board-queue";\nimport { anotarRecord, enviarRecords } from "@/lib/liga-records";'),
    ('      if (!summary.valid || summary.autopilot) return;\n', '      if (!summary.valid || summary.autopilot) return;\n      anotarRecord(recording, getTrackInfo(recording.trackId).name);\n'),
    ('  useEffect(() => session?.onLapCompleted(onLapCompleted), [session, onLapCompleted]);\n', '  useEffect(() => session?.onLapCompleted(onLapCompleted), [session, onLapCompleted]);\n  useEffect(() => void enviarRecords(), []);\n'))

# ── Mods también en la página: el original sólo los muestra en localhost. El paquete es sólo datos y queda en el navegador de cada uno (Cache Storage); no se sube nada
sub('src/lib/mods/mod-manifest.ts', ('/^(localhost|127\\.0\\.0\\.1|\\[::1\\]|::1)$/i.test(hostname);', '/^(localhost|127\\.0\\.0\\.1|\\[::1\\]|::1|cms-f1\\.netlify\\.app)$/i.test(hostname);'))
sub('public/sw.js', ('/^(localhost|127\\.0\\.0\\.1|\\[::1\\])$/i.test(self.location.hostname);', '/^(localhost|127\\.0\\.0\\.1|\\[::1\\]|cms-f1\\.netlify\\.app)$/i.test(self.location.hostname);'))

# ── Control de estabilidad (sólo con las ayudas al máximo y sólo para el jugador)
shutil.copy(f'{HERE}/codigo/estabilidad.ts', f'{R}/src/lib/sim/estabilidad.ts')
sub('src/lib/sim/f12026-car/F12026CarSim.ts',
    ("import { SteeringAssist, type SteeringAssistCarState } from '../steering-assist';", "import { SteeringAssist, type SteeringAssistCarState } from '../steering-assist';\nimport { ControlEstabilidad } from '../estabilidad';"),
    ("return { ...this.electronicAids(inputs.throttle, inputs.brake, h, this), steer: want, drs: false };", "return this.conEstabilidad({ ...this.electronicAids(inputs.throttle, inputs.brake, h, this), steer: want, drs: false }, h);"),
    ("    return { ...this.electronicAids(inputs.throttle, inputs.brake, h, this), steer, drs: false };\n  }\n", '''    return this.conEstabilidad({ ...this.electronicAids(inputs.throttle, inputs.brake, h, this), steer, drs: false }, h);
  }

  /** CM'S F1: control de estabilidad, sólo con las ayudas al máximo y sólo para el jugador (estabilidad.ts) */
  private readonly estabilidad = new ControlEstabilidad();
  private conEstabilidad<T extends { ignitionCut: number; brake: number; brakeWheelScale: readonly [number, number, number, number] }>(cmd: T, h: number): T {
    if (this.assistPreset !== 'assisted') return cmd;
    const W = this.vehicle.wheels;
    const pico = (i: number) => Math.max(0.05, W[i].peakSlipAngleRad || 0.12);
    return this.estabilidad.aplicar(
      cmd,
      {
        vxMs: this.vxMs,
        vyMs: this.bodyVy(),
        yawRad: this.bodyYawRate(),
        deriva: [W[0].slipAngleRad, W[1].slipAngleRad, W[2].slipAngleRad, W[3].slipAngleRad],
        pico: [pico(0), pico(1), pico(2), pico(3)],
      },
      h
    );
  }
'''))

# ── Logo propio
rx('src/components/ui/LibreCorsaLogo.tsx', r'const Wordmark = .*?\n\};\n', '''const Wordmark = ({ tone }: { tone: LogoTone }) => {
  const t = TONES[tone];
  return (
    <span className={`block font-lc-display leading-none font-bold whitespace-nowrap italic ${t.word}`}>
      <span className="text-lc-chalk">CM&apos;S F1</span> <span className="text-[#ff3b47]">SIMULADOR</span>
    </span>
  );
};
''')
rx('src/components/ui/LibreCorsaLogo.tsx', r'  const uid = `lc\$\{React.useId\(\).*?\n\};\n', '''  const a11y = title ? { alt: title } : { alt: "", "aria-hidden": true };
  void tone;
  void detail;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={withBasePath("/branding/cmsf1-mark.webp")} className={`object-contain ${className}`} {...a11y} />;
};
''')
sub('src/components/ui/LibreCorsaLogo.tsx', ('import React from "react";\n', 'import React from "react";\nimport { withBasePath } from "@/lib/base-path";\n'), ('title = "LibreCorsa"', f'title = "{NAME}"'), ('subtitle = LOGO_TAGLINE', 'subtitle = "El simulador de la liga"'), ('  LOGO_TAGLINE,\n', ''), ('  WORDMARK,\n', ''))
sub('src/lib/render/showroom-garage.ts', ('/branding/librecorsa-logo.svg', '/branding/cmsf1-mark.webp'), ('logo.scale.set(8, 8 / aspect, 1)', 'logo.scale.set(4, 4 / aspect, 1)'))
s = rd('src/app/manifest.ts'); s = re.sub(r'    icons: \[.*?\n    \],', '    icons: [{ src: withBasePath("/branding/icon-512.png"), sizes: "512x512", type: "image/png", purpose: "any" }],', s, flags=re.S).replace('lang: "en"', 'lang: "es"'); wr('src/app/manifest.ts', s)
rx('src/app/layout.tsx', r'    icon: \[.*?\n    \],\n    apple: [^\n]*\n', '    icon: [{ url: withBasePath("/branding/icon-512.png"), sizes: "512x512", type: "image/png" }],\n')
rx('src/app/layout.tsx', r'alternates: \{ canonical: "/", types:[^\n]*', 'alternates: { canonical: "/" },'); rx('src/app/layout.tsx', r'  authors: \[\{ name: "KhazP".*?category: "games",\n', '  category: "games",\n'); rx('src/app/layout.tsx', r'// schema.org description for search results.*?const jsonLd = [^\n]*\n', ''); rx('src/app/layout.tsx', r'        <script\n          type="application/ld\+json".*?/>\n', '')
rx('src/app/layout.tsx', r'    "foundplay-verify": [^\n]*\n', ''); sub('src/app/layout.tsx', ('import { AUTHOR_PROFILES, DOCS_URL, REPO_URL, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL, SUBREDDIT_URL } from', 'import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from'), ('lang="en"', 'lang="es"'), ('    index: true,\n    follow: true,\n    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },', '    index: false,'))
sub('src/app/play/page.tsx', ('Play LibreCorsa: free open-source racing simulator in your browser', NAME.replace("'", '&apos;')), ('title: "Play"', 'title: "Pista"'))
br = f'{R}/public/branding'
for f in os.listdir(br):
    if not f.startswith('powered-by-'): (shutil.rmtree if os.path.isdir(f'{br}/{f}') else os.remove)(f'{br}/{f}')
shutil.copy(f'{HERE}/marca/cmsf1-mark.webp', br); shutil.copy(f'{HERE}/marca/icon-512.png', br)
for f in ('public/favicon.ico', 'src/app/opengraph-image.jpg', 'src/app/twitter-image.jpg', 'src/app/opengraph-image.alt.txt', 'src/app/twitter-image.alt.txt', 'src/app/sitemap.ts', 'src/app/robots.ts', 'src/app/page.tsx'):
    if os.path.exists(f'{R}/{f}'): os.remove(f'{R}/{f}')
for d in ('press', 'download', 'leagues', 'support', 'stats', 'account', 'admin', 'kit', 'terms', 'privacy', 'cars', 'circuits', 'feed.xml', '.well-known'): shutil.rmtree(f'{R}/src/app/{d}', ignore_errors=True)
for d in ('press', 'home', 'kit', '.well-known'): shutil.rmtree(f'{R}/public/{d}', ignore_errors=True)
wr('src/app/page.tsx', 'import { withBasePath } from "@/lib/base-path";\n\n/** Sin portada propia: directo al simulador */\nexport default function Home() {\n  return <meta httpEquiv="refresh" content={`0;url=${withBasePath("/play")}`} />;\n}\n')
wr('src/app/about/page.tsx', '''import type { Metadata } from "next";
import { PoweredByLibreCorsa } from "@/components/ui/PoweredByLibreCorsa";
import { withBasePath } from "@/lib/base-path";
import { REPO_URL, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = { title: "Acerca de" };

const A = "underline underline-offset-4";

export default function AboutPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[70ch] flex-col gap-5 px-6 py-12 text-[16px] leading-relaxed">
      <h1 className="lc-h1">{SITE_NAME}</h1>
      <p>
        Es una versión modificada de LibreCorsa, el simulador de carreras de código abierto de Alp Yalay (KhazP), adaptada para la liga CM&apos;S F1. No es un producto oficial de
        LibreCorsa ni cuenta con su aval. La física, las cámaras, los rivales y el force feedback son los originales, sin cambios. Se agregó un control de estabilidad propio, que actúa sólo con las ayudas al máximo, la batería queda al 100 % cuando se maneja solo, y se modificaron el nombre, el logo, los equipos, los pilotos, los circuitos y los menús.
      </p>
      <p>
        El programa es software libre: AGPL-3.0-or-later, con los términos adicionales de LibreCorsa, y se entrega sin garantía. El código de esta versión está en{" "}
        <a className={A} href={`${REPO_URL}/tree/revision-opus/simulador`}>nuestro repositorio</a> y parte de{" "}
        <a className={A} href="https://github.com/librecorsa/librecorsa/tree/VERSION_LC">esta versión de LibreCorsa</a>.
      </p>
      <p>
        Modelos: «F1 2026 concept», de Qvist Designs, y «F1 2025 McLaren MCL39», de shunqi, los dos con licencia CC BY 4.0. Trazados y edificios: © colaboradores de OpenStreetMap (ODbL). El resto de los
        créditos está en <a className={A} href="https://github.com/librecorsa/librecorsa/blob/main/CREDITS.md">CREDITS.md</a> y en los créditos dentro del juego.
      </p>
      <PoweredByLibreCorsa />
      <p><a className={A} href={withBasePath("/play")}>Volver al simulador</a></p>
    </main>
  );
}
'''.replace('VERSION_LC', open(f'{HERE}/VERSION').read().strip()))

# --- Gatillos que no llegan al 100 %: con cuánto recorrido se da por apretado a fondo cada pedal (Ajustes → Controles → Joystick)
sub('src/lib/input/device-input.ts',
    ("  stickPedalDeadzone: number;\n", "  stickPedalDeadzone: number;\n  /** Recorrido del gatillo que ya cuenta como 100 % (0,4 a 1): para los joysticks gastados que no llegan al tope */\n  throttleFull?: number;\n  brakeFull?: number;\n"),
    ("  for (const p of PAD_PEDALS) out[p] = padPedalValue(pad, sources[p], deadzone);", "  for (const p of PAD_PEDALS) out[p] = fullAt(padPedalValue(pad, sources[p], deadzone), p === \"throttle\" ? tuning?.throttleFull : p === \"brake\" ? tuning?.brakeFull : 1);"),
    ("/** One pedal 0..1 from its source on a standard", "/** El pedal con el tope del jugador: a `full` del recorrido ya vale 1 */\nexport const fullAt = (v: number, full = 1): number => (full < 1 ? Math.min(1, v / Math.max(0.4, full)) : v);\n\n/** One pedal 0..1 from its source on a standard"),
    ("              : (pad.buttons[PAD_THROTTLE_BUTTON]?.value ?? 0);", "              : fullAt(pad.buttons[PAD_THROTTLE_BUTTON]?.value ?? 0, settings.padTuning?.throttleFull);"),
    ("              : (pad.buttons[PAD_BRAKE_BUTTON]?.value ?? 0);", "              : fullAt(pad.buttons[PAD_BRAKE_BUTTON]?.value ?? 0, settings.padTuning?.brakeFull);"))
sub('src/lib/settings/player-settings.ts',
    ("  throttleGamma: number;\n", "  throttleGamma: number;\n  throttleFull: number;\n  brakeFull: number;\n"),
    ("  throttleGamma: 1,\n", "  throttleGamma: 1,\n  throttleFull: 1,\n  brakeFull: 1,\n"),
    ('  "throttleGamma",\n', '  "throttleGamma",\n  "throttleFull",\n  "brakeFull",\n'),
    ("    throttleGamma: num(v.throttleGamma, 0.5, 3, d.throttleGamma),\n", "    throttleGamma: num(v.throttleGamma, 0.5, 3, d.throttleGamma),\n    throttleFull: num(v.throttleFull, 0.4, 1, d.throttleFull),\n    brakeFull: num(v.brakeFull, 0.4, 1, d.brakeFull),\n"))
_fila = lambda k: f"""  slider({{
    id: "{k}",
    get label() {{ return rt("{k}.label"); }},
    hint: () => rt("{k}.hint"),
    min: 0.4,
    max: 1,
    step: 0.01,
    format: pct,
    ...pad("{k}"),
  }}),
"""
sub('src/components/settings/defs.ts', ('  slider({\n    id: "throttleGamma",\n', _fila('throttleFull') + _fila('brakeFull') + '  slider({\n    id: "throttleGamma",\n'))
for f in glob.glob(f'{R}/src/i18n/messages/*/settings.json'):
    d = json.load(open(f, encoding='utf-8')); es = '/es/' in f
    d['rows']['throttleFull'] = {'label': 'Acelerador al 100% con', 'hint': 'Cuánto hay que apretar el gatillo para acelerar a fondo. Si tu joystick no pasa del 80%, ponelo en 80% o un poco menos.'} if es else {'label': 'Full throttle at', 'hint': 'Trigger travel that counts as full throttle. If yours stops at 80%, set 80% or a little less.'}
    d['rows']['brakeFull'] = {'label': 'Freno al 100% con', 'hint': 'Cuánto hay que apretar el gatillo para frenar a fondo.'} if es else {'label': 'Full brake at', 'hint': 'Trigger travel that counts as full brake.'}
    json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

# --- Boost del joystick: mantener (como siempre) o alternar, con el mismo apagado solo que la tecla B (al frenar, al levantar o sin batería)
sub('src/lib/settings/player-settings.ts',
    ("  throttleFull: number;\n", "  throttleFull: number;\n  /** CM'S F1: el botón de Boost del joystick prende y apaga, en vez de mantenerlo apretado */\n  boostToggle: boolean;\n"),
    ("  throttleFull: 1,\n", "  throttleFull: 1,\n  boostToggle: false,\n"),
    ('  "throttleFull",\n', '  "throttleFull",\n  "boostToggle",\n'),
    ("    throttleFull: num(v.throttleFull, 0.4, 1, d.throttleFull),\n", "    throttleFull: num(v.throttleFull, 0.4, 1, d.throttleFull),\n    boostToggle: bool(v.boostToggle, d.boostToggle),\n"))
sub('src/lib/drive-session.ts',
    ("      const gamepadBoost = driving && !freeCamControl && device.boostHeld;\n", "      const boostToggles = isPad && padTuning.boostToggle;\n      const gamepadBoost = driving && !freeCamControl && device.boostHeld && !boostToggles;\n"),
    ("          // The MFD button, like the F1 games': a tap", "          if (action === \"boost\" && boostToggles) {\n            if (!freeCamControl) runAction(\"boostLatch\");\n            continue;\n          }\n          // The MFD button, like the F1 games': a tap"))
sub('src/components/settings/defs.ts', ('  slider({\n    id: "throttleFull",\n', """  toggle({
    id: "boostToggle",
    get label() { return rt("boostToggle.label"); },
    hint: () => rt("boostToggle.hint"),
    ...pad("boostToggle"),
  }),
  slider({
    id: "throttleFull",
"""))
for f in glob.glob(f'{R}/src/i18n/messages/*/settings.json'):
    d = json.load(open(f, encoding='utf-8')); es = '/es/' in f
    d['rows']['boostToggle'] = {'label': 'Boost: alternar', 'hint': 'Tocás el botón una vez y queda prendido; otra vez y se apaga. También se apaga solo al frenar, al levantar el acelerador o sin batería. Apagado: hay que mantenerlo apretado.'} if es else {'label': 'Boost: toggle', 'hint': 'Press once to turn it on, again to turn it off. It also lets go on the brake, on a lift or with an empty battery. Off: hold the button.'}
    json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

# --- Los modelos de pista grandes se publican comprimidos con gzip (publicar.sh), con el mismo nombre: bajan a la mitad. Se abren al leerlos
sub('src/lib/render/gltf-loader.ts',
    ("class SealedGltfLoader extends GLTFLoader {\n  override parse(data: ArrayBuffer | string, path: string, onLoad: (gltf: GLTF) => void, onError?: (event: ErrorEvent) => void): void {\n",
     """const isGzip = (data: ArrayBuffer) => {
  const b = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  return b[0] === 0x1f && b[1] === 0x8b;
};

class SealedGltfLoader extends GLTFLoader {
  override parse(data: ArrayBuffer | string, path: string, onLoad: (gltf: GLTF) => void, onError?: (event: ErrorEvent) => void): void {
    if (typeof data !== "string" && isGzip(data)) {
      new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip")))
        .arrayBuffer()
        .then((plain) => this.parse(plain, path, onLoad, onError))
        .catch((err: unknown) => onError?.(err as ErrorEvent));
      return;
    }
"""))
# --- Manejando solo (sin rivales, sin sala y sin clasificación) la batería se usa pero queda siempre al 100 %, como en el F1 25 (pedido del usuario)
sub('src/lib/sim/simulator-car.ts', ('  setEnergySession?(timeTrial: boolean): void;', '  setEnergySession?(timeTrial: boolean, bateriaLlena?: boolean): void;'))
sub('src/lib/sim/f12026-car/F12026CarSim.ts', ('  public setEnergySession(timeTrial: boolean): void {\n', '  public setEnergySession(timeTrial: boolean, bateriaLlena = false): void {\n    this.vehicle.bateriaLlena = bateriaLlena && this.profile.hasErs === true;\n'))
sub('src/lib/sim/f12026-car/VehiclePhysics.ts',
    ('  public ersEnergyJ: number;\n', '  public ersEnergyJ: number;\n  /** CM\'S F1: manejando solo, lo que se usa de la batería se repone al instante (`setEnergySession`) */\n  public bateriaLlena = false;\n'),
    ('    const soc = this.ersEnergyJ / ers.ERS_MAX_CHARGE;\n    const speedKmh', '    if (this.bateriaLlena) {\n      this.ersEnergyJ = ers.ERS_MAX_CHARGE;\n      this.lapDeployJ = 0;\n      this.lapHarvestJ = 0;\n    }\n    const soc = this.ersEnergyJ / ers.ERS_MAX_CHARGE;\n    const speedKmh'),
    ("        this.ers2026 &&\n        this.config.ers.runUp === 'idle' &&", "        this.ers2026 &&\n        !this.bateriaLlena &&\n        this.config.ers.runUp === 'idle' &&"))
sub('src/lib/drive-session.ts',
    ('quali: boolean } = { car: null, quali: false };', 'quali: boolean; llena: boolean } = { car: null, quali: false, llena: false };'),
    ('        if (energyHeld.car !== physics || energyHeld.quali !== qualiEnergy) {\n          physics.setEnergySession?.(qualiEnergy);\n          energyHeld = { car: physics, quali: qualiEnergy };',
     '        const bateriaLlena = raceNow().kind === "practice" && quali === null && multiplayerSync.activeQualifying === null;\n        if (energyHeld.car !== physics || energyHeld.quali !== qualiEnergy || energyHeld.llena !== bateriaLlena) {\n          physics.setEnergySession?.(qualiEnergy, bateriaLlena);\n          energyHeld = { car: physics, quali: qualiEnergy, llena: bateriaLlena };'))

# --- Autos con permiso (simulador/autos): oficiales, no mods. El Fórmula 1 2026 de VRC Modding Team va como paquete fijo en public/mods/cmsf1.vrc-2026 (autos.sh) y su sonido también lo usan los autos de la liga
sub('src/lib/mods/mod-manifest.ts', ('export const MODS_PATH = "/mods";', 'export const MODS_PATH = "/mods";\n/** Paquetes que publica la liga: siempre prendidos, no figuran en el panel de mods y sus vueltas cuentan */\nexport const esDeLaLiga = (packageId: string): boolean => packageId.startsWith("cmsf1.");'))
sub('src/lib/mods/mod-loader.ts',
    ('import { modsAvailableOn, ', 'import { esDeLaLiga, modsAvailableOn, '),
    ('  return (await readAll()).packages.map((r) => r.pkg);', '  return (await readAll()).packages.map((r) => r.pkg).filter((p) => !esDeLaLiga(p.id));'),
    ('enabled: !off.has(e.id)', 'enabled: esDeLaLiga(e.id) || !off.has(e.id)'),
    ('const FOLDER_INDEX_TIMEOUT_MS = 1500;', 'const FOLDER_INDEX_TIMEOUT_MS = 8000;'))
sub('src/lib/mods/mod-content.ts',
    ('import { modContentId, ', 'import { esDeLaLiga, modContentId, '),
    ('    badge: c.badge,\n    quality: "mod",', '    badge: c.badge,\n    quality: esDeLaLiga(m.id) ? "shared" : "mod",'))
sub('src/lib/sim/CarAudio.ts', ("assetDir: HOSTED_CONTENT ? '/cars/f12026-ford/audio/' : '/cars/lc25/audio/',\n  limiterRpm: 12500,", "assetDir: '/cars/vrc-2026/audio/',\n  limiterRpm: 13000,\n  physicsLimiterRpm: 12500,"))

rx('src/lib/render/onboard-views.ts', r'OVER_WHEEL\[car\] \?\? FALLBACK', 'OVER_WHEEL[car] ?? sinTabla(car)', 2)
sub('src/lib/render/onboard-views.ts', ('/** A car not in the table: a little ahead of and below the eye */\nconst FALLBACK: OverWheelView = { fromEye: [0, -0.05, 0.25], pitchDeg: -8, fovDeg: 58 };', '/** A car not in the table: a little ahead of and below the eye */\nconst FALLBACK: OverWheelView = { fromEye: [0, -0.05, 0.25], pitchDeg: -8, fovDeg: 58 };\n/** El auto de VRC: apenas adelante y arriba del ojo, por encima del volante (sin esto la cámara quedaba adentro) */\nconst VRC_2026: OverWheelView = { fromEye: [0, 0.03, 0.08], pitchDeg: -13, fovDeg: 58 };\n/** La Ferrari F2002: más cerca del ojo y por encima del volante, que con la general llenaba la pantalla */\nconst F2002: OverWheelView = { fromEye: [0, 0.06, 0.1], pitchDeg: -12, fovDeg: 58 };\nconst sinTabla = (car: CarId): OverWheelView =>\n  car.startsWith("mod:cmsf1.vrc-2026/") ? VRC_2026 : car.startsWith("mod:cmsf1.ferrari-f2002/") ? F2002 : FALLBACK;'))

print('listo')
