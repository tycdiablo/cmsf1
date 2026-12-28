# CM'S F1 — Motor en tiempo real (`cmsf1-rt/1`): qué cambió y cómo leerlo desde otro programa

Documento para el visor en Unreal Engine (o cualquier otro programa que lea la carrera). Fecha: 24/12/2026.

## 1. Lo que cambió

| Antes (`cmsf1-sim/9`) | Ahora (`cmsf1-rt/1`) |
|---|---|
| Una semilla secreta definía toda la suerte antes de largar. Al final se recalculaba todo. | No hay nada decidido. Cada cosa se sortea cuando pasa. Lo transmitido ES el resultado: no se recalcula ni se verifica. |
| Se calculaba por sector (3 por vuelta, ~30 s cada uno). | Se calcula por **tramo**: 20 por vuelta, ~4,5 s cada uno. |
| Una orden del jefe valía desde el sector siguiente. | Vale desde el tramo siguiente (a los pocos segundos). |
| Goma, frenos y batería cambiaban una vez por sector. | Cambian en cada tramo. Además hay temperatura de goma en °C. |
| El clima estaba escrito desde el principio. | Se mueve cada 15 s. El radar muestra lo que viene en los próximos minutos y algunas nubes se desvían. |
| La posición entre dos sectores había que estimarla. | Se publica el **camino real** de cada auto (`tr`). |

El interruptor es `rt_engine` (Panel → Funciones). Las sesiones viejas y las que se armen con el interruptor apagado siguen con el
motor anterior: mirá `race_sims.input.engine`. **Si un auto no trae `tr`, hay que usar el método viejo** (`s`, `t0`, `te`, `ls`, `sm`).

## 2. De dónde se lee

URL y clave pública: las mismas que usa la página (`web/src/lib/supabase.js`). La clave pública alcanza; nunca uses la `service_role`.

1. **La sesión:** tabla `race_sims` (`id`, `session`, `status`, `starts_at`, `input`). En vivo: `status = 'en_vivo'`.
   `input` trae `drivers`, `teams`, `grid`, `pit_start`, `circuit` (`slug`, `laps`, `base_lap_ms`, `pit_loss_ms`). No trae datos privados de los equipos.
2. **Al conectarse** (y si se pierde un mensaje): `rpc live_positions(p_sim)` y `rpc live_feed(p_sim, p_after_lap, p_after_seq)`
   (en prácticas y clasificación, `live_feed_session(p_sim, p_since, p_after_seq)`).
3. **Después, por WebSocket** (Supabase Realtime): canal **privado** `live:<sim_id>`, evento `tick`, un mensaje cada ~3 s:

```json
{ "h": 312000, "prev": 309000, "from": 282000, "done": false,
  "pos": { "kind": "race", "freeze": null, "cars": [ … ] },
  "laps": [ … ], "events": [ … ], "weather": [ … ] }
```

`h` es hasta qué milisegundo de sesión está calculado. Cada mensaje repite las vueltas y eventos desde `from` (~30 s): si te perdiste
alguno pero tu último `h` es `>= from`, no falta nada (ignorá los `seq` y las vueltas repetidas). Sólo si tu `h` es menor que `from`, volvé al paso 2.
Cuando `done` es `true`, `pos` viene en `null` y la sesión terminó.

**No consultes la base en bucle** (el 27/12 un visor pidió tres cosas cada 3 s durante media carrera): es una instancia chica. Consultá una vez al conectarte y después
sólo WebSocket.

## 3. El reloj

`t = ahora − starts_at − atraso`, en milisegundos. El atraso normal es **7 s** (se estira hasta 15 s si los datos llegan tarde).
Dibujá siempre el instante `t`, no lo último que llegó. Mostrá un evento recién cuando `t >= event.t`.

## 4. Dónde está cada auto: `tr`

Cada auto de `pos.cars`:

| Campo | Qué es |
|---|---|
| `id` | id del piloto |
| `w` | `track`, `garage`, `out` (abandonó), `fin` (terminó), `elim` (eliminado en la clasificación) |
| `tr` | camino reciente: `[[p, ms, marca], …]`, hasta 8 puntos (~30 s); el último es el final del tramo en curso |
| `lap`, `s` | vueltas completas y sector actual (0, 1, 2) según el motor |
| `t0`, `te` | inicio del sector y final **previsto** (`te` se va corrigiendo tramo a tramo) |
| `ls`, `sm` | inicio de la vuelta y parciales |
| `k` | en prácticas y clasificación: `out`, `push`, `long`, `cool`, `in` |
| `tyre` | `S`, `M`, `H`, `I`, `W` |
| `pin`, `drs` | está por entrar a boxes, DRS abierto (en el momento `h`, no en `t`) |

- `p` en carrera = vueltas completas + avance de la vuelta. En prácticas y clasificación = avance de la vuelta en curso; los puntos
  de la vuelta anterior quedan en negativo.
- `ms` = instante de sesión en que pasó por ahí. Entre dos puntos, interpolá en línea recta. **No hay que estimar nada más.**
- `marca` (si falta es 0) vale desde ese punto hasta el siguiente: `1` = calle de boxes, `2` = DRS abierto.
- El avance va **por sectores**: cada sector vale 1/3 de la vuelta aunque dure distinto (33 %, 35 % y 32 % del tiempo de vuelta).
  Para pasarlo a metros usá la física de tu trazada: el punto donde se acumula el 33 % del tiempo es `p = 1/3`, y el 68 % es `p = 2/3`.
  Dentro del sector, repartí por **tiempo**, no por distancia (así el auto frena en las curvas y corre en las rectas).

