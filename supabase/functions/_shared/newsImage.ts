// Foto de portada de las noticias: el auto del equipo protagonista, con SU livery como referencia, en el circuito de la nota.
// La IA es FLUX.2 [klein] en Cloudflare Workers AI: 10.000 «neuronas» gratis por día (en el plan gratis, al agotarse da
// error: no cobra). Secrets de Supabase: CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN (permiso «Workers AI»).
// Gemini no tiene cupo gratis para imágenes (429 siempre): sólo se usa si alguien carga GEMINI_IMAGE_MODEL a propósito.
// Si no hay IA disponible, la nota sale con la foto de la livery cargada por el equipo. Nunca hace fallar la nota.
const SITE = 'https://cms-f1.netlify.app';
const CF_MODELS = ['@cf/black-forest-labs/flux-2-klein-9b', '@cf/black-forest-labs/flux-2-klein-4b'];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NIGHT = new Set(['jeddah', 'jeddah-corniche', 'marina-bay', 'las-vegas', 'sakhir', 'yas-marina', 'qiddiya-speed-park']);
// Lo que hace reconocible a cada circuito (el modelo no los conoce por el nombre)
const LOOK: Record<string, string> = {
  'circuito-callejero-de-mar-del-plata': 'a seaside street circuit in Mar del Plata, Argentina, with the Atlantic ocean, a sandy beach and tall apartment buildings behind concrete walls and catch fences',
  suzuka: 'Suzuka circuit in Japan, fast sweeping curves, green hills and a large ferris wheel in the background',
  'gilles-villeneuve': 'the Montreal island circuit in Canada, trees, the river and concrete walls close to the track',
  montreal: 'the Montreal island circuit in Canada, trees, the river and concrete walls close to the track',
  jeddah: 'a very fast street circuit next to the Red Sea in Jeddah, high concrete walls and palm trees',
  'jeddah-corniche': 'a very fast street circuit next to the Red Sea in Jeddah, high concrete walls and palm trees',
  montecarlo: 'the narrow streets of Monte Carlo, Monaco, with steel barriers, the yacht harbour and elegant buildings on the hillside',
  'albert-park': 'a parkland circuit around a lake in Melbourne, Australia, with trees and the city skyline behind',
  shanghai: 'the Shanghai circuit in China, huge modern grandstands with wing-shaped bridges over the main straight',
  'miami-autodrome': 'a circuit around a stadium in Miami, palm trees, turquoise painted run-off and bright sunshine',
  imola: 'the Imola circuit in Italy, green tree-covered hills, gravel traps and old-school kerbs',
  sakhir: 'the Sakhir desert circuit in Bahrain, sand-coloured run-off, a round tower and palm trees',
  'red-bull-ring': 'an alpine circuit in Styria, Austria, steep green hills, pine forests and mountains',
  'spa-francorchamps': 'an uphill fast corner in the dense Ardennes pine forest in Belgium',
  monza: 'the Monza circuit in Italy, a long straight through an old park with tall trees and packed grandstands',
  'istanbul-park': 'the Istanbul Park circuit in Turkey, rolling dry hills and a large main grandstand',
  'las-vegas': 'a street circuit on the Las Vegas Strip with neon lights and giant bright hotels',
  interlagos: 'the Interlagos circuit in São Paulo, Brazil, a bowl-shaped hillside track with city buildings behind',
  'barcelona-catalunya': 'the Barcelona circuit in Spain, dry hills, wide gravel traps and packed grandstands',
  silverstone: 'the Silverstone circuit in England, flat green grass, fast sweeping corners and big grandstands',
  zandvoort: 'a circuit among sand dunes by the North Sea in the Netherlands, with a banked corner and packed grandstands',
  austin: 'the Austin circuit in Texas, a steep uphill first corner and a tall red observation tower',
  portimao: 'the Portimão circuit in the Algarve, Portugal, a rollercoaster track with steep elevation changes, dry golden hills and blue sky',
  'paul-ricard': 'the Paul Ricard circuit in the south of France, wide run-off areas with blue and red stripes and pine trees',
  hungaroring: 'the Hungaroring near Budapest, a twisty track in a dusty green valley',
  hockenheim: 'the Hockenheim circuit in Germany, a stadium section with huge packed grandstands and forest behind',
  baku: 'a street circuit in Baku, Azerbaijan, medieval stone walls and three flame-shaped glass skyscrapers',
  'hermanos-rodriguez': 'the Mexico City circuit, a stadium section with enormous packed grandstands',
  'marina-bay': 'the Marina Bay street circuit in Singapore, skyscrapers and a giant ferris wheel lit up',
  'yas-marina': 'the Yas Marina circuit in Abu Dhabi, a marina with yachts and a hotel covered in glowing lights',
  'circuito-callejero-de-buenos-aires': 'a street circuit in downtown Buenos Aires, Argentina, wide avenues, European-style buildings and jacaranda trees',
  'little-saint-james': 'a street circuit on a small Caribbean island with palm trees, turquoise sea and rocky cliffs',
  sepang: 'the Sepang circuit in Malaysia, grandstands with leaf-shaped canopies, tropical palm trees and humid sky',
  indianapolis: 'the Indianapolis road course in the USA, with the huge oval grandstands and a strip of bricks',
  'qiddiya-speed-park': 'a futuristic desert circuit in Saudi Arabia next to rocky cliffs, with a spectacular elevated corner',
};
const PAMPA = 'an old-school autodrome in Argentina, flat green grass, eucalyptus trees and a crowd on the grandstands';
for (const s of ['autodromo-oscar-y-juan-galvez', 'oscar-y-juan-galvez', 'juan-manuel-fangio']) LOOK[s] = PAMPA;
LOOK.barcelona = LOOK['barcelona-catalunya'];