```js
function lugar(tr, t) {
  if (!tr?.length || t < tr[0][1]) return null;
  let i = tr.length - 1;
  while (i > 0 && tr[i][1] > t) i--;
  const a = tr[i], b = tr[i + 1];
  if (!b) return { p: a[0], marca: a[2] ?? 0 };
  const f = Math.min(1, (t - a[1]) / Math.max(1, b[1] - a[1]));
  return { p: a[0] + (b[0] - a[0]) * f, marca: a[2] ?? 0 };
}
```

Guardá los puntos que van llegando. Cuando llega un `tr` nuevo, descartá los guardados con `ms` mayor o igual al primero del nuevo y
sumá el nuevo (una bandera roja puede cambiar el último punto). El código de la página está en `web/src/lib/timing.js`
(`trailAt`, `trailTime`, `keepTrails`, `liveTower`).

**Diferencias:** ordená por `p`. La diferencia con otro auto es `t` menos el instante en que ese otro pasó por tu mismo `p`.

**Bandera roja:** mientras `freeze.from <= t < freeze.until`, los autos están detenidos. La página los muestra formados en la calle de boxes.

## 5. Vueltas y eventos

`laps`: `lap, driver_id, pos, lap_ms, total_ms, gap_ms, int_ms, tyre, tyre_age, pits, status (run | fin | dnf), pen_ms, secs`
(en clasificación también `segment` y `deleted`).

`events`: `seq, t, lap, kind, text, drivers`. `drivers[0]` es el protagonista. Tipos:
`start, reaction, overtake, blue, error, spin, lockup, collision, incident (pinchazo), crash, dnf, pit, pit_wait, sc, vsc, red, green, drs,
weather, fastest, limits, investigation, penalty, radio, session, finish`.

- `lockup`: humo en la rueda. `spin`: trompo y sigue. `crash`: queda en la pista. `incident`: vuelve despacio con la goma rota.
- Con `sc` los autos arman la fila detrás del líder; `green` es la relargada.

`weather`: una fila por vuelta con `air_c, track_c, wind_kmh, wind_dir, humidity, rain (0–100), wet (0–1), rain_prob, flag`.
El radar sale de `rpc weather_outlook(p_sim)`.

## 6. Lo que NO es público

Desgaste, temperatura de goma, frenos, batería, modo de ERS, ritmo, setup, estrategia y órdenes de cada auto son privados de su equipo. No
están en ningún mensaje público. Si el que usa el visor es jefe (sesión iniciada con su cuenta), `rpc live_wall(p_sim)` devuelve **sólo
sus autos**, medidos en el instante `at_ms`:

`driver_id, tyre, age, wear_pct, laps_left, tyre_c (°C), battery (0–100), brakes (0–100), ers, pace, drs, pits, manual, box_pending, on_track, lap_kind, at_ms`

Interpolá entre dos mediciones igual que con `tr`, usando `at_ms`. Consultalo cada 3 s como máximo.

**Mejor, por WebSocket:** `rpc live_wall_open(p_sim)` devuelve `{ cars, topic, at }`. Con la sesión del jefe iniciada, conectate al canal **privado**
`topic` (evento `tick`): cada ~3 s llega `{ at, cars }` con las mismas filas. Volvé a llamar a `live_wall_open` una vez por minuto (si no, el motor deja
de mandar) y también si pasan 8 s sin mensajes: el `topic` puede haber cambiado. Descartá lo que venga con un `at` menor que el último. Si `topic`
es `null`, seguí con la consulta. El canal sólo acepta a quien maneja esos autos.

Las órdenes se mandan con `rpc live_decide(p_sim, p_driver, p_kind, p_value)`; la base controla los permisos.

## 7. Cómo reacciona el auto (para los efectos)

- **Goma:** ideal S 95 °C, M 100, H 105, I 72, W 62. Más de 8 °C por debajo no agarra; más de 7 °C por encima patina y se gasta más.
  Sale de boxes unos 20 °C por debajo.
- **Frenos:** arriba de 70 % pierde frenada, arriba de 88 % pueden fallar. Atacando o pegado a otro auto suben; cuidando o detrás del
  Safety Car bajan en menos de una vuelta.
- **Batería:** `attack` gasta, `recharge` carga.
- El motor y la resistencia al aire pesan en las rectas; la carga y el agarre, en las curvas.
- Se puede pasar en tres lugares de la vuelta: el final de cada recta principal.

El motor completo se puede leer en `web/src/sim/rt.js`.

## Sectores y rectas reales por circuito

`simulate-race/trazados.js` tiene, para 24 circuitos, qué parte de la vuelta dura cada sector y qué % va a fondo en cada uno de los 20 tramos (medido en clasificaciones reales, OpenF1 2023–2026). Las sesiones nuevas del motor paso a paso los guardan en `input.circuit.sectors` y `input.circuit.full`; el que no los tiene (sesiones viejas, circuitos sin datos) usa 33/35/32 % y las rectas del tipo de circuito, igual que antes. El auto de motor gana en los tramos a fondo y el de carga en los otros; el promedio de la vuelta no cambia. En `tr` cada sector sigue valiendo 1/3: para dibujar se pasa por `lapFrac(p, split)` (2D) o `buildDrive({ split })` (3D).

Para publicar: `live-tick` y `simulate-race` van juntas, sin sesión en vivo.