export type Img = { url: string | null; reason: string | null; ai: boolean };

/** Equipo protagonista: el elegido en la nota, el que ganó o lideró, o el puntero del campeonato (previas). */
async function pickTeam(admin: any, facts: any, teamId: number | null) {
  const lead = facts?.sesion?.tabla?.[0]?.equipo_id ?? facts?.resultado?.[0]?.equipo_id ?? null;
  const q = admin.from('teams').select('id, name, livery_url, color_primary, color_secondary');
  const id = teamId ?? lead;
  const name = facts?.equipo_foco ?? facts?.campeonato_constructores?.[0]?.equipo;
  if (!id && !name) return null;
  const { data } = await (id ? q.eq('id', id) : q.eq('name', name)).limit(1).maybeSingle();
  return data ?? null;
}

export function buildPrompt(facts: any, kind: string, team: any, withRef: boolean): string {
  const slug = String(facts?.carrera?.slug ?? '').toLowerCase();
  const place = LOOK[slug] ?? (facts?.carrera?.circuito ? `the ${facts.carrera.circuito} circuit (${facts.carrera.pais ?? ''})` : 'a modern grand prix circuit with packed grandstands');
  const moments = [...(facts?.sesion?.momentos ?? []), ...(facts?.momentos ?? [])].join(' ');
  // «sin lluvia», «probabilidad de lluvia» y «deja de llover» no mojan la foto
  const wet = kind !== 'previa' && /(empieza a llover|empezó a llover|llueve|pista mojada|lluvia (fuerte|intensa|ligera|débil|moderada))/i.test(moments);
  const light = NIGHT.has(slug) ? 'at night under bright floodlights' : wet ? 'under a dark overcast sky' : 'in warm natural daylight';
  const shot = kind === 'cronica' || kind === 'figura' ? 'crossing the finish area at full speed, a blurred cheering crowd behind'
    : kind === 'previa' ? 'leading out of a corner, wide shot showing the scenery' : 'attacking a corner at high speed on a flying lap';
  const car = withRef
    ? 'The exact Formula 1 car from image 1, keeping its paint scheme, colours, stripes, logos and lettering in the same places. Ignore the background of image 1: replace it completely.'
    : `A modern Formula 1 car painted in ${team?.color_primary ?? '#E1131F'} with ${team?.color_secondary ?? '#111111'} details, no brand logos.`;
  return `${car} The car is ${shot}, at ${place}, ${light}${wet ? ', wet asphalt with reflections and spray from the tyres' : ', dry asphalt'}. `
    + 'One single car in the frame, three-quarter front view, whole car visible, driver wearing a closed helmet. '
    + 'Realistic professional motorsport photograph, telephoto lens, panning motion blur on the background and wheels, sharp car. No captions, no watermark, no borders.';
}

/** Tipo real según los primeros bytes: el modelo puede devolver JPG o PNG. */
export function sniff(b: Uint8Array): { ext: string; type: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: 'jpg', type: 'image/jpeg' };
  if (b[0] === 0x89 && b[1] === 0x50) return { ext: 'png', type: 'image/png' };
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return { ext: 'webp', type: 'image/webp' };
  return null;
}
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/^data:[^,]+,/, '')), (c) => c.charCodeAt(0));
function toB64(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** La livery achicada a menos de 512 px por lado (tope del modelo) con el CDN de imágenes de la página. */
async function reference(url: string | null): Promise<Uint8Array | null> {
  if (!url) return null;
  try {
    if (new URL(url).host !== new URL(Deno.env.get('SUPABASE_URL')!).host) return null; // sólo lo cargado en la página
    const r = await fetch(`${SITE}/.netlify/images?${new URLSearchParams({ url, w: '500', h: '500', fit: 'contain', fm: 'jpg', q: '92' })}`, { signal: AbortSignal.timeout(20000) });
    const b = new Uint8Array(await r.arrayBuffer());
    if (r.ok && sniff(b)) return b;
    console.log('imagen: no se pudo achicar la livery', r.status);
  } catch (e) { console.log('imagen: no se pudo bajar la livery:', (e as Error).message); }
  return null;
}

async function cloudflare(prompt: string, ref: Uint8Array | null): Promise<{ bytes?: Uint8Array; reason?: string }> {
  const acc = Deno.env.get('CLOUDFLARE_ACCOUNT_ID')?.trim(), token = Deno.env.get('CLOUDFLARE_API_TOKEN')?.trim();
  if (!acc || !token) return { reason: 'falta cargar la clave gratis de Cloudflare (CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN)' };
  let reason = '';
  for (const model of CF_MODELS) {
    try {
      const form = new FormData();
      form.append('prompt', prompt);
      form.append('width', '1280');
      form.append('height', '720');
      if (ref) form.append('input_image_0', new Blob([ref], { type: 'image/jpeg' }), 'livery.jpg');
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acc)}/ai/run/${model}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(model === CF_MODELS[0] ? 35000 : 20000),
      });
      if (r.ok && r.headers.get('content-type')?.startsWith('image/')) return { bytes: new Uint8Array(await r.arrayBuffer()) };
      const d: any = await r.json().catch(() => ({}));
      const b64 = d?.result?.image ?? d?.image;
      if (r.ok && b64) return { bytes: fromB64(b64) };
      const msg = String(d?.errors?.[0]?.message ?? 'sin imagen en la respuesta').slice(0, 160);
      console.log(`imagen: ${model} respondió ${r.status}: ${msg}`);
      if (r.status === 401 || r.status === 403) return { reason: `Cloudflare rechazó la clave: ${msg}` };
      reason = /neurons|allocation/i.test(msg) ? 'se terminó el cupo gratis de imágenes de hoy (se renueva a las 21:00 de Argentina)' : `Cloudflare respondió ${r.status}: ${msg}`;
    } catch (e) { reason = `Cloudflare no contestó: ${(e as Error).message}`; console.log('imagen:', reason); }
  }
  return { reason };
}

async function gemini(prompt: string, ref: Uint8Array | null): Promise<Uint8Array | null> {
  const model = Deno.env.get('GEMINI_IMAGE_MODEL'), key = Deno.env.get('GEMINI_API_KEY');
  if (!model || !key) return null;
  try {
    const parts: any[] = [{ text: prompt }];
    if (ref) parts.push({ inlineData: { mimeType: 'image/jpeg', data: toB64(ref) } });
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ parts }] }), signal: AbortSignal.timeout(45000),
    });
    const d: any = await r.json();
    const data = (d?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data)?.inlineData.data;
    if (data) return fromB64(data);
    console.log('imagen: Gemini', r.status, String(d?.error?.message ?? '').slice(0, 160));
  } catch (e) { console.log('imagen: Gemini falló', (e as Error).message); }
  return null;
}

export async function newsImage(admin: any, facts: any, kind: string, teamId: number | null = null): Promise<Img> {
  let team: any = null;
  const plain = (reason: string): Img => ({ url: team?.livery_url ?? null, reason, ai: false });
  try {
    team = await pickTeam(admin, facts, teamId);
    const { data: flag } = await admin.from('feature_flags').select('enabled').eq('key', 'news_images').maybeSingle();
    if (flag && !flag.enabled) return { url: null, reason: 'las fotos automáticas están apagadas (news_images)', ai: false };
    if (!team) return { url: null, reason: 'no se identificó el equipo protagonista', ai: false };
    const ref = await reference(team.livery_url);
    const prompt = buildPrompt(facts, kind, team, !!ref);
    let { bytes, reason } = await cloudflare(prompt, ref);
    if (!bytes) bytes = (await gemini(prompt, ref)) ?? undefined;
    if (!bytes) return plain(reason ?? 'la IA no devolvió imagen');
    const type = sniff(bytes);
    if (!type) return plain('la IA devolvió un archivo que no es una imagen');
    const path = `news-auto/${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${type.ext}`;
    let error: any;
    for (let i = 0; i < 2; i++) {
      ({ error } = await admin.storage.from('media').upload(path, bytes, { contentType: type.type, upsert: true }));
      if (!error) break;
      await wait(1500);
    }
    if (error) return plain(`no se pudo guardar la imagen: ${error.message}`);
    return { url: admin.storage.from('media').getPublicUrl(path).data.publicUrl, reason: null, ai: true };
  } catch (e) {
    console.log('imagen: error inesperado', (e as Error).message);
    return plain((e as Error).message);
  }
}
